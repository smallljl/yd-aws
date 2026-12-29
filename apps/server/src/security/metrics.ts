import { signAwsRequest, type AwsCredentials } from '../aws/sigv4.ts';
import { ApiError, type Logger } from '../types.ts';
import type { BlacklistListResult } from './blacklist.ts';

/** 安全运营统计窗口固定为最近 24 小时，按小时聚合。 */
export const SECURITY_METRICS_WINDOW_HOURS = 24;
const METRICS_PERIOD_SECONDS = 3600;

/** 规则拦截排行查询的固定规则名（与 SAM/CDK WebACL 规则一致）。 */
export const WAF_BLOCKED_RULE_NAMES = [
  'AWSManagedRulesCommonRuleSet',
  'AWSManagedRulesKnownBadInputsRuleSet',
  'AWSManagedRulesSQLiRuleSet',
  'AWSManagedRulesLinuxRuleSet',
  'AWSManagedRulesAdminProtectionRuleSet',
  'AWSManagedRulesAmazonIpReputationList',
  'AWSManagedRulesAnonymousIpList',
  'RateLimitPerIp',
  'BusinessBlacklist',
] as const;

/**
 * 规则名到 CloudWatch 指标名后缀的映射，与 SAM/CDK WebACL VisibilityConfig.MetricName 保持一致
 * （WebACL 维度使用 WAF_METRICS_PREFIX，规则维度使用 前缀 + 后缀）。
 */
export const WAF_RULE_METRIC_SUFFIXES: Record<(typeof WAF_BLOCKED_RULE_NAMES)[number], string> = {
  AWSManagedRulesCommonRuleSet: 'Common',
  AWSManagedRulesKnownBadInputsRuleSet: 'KnownBadInputs',
  AWSManagedRulesSQLiRuleSet: 'Sqli',
  AWSManagedRulesLinuxRuleSet: 'Linux',
  AWSManagedRulesAdminProtectionRuleSet: 'AdminProtection',
  AWSManagedRulesAmazonIpReputationList: 'IpReputation',
  AWSManagedRulesAnonymousIpList: 'AnonymousIp',
  RateLimitPerIp: 'Rate',
  BusinessBlacklist: 'Blacklist',
};

export interface WafBlockedRule {
  ruleName: string;
  blockedRequests: number;
}

export interface WafOverview {
  webAclName: string;
  allowedRequests: number;
  blockedRequests: number;
  blockRate: number;
  topBlockedRules: WafBlockedRule[];
}

export interface LambdaOverview {
  functionName: string;
  invocations: number;
  errors: number;
  errorRate: number;
}

export type CanaryStatus = 'healthy' | 'degraded' | 'unknown';

export interface CanaryOverview {
  name: string;
  successPercent: number;
  status: CanaryStatus;
}

/** 指标提供者返回的概览主体，业务黑名单计数在路由层合并。 */
export interface SecurityOverviewMetrics {
  generatedAt: string;
  windowHours: number;
  source: 'aws' | 'demo';
  waf: WafOverview;
  lambda: LambdaOverview;
  canary: CanaryOverview;
}

export interface SecurityOverview extends SecurityOverviewMetrics {
  blacklist: {
    source: 'waf' | 'memory';
    count: number;
  };
}

export interface SecurityMetricsProvider {
  getMetrics(): Promise<SecurityOverviewMetrics>;
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

/** 合并 CloudWatch/WAF 指标与业务黑名单列表，得到前端展示的完整概览。 */
export function buildSecurityOverview(
  metrics: SecurityOverviewMetrics,
  blacklist: BlacklistListResult,
): SecurityOverview {
  return {
    ...metrics,
    blacklist: {
      source: blacklist.source,
      count: blacklist.items.length,
    },
  };
}

/** 演示数据提供者：本地开发或未配置 AWS 指标时返回固定样例，source 标记为 demo。 */
export class DemoSecurityMetricsProvider implements SecurityMetricsProvider {
  private readonly now: () => Date;

  constructor(now: () => Date = () => new Date()) {
    this.now = now;
  }

  async getMetrics(): Promise<SecurityOverviewMetrics> {
    const allowedRequests = 12840;
    const blockedRequests = 326;
    const invocations = 5120;
    const errors = 7;
    return {
      generatedAt: this.now().toISOString(),
      windowHours: SECURITY_METRICS_WINDOW_HOURS,
      source: 'demo',
      waf: {
        webAclName: 'yd-github-profiles-prod-waf',
        allowedRequests,
        blockedRequests,
        blockRate: ratio(blockedRequests, allowedRequests + blockedRequests),
        topBlockedRules: [
          { ruleName: 'BusinessBlacklist', blockedRequests: 142 },
          { ruleName: 'AWSManagedRulesKnownBadInputsRuleSet', blockedRequests: 86 },
          { ruleName: 'AWSManagedRulesCommonRuleSet', blockedRequests: 63 },
          { ruleName: 'RateLimitPerIp', blockedRequests: 35 },
        ],
      },
      lambda: {
        functionName: 'yd-github-profiles-prod',
        invocations,
        errors,
        errorRate: ratio(errors, invocations),
      },
      canary: {
        name: 'yd-github-profiles-prod-canary',
        successPercent: 99.6,
        status: 'healthy',
      },
    };
  }
}

export interface AwsSecurityMetricsOptions {
  region: string;
  credentials: AwsCredentials;
  /** WAF WebACL 展示名称（接口返回与看板展示用）。 */
  webAclName: string;
  /** WAF CloudWatch 指标名前缀（WebACL 与规则的 MetricName）；缺省回退 webAclName/规则名。 */
  metricsPrefix?: string;
  functionName: string;
  canaryName: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  logger?: Logger;
}

interface MetricDimension {
  name: string;
  value: string;
}

/** 从 CloudWatch GetMetricStatistics XML 中提取数据点的 Sum/Average 数值。 */
export function parseMetricDatapoints(xml: string, statistic: 'Sum' | 'Average'): number[] {
  // CloudWatch XML 数据点形如 <Datapoints><member>...</member></Datapoints>，同时兼容自定义 <Datapoint>。
  const blocks = xml.match(/<(?:member|Datapoint)>[\s\S]*?<\/(?:member|Datapoint)>/g) ?? [];
  const values: number[] = [];
  for (const block of blocks) {
    const match = block.match(new RegExp(`<${statistic}>([^<]+)</${statistic}>`));
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value)) values.push(value);
  }
  return values;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function average(values: number[]): number {
  return values.length > 0 ? sum(values) / values.length : 0;
}

function canaryStatus(successPercent: number, hasData: boolean): CanaryStatus {
  if (!hasData) return 'unknown';
  return successPercent >= 90 ? 'healthy' : 'degraded';
}

/** 通过 SigV4 查询 CloudWatch GetMetricStatistics 的 AWS 指标提供者。 */
export class AwsSecurityMetricsProvider implements SecurityMetricsProvider {
  private readonly options: AwsSecurityMetricsOptions;

  constructor(options: AwsSecurityMetricsOptions) {
    this.options = options;
  }

  private async query(
    namespace: string,
    metricName: string,
    dimensions: MetricDimension[],
    statistic: 'Sum' | 'Average',
    now: Date,
  ): Promise<number[]> {
    const { region, credentials, logger } = this.options;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const params = new URLSearchParams();
    params.set('Action', 'GetMetricStatistics');
    params.set('Version', '2010-08-01');
    params.set('Namespace', namespace);
    params.set('MetricName', metricName);
    params.set('StartTime', new Date(now.getTime() - SECURITY_METRICS_WINDOW_HOURS * 3600000).toISOString());
    params.set('EndTime', now.toISOString());
    params.set('Period', String(METRICS_PERIOD_SECONDS));
    params.set('Statistics.member.1', statistic);
    dimensions.forEach((dimension, index) => {
      params.set(`Dimensions.member.${index + 1}.Name`, dimension.name);
      params.set(`Dimensions.member.${index + 1}.Value`, dimension.value);
    });
    const body = params.toString();
    const endpoint = `https://monitoring.${region}.amazonaws.com/`;
    const headers = signAwsRequest({
      method: 'POST',
      url: endpoint,
      body,
      service: 'monitoring',
      region,
      credentials,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      now,
    });
    let response: Response;
    try {
      response = await fetchImpl(endpoint, { method: 'POST', headers, body });
    } catch (error) {
      logger?.error('CloudWatch GetMetricStatistics 网络异常', {
        namespace,
        metricName,
        message: error instanceof Error ? error.message : String(error),
      });
      throw new ApiError(502, 'METRICS_UNAVAILABLE', '安全运营指标暂不可用');
    }
    if (!response.ok) {
      throw new ApiError(502, 'METRICS_UNAVAILABLE', '安全运营指标暂不可用');
    }
    let xml: string;
    try {
      xml = await response.text();
    } catch {
      throw new ApiError(502, 'METRICS_UNAVAILABLE', '安全运营指标暂不可用');
    }
    return parseMetricDatapoints(xml, statistic);
  }

  async getMetrics(): Promise<SecurityOverviewMetrics> {
    const now = this.options.now?.() ?? new Date();
    const { region, webAclName, functionName, canaryName } = this.options;
    const metricsPrefix = this.options.metricsPrefix?.trim();
    // CloudWatch 维度要求使用 VisibilityConfig 的 MetricName，而非 WebACL/规则资源名称。
    const webAclMetricName = metricsPrefix || webAclName;
    const ruleMetricName = (ruleName: string): string =>
      metricsPrefix ? `${metricsPrefix}${WAF_RULE_METRIC_SUFFIXES[ruleName as keyof typeof WAF_RULE_METRIC_SUFFIXES]}` : ruleName;
    const wafDimensions: MetricDimension[] = [
      { name: 'WebACL', value: webAclMetricName },
      { name: 'Region', value: region },
      { name: 'Rule', value: 'ALL' },
    ];
    const ruleQuery = (ruleName: string) =>
      this.query(
        'AWS/WAFV2',
        'BlockedRequests',
        [
          { name: 'WebACL', value: webAclMetricName },
          { name: 'Region', value: region },
          { name: 'Rule', value: ruleMetricName(ruleName) },
        ],
        'Sum',
        now,
      );
    const [
      allowedValues,
      blockedValues,
      lambdaInvocations,
      lambdaErrors,
      canaryValues,
      ...ruleValues
    ] = await Promise.all([
      this.query('AWS/WAFV2', 'AllowedRequests', wafDimensions, 'Sum', now),
      this.query('AWS/WAFV2', 'BlockedRequests', wafDimensions, 'Sum', now),
      this.query(
        'AWS/Lambda',
        'Invocations',
        [{ name: 'FunctionName', value: functionName }],
        'Sum',
        now,
      ),
      this.query(
        'AWS/Lambda',
        'Errors',
        [{ name: 'FunctionName', value: functionName }],
        'Sum',
        now,
      ),
      this.query(
        'CloudWatchSynthetics',
        'SuccessPercent',
        [{ name: 'CanaryName', value: canaryName }],
        'Average',
        now,
      ),
      ...WAF_BLOCKED_RULE_NAMES.map((ruleName) => ruleQuery(ruleName)),
    ]);

    const allowedRequests = sum(allowedValues);
    const blockedRequests = sum(blockedValues);
    const invocations = sum(lambdaInvocations);
    const errors = sum(lambdaErrors);
    const successPercent = Number(average(canaryValues).toFixed(2));
    const topBlockedRules = WAF_BLOCKED_RULE_NAMES.map((ruleName, index) => ({
      ruleName,
      blockedRequests: sum(ruleValues[index] ?? []),
    }))
      .filter((rule) => rule.blockedRequests > 0)
      .sort((left, right) => right.blockedRequests - left.blockedRequests)
      .slice(0, 5);

    return {
      generatedAt: now.toISOString(),
      windowHours: SECURITY_METRICS_WINDOW_HOURS,
      source: 'aws',
      waf: {
        webAclName,
        allowedRequests,
        blockedRequests,
        blockRate: ratio(blockedRequests, allowedRequests + blockedRequests),
        topBlockedRules,
      },
      lambda: {
        functionName,
        invocations,
        errors,
        errorRate: ratio(errors, invocations),
      },
      canary: {
        name: canaryName,
        successPercent,
        status: canaryStatus(successPercent, canaryValues.length > 0),
      },
    };
  }
}
