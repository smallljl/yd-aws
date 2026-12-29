#!/usr/bin/env node
// 无第三方依赖的 QPS 压测脚本：持续并发请求自有站点并统计 QPS、成功率与延迟分位。
import http from 'node:http';
import https from 'node:https';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

const DEFAULT_CONCURRENCY = 10;
const DEFAULT_DURATION_SECONDS = 10;
const REQUEST_TIMEOUT_MS = 10_000;

function ensurePositiveNumber(name, value) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} 必须为正数`);
  }
  return value;
}

function ensurePositiveInteger(name, value) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} 必须为正整数`);
  }
  return value;
}

function percentile(sorted, ratio) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1));
  return sorted[index] ?? 0;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * 在持续时间内以固定并发循环请求目标 URL。
 * @param {{ url: string, concurrency?: number, durationMs?: number, method?: string, headers?: Record<string, string> }} options
 */
export async function runLoadTest(options) {
  const url = new URL(options.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('url 仅支持 http/https');
  }
  const concurrency = ensurePositiveInteger('concurrency', options.concurrency ?? DEFAULT_CONCURRENCY);
  const durationMs = ensurePositiveNumber('durationMs', options.durationMs ?? 10_000);
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = { ...(options.headers ?? {}) };
  const client = url.protocol === 'https:' ? https : http;
  const agent = new client.Agent({ keepAlive: true, maxSockets: concurrency });

  const statusCounts = {};
  const latencies = [];
  let totalRequests = 0;
  let successCount = 0;

  const startedAt = performance.now();
  const deadline = startedAt + durationMs;

  function sendOnce() {
    return new Promise((resolve) => {
      const requestStartedAt = performance.now();
      let settled = false;
      let timer;
      const settle = (status) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const elapsed = performance.now() - requestStartedAt;
        if (status > 0) {
          statusCounts[status] = (statusCounts[status] ?? 0) + 1;
          if (status >= 200 && status < 400) successCount += 1;
        } else {
          statusCounts.ERROR = (statusCounts.ERROR ?? 0) + 1;
        }
        totalRequests += 1;
        latencies.push(elapsed);
        resolve();
      };
      const request = client.request(url, { method, headers, agent }, (response) => {
        response.resume();
        response.on('end', () => settle(response.statusCode ?? 0));
        // 服务端发送部分响应后断开时避免未处理 error 终止压测进程
        response.on('aborted', () => settle(0));
        response.on('error', () => settle(0));
      });
      // 请求总超时与测试截止时间的较早者，防止慢速滴流响应无限阻塞汇总
      const remaining = Math.max(1, deadline - performance.now());
      timer = setTimeout(
        () => request.destroy(new Error('request timeout')),
        Math.min(REQUEST_TIMEOUT_MS, remaining),
      );
      request.on('error', () => settle(0));
      request.end();
    });
  }
  try {
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (performance.now() < deadline) {
          await sendOnce();
        }
      }),
    );
  } finally {
    agent.destroy();
  }
  const elapsedMs = performance.now() - startedAt;
  const sortedLatencies = latencies.sort((left, right) => left - right);
  const successRate = totalRequests === 0 ? 0 : successCount / totalRequests;
  const summary = {
    url: url.toString(),
    method,
    concurrency,
    durationMs: Math.round(elapsedMs),
    totalRequests,
    successCount,
    errorCount: statusCounts.ERROR ?? 0,
    qps: round(totalRequests / (elapsedMs / 1000)),
    successRate: round(successRate, 4),
    statusCounts,
    latencyMs: {
      p50: round(percentile(sortedLatencies, 0.5)),
      p95: round(percentile(sortedLatencies, 0.95)),
      p99: round(percentile(sortedLatencies, 0.99)),
      max: round(sortedLatencies.at(-1) ?? 0),
    },
  };
  return summary;
}

function parseArgs(argv) {
  const options = {
    url: '',
    concurrency: DEFAULT_CONCURRENCY,
    duration: DEFAULT_DURATION_SECONDS,
    method: 'GET',
    headers: {},
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} 缺少参数值`);
      index += 1;
      return value;
    };
    if (arg === '--url') options.url = next();
    else if (arg === '--concurrency') options.concurrency = Number(next());
    else if (arg === '--duration') options.duration = Number(next());
    else if (arg === '--method') options.method = next();
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--header') {
      const header = next();
      const separator = header.indexOf(':');
      if (separator <= 0) throw new Error('--header 格式应为 "Name: Value"');
      options.headers[header.slice(0, separator).trim()] = header.slice(separator + 1).trim();
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return options;
}

function usage() {
  return [
    '用法: node load-test.mjs --url <http(s)://...> [选项]',
    '',
    '选项:',
    `  --url <url>            目标地址（必填，仅用于自有/授权站点）`,
    `  --concurrency <n>      并发数（默认 ${DEFAULT_CONCURRENCY}）`,
    `  --duration <秒>        持续时间（默认 ${DEFAULT_DURATION_SECONDS}）`,
    '  --method <method>      HTTP 方法（默认 GET）',
    '  --header "Name: Val"   附加请求头，可重复',
    '  --json                 仅输出 JSON 摘要',
    '  --help                 显示帮助',
  ].join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  if (!options.url) throw new Error('缺少必填参数 --url');
  const durationMs = ensurePositiveNumber('duration', options.duration) * 1000;
  const summary = await runLoadTest({
    url: options.url,
    concurrency: options.concurrency,
    durationMs,
    method: options.method,
    headers: options.headers,
  });
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log('压测完成（仅限自有或已授权站点）');
  console.log(`目标: ${summary.url} [${summary.method}] 并发: ${summary.concurrency}`);
  console.log(`请求数: ${summary.totalRequests}  QPS: ${summary.qps}  成功率: ${(summary.successRate * 100).toFixed(2)}%`);
  console.log(`延迟(ms): p50=${summary.latencyMs.p50} p95=${summary.latencyMs.p95} p99=${summary.latencyMs.p99} max=${summary.latencyMs.max}`);
  console.log(`状态分布: ${JSON.stringify(summary.statusCounts)}`);
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main().catch((error) => {
    console.error(`[load-test] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
}
