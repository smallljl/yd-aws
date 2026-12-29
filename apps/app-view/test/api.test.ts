import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  API_BASE_URL,
  ApiRequestError,
  addProfile,
  deleteProfile,
  getSecurityOverview,
  listBlacklist,
  listProfiles,
  searchGithubUser,
  setAdminKey,
  updateBlacklist,
  updateProfile,
} from '@/lib/api';
import type { GitHubProfile, Profile, SecurityOverview } from '@/lib/types';

const githubProfile: GitHubProfile = {
  username: 'Octocat',
  githubId: 583231,
  avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
  htmlUrl: 'https://github.com/octocat',
  name: 'The Octocat',
  company: '@github',
  blog: 'https://github.blog',
  location: 'San Francisco',
  email: null,
  bio: null,
  twitterUsername: null,
  publicRepos: 8,
  followers: 15000,
  following: 9,
  githubCreatedAt: '2011-01-25T18:44:36Z',
};

const profile: Profile = {
  ...githubProfile,
  note: '重点',
  tags: ['核心'],
  addedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetch(response: Response | Promise<Response>) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  setAdminKey('');
  vi.unstubAllGlobals();
});

describe('API 客户端', () => {
  it('searchGithubUser 发送 GET 请求并解码用户名', async () => {
    const fetchMock = mockFetch(jsonResponse({ profile: githubProfile }));

    const result = await searchGithubUser('octocat');

    expect(result).toEqual(githubProfile);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/github/users/octocat`);
    expect(init).toEqual({ method: 'GET', headers: undefined, body: undefined });
  });

  it('addProfile 根据 201/200 区分新增与更新', async () => {
    const createdFetch = mockFetch(jsonResponse({ profile }, 201));
    const created = await addProfile('octocat');
    expect(created).toEqual({ profile, created: true });
    const [url, init] = createdFetch.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/profiles`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ username: 'octocat' });

    mockFetch(jsonResponse({ profile }, 200));
    const updated = await addProfile('octocat');
    expect(updated.created).toBe(false);
  });

  it('listProfiles 返回 items，异常结构回退为空数组', async () => {
    mockFetch(jsonResponse({ items: [profile] }));
    expect(await listProfiles()).toEqual([profile]);

    mockFetch(jsonResponse({ items: 'oops' }));
    expect(await listProfiles()).toEqual([]);
  });

  it('updateProfile 发送 PUT 请求并返回更新后的 profile', async () => {
    const fetchMock = mockFetch(
      jsonResponse({ profile: { ...profile, note: '新备注', tags: ['前端'] } }),
    );

    const result = await updateProfile('octocat', { note: '新备注', tags: ['前端'] });

    expect(result.note).toBe('新备注');
    expect(result.tags).toEqual(['前端']);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/profiles/octocat`);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ note: '新备注', tags: ['前端'] });
  });

  it('deleteProfile 处理 204 无响应体', async () => {
    const fetchMock = mockFetch(new Response(null, { status: 204 }));

    await expect(deleteProfile('octocat')).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/profiles/octocat`);
    expect(init.method).toBe('DELETE');
  });

  it('设置管理密钥后仅写请求携带 X-Admin-Key，读请求不携带', async () => {
    setAdminKey('k1');
    const writeFetch = mockFetch(jsonResponse({ profile }, 201));
    await addProfile('octocat');
    expect(writeFetch.mock.calls[0]![1].headers).toEqual({
      'Content-Type': 'application/json',
      'X-Admin-Key': 'k1',
    });

    const readFetch = mockFetch(jsonResponse({ items: [profile] }));
    await listProfiles();
    expect(readFetch.mock.calls[0]![1].headers).toBeUndefined();
  });

  it('优先使用后端返回的错误信息并保留错误码', async () => {
    mockFetch(
      jsonResponse({ error: 'GITHUB_USER_NOT_FOUND', message: 'GitHub 用户 nobody 不存在' }, 404),
    );

    await expect(searchGithubUser('nobody')).rejects.toMatchObject({
      name: 'ApiRequestError',
      status: 404,
      code: 'GITHUB_USER_NOT_FOUND',
      message: 'GitHub 用户 nobody 不存在',
    });
  });

  it('后端未提供 message 时按错误码回退中文提示', async () => {
    mockFetch(jsonResponse({ error: 'GITHUB_RATE_LIMITED' }, 429));

    await expect(searchGithubUser('octocat')).rejects.toMatchObject({
      status: 429,
      code: 'GITHUB_RATE_LIMITED',
      message: 'GitHub 接口请求过于频繁，请稍后重试',
    });
  });

  it('非 JSON 错误响应使用状态码回退提示', async () => {
    mockFetch(new Response('<html>Bad Gateway</html>', { status: 502 }));

    await expect(listProfiles()).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_ERROR',
      message: '请求失败（状态码 502）',
    });
  });

  it('网络异常转换为可读错误', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    const error = await listProfiles().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: '无法连接服务器，请检查网络或 API 地址',
    });
  });

  it('getSecurityOverview 返回概览数据且读请求不携带管理密钥', async () => {
    const overview: SecurityOverview = {
      generatedAt: '2026-03-01T00:00:00.000Z',
      windowHours: 24,
      source: 'demo',
      waf: {
        webAclName: 'acl',
        allowedRequests: 100,
        blockedRequests: 25,
        blockRate: 0.2,
        topBlockedRules: [{ ruleName: 'BusinessBlacklist', blockedRequests: 25 }],
      },
      lambda: { functionName: 'fn', invocations: 10, errors: 1, errorRate: 0.1 },
      canary: { name: 'canary', successPercent: 99, status: 'healthy' },
      blacklist: { source: 'memory', count: 0 },
    };
    setAdminKey('k1');
    const fetchMock = mockFetch(jsonResponse({ overview }));

    await expect(getSecurityOverview()).resolves.toEqual(overview);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/security/overview`);
    expect(init).toEqual({ method: 'GET', headers: undefined, body: undefined });
  });

  it('listBlacklist 规范化来源与条目并容忍异常结构', async () => {
    mockFetch(jsonResponse({ source: 'waf', items: [{ ip: '203.0.113.1/32' }] }));
    await expect(listBlacklist()).resolves.toEqual({
      source: 'waf',
      items: [{ ip: '203.0.113.1/32' }],
    });

    mockFetch(jsonResponse({ source: 'other', items: 'oops' }));
    await expect(listBlacklist()).resolves.toEqual({ source: 'memory', items: [] });
  });

  it('updateBlacklist 携带 X-Admin-Key 并提交去除空白的原因', async () => {
    setAdminKey('secret-key');
    const result = {
      accepted: true,
      mode: 'eventbridge',
      entry: {
        ip: '203.0.113.9/32',
        action: 'block',
        reason: '暴力探测',
        requestedAt: '2026-03-01T00:00:00.000Z',
      },
    };
    const fetchMock = mockFetch(jsonResponse(result, 202));

    await expect(updateBlacklist('203.0.113.9', 'block', '  暴力探测  ')).resolves.toEqual(
      result,
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE_URL}/security/blacklist`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Admin-Key': 'secret-key',
    });
    expect(JSON.parse(init.body)).toEqual({
      ip: '203.0.113.9',
      action: 'block',
      reason: '暴力探测',
    });

    const unblockFetch = mockFetch(jsonResponse({ ...result, entry: { ...result.entry, action: 'unblock' } }, 202));
    await updateBlacklist('203.0.113.9/32', 'unblock', '   ');
    expect(JSON.parse(unblockFetch.mock.calls[0]![1].body)).toEqual({
      ip: '203.0.113.9/32',
      action: 'unblock',
    });
  });
});
