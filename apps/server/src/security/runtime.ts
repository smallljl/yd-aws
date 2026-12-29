import type { AppConfig } from '../config.ts';
import type { Logger } from '../types.ts';
import { createBlacklistService, type BlacklistService } from './blacklist.ts';
import {
  AwsSecurityMetricsProvider,
  DemoSecurityMetricsProvider,
  type SecurityMetricsProvider,
} from './metrics.ts';
import { createWafIpSetClient } from './waf-client.ts';

/** 安全相关运行时依赖集合，聚合业务黑名单与安全指标提供者。 */
export interface SecurityRuntime {
  blacklist: BlacklistService;
  metrics: SecurityMetricsProvider;
}

/** 根据配置创建安全运行时：有 AWS 配置时走 EventBridge/WAF/CloudWatch，本地开发回退内存与演示数据。 */
export function createSecurityRuntime(config: AppConfig, logger?: Logger): SecurityRuntime {
  const credentials = config.awsCredentials;
  const waf =
    config.blacklistIpSetName && config.blacklistIpSetId && credentials
      ? createWafIpSetClient({
          name: config.blacklistIpSetName,
          id: config.blacklistIpSetId,
          region: config.awsRegion,
          credentials,
        })
      : undefined;
  const blacklist = createBlacklistService({
    region: config.awsRegion,
    eventBusName: config.securityEventBusName,
    credentials,
    waf,
    logger,
  });
  const metrics: SecurityMetricsProvider =
    config.securityMetricsMode === 'aws' &&
    config.wafWebAclName &&
    config.canaryName &&
    credentials
      ? new AwsSecurityMetricsProvider({
          region: config.awsRegion,
          credentials,
          webAclName: config.wafWebAclName,
          metricsPrefix: config.wafMetricsPrefix,
          functionName: config.metricsFunctionName ?? 'yd-github-profiles-prod',
          canaryName: config.canaryName,
          logger,
        })
      : new DemoSecurityMetricsProvider();
  return { blacklist, metrics };
}
