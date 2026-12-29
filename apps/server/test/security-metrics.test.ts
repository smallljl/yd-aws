import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AppConfig } from '../src/config.ts';
import { createApp } from '../src/app.ts';
import type { GitHubClient } from '../src/github.ts';
import { InMemoryProfileRepository } from '../src/repository.ts';
import type { AwsCredentials } from '../src/aws/sigv4.ts';
import type { GitHubProfile } from '../src/types.ts';
import { ApiError } from '../src/types.ts';
import {
  AwsSecurityMetricsProvider,
  buildSecurityOverview,
  DemoSecurityMetricsProvider,
  parseMetricDatapoints,
  WAF_BLOCKED_RULE_NAMES,
} from '../src/security/metrics.ts';
import { createSecurityRuntime } from '../src/security/runtime.ts';

const credentials: AwsCredentials = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'test-secret',
  sessionToken: 'test-token',
};

function xmlDatapoints(statistic: 'Sum' | 'Average', values: number[]): string {
  const points = values
    .map(
      (value) =>
        `<member><Timestamp>2026-01-01T00:00:00Z</Timestamp><${statistic}>${value}</${statistic}><Unit>Count</Unit></member>`,
    )
    .join('');
  return `<GetMetricStatisticsResponse><GetMetricStatisticsResult><Datapoints>${points}</Datapoints></GetMetricStatisticsResult></GetMetricStatisticsResponse>`;
}

function parseRequestBody(body: string): URLSearchParams {
  return new URLSearchParams(body);
}

describe('解析 CloudWatch GetMetricStatistics XML', () => {
  test('提取 Sum 与 Average 数据点并忽略非法值', () => {
    const xml = xmlDatapoints('Sum', [3, 5]);
    assert.deepEqual(parseMetricDatapoints(xml, 'Sum'), [3, 5]);
    assert.deepEqual(parseMetricDatapoints(xml, 'Average'), []);
    const averageXml = xmlDatapoints('Average', [99.5, 98.5]);
    assert.deepEqual(parseMetricDatapoints(averageXml, 'Average'), [99.5, 98.5]);
    assert.deepEqual(parseMetricDatapoints('', 'Sum'), []);
  });
});

describe('演示指标与概览合并', () => {
  test('演示提供者返回内部一致的 demo 数据', async () => {
    const fixed = new Date('2026-02-03T04:05:06.000Z');
    const provider = new DemoSecurityMetricsProvider(() => fixed);
    const metrics = await provider.getMetrics();
    assert.equal(metrics.source, 'demo');
    assert.equal(metrics.generatedAt, fixed.toISOString());
    assert.equal(metrics.windowHours, 24);
    assert.ok(metrics.waf.allowedRequests > 0);
    assert.ok(metrics.waf.blockedRequests > 0);
    assert.ok(metrics.waf.topBlockedRules.length > 0);
    assert.ok(metrics.waf.blockRate > 0 && metrics.waf.blockRate < 1);
    assert.ok(metrics.lambda.invocations > 0);
    assert.equal(metrics.lambda.errorRate, metrics.lambda.errors / metrics.lambda.invocations);
    assert.equal(metrics.canary.status, 'healthy');
  });

  test('合并业务黑名单来源与数量', async () => {
    const metrics = await new DemoSecurityMetricsProvider().getMetrics();
    const overview = buildSecurityOverview(metrics, {
      source: 'waf',
      items: [{ ip: '203.0.113.1/32' }, { ip: '203.0.113.2/32' }],
    });
    assert.equal(overview.blacklist.source, 'waf');
    assert.equal(overview.blacklist.count, 2);
    assert.equal(overview.source, 'demo');
  });
});

describe('AWS 安全指标提供者', () => {
  test('按维度查询并聚合 WAF、Lambda、Canary 指标', async () => {
    const fixed = new Date('2026-03-01T00:00:00.000Z');
    const requests: Array<{ body: URLSearchParams; headers: Record<string, string> }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const body = parseRequestBody(String(init?.body ?? ''));
      requests.push({ body, headers: (init?.headers ?? {}) as Record<string, string> });
      const namespace = body.get('Namespace');
      const metric = body.get('MetricName');
      const rule = body.get('Dimensions.member.3.Value');
      let statistic: 'Sum' | 'Average' = 'Sum';
      let values: number[] = [];
      if (namespace === 'AWS/WAFV2' && metric === 'AllowedRequests') {
        values = [600, 400];
      } else if (namespace === 'AWS/WAFV2' && metric === 'BlockedRequests') {
        if (rule === 'ALL') values = [100, 50];
        else if (rule === 'ydGithubProfilesProdWafBlacklist') values = [200];
        else if (rule === 'ydGithubProfilesProdWafCommon') values = [120];
        else if (rule === 'ydGithubProfilesProdWafSqli') values = [80];
        else if (rule === 'ydGithubProfilesProdWafKnownBadInputs') values = [30];
        else values = [];
      } else if (namespace === 'AWS/Lambda' && metric === 'Invocations') {
        values = [160, 40];
      } else if (namespace === 'AWS/Lambda' && metric === 'Errors') {
        values = [4, 1];
      } else if (namespace === 'CloudWatchSynthetics' && metric === 'SuccessPercent') {
        statistic = 'Average';
        values = [98.5, 99.5];
      }
      assert.ok(String(input).startsWith('https://monitoring.ap-southeast-2.amazonaws.com/'));
      return new Response(xmlDatapoints(statistic, values), { status: 200 });
    }) as typeof fetch;
    const provider = new AwsSecurityMetricsProvider({
      region: 'ap-southeast-2',
      credentials,
      webAclName: 'yd-github-profiles-prod-waf',
      metricsPrefix: 'ydGithubProfilesProdWaf',
      functionName: 'yd-github-profiles-prod',
      canaryName: 'yd-github-profiles-prod-canary',
      fetchImpl,
      now: () => fixed,
    });

    const metrics = await provider.getMetrics();

    assert.equal(metrics.source, 'aws');
    assert.equal(metrics.generatedAt, fixed.toISOString());
    assert.equal(metrics.windowHours, 24);
    assert.equal(metrics.waf.webAclName, 'yd-github-profiles-prod-waf');
    assert.equal(metrics.waf.allowedRequests, 1000);
    assert.equal(metrics.waf.blockedRequests, 150);
    assert.equal(metrics.waf.blockRate, 150 / 1150);
    assert.deepEqual(metrics.waf.topBlockedRules, [
      { ruleName: 'BusinessBlacklist', blockedRequests: 200 },
      { ruleName: 'AWSManagedRulesCommonRuleSet', blockedRequests: 120 },
      { ruleName: 'AWSManagedRulesSQLiRuleSet', blockedRequests: 80 },
      { ruleName: 'AWSManagedRulesKnownBadInputsRuleSet', blockedRequests: 30 },
    ]);
    assert.equal(metrics.lambda.functionName, 'yd-github-profiles-prod');
    assert.equal(metrics.lambda.invocations, 200);
    assert.equal(metrics.lambda.errors, 5);
    assert.equal(metrics.lambda.errorRate, 5 / 200);
    assert.equal(metrics.canary.name, 'yd-github-profiles-prod-canary');
    assert.equal(metrics.canary.successPercent, 99);
    assert.equal(metrics.canary.status, 'healthy');

    assert.equal(requests.length, 5 + WAF_BLOCKED_RULE_NAMES.length);
    const sample = requests[0]!;
    assert.equal(sample.body.get('Action'), 'GetMetricStatistics');
    assert.equal(sample.body.get('Version'), '2010-08-01');
    assert.equal(sample.body.get('Namespace'), 'AWS/WAFV2');
    assert.equal(sample.body.get('Period'), '3600');
    assert.equal(sample.body.get('Dimensions.member.1.Name'), 'WebACL');
    assert.equal(sample.body.get('Dimensions.member.1.Value'), 'ydGithubProfilesProdWaf');
    assert.equal(sample.body.get('Dimensions.member.2.Value'), 'ap-southeast-2');
    assert.equal(sample.body.get('Dimensions.member.3.Value'), 'ALL');
    assert.equal(sample.body.get('StartTime'), '2026-02-28T00:00:00.000Z');
    assert.equal(sample.body.get('EndTime'), '2026-03-01T00:00:00.000Z');
    assert.match(sample.headers['authorization'] ?? '', /^AWS4-HMAC-SHA256 /);
    const ruleRequests = requests.filter((item) => item.body.get('MetricName') === 'BlockedRequests');
    assert.equal(ruleRequests.length, 1 + WAF_BLOCKED_RULE_NAMES.length);
    const ruleDimensionValues = ruleRequests
      .map((item) => item.body.get('Dimensions.member.3.Value'))
      .sort();
    assert.deepEqual(ruleDimensionValues, [
      'ALL',
      'ydGithubProfilesProdWafAdminProtection',
      'ydGithubProfilesProdWafAnonymousIp',
      'ydGithubProfilesProdWafBlacklist',
      'ydGithubProfilesProdWafCommon',
      'ydGithubProfilesProdWafIpReputation',
      'ydGithubProfilesProdWafKnownBadInputs',
      'ydGithubProfilesProdWafLinux',
      'ydGithubProfilesProdWafRate',
      'ydGithubProfilesProdWafSqli',
    ]);
  });

  test('Canary 低于阈值标记 degraded，无数据标记 unknown', async () => {
    const makeProvider = (values: number[]) => {
      const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
        const body = parseRequestBody(String(init?.body ?? ''));
        if (body.get('Namespace') === 'CloudWatchSynthetics') {
          return new Response(xmlDatapoints('Average', values), { status: 200 });
        }
        return new Response(xmlDatapoints('Sum', []), { status: 200 });
      }) as typeof fetch;
      return new AwsSecurityMetricsProvider({
        region: 'ap-southeast-2',
        credentials,
        webAclName: 'acl',
        functionName: 'fn',
        canaryName: 'canary',
        fetchImpl,
        now: () => new Date('2026-03-01T00:00:00.000Z'),
      });
    };

    const degraded = await makeProvider([75]).getMetrics();
    assert.equal(degraded.canary.successPercent, 75);
    assert.equal(degraded.canary.status, 'degraded');

    const unknown = await makeProvider([]).getMetrics();
    assert.equal(unknown.canary.successPercent, 0);
    assert.equal(unknown.canary.status, 'unknown');
    assert.equal(unknown.waf.blockRate, 0);
    assert.equal(unknown.lambda.errorRate, 0);
  });

  test('CloudWatch HTTP 错误或网络异常返回 502 METRICS_UNAVAILABLE', async () => {
    const failing = (fetchImpl: typeof fetch) =>
      new AwsSecurityMetricsProvider({
        region: 'ap-southeast-2',
        credentials,
        webAclName: 'acl',
        functionName: 'fn',
        canaryName: 'canary',
        fetchImpl,
        now: () => new Date('2026-03-01T00:00:00.000Z'),
      });

    const httpError = failing((async () => new Response('denied', { status: 403 })) as typeof fetch);
    await assert.rejects(
      () => httpError.getMetrics(),
      (error: unknown) =>
        error instanceof ApiError &&
        error.statusCode === 502 &&
        error.code === 'METRICS_UNAVAILABLE',
    );

    const networkError = failing((async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch);
    await assert.rejects(
      () => networkError.getMetrics(),
      (error: unknown) =>
        error instanceof ApiError &&
        error.statusCode === 502 &&
        error.code === 'METRICS_UNAVAILABLE',
    );
  });
});

describe('安全运行时指标模式选择', () => {
  const baseConfig: AppConfig = {
    port: 3000,
    dbHost: undefined,
    dbPort: 5432,
    dbName: 'github_profiles',
    dbUser: 'postgres',
    dbPassword: '',
    dbSsl: true,
    dbSslCa: undefined,
    allowMemoryStore: false,
    goServiceUrl: undefined,
    githubToken: undefined,
    githubApiBaseUrl: 'https://api.github.com',
    corsOrigin: '*',
    writeKey: undefined,
    securityEventBusName: undefined,
    blacklistIpSetName: undefined,
    blacklistIpSetId: undefined,
    blacklistStateTable: undefined,
    securityMetricsMode: 'demo',
    wafWebAclName: undefined,
    wafMetricsPrefix: undefined,
    canaryName: undefined,
    metricsFunctionName: undefined,
    awsRegion: 'ap-southeast-2',
    awsCredentials: undefined,
  };

  test('缺少 AWS 配置或模式为 demo 时使用演示提供者', () => {
    assert.ok(createSecurityRuntime(baseConfig).metrics instanceof DemoSecurityMetricsProvider);
    assert.ok(
      createSecurityRuntime({
        ...baseConfig,
        securityMetricsMode: 'aws',
        wafWebAclName: 'acl',
        canaryName: 'canary',
      }).metrics instanceof DemoSecurityMetricsProvider,
    );
  });

  test('模式为 aws 且 WAF/Canary/凭证齐全时使用 AWS 提供者', () => {
    const runtime = createSecurityRuntime({
      ...baseConfig,
      securityMetricsMode: 'aws',
      wafWebAclName: 'acl',
      wafMetricsPrefix: 'ydProfilesPr7Waf',
      canaryName: 'canary',
      awsCredentials: credentials,
    });
    assert.ok(runtime.metrics instanceof AwsSecurityMetricsProvider);
  });
});

const github: GitHubClient = {
  async fetchUser(username: string) {
    const profile: GitHubProfile = {
      username,
      githubId: 1,
      avatarUrl: 'https://avatars.githubusercontent.com/u/1',
      htmlUrl: `https://github.com/${username}`,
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
    return profile;
  },
};

describe('GET /security/overview 路由', () => {
  test('默认应用返回 demo 概览与内存黑名单数量，并兼容 /api 前缀', async () => {
    const app = createApp({
      repository: new InMemoryProfileRepository(),
      github,
      writeKey: 'k1',
      writeAuthRequired: true,
    });
    const initial = await app.handle({
      method: 'GET',
      path: '/api/security/overview',
      body: null,
    });
    assert.equal(initial.statusCode, 200);
    const initialBody = initial.body as {
      overview: {
        source: string;
        windowHours: number;
        blacklist: { source: string; count: number };
      };
    };
    assert.equal(initialBody.overview.source, 'demo');
    assert.equal(initialBody.overview.windowHours, 24);
    assert.deepEqual(initialBody.overview.blacklist, { source: 'memory', count: 0 });

    await app.handle({
      method: 'POST',
      path: '/security/blacklist',
      body: JSON.stringify({ ip: '203.0.113.5', action: 'block', reason: '扫描' }),
      headers: { 'x-admin-key': 'k1' },
    });
    const afterBlock = await app.handle({
      method: 'GET',
      path: '/security/overview',
      body: null,
    });
    const body = afterBlock.body as {
      overview: { blacklist: { source: string; count: number } };
    };
    assert.deepEqual(body.overview.blacklist, { source: 'memory', count: 1 });
  });

  test('指标提供者失败返回 502 METRICS_UNAVAILABLE，不支持的方法返回 404', async () => {
    const app = createApp({
      repository: new InMemoryProfileRepository(),
      github,
      security: {
        blacklist: {
          async list() {
            return { source: 'memory', items: [] };
          },
          async update() {
            throw new Error('not used');
          },
        },
        metrics: {
          async getMetrics() {
            throw new ApiError(502, 'METRICS_UNAVAILABLE', '安全运营指标暂不可用');
          },
        },
      },
    });
    const failed = await app.handle({ method: 'GET', path: '/security/overview', body: null });
    assert.equal(failed.statusCode, 502);
    assert.equal((failed.body as { error: string }).error, 'METRICS_UNAVAILABLE');

    const wrongMethod = await app.handle({
      method: 'POST',
      path: '/security/overview',
      body: null,
    });
    assert.equal(wrongMethod.statusCode, 404);
  });
});
