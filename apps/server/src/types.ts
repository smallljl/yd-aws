/** 共享契约中的 GitHub 用户公开信息（见 specs/contracts/api.md）。 */
export interface GitHubProfile {
  username: string;
  githubId: number;
  avatarUrl: string;
  htmlUrl: string;
  name: string | null;
  company: string | null;
  blog: string | null;
  location: string | null;
  email: string | null;
  bio: string | null;
  twitterUsername: string | null;
  publicRepos: number;
  followers: number;
  following: number;
  githubCreatedAt: string;
}

/** 入库后的人员信息：GitHub 字段 + 系统本地字段。 */
export interface Profile extends GitHubProfile {
  note: string;
  tags: string[];
  addedAt: string;
  updatedAt: string;
}

/** 允许用户修改的本地字段。 */
export interface ProfilePatch {
  note?: string;
  tags?: string[];
}

/** 统一错误响应体。 */
export interface ApiErrorBody {
  error: string;
  message: string;
}

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'INVALID_USERNAME'
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'GITHUB_USER_NOT_FOUND'
  | 'PROFILE_NOT_FOUND'
  | 'NOT_FOUND'
  | 'GITHUB_RATE_LIMITED'
  | 'GITHUB_API_ERROR'
  | 'SECURITY_EVENT_FAILED'
  | 'WAF_UNAVAILABLE'
  | 'METRICS_UNAVAILABLE'
  | 'INTERNAL_ERROR';

/** 与 HTTP 无关的请求描述，方便本地服务与 Lambda 共用路由逻辑。 */
export interface HttpRequest {
  method: string;
  path: string;
  body: string | null;
  /** 请求头，键名大小写不敏感（由适配层归一化后传入）。 */
  headers?: Record<string, string>;
}

/** 路由层输出，handler 负责附加 CORS 头与序列化。 */
export interface HttpResponse {
  statusCode: number;
  body?: unknown;
}

/** 业务错误：createApp 捕获后转换为契约错误响应。 */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;

  constructor(statusCode: number, code: ErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** 通用日志接口，默认落到 console。 */
export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}
