#!/usr/bin/env node
// WAF/Shield 演练探针：仅向自有或已授权站点发送只读无害检测载荷，验证 WAF 拦截与 Canary 加白。
import { pathToFileURL } from 'node:url';

const DEFAULT_HEADERS = { 'user-agent': 'yd-security-lab-probe' };

export const PROBE_CASES = [
  { name: 'sqli', query: "' OR '1'='1", expectBlocked: true },
  { name: 'xss', query: '<script>alert(1)</script>', expectBlocked: true },
  { name: 'traversal', query: '../../etc/passwd', expectBlocked: true },
  { name: 'long-query', query: 'a'.repeat(300), expectBlocked: false },
];

function isBlockedStatus(status) {
  return status === 403 || status === 406 || status === 429;
}

function normalizeBaseUrl(baseUrl) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('url 仅支持 http/https');
  }
  return parsed.toString().replace(/\/+$/, '');
}

async function request(fetchImpl, url, headers) {
  try {
    const response = await fetchImpl(url, { method: 'GET', headers });
    await response.arrayBuffer().catch(() => undefined);
    return response.status;
  } catch {
    return 0;
  }
}

/**
 * 执行 WAF/Shield 演练探针，返回各用例状态与总结。
 * @param {{ baseUrl: string, canaryToken?: string, burst?: number, fetchImpl?: typeof fetch }} options
 */
export async function runProbe(options) {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const burst = Number.isInteger(options.burst) && options.burst > 0 ? options.burst : 0;
  const headers = { ...DEFAULT_HEADERS };

  const cases = [];
  for (const item of PROBE_CASES) {
    const url = `${baseUrl}/api/profiles?q=${encodeURIComponent(item.query)}`;
    const status = await request(fetchImpl, url, headers);
    cases.push({
      name: item.name,
      url,
      status,
      blocked: isBlockedStatus(status),
      error: status === 0 || status >= 500,
      expectBlocked: item.expectBlocked,
    });
  }

  let canaryAllowlisted;
  if (options.canaryToken) {
    const sqli = PROBE_CASES[0];
    const url = `${baseUrl}/api/profiles?q=${encodeURIComponent(sqli.query)}`;
    const status = await request(fetchImpl, url, {
      ...headers,
      'x-yd-canary-token': options.canaryToken,
    });
    const baselineBlocked = cases.find((item) => item.name === 'sqli')?.blocked === true;
    const tokenAllowed = !isBlockedStatus(status) && status >= 200 && status < 400;
    // 缺少无 token 被拦截的有效对照时无法确认加白生效，返回 null 而不是误报 true。
    canaryAllowlisted = baselineBlocked ? tokenAllowed : null;
    cases.push({
      name: 'canary-allowlist',
      url,
      status,
      blocked: isBlockedStatus(status),
      error: status === 0 || status >= 500,
      allowlisted: canaryAllowlisted,
    });
  }

  let burstResult;
  if (burst > 0) {
    const url = `${baseUrl}/api/profiles`;
    const statuses = await Promise.all(
      Array.from({ length: burst }, () => request(fetchImpl, url, headers)),
    );
    const blocked = statuses.filter(isBlockedStatus).length;
    burstResult = { requests: burst, statuses, blocked };
  }

  const blockedCount = cases.filter((item) => item.blocked).length;
  const errorCount = cases.filter((item) => item.error).length;
  const allowedCount = cases.filter(
    (item) => !item.blocked && !item.error && item.status >= 200 && item.status < 400,
  ).length;
  const unknownCount = cases.length - blockedCount - errorCount - allowedCount;
  return {
    baseUrl,
    cases,
    ...(burstResult ? { burst: burstResult } : {}),
    ...(canaryAllowlisted === undefined ? {} : { canaryAllowlisted }),
    summary: {
      total: cases.length,
      blocked: blockedCount,
      allowed: allowedCount,
      error: errorCount,
      unknown: unknownCount,
      ...(canaryAllowlisted === undefined ? {} : { canaryAllowlisted }),
    },
  };
}

function parseArgs(argv) {
  const options = { baseUrl: '', canaryToken: '', burst: 0, json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} 缺少参数值`);
      index += 1;
      return value;
    };
    if (arg === '--url') options.baseUrl = next();
    else if (arg === '--canary-token') options.canaryToken = next();
    else if (arg === '--burst') options.burst = Number(next());
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数: ${arg}`);
  }
  return options;
}

function usage() {
  return [
    '用法: node probe.mjs --url <https://自有站点> [选项]',
    '',
    '选项:',
    '  --url <url>               目标站点根地址（必填，仅限自有/已授权）',
    '  --canary-token <token>    携带 x-yd-canary-token 验证 WAF 加白规则',
    '  --burst <n>               连续请求 n 次验证限流拦截',
    '  --json                    仅输出 JSON 结果',
    '  --help                    显示帮助',
  ].join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  if (!options.baseUrl) throw new Error('缺少必填参数 --url');
  const result = await runProbe({
    baseUrl: options.baseUrl,
    canaryToken: options.canaryToken || undefined,
    burst: options.burst,
  });
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log('WAF/Shield 探针完成（仅限自有或已授权站点）');
  for (const item of result.cases) {
    console.log(`${item.name}: status=${item.status} blocked=${item.blocked}`);
  }
  if (result.burst) {
    console.log(`burst: ${result.burst.requests} 次请求，拦截 ${result.burst.blocked} 次`);
  }
  if (result.canaryAllowlisted !== undefined) {
    const label =
      result.canaryAllowlisted === null
        ? '无法确认（基线请求未被拦截，缺少有效对照）'
        : String(result.canaryAllowlisted);
    console.log(`Canary 加白生效: ${label}`);
  }
  console.log(
    `汇总: 共 ${result.summary.total} 项，拦截 ${result.summary.blocked} 项，放行 ${result.summary.allowed} 项，` +
      `错误 ${result.summary.error} 项，未知 ${result.summary.unknown} 项`,
  );
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main().catch((error) => {
    console.error(`[probe] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
}
