import type { AppConfig } from '../config.ts';
import type { Logger } from '../types.ts';
import { createBlacklistService, type BlacklistService } from './blacklist.ts';
import { createWafIpSetClient } from './waf-client.ts';

/** 安全相关运行时依赖集合，聚合业务黑名单与后续扩展的安全指标提供者。 */
export interface SecurityRuntime {
  blacklist: BlacklistService;
}

/** 根据配置创建安全运行时：有 AWS 配置时走 EventBridge/WAF，本地开发回退内存模式。 */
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
  return { blacklist };
}
