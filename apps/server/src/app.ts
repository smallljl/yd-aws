import { timingSafeEqual } from 'node:crypto';
import type { GitHubClient } from './github.ts';
import type { ProfileRepository } from './repository.ts';
import { matchRoute } from './router.ts';
import { createBlacklistService } from './security/blacklist.ts';
import {
  buildSecurityOverview,
  DemoSecurityMetricsProvider,
} from './security/metrics.ts';
import type { SecurityRuntime } from './security/runtime.ts';
import {
  ApiError,
  type HttpRequest,
  type HttpResponse,
  type Logger,
  type ProfilePatch,
} from './types.ts';
import { validateProfileUpdate, validateUsername } from './validation.ts';

export interface AppDependencies {
  repository: ProfileRepository;
  github: GitHubClient;
  corsOrigin?: string;
  logger?: Logger;
  /** 写操作共享密钥，请求需携带匹配的 X-Admin-Key 请求头。 */
  writeKey?: string;
  /** 强制写操作鉴权；未配置密钥时拒绝写入（部署环境开启）。 */
  writeAuthRequired?: boolean;
  /** 安全运行时（黑名单/指标）；未注入时使用内存黑名单与演示指标。 */
  security?: SecurityRuntime;
}

export interface App {
  handle(request: HttpRequest): Promise<HttpResponse>;
  readonly corsOrigin: string;
}

export interface SerializedResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const defaultLogger: Logger = {
  info: (message, meta) => console.info(message, meta ?? ''),
  error: (message, meta) => console.error(message, meta ?? ''),
};

function parseJsonBody(body: string | null): unknown {
  if (body === null || body.trim() === '') {
    throw new ApiError(400, 'INVALID_JSON', '请求体不能为空');
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new ApiError(400, 'INVALID_JSON', '请求体不是有效的 JSON');
  }
}

function requireUsername(raw: unknown): string {
  const result = validateUsername(raw);
  if (!result.ok) throw new ApiError(400, 'INVALID_USERNAME', result.message);
  return result.value;
}

function getHeader(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 创建纯依赖注入的应用；不直接依赖 AWS、pg 或真实 GitHub。 */
export function createApp(deps: AppDependencies): App {
  const { repository, github } = deps;
  const corsOrigin = deps.corsOrigin ?? '*';
  const logger = deps.logger ?? defaultLogger;
  const adminKey = deps.writeKey?.trim() || undefined;
  const writeAuthRequired = deps.writeAuthRequired === true || Boolean(adminKey);
  const security: SecurityRuntime = deps.security ?? {
    blacklist: createBlacklistService({ region: 'ap-southeast-2' }),
    metrics: new DemoSecurityMetricsProvider(),
  };

  function requireWriteAuth(request: HttpRequest): void {
    if (!writeAuthRequired) return;
    if (!adminKey) {
      throw new ApiError(500, 'INTERNAL_ERROR', '写入鉴权未配置，服务暂不可用');
    }
    const provided = getHeader(request.headers, 'x-admin-key')?.trim();
    if (!provided || !safeEqual(provided, adminKey)) {
      throw new ApiError(401, 'UNAUTHORIZED', '写入操作需要有效的管理密钥');
    }
  }

  async function route(request: HttpRequest): Promise<HttpResponse> {
    const match = matchRoute(request.method, request.path);
    if (!match) {
      throw new ApiError(404, 'NOT_FOUND', '接口不存在');
    }

    switch (match.name) {
      case 'options':
        return { statusCode: 204 };

      case 'githubUser': {
        const username = requireUsername(match.username);
        const profile = await github.fetchUser(username);
        return { statusCode: 200, body: { profile } };
      }

      case 'addProfile': {
        requireWriteAuth(request);
        const payload = parseJsonBody(request.body);
        const rawUsername =
          payload !== null && typeof payload === 'object' && !Array.isArray(payload)
            ? (payload as Record<string, unknown>).username
            : undefined;
        const username = requireUsername(rawUsername);
        const githubProfile = await github.fetchUser(username);
        const result = await repository.upsertFromGithub(githubProfile);
        return { statusCode: result.created ? 201 : 200, body: { profile: result.profile } };
      }

      case 'listProfiles': {
        const items = await repository.list();
        return { statusCode: 200, body: { items } };
      }

      case 'getProfile': {
        const username = requireUsername(match.username);
        const profile = await repository.findByUsername(username);
        if (!profile) throw new ApiError(404, 'PROFILE_NOT_FOUND', '人员信息不存在');
        return { statusCode: 200, body: { profile } };
      }

      case 'updateProfile': {
        requireWriteAuth(request);
        const username = requireUsername(match.username);
        const payload = parseJsonBody(request.body);
        const parsed = validateProfileUpdate(payload);
        if (!parsed.ok) throw new ApiError(400, 'VALIDATION_ERROR', parsed.message);
        const profile = await repository.updateLocal(username, parsed.value as ProfilePatch);
        if (!profile) throw new ApiError(404, 'PROFILE_NOT_FOUND', '人员信息不存在');
        return { statusCode: 200, body: { profile } };
      }

      case 'deleteProfile': {
        requireWriteAuth(request);
        const username = requireUsername(match.username);
        const deleted = await repository.deleteByUsername(username);
        if (!deleted) throw new ApiError(404, 'PROFILE_NOT_FOUND', '人员信息不存在');
        return { statusCode: 204 };
      }

      case 'listBlacklist': {
        const result = await security.blacklist.list();
        return { statusCode: 200, body: result };
      }

      case 'updateBlacklist': {
        requireWriteAuth(request);
        const payload = parseJsonBody(request.body);
        const result = await security.blacklist.update(payload);
        return { statusCode: 202, body: result };
      }

      case 'getSecurityOverview': {
        const [metrics, blacklist] = await Promise.all([
          security.metrics.getMetrics(),
          security.blacklist.list(),
        ]);
        return { statusCode: 200, body: { overview: buildSecurityOverview(metrics, blacklist) } };
      }
    }
  }

  return {
    corsOrigin,
    async handle(request: HttpRequest): Promise<HttpResponse> {
      try {
        return await route(request);
      } catch (error) {
        if (error instanceof ApiError) {
          return {
            statusCode: error.statusCode,
            body: { error: error.code, message: error.message },
          };
        }
        logger.error('未处理的服务端异常', {
          method: request.method,
          path: request.path,
          message: error instanceof Error ? error.message : String(error),
        });
        return {
          statusCode: 500,
          body: { error: 'INTERNAL_ERROR', message: '服务器内部错误' },
        };
      }
    },
  };
}

/** 附加 CORS 头并序列化 JSON 响应；204 不输出响应体与 Content-Type。 */
export function buildHttpResponse(result: HttpResponse, corsOrigin: string): SerializedResponse {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Headers': 'Content-Type,X-Admin-Key',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Cache-Control': 'no-store',
  };
  if (result.statusCode === 204 || result.body === undefined) {
    return { statusCode: result.statusCode, headers, body: '' };
  }
  headers['Content-Type'] = 'application/json; charset=utf-8';
  return { statusCode: result.statusCode, headers, body: JSON.stringify(result.body) };
}
