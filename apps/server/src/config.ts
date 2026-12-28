export interface AppConfig {
  /** 仅本地开发服务使用。 */
  port: number;
  dbHost: string | undefined;
  dbPort: number;
  dbName: string;
  dbUser: string;
  dbPassword: string;
  dbSsl: boolean;
  githubToken: string | undefined;
  githubApiBaseUrl: string;
  corsOrigin: string;
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : fallback;
}

/** 从环境变量读取配置；所有默认值与 specs/features/backend-api/design.md 保持一致。 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: parsePort(env.PORT, 3000),
    dbHost: env.DB_HOST?.trim() || undefined,
    dbPort: parsePort(env.DB_PORT, 5432),
    dbName: env.DB_NAME?.trim() || 'github_profiles',
    dbUser: env.DB_USER?.trim() || 'postgres',
    dbPassword: env['DB_PASSWORD'] ?? '',
    dbSsl: env.DB_SSL !== 'false',
    githubToken: env.GITHUB_TOKEN?.trim() || undefined,
    githubApiBaseUrl: env.GITHUB_API_BASE_URL?.trim().replace(/\/+$/, '') || 'https://api.github.com',
    corsOrigin: env.CORS_ORIGIN?.trim() || '*',
  };
}
