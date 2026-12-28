import type { GitHubProfile, Profile, ProfilePatch } from './types.ts';
import { ApiError } from './types.ts';
import type { ProfileRepository, UpsertResult } from './repository.ts';

export interface HttpProfileRepositoryOptions {
  /** Go 内部数据服务基地址，例如 http://internal-alb-xxx.ap-southeast-2.elb.amazonaws.com。 */
  baseUrl: string;
  /** 测试可注入的 fetch 实现。 */
  fetchImpl?: typeof fetch;
  /** 单次请求超时（毫秒），默认 5000。 */
  timeoutMs?: number;
}

interface RawResponse {
  status: number;
  body: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 通过 HTTP 调用 Go 人员数据服务，完成 Lambda 侧的全部数据读写。 */
export class HttpProfileRepository implements ProfileRepository {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: HttpProfileRepositoryOptions) {
    const baseUrl = options.baseUrl.trim().replace(/\/+$/, '');
    if (!baseUrl) throw new Error('HttpProfileRepository 需要非空的 baseUrl');
    this.baseUrl = baseUrl;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  private async request(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<RawResponse> {
    const method = init.method ?? 'GET';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: controller.signal,
      });
    } catch {
      throw new ApiError(500, 'INTERNAL_ERROR', '数据服务暂不可用');
    } finally {
      clearTimeout(timer);
    }

    let body: unknown = undefined;
    try {
      const text = await response.text();
      body = text ? JSON.parse(text) : undefined;
    } catch {
      throw new ApiError(500, 'INTERNAL_ERROR', '数据服务返回了无效响应');
    }
    return { status: response.status, body };
  }

  private unexpected(response: RawResponse): never {
    const message =
      isRecord(response.body) && typeof response.body.message === 'string'
        ? response.body.message
        : '数据服务返回异常';
    throw new ApiError(500, 'INTERNAL_ERROR', message);
  }

  async list(): Promise<Profile[]> {
    const response = await this.request('/profiles');
    if (response.status !== 200 || !isRecord(response.body) || !Array.isArray(response.body.items)) {
      this.unexpected(response);
    }
    return response.body.items as Profile[];
  }

  async findByUsername(username: string): Promise<Profile | null> {
    const response = await this.request(`/profiles/${encodeURIComponent(username)}`);
    if (response.status === 404) return null;
    if (response.status !== 200 || !isRecord(response.body) || !isRecord(response.body.profile)) {
      this.unexpected(response);
    }
    return response.body.profile as unknown as Profile;
  }

  async upsertFromGithub(input: GitHubProfile): Promise<UpsertResult> {
    const response = await this.request('/profiles', { method: 'POST', body: input });
    if (
      (response.status !== 201 && response.status !== 200) ||
      !isRecord(response.body) ||
      !isRecord(response.body.profile)
    ) {
      this.unexpected(response);
    }
    return {
      profile: response.body.profile as unknown as Profile,
      created: response.status === 201,
    };
  }

  async updateLocal(username: string, patch: ProfilePatch): Promise<Profile | null> {
    const response = await this.request(`/profiles/${encodeURIComponent(username)}`, {
      method: 'PUT',
      body: patch,
    });
    if (response.status === 404) return null;
    if (response.status !== 200 || !isRecord(response.body) || !isRecord(response.body.profile)) {
      this.unexpected(response);
    }
    return response.body.profile as unknown as Profile;
  }

  async deleteByUsername(username: string): Promise<boolean> {
    const response = await this.request(`/profiles/${encodeURIComponent(username)}`, {
      method: 'DELETE',
    });
    if (response.status === 204) return true;
    if (response.status === 404) return false;
    return this.unexpected(response);
  }
}
