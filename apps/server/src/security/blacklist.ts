import { randomUUID } from 'node:crypto';
import { signAwsRequest, type AwsCredentials } from '../aws/sigv4.ts';
import { ApiError, type Logger } from '../types.ts';
import type { WafIpSetClient } from './waf-client.ts';

/** WAF IPSet 必须保持非空，RFC 5737 TEST-NET-1 地址仅作占位且不会出现在接口结果中。 */
export const BLACKLIST_IP_SET_PLACEHOLDER = '192.0.2.1/32';

export type BlacklistAction = 'block' | 'unblock';

export interface BlacklistEntry {
  ip: string;
  action: BlacklistAction;
  reason?: string;
  requestedAt: string;
}

export interface BlacklistItem {
  ip: string;
  reason?: string;
}

export interface BlacklistListResult {
  source: 'waf' | 'memory';
  items: BlacklistItem[];
}

export interface BlacklistUpdateResult {
  accepted: true;
  mode: 'eventbridge' | 'memory';
  entry: BlacklistEntry;
}

export interface BlacklistService {
  list(): Promise<BlacklistListResult>;
  update(payload: unknown): Promise<BlacklistUpdateResult>;
}

export interface BlacklistServiceOptions {
  region: string;
  eventBusName?: string;
  credentials?: AwsCredentials;
  waf?: WafIpSetClient;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  logger?: Logger;
  /** 内存回退存储，仅本地/测试使用；可由调用方注入以便共享状态。 */
  memory?: Map<string, BlacklistItem>;
}

interface ParsedBlacklistPayload {
  ip: string;
  action: BlacklistAction;
  reason?: string;
}

/** 规范化 IPv4 或 IPv4 CIDR（普通 IP 补 /32）；拒绝 /0、越界或前导零。 */
export function normalizeBlacklistIp(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'ip 必须为 IPv4 或 CIDR 字符串');
  }
  const value = raw.trim();
  const [address, prefixRaw, extra] = value.split('/');
  if (!address || extra !== undefined) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'ip 格式不正确');
  }
  const octets = address.split('.');
  if (octets.length !== 4) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'ip 必须为 IPv4 地址');
  }
  const normalizedOctets: string[] = [];
  for (const octet of octets) {
    if (!/^(0|[1-9]\d{0,2})$/.test(octet)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'ip 必须为 IPv4 地址');
    }
    const valueNumber = Number(octet);
    if (valueNumber > 255) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'ip 必须为 IPv4 地址');
    }
    normalizedOctets.push(String(valueNumber));
  }
  let prefix = 32;
  if (prefixRaw !== undefined) {
    if (!/^\d{1,2}$/.test(prefixRaw)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'CIDR 掩码格式不正确');
    }
    prefix = Number(prefixRaw);
    if (prefix < 1 || prefix > 32) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'CIDR 掩码必须在 1 到 32 之间');
    }
  }
  return `${normalizedOctets.join('.')}/${prefix}`;
}

function parseReason(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'reason 必须为字符串');
  }
  const reason = raw.trim();
  if (reason.length === 0) return undefined;
  if (reason.length > 200) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'reason 长度不能超过 200 个字符');
  }
  return reason;
}

function parsePayload(payload: unknown): ParsedBlacklistPayload {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiError(400, 'VALIDATION_ERROR', '请求体必须为 JSON 对象');
  }
  const record = payload as Record<string, unknown>;
  const ip = normalizeBlacklistIp(record['ip']);
  const action = record['action'];
  if (action !== 'block' && action !== 'unblock') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'action 必须为 block 或 unblock');
  }
  const reason = parseReason(record['reason']);
  return reason === undefined ? { ip, action } : { ip, action, reason };
}

async function publishEventBridgeEntry(
  options: BlacklistServiceOptions,
  entry: BlacklistEntry,
): Promise<string> {
  if (!options.eventBusName || !options.credentials) return '';
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `https://events.${options.region}.amazonaws.com/`;
  const body = JSON.stringify({
    Entries: [
      {
        Source: 'yd.profiles.security',
        DetailType: 'BusinessBlacklistUpdated',
        Detail: JSON.stringify({ ...entry, eventId: randomUUID() }),
        EventBusName: options.eventBusName,
      },
    ],
  });
  const headers = signAwsRequest({
    method: 'POST',
    url: endpoint,
    body,
    service: 'events',
    region: options.region,
    credentials: options.credentials,
    headers: {
      'content-type': 'application/x-amz-json-1.1',
      'x-amz-target': 'AWSEvents.PutEvents',
    },
    now: options.now?.() ?? new Date(),
  });
  let response: Response;
  try {
    response = await fetchImpl(endpoint, { method: 'POST', headers, body });
  } catch (error) {
    options.logger?.error('EventBridge PutEvents 网络异常', {
      message: error instanceof Error ? error.message : String(error),
    });
    throw new ApiError(502, 'SECURITY_EVENT_FAILED', '安全事件发布失败');
  }
  if (!response.ok) {
    throw new ApiError(502, 'SECURITY_EVENT_FAILED', '安全事件发布失败');
  }
  let data: { FailedEntryCount?: number; Entries?: Array<{ EventId?: string }> };
  try {
    data = (await response.json()) as { FailedEntryCount?: number; Entries?: Array<{ EventId?: string }> };
  } catch {
    throw new ApiError(502, 'SECURITY_EVENT_FAILED', '安全事件发布失败');
  }
  if ((data.FailedEntryCount ?? 0) > 0) {
    throw new ApiError(502, 'SECURITY_EVENT_FAILED', '安全事件发布失败');
  }
  return data.Entries?.[0]?.EventId ?? '';
}

/** 创建业务黑名单服务：事件总线模式发布 EventBridge 事件，否则落入内存回退存储。 */
export function createBlacklistService(options: BlacklistServiceOptions): BlacklistService {
  const now = options.now ?? (() => new Date());
  const memory = options.memory ?? new Map<string, BlacklistItem>();
  const useEventBridge = Boolean(options.eventBusName && options.credentials);

  return {
    async list(): Promise<BlacklistListResult> {
      if (options.waf) {
        try {
          const { addresses } = await options.waf.getAddresses();
          return {
            source: 'waf',
            items: addresses
              .filter((address) => address !== BLACKLIST_IP_SET_PLACEHOLDER)
              .map((ip) => ({ ip })),
          };
        } catch (error) {
          options.logger?.error('读取 WAF 黑名单失败', {
            message: error instanceof Error ? error.message : String(error),
          });
          throw new ApiError(502, 'WAF_UNAVAILABLE', 'WAF 黑名单暂不可用');
        }
      }
      return { source: 'memory', items: [...memory.values()].map((item) => ({ ...item })) };
    },

    async update(payload: unknown): Promise<BlacklistUpdateResult> {
      const parsed = parsePayload(payload);
      const entry: BlacklistEntry = {
        ip: parsed.ip,
        action: parsed.action,
        ...(parsed.reason === undefined ? {} : { reason: parsed.reason }),
        requestedAt: now().toISOString(),
      };
      if (useEventBridge) {
        await publishEventBridgeEntry(options, entry);
        return { accepted: true, mode: 'eventbridge', entry };
      }
      if (parsed.action === 'block') {
        memory.set(parsed.ip, {
          ip: parsed.ip,
          ...(parsed.reason === undefined ? {} : { reason: parsed.reason }),
        });
      } else {
        memory.delete(parsed.ip);
      }
      return { accepted: true, mode: 'memory', entry };
    },
  };
}
