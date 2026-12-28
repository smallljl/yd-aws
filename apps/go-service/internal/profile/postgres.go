package profile

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const schemaSQL = `
CREATE TABLE IF NOT EXISTS profiles (
  username TEXT PRIMARY KEY,
  github_id BIGINT NOT NULL,
  avatar_url TEXT NOT NULL,
  html_url TEXT NOT NULL,
  name TEXT,
  company TEXT,
  blog TEXT,
  location TEXT,
  email TEXT,
  bio TEXT,
  twitter_username TEXT,
  public_repos INTEGER NOT NULL DEFAULT 0 CHECK (public_repos >= 0),
  followers INTEGER NOT NULL DEFAULT 0 CHECK (followers >= 0),
  following INTEGER NOT NULL DEFAULT 0 CHECK (following >= 0),
  github_created_at TIMESTAMPTZ NOT NULL,
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  tags TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_lower_username_idx ON profiles (lower(username));
`

const profileColumns = `username, github_id, avatar_url, html_url, name, company, blog, location, email, bio,
	twitter_username, public_repos, followers, following, github_created_at, note, tags, created_at, updated_at`

const upsertSQL = `
INSERT INTO profiles (
  username, github_id, avatar_url, html_url, name, company, blog, location, email, bio,
  twitter_username, public_repos, followers, following, github_created_at
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
ON CONFLICT (lower(username)) DO UPDATE SET
  username = EXCLUDED.username,
  github_id = EXCLUDED.github_id,
  avatar_url = EXCLUDED.avatar_url,
  html_url = EXCLUDED.html_url,
  name = EXCLUDED.name,
  company = EXCLUDED.company,
  blog = EXCLUDED.blog,
  location = EXCLUDED.location,
  email = EXCLUDED.email,
  bio = EXCLUDED.bio,
  twitter_username = EXCLUDED.twitter_username,
  public_repos = EXCLUDED.public_repos,
  followers = EXCLUDED.followers,
  following = EXCLUDED.following,
  github_created_at = EXCLUDED.github_created_at,
  updated_at = now()
RETURNING username, github_id, avatar_url, html_url, name, company, blog, location, email, bio,
  twitter_username, public_repos, followers, following, github_created_at, note, tags, created_at, updated_at,
  (xmax = 0) AS created`

// PostgresStore 使用 pgxpool 访问 Aurora Serverless v2 PostgreSQL。
type PostgresStore struct {
	pool *pgxpool.Pool
}

// NewPostgresStore 创建 PostgreSQL 仓储。
func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore {
	return &PostgresStore{pool: pool}
}

// EnsureSchema 幂等创建 profiles 表与 lower(username) 唯一索引（单 PR 环境自动初始化）。
func (s *PostgresStore) EnsureSchema(ctx context.Context) error {
	if _, err := s.pool.Exec(ctx, schemaSQL); err != nil {
		return fmt.Errorf("初始化数据库结构失败: %w", err)
	}
	return nil
}

// Ping 检查数据库连接。
func (s *PostgresStore) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func toISO(value time.Time) string {
	return value.UTC().Format(time.RFC3339Nano)
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanProfile(scan rowScanner, withCreated bool) (Profile, bool, error) {
	var (
		item            Profile
		githubCreatedAt time.Time
		createdAt       time.Time
		updatedAt       time.Time
		tags            []string
		created         bool
	)
	dest := []any{
		&item.Username, &item.GitHubID, &item.AvatarURL, &item.HTMLURL, &item.Name, &item.Company,
		&item.Blog, &item.Location, &item.Email, &item.Bio, &item.TwitterUsername, &item.PublicRepos,
		&item.Followers, &item.Following, &githubCreatedAt, &item.Note, &tags, &createdAt, &updatedAt,
	}
	if withCreated {
		dest = append(dest, &created)
	}
	if err := scan.Scan(dest...); err != nil {
		return Profile{}, false, err
	}
	item.GitHubCreatedAt = toISO(githubCreatedAt)
	item.Tags = append([]string{}, tags...)
	item.AddedAt = toISO(createdAt)
	item.UpdatedAt = toISO(updatedAt)
	return item, created, nil
}

func (s *PostgresStore) List(ctx context.Context) ([]Profile, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+profileColumns+` FROM profiles ORDER BY updated_at DESC, username ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]Profile, 0)
	for rows.Next() {
		item, _, err := scanProfile(rows, false)
		if err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return result, nil
}

func (s *PostgresStore) FindByUsername(ctx context.Context, username string) (*Profile, error) {
	row := s.pool.QueryRow(ctx,
		`SELECT `+profileColumns+` FROM profiles WHERE lower(username) = lower($1) LIMIT 1`, username)
	item, _, err := scanProfile(row, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (s *PostgresStore) UpsertFromGitHub(ctx context.Context, input GitHubProfile) (UpsertResult, error) {
	row := s.pool.QueryRow(ctx, upsertSQL,
		input.Username, input.GitHubID, input.AvatarURL, input.HTMLURL, input.Name, input.Company,
		input.Blog, input.Location, input.Email, input.Bio, input.TwitterUsername, input.PublicRepos,
		input.Followers, input.Following, input.GitHubCreatedAt,
	)
	item, created, err := scanProfile(row, true)
	if err != nil {
		return UpsertResult{}, err
	}
	return UpsertResult{Profile: item, Created: created}, nil
}

func (s *PostgresStore) UpdateLocal(ctx context.Context, username string, patch ProfilePatch) (*Profile, error) {
	if patch.Note == nil && patch.Tags == nil {
		return nil, fmt.Errorf("UpdateLocal 需要至少一个可更新字段")
	}
	var row pgx.Row
	if patch.Note != nil && patch.Tags != nil {
		row = s.pool.QueryRow(ctx,
			`UPDATE profiles SET note = $1, tags = $2, updated_at = now()
			 WHERE lower(username) = lower($3) RETURNING `+profileColumns,
			*patch.Note, *patch.Tags, username)
	} else if patch.Note != nil {
		row = s.pool.QueryRow(ctx,
			`UPDATE profiles SET note = $1, updated_at = now()
			 WHERE lower(username) = lower($2) RETURNING `+profileColumns,
			*patch.Note, username)
	} else {
		row = s.pool.QueryRow(ctx,
			`UPDATE profiles SET tags = $1, updated_at = now()
			 WHERE lower(username) = lower($2) RETURNING `+profileColumns,
			*patch.Tags, username)
	}
	item, _, err := scanProfile(row, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (s *PostgresStore) DeleteByUsername(ctx context.Context, username string) (bool, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM profiles WHERE lower(username) = lower($1)`, username)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
