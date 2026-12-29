import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import {
  handler,
  resetRuntimeForTests,
  type LambdaHttpEventV1,
  type LambdaHttpEventV2,
} from '../src/handler.ts';

const githubUser = {
  login: 'Octocat',
  id: 583231,
  avatar_url: 'https://avatars.githubusercontent.com/u/583231?v=4',
  html_url: 'https://github.com/octocat',
  name: 'The Octocat',
  company: '@github',
  blog: 'https://github.blog',
  location: 'San Francisco',
  email: null,
  bio: null,
  twitter_username: null,
  public_repos: 8,
  followers: 15000,
  following: 9,
  created_at: '2011-01-25T18:44:36Z',
};

let fakeGitHub: Server;
let baseUrl = '';
const originalEnv = { ...process.env };

function event(
  method: string,
  path: string,
  body?: string,
  base64 = false,
  headers?: Record<string, string>,
): LambdaHttpEventV2 {
  return {
    rawPath: path,
    requestContext: { http: { method, path } },
    body,
    isBase64Encoded: base64,
    headers,
  };
}

function eventV1(
  method: string,
  path: string,
  body?: string,
  headers?: Record<string, string>,
): LambdaHttpEventV1 {
  return { httpMethod: method, path, body, isBase64Encoded: false, headers };
}

describe('Lambda handler（API Gateway HTTP API v2 适配）', () => {
  before(async () => {
    fakeGitHub = createServer((req, res) => {
      if (req.url === '/users/octocat') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(githubUser));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Not Found' }));
    });
    await new Promise<void>((resolve) => fakeGitHub.listen(0, '127.0.0.1', resolve));
    const address = fakeGitHub.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      GITHUB_API_BASE_URL: baseUrl,
      CORS_ORIGIN: 'https://app.example.test',
      ALLOW_MEMORY_STORE: 'true',
    };
    delete process.env.DB_HOST;
    delete process.env.ADMIN_API_KEY;
    resetRuntimeForTests();
  });

  after(async () => {
    process.env = { ...originalEnv };
    await new Promise<void>((resolve) => fakeGitHub.close(() => resolve()));
  });

  test('空列表与 404 走完整链路', async () => {
    const empty = await handler(event('GET', '/profiles'));
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.headers['Access-Control-Allow-Origin'], 'https://app.example.test');
    assert.deepEqual(JSON.parse(empty.body), { items: [] });

    const missing = await handler(event('GET', '/profiles/nobody'));
    assert.equal(missing.statusCode, 404);
    assert.equal(JSON.parse(missing.body).error, 'PROFILE_NOT_FOUND');
  });

  test('POST 新增、PUT 修改、DELETE 删除与 base64 请求体', async () => {
    const payload = Buffer.from(JSON.stringify({ username: 'octocat' })).toString('base64');
    const created = await handler(event('POST', '/profiles', payload, true));
    assert.equal(created.statusCode, 201);
    const createdProfile = JSON.parse(created.body).profile;
    assert.equal(createdProfile.username, 'Octocat');
    assert.equal(createdProfile.followers, 15000);

    const updated = await handler(
      event('PUT', '/profiles/octocat', JSON.stringify({ note: '重点', tags: ['核心'] })),
    );
    assert.equal(updated.statusCode, 200);
    assert.equal(JSON.parse(updated.body).profile.note, '重点');

    const list = await handler(event('GET', '/profiles'));
    assert.equal(JSON.parse(list.body).items.length, 1);

    const removed = await handler(event('DELETE', '/profiles/OCTOCAT'));
    assert.equal(removed.statusCode, 204);
    assert.equal(removed.body, '');
  });

  test('未配置 DB_HOST 且未显式允许内存存储时返回带 CORS 的 500', async () => {
    delete process.env.ALLOW_MEMORY_STORE;
    resetRuntimeForTests();

    const list = await handler(event('GET', '/profiles'));
    assert.equal(list.statusCode, 500);
    assert.equal(list.headers['Access-Control-Allow-Origin'], 'https://app.example.test');
    assert.deepEqual(JSON.parse(list.body), {
      error: 'INTERNAL_ERROR',
      message: '数据库未配置，服务暂不可用',
    });

    const create = await handler(
      event('POST', '/profiles', JSON.stringify({ username: 'octocat' })),
    );
    assert.equal(create.statusCode, 500);
    assert.equal(JSON.parse(create.body).error, 'INTERNAL_ERROR');

    const options = await handler(event('OPTIONS', '/profiles'));
    assert.equal(options.statusCode, 204);
  });

  test('配置 ADMIN_API_KEY 后写请求必须携带 X-Admin-Key', async () => {
    process.env.ADMIN_API_KEY = 'k1';
    resetRuntimeForTests();
    const payload = JSON.stringify({ username: 'octocat' });

    const blocked = await handler(event('POST', '/profiles', payload));
    assert.equal(blocked.statusCode, 401);
    assert.equal(JSON.parse(blocked.body).error, 'UNAUTHORIZED');

    const allowed = await handler(
      event('POST', '/profiles', payload, false, { 'X-Admin-Key': 'k1' }),
    );
    assert.equal(allowed.statusCode, 201);

    const read = await handler(event('GET', '/profiles'));
    assert.equal(read.statusCode, 200);
    assert.equal(JSON.parse(read.body).items.length, 1);
  });

  test('GitHub 上游 404 与 OPTIONS 预检', async () => {
    const notFound = await handler(event('GET', '/github/users/unknown-user'));
    assert.equal(notFound.statusCode, 404);
    assert.equal(JSON.parse(notFound.body).error, 'GITHUB_USER_NOT_FOUND');

    const options = await handler(event('OPTIONS', '/profiles'));
    assert.equal(options.statusCode, 204);
    assert.equal(options.headers['Access-Control-Allow-Methods'], 'GET,POST,PUT,DELETE,OPTIONS');
  });

  test('兼容 API Gateway REST API（payload v1）事件与 /api 前缀', async () => {
    process.env.ADMIN_API_KEY = 'k1';
    resetRuntimeForTests();
    const payload = JSON.stringify({ username: 'octocat' });

    const created = await handler(
      eventV1('POST', '/api/profiles', payload, { 'X-Admin-Key': 'k1' }),
    );
    assert.equal(created.statusCode, 201);
    assert.equal(JSON.parse(created.body).profile.username, 'Octocat');

    const unauthorized = await handler(eventV1('POST', '/api/profiles', payload));
    assert.equal(unauthorized.statusCode, 401);
    assert.equal(JSON.parse(unauthorized.body).error, 'UNAUTHORIZED');

    const list = await handler(eventV1('GET', '/api/profiles'));
    assert.equal(list.statusCode, 200);
    assert.equal(JSON.parse(list.body).items.length, 1);

    const removed = await handler(eventV1('DELETE', '/api/profiles/octocat'));
    assert.equal(removed.statusCode, 401);
  });
});
