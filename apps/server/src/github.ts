import { ApiError, type GitHubProfile } from './types.ts';

export interface GitHubClient {
  fetchUser(username: string): Promise<GitHubProfile>;
}

export interface GitHubClientOptions {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
  /** 注入 fetch 以便测试；默认使用全局 fetch。 */
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 8000;
const USER_AGENT = 'yd-github-profiles-api';

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 把 GitHub API 用户对象映射为契约字段，缺少关键字段视为上游异常。 */
export function mapGithubUser(raw: unknown): GitHubProfile {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiError(502, 'GITHUB_API_ERROR', 'GitHub 返回了无法识别的数据');
  }
  const data = raw as Record<string, unknown>;
  const login = data.login;
  const id = data.id;
  const avatarUrl = data.avatar_url;
  const htmlUrl = data.html_url;
  const createdAt = data.created_at;
  if (
    typeof login !== 'string' ||
    typeof id !== 'number' ||
    typeof avatarUrl !== 'string' ||
    typeof htmlUrl !== 'string' ||
    typeof createdAt !== 'string'
  ) {
    throw new ApiError(502, 'GITHUB_API_ERROR', 'GitHub 返回的用户数据缺少必要字段');
  }
  return {
    username: login,
    githubId: id,
    avatarUrl,
    htmlUrl,
    name: stringOrNull(data.name),
    company: stringOrNull(data.company),
    blog: stringOrNull(data.blog),
    location: stringOrNull(data.location),
    email: stringOrNull(data.email),
    bio: stringOrNull(data.bio),
    twitterUsername: stringOrNull(data.twitter_username),
    publicRepos: typeof data.public_repos === 'number' ? data.public_repos : 0,
    followers: typeof data.followers === 'number' ? data.followers : 0,
    following: typeof data.following === 'number' ? data.following : 0,
    githubCreatedAt: createdAt,
  };
}

async function isRateLimited(response: Response): Promise<boolean> {
  if (response.status === 429) return true;
  if (response.status !== 403) return false;
  if (response.headers.get('x-ratelimit-remaining') === '0') return true;
  try {
    const text = await response.text();
    return /rate limit/i.test(text);
  } catch {
    return false;
  }
}

/**
 * 创建 GitHub 客户端：8 秒超时，按契约映射错误码。
 * 注意：403 速率限制判断会读取响应体文本，因此仅对 403 生效。
 */
export function createGitHubClient(options: GitHubClientOptions): GitHubClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async fetchUser(username: string): Promise<GitHubProfile> {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': USER_AGENT,
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (options.token) headers.Authorization = `Bearer ${options.token}`;

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/users/${encodeURIComponent(username)}`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'TimeoutError';
        throw new ApiError(
          502,
          'GITHUB_API_ERROR',
          isTimeout ? 'GitHub 接口请求超时' : '无法连接 GitHub 接口',
        );
      }

      if (response.status === 404) {
        throw new ApiError(404, 'GITHUB_USER_NOT_FOUND', `GitHub 用户 ${username} 不存在`);
      }
      if (await isRateLimited(response)) {
        throw new ApiError(429, 'GITHUB_RATE_LIMITED', 'GitHub 接口请求过于频繁，请稍后重试');
      }
      if (!response.ok) {
        throw new ApiError(502, 'GITHUB_API_ERROR', `GitHub 接口返回异常状态 ${response.status}`);
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new ApiError(502, 'GITHUB_API_ERROR', 'GitHub 接口返回了无效的 JSON');
      }
      return mapGithubUser(payload);
    },
  };
}
