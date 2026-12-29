import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { runProbe } from './probe.mjs';

const CANARY_TOKEN = 'canary-token-for-test';
let server;
let baseUrl = '';
let burstWindow = 0;

before(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const query = url.searchParams.get('q') ?? '';
    const canary = request.headers['x-yd-canary-token'];
    if (url.pathname === '/api/profiles' && query) {
      const attackLike = /OR '1'='1|<script|passwd|\.\.\//.test(query);
      if (attackLike && canary !== CANARY_TOKEN) {
        response.writeHead(403, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'WAF_BLOCKED' }));
        return;
      }
      if (canary === CANARY_TOKEN && attackLike) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ items: [] }));
        return;
      }
    }
    if (url.pathname === '/api/profiles') {
      burstWindow += 1;
      if (burstWindow > 3) {
        response.writeHead(429, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: 'RATE_LIMITED' }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ items: [] }));
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('WAF/Shield 演练探针', () => {
  test('识别 SQLi/XSS/路径穿越拦截与普通长查询放行', async () => {
    const result = await runProbe({ baseUrl });
    const byName = Object.fromEntries(result.cases.map((item) => [item.name, item]));
    assert.equal(byName.sqli?.status, 403);
    assert.equal(byName.sqli?.blocked, true);
    assert.equal(byName.xss?.blocked, true);
    assert.equal(byName.traversal?.blocked, true);
    assert.equal(byName['long-query']?.blocked, false);
    assert.equal(result.summary.total, 4);
    assert.equal(result.summary.blocked, 3);
    assert.equal(result.summary.allowed, 1);
  });

  test('携带 x-yd-canary-token 时要求基线被拦截才确认加白生效', async () => {
    const allowed = await runProbe({ baseUrl, canaryToken: CANARY_TOKEN });
    assert.equal(allowed.canaryAllowlisted, true);
    assert.equal(allowed.summary.canaryAllowlisted, true);
    const notAllowed = await runProbe({ baseUrl, canaryToken: 'wrong-token' });
    assert.equal(notAllowed.canaryAllowlisted, false);
  });

  test('全部请求均返回 200 时加白结论为无法确认', async () => {
    const alwaysOk = async () => new Response(JSON.stringify({ items: [] }), { status: 200 });
    const result = await runProbe({
      baseUrl: 'https://example.test',
      canaryToken: 'wrong-token',
      fetchImpl: alwaysOk,
    });
    assert.equal(result.canaryAllowlisted, null);
    assert.equal(result.summary.canaryAllowlisted, null);
    assert.equal(result.summary.blocked, 0);
    assert.equal(result.summary.allowed, 5);
  });

  test('网络错误与服务端错误单独统计，不计入 allowed', async () => {
    const unreachable = await runProbe({ baseUrl: 'http://127.0.0.1:1' });
    assert.equal(unreachable.summary.allowed, 0);
    assert.equal(unreachable.summary.blocked, 0);
    assert.equal(unreachable.summary.error, 4);
    assert.equal(unreachable.summary.unknown, 0);

    const serverError = async () => new Response('boom', { status: 500 });
    const failed = await runProbe({ baseUrl: 'https://example.test', fetchImpl: serverError });
    assert.equal(failed.summary.allowed, 0);
    assert.equal(failed.summary.error, 4);
    assert.equal(failed.summary.total, 4);
  });

  test('突发请求统计限流拦截数量', async () => {
    burstWindow = 0;
    const result = await runProbe({ baseUrl, burst: 8 });
    assert.ok(result.burst);
    assert.equal(result.burst.requests, 8);
    assert.equal(result.burst.statuses.length, 8);
    assert.ok(result.burst.blocked >= 1);
  });

  test('非法 URL 抛出错误', async () => {
    await assert.rejects(runProbe({ baseUrl: 'ftp://example.com' }), /http/);
  });
});
