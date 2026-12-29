import type {
  ApiErrorBody,
  BlacklistResponse,
  BlacklistUpdateResult,
  GitHubProfile,
  GitHubProfileResponse,
  Profile,
  ProfilePatch,
  ProfileResponse,
  ProfilesResponse,
  SecurityOverview,
  SecurityOverviewResponse,
} from './types';

const configuredBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();

/** 构建时注入的 API 基地址；生产默认同源 `/api`（CloudFront 转发 Lambda），本地开发连接 local-server（3000 端口）。 */
export const API_BASE_URL = (
  configuredBaseUrl || (process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:3000')
).replace(/\/+$/, '');

/** 写入密钥：仅在用户输入后保存于内存，通过 X-Admin-Key 请求头发送，不打包进构建产物。 */
let adminKey = '';

/** 设置写操作密钥；传入空字符串表示清除。 */
export function setAdminKey(key: string): void {
  adminKey = key.trim();
}

/** 统一的接口错误类型：保留 HTTP 状态码与后端错误码，message 面向用户展示。 */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = 'UNKNOWN_ERROR') {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
}

interface RequestResult<T> {
  data: T;
  status: number;
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).error === 'string'
  );
}

const ERROR_FALLBACKS: Record<string, string> = {
  UNAUTHORIZED: '写入操作需要正确的管理密钥',
  INVALID_USERNAME: 'GitHub 用户名格式不正确',
  GITHUB_USER_NOT_FOUND: '未找到该 GitHub 用户',
  PROFILE_NOT_FOUND: '该人员信息不存在或已被删除',
  GITHUB_RATE_LIMITED: 'GitHub 接口请求过于频繁，请稍后重试',
  GITHUB_API_ERROR: 'GitHub 接口暂时不可用，请稍后重试',
  VALIDATION_ERROR: '提交内容不符合要求',
  INVALID_JSON: '请求内容格式不正确',
  SECURITY_EVENT_FAILED: '安全事件发布失败，请稍后重试',
  WAF_UNAVAILABLE: 'WAF 黑名单暂不可用，请稍后重试',
  METRICS_UNAVAILABLE: '安全运营指标暂不可用，请稍后重试',
  INTERNAL_ERROR: '服务器内部错误，请稍后重试',
};

function toApiError(status: number, payload: unknown): ApiRequestError {
  const body = isApiErrorBody(payload) ? payload : null;
  const code = body?.error ?? 'HTTP_ERROR';
  const message =
    body?.message?.trim() ||
    ERROR_FALLBACKS[code] ||
    `请求失败（状态码 ${status}）`;
  return new ApiRequestError(message, status, code);
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<RequestResult<T>> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && adminKey) headers['X-Admin-Key'] = adminKey;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiRequestError('无法连接服务器，请检查网络或 API 地址', 0, 'NETWORK_ERROR');
  }

  if (response.status === 204) {
    return { data: undefined as T, status: 204 };
  }

  let payload: unknown = null;
  try {
    const text = await response.text();
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw toApiError(response.status, payload);
  }
  return { data: payload as T, status: response.status };
}

/** 实时查询 GitHub 用户信息，不写库。 */
export async function searchGithubUser(username: string): Promise<GitHubProfile> {
  const { data } = await request<GitHubProfileResponse>(
    `/github/users/${encodeURIComponent(username)}`,
  );
  return data.profile;
}

/** 查询 GitHub 并写入/更新数据库；created 表示是否为新增。 */
export async function addProfile(
  username: string,
): Promise<{ profile: Profile; created: boolean }> {
  const { data, status } = await request<ProfileResponse>('/profiles', {
    method: 'POST',
    body: { username },
  });
  return { profile: data.profile, created: status === 201 };
}

/** 获取已入库人员列表。 */
export async function listProfiles(): Promise<Profile[]> {
  const { data } = await request<ProfilesResponse>('/profiles');
  return Array.isArray(data?.items) ? data.items : [];
}

/** 修改本地备注与标签。 */
export async function updateProfile(username: string, patch: ProfilePatch): Promise<Profile> {
  const { data } = await request<ProfileResponse>(
    `/profiles/${encodeURIComponent(username)}`,
    { method: 'PUT', body: patch },
  );
  return data.profile;
}

/** 删除人员信息。 */
export async function deleteProfile(username: string): Promise<void> {
  await request<void>(`/profiles/${encodeURIComponent(username)}`, { method: 'DELETE' });
}

/** 获取安全运营概览（WAF、Lambda、Canary 与业务黑名单统计）。 */
export async function getSecurityOverview(): Promise<SecurityOverview> {
  const { data } = await request<SecurityOverviewResponse>('/security/overview');
  return data.overview;
}

/** 获取业务黑名单条目。 */
export async function listBlacklist(): Promise<BlacklistResponse> {
  const { data } = await request<Partial<BlacklistResponse>>('/security/blacklist');
  return {
    source: data?.source === 'waf' ? 'waf' : 'memory',
    items: Array.isArray(data?.items) ? data.items : [],
  };
}

/** 拉黑或移出业务黑名单 IP/CIDR（写请求自动携带 X-Admin-Key）。 */
export async function updateBlacklist(
  ip: string,
  action: 'block' | 'unblock',
  reason?: string,
): Promise<BlacklistUpdateResult> {
  const trimmedReason = reason?.trim();
  const { data } = await request<BlacklistUpdateResult>('/security/blacklist', {
    method: 'POST',
    body: {
      ip,
      action,
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    },
  });
  return data;
}
