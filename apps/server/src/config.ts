export interface AppConfig {
  /** 仅本地开发服务使用。 */
  port: number;
  dbHost: string | undefined;
  dbPort: number;
  dbName: string;
  dbUser: string;
  dbPassword: string;
  dbSsl: boolean;
  /** 可选自定义 CA 证书（PEM 文本）；为空时使用 Node 系统信任链并校验证书与主机名。 */
  dbSslCa: string | undefined;
  /** 仅显式开启时允许 Lambda 使用内存仓储（默认拒绝写入）。 */
  allowMemoryStore: boolean;
  /** Go 内部数据服务基地址；配置后 Lambda 优先通过它读写数据库。 */
  goServiceUrl: string | undefined;
  githubToken: string | undefined;
  githubApiBaseUrl: string;
  corsOrigin: string;
  /** 写操作鉴权密钥（X-Admin-Key）；未配置时仅本地开发模式允许匿名写入。 */
  writeKey: string | undefined;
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
    dbSslCa: env['DB_SSL_CA']?.trim() || undefined,
    allowMemoryStore: env.ALLOW_MEMORY_STORE === 'true',
    goServiceUrl: env.GO_SERVICE_URL?.trim().replace(/\/+$/, '') || undefined,
    githubToken: env.GITHUB_TOKEN?.trim() || undefined,
    githubApiBaseUrl: env.GITHUB_API_BASE_URL?.trim().replace(/\/+$/, '') || 'https://api.github.com',
    corsOrigin: env.CORS_ORIGIN?.trim() || '*',
    writeKey: env['ADMIN_API_KEY']?.trim() || undefined,
  };
}
