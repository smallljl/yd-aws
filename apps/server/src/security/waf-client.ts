import { signAwsRequest, type AwsCredentials } from '../aws/sigv4.ts';

const WAF_TARGET_PREFIX = 'AWSWAF_20190729';

/** WAFv2 API 错误：保留 HTTP 状态与 __type（如 WAFOptimisticLockException）供上层重试判断。 */
export class WafApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'WafApiError';
    this.status = status;
    this.code = code;
  }
}

export interface WafIpSetClient {
  getAddresses(): Promise<{ addresses: string[]; lockToken: string }>;
  putAddresses(addresses: string[], lockToken: string): Promise<void>;
}

export interface WafIpSetClientOptions {
  name: string;
  id: string;
  region: string;
  credentials: AwsCredentials;
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

/** 最小 WAFv2 IPSet 客户端：通过 JSON API + SigV4 读取与更新地址列表，保留 LockToken 并发控制。 */
export function createWafIpSetClient(options: WafIpSetClientOptions): WafIpSetClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? `https://wafv2.${options.region}.amazonaws.com/`;

  async function call(target: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const body = JSON.stringify(payload);
    const headers = signAwsRequest({
      method: 'POST',
      url: endpoint,
      body,
      service: 'wafv2',
      region: options.region,
      credentials: options.credentials,
      headers: {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': `${WAF_TARGET_PREFIX}.${target}`,
      },
    });
    const response = await fetchImpl(endpoint, { method: 'POST', headers, body });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      let code = `HTTP_${response.status}`;
      try {
        const parsed = JSON.parse(detail) as { __type?: unknown };
        if (typeof parsed.__type === 'string' && parsed.__type.trim()) {
          code = parsed.__type.split('#').pop() ?? code;
        }
      } catch {
        // 非 JSON 错误体保持 HTTP 状态码
      }
      throw new WafApiError(
        `WAF ${target} 失败: HTTP ${response.status} ${detail.slice(0, 200)}`,
        response.status,
        code,
      );
    }
    return (await response.json()) as Record<string, unknown>;
  }

  return {
    async getAddresses() {
      const data = await call('GetIPSet', {
        Name: options.name,
        Scope: 'REGIONAL',
        Id: options.id,
      });
      const ipSet = (data['IPSet'] ?? {}) as Record<string, unknown>;
      const rawAddresses = ipSet['Addresses'];
      const addresses = Array.isArray(rawAddresses)
        ? rawAddresses.filter((item): item is string => typeof item === 'string')
        : [];
      const topLevelToken = data['LockToken'];
      const nestedToken = ipSet['LockToken'];
      const lockToken =
        typeof topLevelToken === 'string'
          ? topLevelToken
          : typeof nestedToken === 'string'
            ? nestedToken
            : '';
      return { addresses, lockToken };
    },
    async putAddresses(addresses: string[], lockToken: string) {
      await call('UpdateIPSet', {
        Name: options.name,
        Scope: 'REGIONAL',
        Id: options.id,
        Addresses: addresses,
        LockToken: lockToken,
      });
    },
  };
}
