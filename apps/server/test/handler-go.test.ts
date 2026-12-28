import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { handler, resetRuntimeForTests, type LambdaHttpEventV2 } from '../src/handler.ts';

const githubUser = {
  login: 'octocat',
  id: 583231,
  avatar_url: 'https://avatars.example/583231',
  html_url: 'https://github.com/octocat',
  name: 'The Octocat',
  company: '@github',
  blog: null,
  location: null,
  email: null,
  bio: null,
  twitter_username: null,
  public_repos: 8,
  followers: 15000,
  following: 9,
  created_at: '2011-01-25T18:44:36Z',
};

function event(method: string, path: string, body?: string, headers?: Record<string, string>): LambdaHttpEventV2 {
  return { rawPath: path, requestContext: { http: { method, path } }, body, headers };
}

let fakeGitHub: Server;
let fakeGo: Server;
let githubBase = '';
let goBase = '';
let goRequests: Array<{ method: string; url: string; body: unknown }> = [];
let profiles: Array<Record<string, unknown>> = [];
const originalEnv = { ...process.env };

describe('Lambda 通过 GO_SERVICE_URL 调用 Go 数据服务', () => {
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
    githubBase = `http://127.0.0.1:${(fakeGitHub.address() as AddressInfo).port}`;

    fakeGo = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : undefined;
        goRequests.push({ method: req.method ?? '', url: req.url ?? '', body });
        const url = req.url ?? '';
        if (url === '/profiles' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ items: profiles }));
          return;
        }
        if (url === '/profiles' && req.method === 'POST') {
          const profile = {
            ...(body as Record<string, unknown>),
            note: '',
            tags: [],
            addedAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          };
          profiles = [profile];
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ profile }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'PROFILE_NOT_FOUND', message: '不存在' }));
      });
    });
    await new Promise<void>((resolve) => fakeGo.listen(0, '127.0.0.1', resolve));
    goBase = `http://127.0.0.1:${(fakeGo.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    profiles = [];
    goRequests = [];
    process.env = {
      ...originalEnv,
      GITHUB_API_BASE_URL: githubBase,
      GO_SERVICE_URL: goBase,
      ADMIN_API_KEY: 'write-key',
    };
    delete process.env.DB_HOST;
    delete process.env.ALLOW_MEMORY_STORE;
    resetRuntimeForTests();
  });

  after(async () => {
    process.env = { ...originalEnv };
    await new Promise<void>((resolve) => fakeGo.close(() => resolve()));
    await new Promise<void>((resolve) => fakeGitHub.close(() => resolve()));
  });

  test('写请求经 Go 服务落库，读取也走 Go 服务', async () => {
    const blocked = await handler(event('POST', '/api/profiles', JSON.stringify({ username: 'octocat' })));
    assert.equal(blocked.statusCode, 401);
    assert.equal(goRequests.length, 0);

    const created = await handler(
      event('POST', '/api/profiles', JSON.stringify({ username: 'octocat' }), {
        'X-Admin-Key': 'write-key',
      }),
    );
    assert.equal(created.statusCode, 201);
    assert.equal(JSON.parse(created.body).profile.username, 'octocat');
    assert.equal(goRequests[0]?.method, 'POST');
    assert.equal(goRequests[0]?.url, '/profiles');
    assert.equal((goRequests[0]?.body as Record<string, unknown>).followers, 15000);

    const list = await handler(event('GET', '/api/profiles'));
    assert.equal(list.statusCode, 200);
    assert.equal(JSON.parse(list.body).items.length, 1);
    assert.equal(goRequests[1]?.method, 'GET');
    assert.equal(goRequests[1]?.url, '/profiles');

    const github = await handler(event('GET', '/api/github/users/octocat'));
    assert.equal(github.statusCode, 200);
    assert.equal(JSON.parse(github.body).profile.username, 'octocat');
    assert.equal(goRequests.length, 2);
  });
});
