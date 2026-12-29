import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { runLoadTest } from './load-test.mjs';

let server;
let baseUrl = '';

before(async () => {
  server = createServer((request, response) => {
    if (request.url === '/ok') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('ok');
      return;
    }
    if (request.url === '/abort') {
      response.writeHead(200, { 'content-type': 'text/plain', 'content-length': '1000' });
      response.write('partial');
      setTimeout(() => response.socket?.destroy(), 10);
      return;
    }
    if (request.url === '/hang') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      const interval = setInterval(() => response.write('.'), 20);
      response.on('close', () => clearInterval(interval));
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('missing');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('QPS 压测脚本', () => {
  test('并发请求统计总数、QPS、成功率与延迟分位', async () => {
    const summary = await runLoadTest({ url: `${baseUrl}/ok`, concurrency: 4, durationMs: 350 });
    assert.ok(summary.totalRequests > 0);
    assert.ok(summary.qps > 0);
    // 截止时间到达时在途请求会被强制终止并记为 ERROR
    assert.equal(
      (summary.statusCounts['200'] ?? 0) + (summary.statusCounts.ERROR ?? 0),
      summary.totalRequests,
    );
    assert.ok(summary.successRate > 0.9, `成功率应大于 90%，实际 ${summary.successRate}`);
    assert.equal(summary.concurrency, 4);
    assert.ok(summary.latencyMs.p50 >= 0);
    assert.ok(summary.latencyMs.p95 >= summary.latencyMs.p50);
    assert.ok(summary.latencyMs.p99 >= summary.latencyMs.p95);
    assert.ok(summary.durationMs >= 300);
  });

  test('非 2xx 响应计入失败率与状态分布', async () => {
    const summary = await runLoadTest({ url: `${baseUrl}/missing`, concurrency: 2, durationMs: 200 });
    assert.ok(summary.totalRequests > 0);
    assert.equal(
      (summary.statusCounts['404'] ?? 0) + (summary.statusCounts.ERROR ?? 0),
      summary.totalRequests,
    );
    assert.equal((summary.statusCounts['200'] ?? 0), 0);
    assert.equal(summary.successRate, 0);
  });

  test('响应流中途断开被计入错误且进程不崩溃', async () => {
    const summary = await runLoadTest({ url: `${baseUrl}/abort`, concurrency: 3, durationMs: 250 });
    assert.ok(summary.totalRequests > 0);
    assert.ok((summary.statusCounts.ERROR ?? 0) >= 1);
    assert.equal(summary.errorCount, summary.statusCounts.ERROR);
    assert.equal(summary.successRate, 0);
  });

  test('慢速滴流响应受测试截止时间约束并完成汇总', async () => {
    const startedAt = Date.now();
    const summary = await runLoadTest({ url: `${baseUrl}/hang`, concurrency: 1, durationMs: 200 });
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 5000, `应在测试截止后有限时间内完成，实际 ${elapsed}ms`);
    assert.ok(summary.totalRequests >= 1);
    assert.ok((summary.statusCounts.ERROR ?? 0) >= 1);
  });

  test('非法参数被拒绝', async () => {
    await assert.rejects(
      runLoadTest({ url: `${baseUrl}/ok`, concurrency: 0, durationMs: 100 }),
      /concurrency/,
    );
    await assert.rejects(
      runLoadTest({ url: `${baseUrl}/ok`, concurrency: 1, durationMs: 0 }),
      /durationMs/,
    );
    await assert.rejects(runLoadTest({ url: 'ftp://example.com', durationMs: 100 }), /http/);
  });
});
