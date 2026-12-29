import { loadAwsCredentials } from './aws/sigv4.ts';
import { loadConfig } from './config.ts';
import {
  BLACKLIST_IP_SET_PLACEHOLDER,
  normalizeBlacklistIp,
  type BlacklistAction,
} from './security/blacklist.ts';
import {
  createDynamoBlacklistStateStore,
  type BlacklistStateStore,
} from './security/blacklist-state.ts';
import type { BlacklistStateRecord } from './security/blacklist-state.ts';
import {
  createWafIpSetClient,
  WafApiError,
  type WafIpSetClient,
} from './security/waf-client.ts';
import { ApiError, type Logger } from './types.ts';

const MAX_UPDATE_ATTEMPTS = 5;

export interface BlacklistHandlerDependencies {
  waf?: WafIpSetClient;
  stateStore?: BlacklistStateStore;
  logger?: Logger;
}

export interface BlacklistHandlerResult {
  processed: boolean;
  ip?: string;
  action?: BlacklistAction;
  addresses?: string[];
  reason?: string;
}

function extractDetail(event: unknown): Record<string, unknown> {
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    throw new ApiError(400, 'VALIDATION_ERROR', '事件必须为 JSON 对象');
  }
  const detail = (event as Record<string, unknown>)['detail'];
  if (detail === null || typeof detail !== 'object' || Array.isArray(detail)) {
    throw new ApiError(400, 'VALIDATION_ERROR', '事件缺少 detail 对象');
  }
  return detail as Record<string, unknown>;
}

function isOptimisticLockError(error: unknown): boolean {
  return (
    error instanceof WafApiError &&
    (error.code.endsWith('WAFOptimisticLockException') ||
      error.message.includes('WAFOptimisticLockException'))
  );
}

/** 处理 EventBridge 业务黑名单事件：把 IP/CIDR 增删同步到 WAF IPSet（始终保留占位地址防空集）。 */
export async function handleBlacklistEvent(
  event: unknown,
  deps: BlacklistHandlerDependencies = {},
): Promise<BlacklistHandlerResult> {
  const detail = extractDetail(event);
  const ip = normalizeBlacklistIp(detail['ip']);
  const rawAction = detail['action'];
  if (rawAction !== 'block' && rawAction !== 'unblock') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'action 必须为 block 或 unblock');
  }
  const action: BlacklistAction = rawAction;
  let requestedAt: string | undefined;
  const rawRequestedAt = detail['requestedAt'];
  if (rawRequestedAt !== undefined) {
    const parsed = typeof rawRequestedAt === 'string' ? Date.parse(rawRequestedAt) : Number.NaN;
    if (!Number.isFinite(parsed)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'requestedAt 必须为 ISO 时间字符串');
    }
    requestedAt = new Date(parsed).toISOString();
  }
  if (!deps.waf) {
    deps.logger?.error('未配置 WAF IPSet，跳过业务黑名单更新', { ip, action });
    return { processed: false, ip, action, reason: 'WAF_IPSET_NOT_CONFIGURED' };
  }
  const rawEventId = detail['eventId'];
  let eventId: string | undefined;
  if (rawEventId !== undefined) {
    if (typeof rawEventId !== 'string' || !rawEventId.trim()) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'eventId 必须为非空字符串');
    }
    eventId = rawEventId.trim();
  }
  if (deps.stateStore) {
    if (!requestedAt) {
      throw new ApiError(400, 'VALIDATION_ERROR', '事件缺少 requestedAt');
    }
    if (!eventId) {
      throw new ApiError(400, 'VALIDATION_ERROR', '事件缺少 eventId');
    }
    // EventBridge 不保证顺序：仅更新版本或相同 eventId 重试可通过，其余旧事件/等版本不同事件拒绝。
    const accepted = await deps.stateStore.claim({ ip, version: requestedAt, eventId, action });
    if (!accepted) {
      deps.logger?.info('忽略过期的业务黑名单事件', { ip, action, requestedAt, eventId });
      return { processed: false, ip, action, reason: 'STALE_EVENT' };
    }
  }

  let desiredAction: BlacklistAction = action;
  for (let attempt = 1; attempt <= MAX_UPDATE_ATTEMPTS; attempt += 1) {
    let latest: BlacklistStateRecord | null = null;
    if (deps.stateStore && requestedAt && eventId) {
      latest = await deps.stateStore.getLatest(ip);
      // 始终按持久化的最新期望状态更新 WAF，避免延迟旧事件覆盖并发新操作。
      desiredAction = latest?.action ?? action;
    }
    const { addresses, lockToken } = await deps.waf.getAddresses();
    const next = new Set(addresses);
    next.add(BLACKLIST_IP_SET_PLACEHOLDER);
    if (desiredAction === 'block') {
      next.add(ip);
    } else {
      next.delete(ip);
    }
    const sorted = [...next].sort();
    try {
      await deps.waf.putAddresses(sorted, lockToken);
    } catch (error) {
      if (!isOptimisticLockError(error) || attempt === MAX_UPDATE_ATTEMPTS) throw error;
      deps.logger?.error('WAF IPSet 乐观锁冲突，重新读取后重试', { attempt, ip, action });
      continue;
    }
    if (!deps.stateStore || !requestedAt || !eventId) {
      return { processed: true, ip, action: desiredAction, addresses: sorted };
    }
    const after = await deps.stateStore.getLatest(ip);
    if (after && (after.version !== latest?.version || after.eventId !== latest?.eventId)) {
      // 写入期间出现更新版本：继续循环，按最新持久化状态收敛 WAF。
      deps.logger?.info('写入期间出现新的黑名单版本，重新按最新状态同步', {
        ip,
        attempt,
        latestVersion: after.version,
      });
      continue;
    }
    return { processed: true, ip, action: desiredAction, addresses: sorted };
  }
  throw new Error('WAF IPSet 更新重试耗尽');
}

const lambdaLogger: Logger = {
  info: (message, meta) => console.info(JSON.stringify({ level: 'info', message, ...meta })),
  error: (message, meta) => console.error(JSON.stringify({ level: 'error', message, ...meta })),
};

/** Lambda 入口：由 EventBridge 规则触发，环境变量提供 WAF IPSet 名称与 ID。 */
export async function handler(event: unknown): Promise<BlacklistHandlerResult> {
  const config = loadConfig();
  const credentials = config.awsCredentials ?? loadAwsCredentials();
  const waf =
    config.blacklistIpSetName && config.blacklistIpSetId && credentials
      ? createWafIpSetClient({
          name: config.blacklistIpSetName,
          id: config.blacklistIpSetId,
          region: config.awsRegion,
          credentials,
        })
      : undefined;
  const stateStore =
    config.blacklistStateTable && credentials
      ? createDynamoBlacklistStateStore({
          tableName: config.blacklistStateTable,
          region: config.awsRegion,
          credentials,
        })
      : undefined;
  try {
    return await handleBlacklistEvent(event, { waf, stateStore, logger: lambdaLogger });
  } catch (error) {
    lambdaLogger.error('业务黑名单事件处理失败', {
      message: error instanceof Error ? error.message : String(error),
      code:
        error instanceof ApiError
          ? error.code
          : error instanceof WafApiError
            ? error.code
            : 'UNKNOWN',
    });
    // 无效事件直接放弃重试；AWS/网络等异常重新抛出，交给 Lambda 异步重试与 EventBridge DLQ。
    if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
      return { processed: false, reason: 'INVALID_EVENT' };
    }
    throw error;
  }
}
