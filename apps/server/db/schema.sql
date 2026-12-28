-- GitHub 人员信息表：Aurora Serverless v2 PostgreSQL
-- 可重复执行；通过跳板机执行：psql -h <writer-endpoint> -U <user> -d github_profiles -f schema.sql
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

-- 用户名大小写不敏感查询与唯一约束
CREATE UNIQUE INDEX IF NOT EXISTS profiles_lower_username_idx ON profiles (lower(username));
