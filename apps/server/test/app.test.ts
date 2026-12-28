import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildHttpResponse, createApp, type App } from '../src/app.ts';
import type { GitHubClient } from '../src/github.ts';
import { InMemoryProfileRepository } from '../src/repository.ts';
import { ApiError, type GitHubProfile, type Logger } from '../src/types.ts';

const octocat: GitHubProfile = {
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

function fakeGitHub(handler?: (username: string) => Promise<GitHubProfile>): GitHubClient {
  return {
    async fetchUser(username: string) {
      if (handler) return handler(username);
      return { ...octocat, username };
    },
  };
}

function createTestApp(
  options: {
    github?: GitHubClient;
    now?: () => string;
    logger?: Logger;
    writeKey?: string;
    writeAuthRequired?: boolean;
  } = {},
) {
  let tick = 0;
  const repository = new InMemoryProfileRepository({
    now:
      options.now ??
      (() => {
        tick += 1;
        return `2026-01-01T00:00:${String(tick).padStart(2, '0')}.000Z`;
      }),
  });
  const app = createApp({
    repository,
    github: options.github ?? fakeGitHub(),
    corsOrigin: 'https://app.example.test',
    logger: options.logger,
    writeKey: options.writeKey,
    writeAuthRequired: options.writeAuthRequired,
  });
  return { app, repository };
}

async function jsonBody(response: { body?: unknown }): Promise<Record<string, unknown>> {
  return response.body as Record<string, unknown>;
}

describe('createApp 路由与业务', () => {
  test('GET /github/users/{username} 返回 GitHub 信息且不落库', async () => {
    const { app, repository } = createTestApp();
    const response = await app.handle({
      method: 'GET',
      path: '/github/users/octocat',
      body: null,
    });
    assert.equal(response.statusCode, 200);
    const body = await jsonBody(response);
    assert.equal((body.profile as GitHubProfile).username, 'octocat');
    assert.equal((await repository.list()).length, 0);
  });

  test('非法用户名与 GitHub 错误正确映射', async () => {
    const { app } = createTestApp({
      github: fakeGitHub(async (username) => {
        if (username === 'ghost') throw new ApiError(404, 'GITHUB_USER_NOT_FOUND', '不存在');
        if (username === 'limited') throw new ApiError(429, 'GITHUB_RATE_LIMITED', '限流');
        return { ...octocat, username };
      }),
    });

    const invalid = await app.handle({ method: 'GET', path: '/github/users/bad--name', body: null });
    assert.equal(invalid.statusCode, 400);
    assert.equal((invalid.body as { error: string }).error, 'INVALID_USERNAME');

    const missing = await app.handle({ method: 'GET', path: '/github/users/ghost', body: null });
    assert.equal(missing.statusCode, 404);
    assert.equal((missing.body as { error: string }).error, 'GITHUB_USER_NOT_FOUND');

    const limited = await app.handle({ method: 'GET', path: '/github/users/limited', body: null });
    assert.equal(limited.statusCode, 429);
    assert.equal((limited.body as { error: string }).error, 'GITHUB_RATE_LIMITED');

    const encoded = await app.handle({ method: 'GET', path: '/github/users/%E0%A4%A', body: null });
    assert.equal(encoded.statusCode, 400);
    assert.equal((encoded.body as { error: string }).error, 'VALIDATION_ERROR');
  });

  test('POST /profiles 新增返回 201，重复添加返回 200 且保留备注与标签', async () => {
    const { app } = createTestApp();
    const first = await app.handle({
      method: 'POST',
      path: '/profiles',
      body: JSON.stringify({ username: 'octocat' }),
    });
    assert.equal(first.statusCode, 201);
    const firstProfile = (first.body as { profile: { note: string; tags: string[] } }).profile;
    assert.equal(firstProfile.note, '');
    assert.deepEqual(firstProfile.tags, []);

    const updated = await app.handle({
      method: 'PUT',
      path: '/profiles/octocat',
      body: JSON.stringify({ note: '重点', tags: ['核心'] }),
    });
    assert.equal(updated.statusCode, 200);

    const second = await app.handle({
      method: 'POST',
      path: '/profiles',
      body: JSON.stringify({ username: 'octocat' }),
    });
    assert.equal(second.statusCode, 200);
    const secondProfile = (
      second.body as { profile: { note: string; tags: string[]; followers: number } }
    ).profile;
    assert.equal(secondProfile.note, '重点');
    assert.deepEqual(secondProfile.tags, ['核心']);
  });

  test('POST /profiles 校验请求体', async () => {
    let calls = 0;
    const { app } = createTestApp({
      github: fakeGitHub(async (username) => {
        calls += 1;
        return { ...octocat, username };
      }),
    });

    const empty = await app.handle({ method: 'POST', path: '/profiles', body: null });
    assert.equal(empty.statusCode, 400);
    assert.equal((empty.body as { error: string }).error, 'INVALID_JSON');

    const broken = await app.handle({ method: 'POST', path: '/profiles', body: '{bad' });
    assert.equal(broken.statusCode, 400);
    assert.equal((broken.body as { error: string }).error, 'INVALID_JSON');

    const arrayBody = await app.handle({ method: 'POST', path: '/profiles', body: '[]' });
    assert.equal(arrayBody.statusCode, 400);
    assert.equal((arrayBody.body as { error: string }).error, 'INVALID_USERNAME');

    const badUsername = await app.handle({
      method: 'POST',
      path: '/profiles',
      body: JSON.stringify({ username: '-bad' }),
    });
    assert.equal(badUsername.statusCode, 400);
    assert.equal((badUsername.body as { error: string }).error, 'INVALID_USERNAME');
    assert.equal(calls, 0);
  });

  test('GET /profiles 列表、详情与大小写不敏感', async () => {
    const { app } = createTestApp();
    await app.handle({ method: 'POST', path: '/profiles', body: JSON.stringify({ username: 'octocat' }) });
    await app.handle({ method: 'POST', path: '/profiles', body: JSON.stringify({ username: 'hubot' }) });

    const list = await app.handle({ method: 'GET', path: '/profiles', body: null });
    assert.equal(list.statusCode, 200);
    const items = (list.body as { items: Array<{ username: string }> }).items;
    assert.equal(items.length, 2);

    const detail = await app.handle({ method: 'GET', path: '/profiles/OCTOCAT', body: null });
    assert.equal(detail.statusCode, 200);
    assert.equal((detail.body as { profile: { username: string } }).profile.username, 'octocat');

    const missing = await app.handle({ method: 'GET', path: '/profiles/nobody', body: null });
    assert.equal(missing.statusCode, 404);
    assert.equal((missing.body as { error: string }).error, 'PROFILE_NOT_FOUND');

    const invalid = await app.handle({ method: 'GET', path: '/profiles/bad_name', body: null });
    assert.equal(invalid.statusCode, 400);
    assert.equal((invalid.body as { error: string }).error, 'INVALID_USERNAME');
  });

  test('PUT /profiles/{username} 修改本地字段并校验', async () => {
    const { app } = createTestApp();
    await app.handle({ method: 'POST', path: '/profiles', body: JSON.stringify({ username: 'octocat' }) });

    const updated = await app.handle({
      method: 'PUT',
      path: '/profiles/octocat',
      body: JSON.stringify({ note: '  候选人  ', tags: [' 前端 ', '前端', '开源'] }),
    });
    assert.equal(updated.statusCode, 200);
    const profile = (updated.body as { profile: { note: string; tags: string[] } }).profile;
    assert.equal(profile.note, '候选人');
    assert.deepEqual(profile.tags, ['前端', '开源']);

    const invalid = await app.handle({
      method: 'PUT',
      path: '/profiles/octocat',
      body: JSON.stringify({ note: 123 }),
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal((invalid.body as { error: string }).error, 'VALIDATION_ERROR');

    const emptyPatch = await app.handle({ method: 'PUT', path: '/profiles/octocat', body: '{}' });
    assert.equal(emptyPatch.statusCode, 400);
    assert.equal((emptyPatch.body as { error: string }).error, 'VALIDATION_ERROR');

    const broken = await app.handle({ method: 'PUT', path: '/profiles/octocat', body: '{' });
    assert.equal(broken.statusCode, 400);
    assert.equal((broken.body as { error: string }).error, 'INVALID_JSON');

    const missing = await app.handle({
      method: 'PUT',
      path: '/profiles/ghost',
      body: JSON.stringify({ note: 'x' }),
    });
    assert.equal(missing.statusCode, 404);
    assert.equal((missing.body as { error: string }).error, 'PROFILE_NOT_FOUND');
  });

  test('DELETE /profiles/{username} 返回 204 或 404', async () => {
    const { app } = createTestApp();
    await app.handle({ method: 'POST', path: '/profiles', body: JSON.stringify({ username: 'octocat' }) });

    const deleted = await app.handle({ method: 'DELETE', path: '/profiles/OCTOCAT', body: null });
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.body, undefined);

    const again = await app.handle({ method: 'DELETE', path: '/profiles/octocat', body: null });
    assert.equal(again.statusCode, 404);
    assert.equal((again.body as { error: string }).error, 'PROFILE_NOT_FOUND');
  });

  test('OPTIONS 返回 204，未知路由返回 404，不支持的方法返回 404', async () => {
    const { app } = createTestApp();
    const options = await app.handle({ method: 'OPTIONS', path: '/anything', body: null });
    assert.equal(options.statusCode, 204);

    const unknown = await app.handle({ method: 'GET', path: '/unknown', body: null });
    assert.equal(unknown.statusCode, 404);
    assert.equal((unknown.body as { error: string }).error, 'NOT_FOUND');

    const wrongMethod = await app.handle({ method: 'PATCH', path: '/profiles', body: null });
    assert.equal(wrongMethod.statusCode, 404);
    assert.equal((wrongMethod.body as { error: string }).error, 'NOT_FOUND');

    const wrongGithub = await app.handle({ method: 'POST', path: '/github/users/octocat', body: null });
    assert.equal(wrongGithub.statusCode, 404);
  });

  test('配置 ADMIN_API_KEY 后写接口需要匹配的 X-Admin-Key，GET 仍公开', async () => {
    const { app } = createTestApp({ writeKey: 'k1', writeAuthRequired: true });
    const payload = JSON.stringify({ username: 'octocat' });

    const missing = await app.handle({ method: 'POST', path: '/profiles', body: payload });
    assert.equal(missing.statusCode, 401);
    assert.equal((missing.body as { error: string }).error, 'UNAUTHORIZED');

    const wrong = await app.handle({
      method: 'POST',
      path: '/profiles',
      body: payload,
      headers: { 'x-admin-key': 'k2' },
    });
    assert.equal(wrong.statusCode, 401);

    const created = await app.handle({
      method: 'POST',
      path: '/profiles',
      body: payload,
      headers: { 'X-Admin-Key': 'k1' },
    });
    assert.equal(created.statusCode, 201);

    const read = await app.handle({ method: 'GET', path: '/profiles', body: null });
    assert.equal(read.statusCode, 200);

    const deleteBlocked = await app.handle({
      method: 'DELETE',
      path: '/profiles/octocat',
      body: null,
    });
    assert.equal(deleteBlocked.statusCode, 401);

    const deleted = await app.handle({
      method: 'DELETE',
      path: '/profiles/octocat',
      body: null,
      headers: { 'x-admin-key': 'k1' },
    });
    assert.equal(deleted.statusCode, 204);
  });

  test('部署环境要求鉴权但未配置 ADMIN_API_KEY 时拒绝写请求', async () => {
    const { app } = createTestApp({ writeAuthRequired: true });
    const blocked = await app.handle({
      method: 'POST',
      path: '/profiles',
      body: JSON.stringify({ username: 'octocat' }),
    });
    assert.equal(blocked.statusCode, 500);
    assert.equal((blocked.body as { error: string }).error, 'INTERNAL_ERROR');

    const list = await app.handle({ method: 'GET', path: '/profiles', body: null });
    assert.equal(list.statusCode, 200);
  });

  test('未预期异常返回 500 并记录日志且不泄露细节', async () => {
    const errors: string[] = [];
    const logger: Logger = {
      info: () => {},
      error: (message) => errors.push(message),
    };
    const app: App = createApp({
      repository: {
        async list() {
          throw new Error('connection refused: secret-host');
        },
        async findByUsername() {
          return null;
        },
        async upsertFromGithub() {
          throw new Error('unused');
        },
        async updateLocal() {
          return null;
        },
        async deleteByUsername() {
          return false;
        },
      },
      github: fakeGitHub(),
      logger,
    });

    const response = await app.handle({ method: 'GET', path: '/profiles', body: null });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.body, { error: 'INTERNAL_ERROR', message: '服务器内部错误' });
    assert.deepEqual(errors, ['未处理的服务端异常']);
  });
});

describe('buildHttpResponse', () => {
  test('附加 CORS 头并序列化 JSON', () => {
    const response = buildHttpResponse(
      { statusCode: 200, body: { ok: true } },
      'https://app.example.test',
    );
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['Access-Control-Allow-Origin'], 'https://app.example.test');
    assert.equal(response.headers['Access-Control-Allow-Headers'], 'Content-Type,X-Admin-Key');
    assert.equal(
      response.headers['Access-Control-Allow-Methods'],
      'GET,POST,PUT,DELETE,OPTIONS',
    );
    assert.equal(response.headers['Content-Type'], 'application/json; charset=utf-8');
    assert.deepEqual(JSON.parse(response.body), { ok: true });
  });

  test('204 响应不带 Content-Type 和响应体', () => {
    const response = buildHttpResponse({ statusCode: 204 }, '*');
    assert.equal(response.statusCode, 204);
    assert.equal(response.body, '');
    assert.equal(response.headers['Content-Type'], undefined);
    assert.equal(response.headers['Access-Control-Allow-Origin'], '*');
    assert.equal(Object.keys(response.headers).length, 4);
  });
});
