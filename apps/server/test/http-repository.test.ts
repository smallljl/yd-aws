import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { HttpProfileRepository } from '../src/http-repository.ts';
import { ApiError, type GitHubProfile, type Profile } from '../src/types.ts';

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

const storedProfile: Profile = {
  ...githubProfile,
  note: '重点',
  tags: ['核心'],
  addedAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createFetch(responses: Response[], calls: Call[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const response = responses.shift();
    if (!response) throw new Error('测试未提供响应');
    return response;
  }) as typeof fetch;
}

describe('HttpProfileRepository', () => {
  test('list/find/upsert/update/delete 映射为 Go 服务请求', async () => {
    const calls: Call[] = [];
    const repository = new HttpProfileRepository({
      baseUrl: 'http://go.internal:8080/',
      fetchImpl: createFetch(
        [
          jsonResponse(200, { items: [storedProfile] }),
          jsonResponse(200, { profile: storedProfile }),
          jsonResponse(201, { profile: storedProfile }),
          jsonResponse(200, { profile: { ...storedProfile, note: '更新' } }),
          new Response(null, { status: 204 }),
        ],
        calls,
      ),
    });

    assert.deepEqual(await repository.list(), [storedProfile]);
    assert.deepEqual(await repository.findByUsername('octocat'), storedProfile);
    const created = await repository.upsertFromGithub(githubProfile);
    assert.equal(created.created, true);
    assert.equal(created.profile.username, 'Octocat');
    const updated = await repository.updateLocal('octocat', { note: '更新', tags: ['核心'] });
    assert.equal(updated?.note, '更新');
    assert.equal(await repository.deleteByUsername('octocat'), true);

    assert.deepEqual(calls, [
      { url: 'http://go.internal:8080/profiles', method: 'GET', body: undefined },
      { url: 'http://go.internal:8080/profiles/octocat', method: 'GET', body: undefined },
      { url: 'http://go.internal:8080/profiles', method: 'POST', body: githubProfile },
      {
        url: 'http://go.internal:8080/profiles/octocat',
        method: 'PUT',
        body: { note: '更新', tags: ['核心'] },
      },
      { url: 'http://go.internal:8080/profiles/octocat', method: 'DELETE', body: undefined },
    ]);
  });

  test('200 upsert 视为更新，404 映射为 null/false', async () => {
    const calls: Call[] = [];
    const repository = new HttpProfileRepository({
      baseUrl: 'http://go.internal:8080',
      fetchImpl: createFetch(
        [
          jsonResponse(200, { profile: storedProfile }),
          jsonResponse(404, { error: 'PROFILE_NOT_FOUND', message: '不存在' }),
          jsonResponse(404, { error: 'PROFILE_NOT_FOUND', message: '不存在' }),
          jsonResponse(404, { error: 'PROFILE_NOT_FOUND', message: '不存在' }),
        ],
        calls,
      ),
    });
    const result = await repository.upsertFromGithub(githubProfile);
    assert.equal(result.created, false);
    assert.equal(await repository.findByUsername('nobody'), null);
    assert.equal(await repository.updateLocal('nobody', { note: 'x' }), null);
    assert.equal(await repository.deleteByUsername('nobody'), false);
  });

  test('网络异常、5xx 与无效响应转换为 INTERNAL_ERROR', async () => {
    const network = new HttpProfileRepository({
      baseUrl: 'http://go.internal',
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    await assert.rejects(
      () => network.list(),
      (error: unknown) => error instanceof ApiError && error.code === 'INTERNAL_ERROR',
    );

    const failing = new HttpProfileRepository({
      baseUrl: 'http://go.internal',
      fetchImpl: (async () => jsonResponse(500, { error: 'INTERNAL_ERROR', message: '数据库异常' })) as typeof fetch,
    });
    await assert.rejects(
      () => failing.list(),
      (error: unknown) =>
        error instanceof ApiError && error.statusCode === 500 && error.message === '数据库异常',
    );

    const invalid = new HttpProfileRepository({
      baseUrl: 'http://go.internal',
      fetchImpl: (async () => new Response('not-json', { status: 200 })) as typeof fetch,
    });
    await assert.rejects(
      () => invalid.list(),
      (error: unknown) => error instanceof ApiError && error.message === '数据服务返回了无效响应',
    );

    const badShape = new HttpProfileRepository({
      baseUrl: 'http://go.internal',
      fetchImpl: (async () => jsonResponse(200, { items: 'oops' })) as typeof fetch,
    });
    await assert.rejects(
      () => badShape.list(),
      (error: unknown) => error instanceof ApiError && error.statusCode === 500,
    );
  });
});
