import type { Pool, QueryResultRow } from 'pg';
import type { AppConfig } from './config.ts';
import type { GitHubProfile, Profile, ProfilePatch } from './types.ts';

export interface UpsertResult {
  profile: Profile;
  created: boolean;
}

/** 人员仓储接口：路由层只依赖此接口，便于在无数据库环境测试。 */
export interface ProfileRepository {
  list(): Promise<Profile[]>;
  findByUsername(username: string): Promise<Profile | null>;
  /** 刷新 GitHub 字段；已存在时保留 note/tags 与 addedAt。 */
  upsertFromGithub(input: GitHubProfile): Promise<UpsertResult>;
  updateLocal(username: string, patch: ProfilePatch): Promise<Profile | null>;
  deleteByUsername(username: string): Promise<boolean>;
}

/** 仅依赖 query 的最小 SQL 客户端，可注入 pg.Pool 或测试替身。 */
export interface SqlClient {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[]; rowCount?: number | null }>;
}

export interface ProfileRow extends QueryResultRow {
  username: string;
  github_id: string | number;
  avatar_url: string;
  html_url: string;
  name: string | null;
  company: string | null;
  blog: string | null;
  location: string | null;
  email: string | null;
  bio: string | null;
  twitter_username: string | null;
  public_repos: number;
  followers: number;
  following: number;
  github_created_at: Date | string;
  note: string | null;
  tags: string[] | null;
  created_at: Date | string;
  updated_at: Date | string;
  created?: boolean | string | null;
}

const PROFILE_COLUMNS = [
  'username',
  'github_id',
  'avatar_url',
  'html_url',
  'name',
  'company',
  'blog',
  'location',
  'email',
  'bio',
  'twitter_username',
  'public_repos',
  'followers',
  'following',
  'github_created_at',
  'note',
  'tags',
  'created_at',
  'updated_at',
];

function toIso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`无效的时间值: ${String(value)}`);
  }
  return parsed.toISOString();
}

/** 把数据库行映射为契约 Profile（时间统一为 ISO 字符串）。 */
export function rowToProfile(row: ProfileRow): Profile {
  return {
    username: row.username,
    githubId: Number(row.github_id),
    avatarUrl: row.avatar_url,
    htmlUrl: row.html_url,
    name: row.name,
    company: row.company,
    blog: row.blog,
    location: row.location,
    email: row.email,
    bio: row.bio,
    twitterUsername: row.twitter_username,
    publicRepos: Number(row.public_repos),
    followers: Number(row.followers),
    following: Number(row.following),
    githubCreatedAt: toIso(row.github_created_at),
    note: row.note ?? '',
    tags: Array.isArray(row.tags) ? [...row.tags] : [],
    addedAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

const UPSERT_SQL = `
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
RETURNING *, (xmax = 0) AS created`;

/** PostgreSQL（Aurora Serverless v2）仓储实现；所有查询参数化，用户名比较忽略大小写。 */
export class PgProfileRepository implements ProfileRepository {
  private readonly client: SqlClient;

  constructor(client: SqlClient) {
    this.client = client;
  }

  async list(): Promise<Profile[]> {
    const result = await this.client.query<ProfileRow>(
      `SELECT ${PROFILE_COLUMNS.join(', ')} FROM profiles ORDER BY updated_at DESC, username ASC`,
    );
    return result.rows.map(rowToProfile);
  }

  async findByUsername(username: string): Promise<Profile | null> {
    const result = await this.client.query<ProfileRow>(
      `SELECT ${PROFILE_COLUMNS.join(', ')} FROM profiles WHERE lower(username) = lower($1) LIMIT 1`,
      [username],
    );
    const row = result.rows[0];
    return row ? rowToProfile(row) : null;
  }

  async upsertFromGithub(input: GitHubProfile): Promise<UpsertResult> {
    const result = await this.client.query<ProfileRow>(UPSERT_SQL, [
      input.username,
      input.githubId,
      input.avatarUrl,
      input.htmlUrl,
      input.name,
      input.company,
      input.blog,
      input.location,
      input.email,
      input.bio,
      input.twitterUsername,
      input.publicRepos,
      input.followers,
      input.following,
      input.githubCreatedAt,
    ]);
    const row = result.rows[0];
    if (!row) throw new Error('UPSERT 未返回人员记录');
    const created = row.created === true || row.created === 't';
    return { profile: rowToProfile(row), created };
  }

  async updateLocal(username: string, patch: ProfilePatch): Promise<Profile | null> {
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.note !== undefined) {
      params.push(patch.note);
      sets.push(`note = $${params.length}`);
    }
    if (patch.tags !== undefined) {
      params.push(patch.tags);
      sets.push(`tags = $${params.length}`);
    }
    if (!sets.length) throw new Error('updateLocal 需要至少一个可更新字段');

    params.push(username);
    const result = await this.client.query<ProfileRow>(
      `UPDATE profiles SET ${sets.join(', ')}, updated_at = now()
       WHERE lower(username) = lower($${params.length}) RETURNING ${PROFILE_COLUMNS.join(', ')}`,
      params,
    );
    const row = result.rows[0];
    return row ? rowToProfile(row) : null;
  }

  async deleteByUsername(username: string): Promise<boolean> {
    const result = await this.client.query(
      'DELETE FROM profiles WHERE lower(username) = lower($1)',
      [username],
    );
    return (result.rowCount ?? result.rows.length) > 0;
  }
}

/** 使用配置创建 pg 连接池（Lambda 冷启动时创建一次并复用）。 */
export async function createPgPoolAsync(
  config: AppConfig,
  onError: (error: Error) => void = (error) => {
    console.error('PostgreSQL 连接池异常', error.message);
  },
): Promise<Pool> {
  const { Pool: PgPool } = await import('pg');
  const { dbHost, dbPort, dbName: database, dbUser: user, dbSsl, dbSslCa } = config;
  const dbPass = config.dbPassword;
  const pool = new PgPool({
    host: dbHost,
    port: dbPort,
    database,
    user,
    password: dbPass,
    // 默认校验证书链与主机名；仅显式 DB_SSL=false 时关闭 TLS。
    ssl: dbSsl ? { rejectUnauthorized: true, ...(dbSslCa ? { ca: dbSslCa } : {}) } : undefined,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  // 空闲连接断开等后台错误若无人监听会终止进程；这里记录并交由连接池重建连接。
  pool.on('error', onError);
  return pool;
}

/** 内存仓储：本地开发默认使用，也用于路由与服务层测试。 */
export class InMemoryProfileRepository implements ProfileRepository {
  private readonly store = new Map<string, Profile>();
  private readonly now: () => string;

  constructor(options: { now?: () => string } = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private clone(profile: Profile): Profile {
    return { ...profile, tags: [...profile.tags] };
  }

  async list(): Promise<Profile[]> {
    return [...this.store.values()]
      .map((profile) => this.clone(profile))
      .sort((a, b) => {
        if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
        return a.username < b.username ? -1 : a.username > b.username ? 1 : 0;
      });
  }

  async findByUsername(username: string): Promise<Profile | null> {
    const found = this.store.get(username.toLowerCase());
    return found ? this.clone(found) : null;
  }

  async upsertFromGithub(input: GitHubProfile): Promise<UpsertResult> {
    const key = input.username.toLowerCase();
    const existing = this.store.get(key);
    const timestamp = this.now();
    const profile: Profile = existing
      ? {
          ...input,
          note: existing.note,
          tags: [...existing.tags],
          addedAt: existing.addedAt,
          updatedAt: timestamp,
        }
      : { ...input, note: '', tags: [], addedAt: timestamp, updatedAt: timestamp };
    this.store.set(key, profile);
    return { profile: this.clone(profile), created: !existing };
  }

  async updateLocal(username: string, patch: ProfilePatch): Promise<Profile | null> {
    const key = username.toLowerCase();
    const existing = this.store.get(key);
    if (!existing) return null;
    const updated: Profile = {
      ...existing,
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.tags !== undefined ? { tags: [...patch.tags] } : {}),
      updatedAt: this.now(),
    };
    this.store.set(key, updated);
    return this.clone(updated);
  }

  async deleteByUsername(username: string): Promise<boolean> {
    return this.store.delete(username.toLowerCase());
  }
}
