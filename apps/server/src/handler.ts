import { buildHttpResponse, createApp, type App } from './app.ts';
import { loadConfig, type AppConfig } from './config.ts';
import { createGitHubClient } from './github.ts';
import { HttpProfileRepository } from './http-repository.ts';
import { createSecurityRuntime } from './security/runtime.ts';
import {
  InMemoryProfileRepository,
  PgProfileRepository,
  createPgPoolAsync,
  type ProfileRepository,
} from './repository.ts';
import { ApiError, type Logger } from './types.ts';

/** API Gateway HTTP API（payload v2）事件的最小字段集合。 */
export interface LambdaHttpEventV2 {
  rawPath?: string;
  requestContext?: {
    http?: {
      method?: string;
      path?: string;
    };
  };
  body?: string | null;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
}

/** API Gateway REST API（payload v1）事件的最小字段集合。 */
export interface LambdaHttpEventV1 {
  httpMethod?: string;
  path?: string;
  body?: string | null;
  isBase64Encoded?: boolean;
  headers?: Record<string, string | undefined>;
}

export type LambdaHttpEvent = LambdaHttpEventV2 | LambdaHttpEventV1;

export interface LambdaHttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const lambdaLogger: Logger = {
  info: (message, meta) => console.info(JSON.stringify({ level: 'info', message, ...meta })),
  error: (message, meta) => console.error(JSON.stringify({ level: 'error', message, ...meta })),
};

interface Runtime {
  app: App;
  config: AppConfig;
}

let runtimePromise: Promise<Runtime> | undefined;

/** 缺少数据库配置时的拒绝式仓储：所有数据操作返回 500，避免假成功与数据丢失。 */
function createUnavailableRepository(message: string): ProfileRepository {
  const unavailable = async (): Promise<never> => {
    throw new ApiError(500, 'INTERNAL_ERROR', message);
  };
  return {
    list: unavailable,
    findByUsername: unavailable,
    upsertFromGithub: unavailable,
    updateLocal: unavailable,
    deleteByUsername: unavailable,
  };
}

async function createRuntime(): Promise<Runtime> {
  const config = loadConfig();
  const github = createGitHubClient({
    baseUrl: config.githubApiBaseUrl,
    token: config.githubToken,
  });
  let repository: ProfileRepository;
  if (config.goServiceUrl) {
    repository = new HttpProfileRepository({ baseUrl: config.goServiceUrl });
  } else if (config.dbHost) {
    const pool = await createPgPoolAsync(config, (error) => {
      lambdaLogger.error('PostgreSQL 连接池异常', { message: error.message });
    });
    repository = new PgProfileRepository(pool);
  } else if (config.allowMemoryStore) {
    lambdaLogger.error('已显式启用 ALLOW_MEMORY_STORE，Lambda 使用内存仓储（仅用于调试，重启即丢失数据）');
    repository = new InMemoryProfileRepository();
  } else {
    lambdaLogger.error('未配置 GO_SERVICE_URL 或 DB_HOST，拒绝数据读写请求；如仅调试可显式设置 ALLOW_MEMORY_STORE=true');
    repository = createUnavailableRepository('数据库未配置，服务暂不可用');
  }
  const app = createApp({
    repository,
    github,
    corsOrigin: config.corsOrigin,
    logger: lambdaLogger,
    writeKey: config.writeKey,
    // 配置 Go 数据服务或数据库（正式部署）时强制写操作鉴权；内存调试模式可匿名写入便于本地联调。
    writeAuthRequired: Boolean(config.goServiceUrl || config.dbHost),
    security: createSecurityRuntime(config, lambdaLogger),
  });
  return { app, config };
}

/** 首次调用初始化并复用，避免每次请求重复创建连接池。 */
export function getRuntime(): Promise<Runtime> {
  runtimePromise ??= createRuntime();
  return runtimePromise;
}

/** 测试辅助：丢弃已缓存的运行时，使下次调用重新读取环境变量。 */
export function resetRuntimeForTests(): void {
  runtimePromise = undefined;
}

/** Lambda 入口：兼容 API Gateway v2（HTTP API）与 v1（REST API）事件，返回带 CORS 的响应。 */
export async function handler(event: LambdaHttpEvent): Promise<LambdaHttpResult> {
  const { app, config } = await getRuntime();
  const v2 = event as LambdaHttpEventV2;
  const v1 = event as LambdaHttpEventV1;
  const method = v2.requestContext?.http?.method ?? v1.httpMethod ?? 'GET';
  const path = v2.rawPath ?? v2.requestContext?.http?.path ?? v1.path ?? '/';
  let body: string | null = null;
  if (typeof event.body === 'string' && event.body.length > 0) {
    body = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(event.headers ?? {})) {
    if (typeof value === 'string') headers[key] = value;
  }
  const result = await app.handle({ method, path, body, headers });
  return buildHttpResponse(result, config.corsOrigin);
}
