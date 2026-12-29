import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  BLACKLIST_IP_SET_PLACEHOLDER,
  createBlacklistService,
  normalizeBlacklistIp,
} from '../src/security/blacklist.ts';
import type { WafIpSetClient } from '../src/security/waf-client.ts';
import { ApiError } from '../src/types.ts';

const credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'test-secret' };

function isApiError(code: string, status?: number) {
  return (error: unknown): boolean =>
    error instanceof ApiError && error.code === code && (status === undefined || error.statusCode === status);
}

describe('业务黑名单校验与服务', () => {
  test('normalizeBlacklistIp 规范化 IPv4 与 CIDR 并拒绝非法输入', () => {
    assert.equal(normalizeBlacklistIp('203.0.113.9'), '203.0.113.9/32');
    assert.equal(normalizeBlacklistIp(' 203.0.113.9/24 '), '203.0.113.9/24');
    for (const invalid of ['', '1.2.3', '1.2.3.256', '01.2.3.4', '1.2.3.4/0', '1.2.3.4/33', '1.2.3.4/24/1', 123]) {
      assert.throws(() => normalizeBlacklistIp(invalid), isApiError('VALIDATION_ERROR', 400));
    }
  });

  test('内存模式支持拉黑、幂等与移出，并校验原因长度', async () => {
    const service = createBlacklistService({
      region: 'ap-southeast-2',
      now: () => new Date('2026-12-29T05:00:00.000Z'),
    });
    const blocked = await service.update({ ip: '203.0.113.9', action: 'block', reason: ' 暴力探测 ' });
    assert.deepEqual(blocked, {
      accepted: true,
      mode: 'memory',
      entry: {
        ip: '203.0.113.9/32',
        action: 'block',
        reason: '暴力探测',
        requestedAt: '2026-12-29T05:00:00.000Z',
      },
    });
    assert.deepEqual(await service.list(), {
      source: 'memory',
      items: [{ ip: '203.0.113.9/32', reason: '暴力探测' }],
    });
    await service.update({ ip: '203.0.113.9', action: 'unblock' });
    assert.deepEqual(await service.list(), { source: 'memory', items: [] });
    await assert.rejects(service.update('bad'), isApiError('VALIDATION_ERROR', 400));
    await assert.rejects(
      service.update({ ip: '203.0.113.9', action: 'drop' }),
      isApiError('VALIDATION_ERROR', 400),
    );
    await assert.rejects(
      service.update({ ip: '203.0.113.9', action: 'block', reason: 'x'.repeat(201) }),
      isApiError('VALIDATION_ERROR', 400),
    );
  });

  test('EventBridge 模式发布事件并映射失败', async () => {
    let captured: { url: string; headers: Record<string, string>; body: string } | undefined;
    const fetchImpl: typeof fetch = async (input, init) => {
      captured = {
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ''),
      };
      return new Response(JSON.stringify({ FailedEntryCount: 0, Entries: [{ EventId: 'evt-1' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const service = createBlacklistService({
      region: 'ap-southeast-2',
      eventBusName: 'yd-profiles-security-bus',
      credentials,
      fetchImpl,
      now: () => new Date('2026-12-29T05:00:00.000Z'),
    });
    const result = await service.update({ ip: '198.51.100.7', action: 'block', reason: '扫描' });
    assert.equal(result.mode, 'eventbridge');
    assert.ok(captured);
    assert.equal(captured.url, 'https://events.ap-southeast-2.amazonaws.com/');
    assert.equal(captured.headers['x-amz-target'], 'AWSEvents.PutEvents');
    assert.match(captured.headers['authorization'] ?? '', /Credential=AKIDEXAMPLE\/20261229\/ap-southeast-2\/events\/aws4_request/);
    const body = JSON.parse(captured.body) as {
      Entries: Array<{ Source: string; DetailType: string; EventBusName: string; Detail: string }>;
    };
    assert.equal(body.Entries[0]?.Source, 'yd.profiles.security');
    assert.equal(body.Entries[0]?.DetailType, 'BusinessBlacklistUpdated');
    assert.equal(body.Entries[0]?.EventBusName, 'yd-profiles-security-bus');
    const detail = JSON.parse(body.Entries[0]?.Detail ?? '{}') as Record<string, string>;
    assert.equal(detail['ip'], '198.51.100.7/32');
    assert.equal(detail['action'], 'block');
    assert.match(detail['eventId'] ?? '', /^[0-9a-f-]{36}$/);

    const failing = createBlacklistService({
      region: 'ap-southeast-2',
      eventBusName: 'yd-profiles-security-bus',
      credentials,
      fetchImpl: async () => new Response('{}', { status: 500 }),
    });
    await assert.rejects(
      failing.update({ ip: '198.51.100.7', action: 'block' }),
      isApiError('SECURITY_EVENT_FAILED', 502),
    );

    const failedEntry = createBlacklistService({
      region: 'ap-southeast-2',
      eventBusName: 'yd-profiles-security-bus',
      credentials,
      fetchImpl: async () => new Response(JSON.stringify({ FailedEntryCount: 1 }), { status: 200 }),
    });
    await assert.rejects(
      failedEntry.update({ ip: '198.51.100.7', action: 'block' }),
      isApiError('SECURITY_EVENT_FAILED', 502),
    );

    const noCredentials = createBlacklistService({
      region: 'ap-southeast-2',
      eventBusName: 'yd-profiles-security-bus',
      fetchImpl,
    });
    assert.equal((await noCredentials.update({ ip: '198.51.100.7', action: 'block' })).mode, 'memory');
  });

  test('WAF IPSet 模式读取地址时过滤占位地址并映射读取失败', async () => {
    const waf: WafIpSetClient = {
      async getAddresses() {
        return { addresses: [BLACKLIST_IP_SET_PLACEHOLDER, '203.0.113.10/32'], lockToken: 'lock' };
      },
      async putAddresses() {},
    };
    const service = createBlacklistService({ region: 'ap-southeast-2', credentials, waf });
    assert.deepEqual(await service.list(), { source: 'waf', items: [{ ip: '203.0.113.10/32' }] });

    const broken = createBlacklistService({
      region: 'ap-southeast-2',
      credentials,
      waf: {
        async getAddresses() {
          throw new Error('denied');
        },
        async putAddresses() {},
      },
    });
    await assert.rejects(broken.list(), isApiError('WAF_UNAVAILABLE', 502));
  });
});
