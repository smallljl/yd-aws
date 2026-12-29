import { loadAwsCredentials, type AwsCredentials } from './aws/sigv4.ts';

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
  /** 业务黑名单 EventBridge 自定义总线名；未配置时使用内存回退模式。 */
  securityEventBusName: string | undefined;
  /** WAF 业务黑名单 IPSet 名称与 ID；与凭证齐全时启用 WAF 存储。 */
  blacklistIpSetName: string | undefined;
  blacklistIpSetId: string | undefined;
  /** DynamoDB 表名：持久化每个 IP 最新黑名单事件版本；未配置时本地不做过期事件过滤。 */
  blacklistStateTable: string | undefined;
  /** 安全运营指标来源：aws 使用 CloudWatch/WAF，其余使用演示数据。 */
  securityMetricsMode: 'aws' | 'demo';
  wafWebAclName: string | undefined;
  /** WAF CloudWatch 指标名前缀：WebACL 维度使用该值，规则维度为前缀 + 规则后缀。 */
  wafMetricsPrefix: string | undefined;
  canaryName: string | undefined;
  metricsFunctionName: string | undefined;
  awsRegion: string;
  awsCredentials: AwsCredentials | undefined;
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
    securityEventBusName: env.SECURITY_EVENT_BUS_NAME?.trim() || undefined,
    blacklistIpSetName: env.BUSINESS_BLACKLIST_IP_SET_NAME?.trim() || undefined,
    blacklistIpSetId: env.BUSINESS_BLACKLIST_IP_SET_ID?.trim() || undefined,
    blacklistStateTable: env.BLACKLIST_STATE_TABLE?.trim() || undefined,
    securityMetricsMode: env.SECURITY_METRICS_MODE?.trim() === 'aws' ? 'aws' : 'demo',
    wafWebAclName: env.WAF_WEB_ACL_NAME?.trim() || undefined,
    wafMetricsPrefix: env.WAF_METRICS_PREFIX?.trim() || undefined,
    canaryName: env.CANARY_NAME?.trim() || undefined,
    metricsFunctionName:
      env.METRICS_FUNCTION_NAME?.trim() || env.AWS_LAMBDA_FUNCTION_NAME?.trim() || undefined,
    awsRegion: env.AWS_REGION?.trim() || env.AWS_DEFAULT_REGION?.trim() || 'ap-southeast-2',
    awsCredentials: loadAwsCredentials(env),
  };
}
