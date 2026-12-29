import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApp } from '../src/app.ts';
import type { GitHubClient } from '../src/github.ts';
import { InMemoryProfileRepository } from '../src/repository.ts';
import type { GitHubProfile } from '../src/types.ts';

const octocat: GitHubProfile = {
  username: 'octocat',
  githubId: 1,
  avatarUrl: 'https://avatars.githubusercontent.com/u/1',
  htmlUrl: 'https://github.com/octocat',
  name: null,
  company: null,
  blog: null,
  location: null,
  email: null,
  bio: null,
  twitterUsername: null,
  publicRepos: 1,
  followers: 1,
  following: 1,
  githubCreatedAt: '2020-01-01T00:00:00Z',
};

const github: GitHubClient = {
  async fetchUser(username: string) {
    return { ...octocat, username };
  },
};

function createTestApp(writeKey?: string) {
  return createApp({
    repository: new InMemoryProfileRepository(),
    github,
    writeKey,
    writeAuthRequired: Boolean(writeKey),
  });
}

describe('安全黑名单路由与 /api 前缀', () => {
  test('GET 公开读取、POST 需要 X-Admin-Key 并返回 202', async () => {
    const app = createTestApp('k1');
    const initial = await app.handle({ method: 'GET', path: '/security/blacklist', body: null });
    assert.equal(initial.statusCode, 200);
    assert.deepEqual(initial.body, { source: 'memory', items: [] });

    const payload = JSON.stringify({ ip: '203.0.113.9', action: 'block', reason: '暴力探测' });
    const unauthorized = await app.handle({
      method: 'POST',
      path: '/security/blacklist',
      body: payload,
    });
    assert.equal(unauthorized.statusCode, 401);
    assert.equal((unauthorized.body as { error: string }).error, 'UNAUTHORIZED');

    const created = await app.handle({
      method: 'POST',
      path: '/api/security/blacklist',
      body: payload,
      headers: { 'x-admin-key': 'k1' },
    });
    assert.equal(created.statusCode, 202);
    const body = created.body as { accepted: boolean; mode: string; entry: { ip: string } };
    assert.equal(body.accepted, true);
    assert.equal(body.mode, 'memory');
    assert.equal(body.entry.ip, '203.0.113.9/32');

    const list = await app.handle({ method: 'GET', path: '/api/security/blacklist', body: null });
    assert.deepEqual(list.body, {
      source: 'memory',
      items: [{ ip: '203.0.113.9/32', reason: '暴力探测' }],
    });

    const removed = await app.handle({
      method: 'POST',
      path: '/security/blacklist',
      body: JSON.stringify({ ip: '203.0.113.9/32', action: 'unblock' }),
      headers: { 'x-admin-key': 'k1' },
    });
    assert.equal(removed.statusCode, 202);
    const afterRemove = await app.handle({ method: 'GET', path: '/security/blacklist', body: null });
    assert.deepEqual(afterRemove.body, { source: 'memory', items: [] });
  });

  test('非法请求体与不支持的方法返回契约错误', async () => {
    const app = createTestApp('k1');
    const headers = { 'x-admin-key': 'k1' };

    const invalidJson = await app.handle({
      method: 'POST',
      path: '/security/blacklist',
      body: '{bad',
      headers,
    });
    assert.equal(invalidJson.statusCode, 400);
    assert.equal((invalidJson.body as { error: string }).error, 'INVALID_JSON');

    const invalidIp = await app.handle({
      method: 'POST',
      path: '/security/blacklist',
      body: JSON.stringify({ ip: '1.2.3.4/0', action: 'block' }),
      headers,
    });
    assert.equal(invalidIp.statusCode, 400);
    assert.equal((invalidIp.body as { error: string }).error, 'VALIDATION_ERROR');

    const wrongMethod = await app.handle({
      method: 'DELETE',
      path: '/security/blacklist',
      body: null,
    });
    assert.equal(wrongMethod.statusCode, 404);
  });
});
