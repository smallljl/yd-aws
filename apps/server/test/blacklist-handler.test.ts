import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { handleBlacklistEvent, handler } from '../src/blacklist-handler.ts';
import {
  BLACKLIST_IP_SET_PLACEHOLDER,
  createBlacklistService,
} from '../src/security/blacklist.ts';
import {
  createDynamoBlacklistStateStore,
  type BlacklistStateRecord,
} from '../src/security/blacklist-state.ts';
import {
  createWafIpSetClient,
  WafApiError,
  type WafIpSetClient,
} from '../src/security/waf-client.ts';
import { ApiError } from '../src/types.ts';

const credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'test-secret' };

function fakeWaf(): { waf: WafIpSetClient; calls: Array<{ addresses: string[]; lockToken: string }> } {
  const calls: Array<{ addresses: string[]; lockToken: string }> = [];
  return {
    calls,
    waf: {
      async getAddresses() {
        return { addresses: [BLACKLIST_IP_SET_PLACEHOLDER, '203.0.113.5/32'], lockToken: 'lock-1' };
      },
      async putAddresses(addresses, lockToken) {
        calls.push({ addresses, lockToken });
      },
    },
  };
}

describe('EventBridge 业务黑名单消费处理器', () => {
  test('block 与 unblock 更新 WAF IPSet 并保留占位地址', async () => {
    const { waf, calls } = fakeWaf();
    const event = { detail: { ip: '198.51.100.9', action: 'block', reason: '扫描' } };
    const result = await handleBlacklistEvent(event, { waf });
    assert.equal(result.processed, true);
    assert.equal(result.ip, '198.51.100.9/32');
    assert.deepEqual(result.addresses, [
      '192.0.2.1/32',
      '198.51.100.9/32',
      '203.0.113.5/32',
    ]);
    assert.deepEqual(calls[0], {
      addresses: ['192.0.2.1/32', '198.51.100.9/32', '203.0.113.5/32'],
      lockToken: 'lock-1',
    });

    const removed = await handleBlacklistEvent(
      { detail: { ip: '203.0.113.5/32', action: 'unblock' } },
      { waf },
    );
    assert.deepEqual(removed.addresses, ['192.0.2.1/32']);
    assert.deepEqual(calls[1], { addresses: ['192.0.2.1/32'], lockToken: 'lock-1' });
  });

  test('乐观锁冲突时重新读取并重试，其余错误继续抛出', async () => {
    let reads = 0;
    const writes: string[][] = [];
    const retryWaf: WafIpSetClient = {
      async getAddresses() {
        reads += 1;
        return {
          addresses:
            reads === 1
              ? [BLACKLIST_IP_SET_PLACEHOLDER]
              : [BLACKLIST_IP_SET_PLACEHOLDER, '198.51.100.44/32'],
          lockToken: `lock-${reads}`,
        };
      },
      async putAddresses(addresses, lockToken) {
        if (reads === 1) {
          throw new WafApiError('WAF UpdateIPSet 失败: HTTP 400', 400, 'WAFOptimisticLockException');
        }
        assert.equal(lockToken, 'lock-2');
        writes.push(addresses);
      },
    };
    const result = await handleBlacklistEvent(
      { detail: { ip: '203.0.113.20', action: 'block' } },
      { waf: retryWaf },
    );
    assert.equal(reads, 2);
    assert.deepEqual(writes[0], [
      '192.0.2.1/32',
      '198.51.100.44/32',
      '203.0.113.20/32',
    ]);
    assert.deepEqual(result.addresses, writes[0]);

    const brokenWaf: WafIpSetClient = {
      async getAddresses() {
        return { addresses: [BLACKLIST_IP_SET_PLACEHOLDER], lockToken: 'lock' };
      },
      async putAddresses() {
        throw new WafApiError('WAF UpdateIPSet 失败: HTTP 500', 500, 'InternalFailure');
      },
    };
    await assert.rejects(
      handleBlacklistEvent({ detail: { ip: '203.0.113.20', action: 'block' } }, { waf: brokenWaf }),
      WafApiError,
    );
  });

  test('旧版本与等版本不同事件被拒绝，同 eventId 重试幂等', async () => {
    const { waf, calls } = fakeWaf();
    const records = new Map<string, BlacklistStateRecord>();
    const stateStore = {
      async claim(record: BlacklistStateRecord) {
        const current = records.get(record.ip);
        if (
          current &&
          (record.version < current.version ||
            (record.version === current.version && record.eventId !== current.eventId))
        ) {
          return false;
        }
        records.set(record.ip, record);
        return true;
      },
      async getLatest(ip: string) {
        return records.get(ip) ?? null;
      },
    };
    records.set('203.0.113.5/32', {
      ip: '203.0.113.5/32',
      version: '2026-03-01T10:00:00.000Z',
      eventId: 'event-new',
      action: 'block',
    });
    const stale = await handleBlacklistEvent(
      {
        detail: {
          ip: '203.0.113.5',
          action: 'unblock',
          requestedAt: '2026-03-01T09:59:59.000Z',
          eventId: 'event-old',
        },
      },
      { waf, stateStore },
    );
    assert.deepEqual(stale, {
      processed: false,
      ip: '203.0.113.5/32',
      action: 'unblock',
      reason: 'STALE_EVENT',
    });
    const sameVersionOtherEvent = await handleBlacklistEvent(
      {
        detail: {
          ip: '203.0.113.5',
          action: 'unblock',
          requestedAt: '2026-03-01T10:00:00.000Z',
          eventId: 'event-other',
        },
      },
      { waf, stateStore },
    );
    assert.equal(sameVersionOtherEvent.reason, 'STALE_EVENT');
    assert.equal(calls.length, 0);

    const retry = await handleBlacklistEvent(
      {
        detail: {
          ip: '203.0.113.5',
          action: 'block',
          requestedAt: '2026-03-01T10:00:00Z',
          eventId: 'event-new',
        },
      },
      { waf, stateStore },
    );
    assert.equal(retry.processed, true);
    assert.equal(calls.length, 1);

    await assert.rejects(
      handleBlacklistEvent(
        { detail: { ip: '203.0.113.5', action: 'block', requestedAt: '2026-03-01T10:00:00Z' } },
        { waf, stateStore },
      ),
      (error: unknown) => error instanceof ApiError && error.code === 'VALIDATION_ERROR',
    );
  });

  test('交错执行时延迟旧事件会按持久化最新状态收敛，不撤销新操作', async () => {
    const records = new Map<string, BlacklistStateRecord>();
    const stateStore = {
      async claim(record: BlacklistStateRecord) {
        const current = records.get(record.ip);
        if (
          current &&
          (record.version < current.version ||
            (record.version === current.version && record.eventId !== current.eventId))
        ) {
          return false;
        }
        records.set(record.ip, record);
        return true;
      },
      async getLatest(ip: string) {
        return records.get(ip) ?? null;
      },
    };
    let addresses = new Set<string>([BLACKLIST_IP_SET_PLACEHOLDER]);
    let releaseOldPut: (() => void) | undefined;
    const oldPutGate = new Promise<void>((resolve) => {
      releaseOldPut = resolve;
    });
    const writes: string[][] = [];
    const waf: WafIpSetClient = {
      async getAddresses() {
        return { addresses: [...addresses], lockToken: 'lock' };
      },
      async putAddresses(next, _lockToken) {
        const writeIndex = writes.length;
        writes.push(next);
        if (writeIndex === 0) await oldPutGate;
        addresses = new Set(next);
      },
    };

    const oldEvent = handleBlacklistEvent(
      {
        detail: {
          ip: '203.0.113.5',
          action: 'unblock',
          requestedAt: '2026-03-01T10:00:00.000Z',
          eventId: 'event-old',
        },
      },
      { waf, stateStore },
    );
    while (writes.length === 0) await new Promise((resolve) => setImmediate(resolve));

    const newEvent = await handleBlacklistEvent(
      {
        detail: {
          ip: '203.0.113.5',
          action: 'block',
          requestedAt: '2026-03-01T10:00:01.000Z',
          eventId: 'event-new',
        },
      },
      { waf, stateStore },
    );
    assert.equal(newEvent.processed, true);
    assert.ok(addresses.has('203.0.113.5/32'));

    releaseOldPut?.();
    const oldResult = await oldEvent;
    assert.equal(oldResult.processed, true);
    assert.ok(writes.length >= 3);
    assert.ok(addresses.has('203.0.113.5/32'));
    assert.equal(oldResult.action, 'block');
  });

  test('DynamoDB 版本存储条件写入、等版本事件Id判断与读取', async () => {
    const requests: Array<{ target: string; body: Record<string, unknown> }> = [];
    let mode: 'ok' | 'stale' | 'error' | 'get' = 'ok';
    const store = createDynamoBlacklistStateStore({
      tableName: 'yd-blacklist-state',
      region: 'ap-southeast-2',
      credentials,
      fetchImpl: (async (_input: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const target = headers['x-amz-target'] ?? '';
        requests.push({
          target,
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        if (target.endsWith('GetItem')) {
          if (mode === 'error') return new Response('{}', { status: 500 });
          return new Response(
            mode === 'get'
              ? JSON.stringify({
                  Item: {
                    version: { S: '2026-03-01T10:00:00.000Z' },
                    eventId: { S: 'event-a' },
                    action: { S: 'block' },
                  },
                })
              : '{}',
            { status: 200 },
          );
        }
        if (mode === 'ok') return new Response('{}', { status: 200 });
        if (mode === 'stale') {
          return new Response(
            JSON.stringify({
              __type: 'com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException',
            }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify({ __type: 'InternalServerError' }), { status: 500 });
      }) as typeof fetch,
    });
    const record = {
      ip: '203.0.113.5/32',
      version: '2026-03-01T10:00:00.000Z',
      eventId: 'event-a',
      action: 'block' as const,
    };

    assert.equal(await store.claim(record), true);
    assert.equal(requests[0]?.target, 'DynamoDB_20120810.UpdateItem');
    assert.deepEqual(requests[0]?.body['Key'], { ip: { S: '203.0.113.5/32' } });
    const condition = String(requests[0]?.body['ConditionExpression']);
    assert.match(condition, /attribute_not_exists\(version\)/);
    assert.match(condition, /version = :version AND eventId = :eventId/);
    const values = requests[0]?.body['ExpressionAttributeValues'] as Record<string, { S: string }>;
    assert.equal(values[':eventId']?.S, 'event-a');
    assert.equal(values[':action']?.S, 'block');

    mode = 'stale';
    assert.equal(await store.claim({ ...record, eventId: 'event-b', action: 'unblock' }), false);
    mode = 'error';
    await assert.rejects(
      store.claim({ ...record, version: '2026-03-01T11:00:00.000Z' }),
      /HTTP 500/,
    );

    mode = 'get';
    assert.deepEqual(await store.getLatest('203.0.113.5/32'), record);
    mode = 'ok';
    assert.equal(await store.getLatest('203.0.113.5/32'), null);
  });

  test('Lambda handler 对不可重试校验错误返回未处理，对 AWS 错误重新抛出', async () => {
    const previous = { ...process.env };
    try {
      process.env.BUSINESS_BLACKLIST_IP_SET_NAME = 'yd-blacklist';
      process.env.BUSINESS_BLACKLIST_IP_SET_ID = 'set-1';
      process.env.AWS_REGION = 'ap-southeast-2';
      process.env.AWS_ACCESS_KEY_ID = 'AKIDEXAMPLE';
      process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';

      const invalid = await handler({ detail: { ip: 'bad', action: 'block' } });
      assert.deepEqual(invalid, { processed: false, reason: 'INVALID_EVENT' });

      const originalFetch = globalThis.fetch;
      let call = 0;
      globalThis.fetch = (async () => {
        call += 1;
        if (call === 1) {
          return new Response(
            JSON.stringify({ IPSet: { Addresses: [BLACKLIST_IP_SET_PLACEHOLDER], LockToken: 'l' } }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ __type: 'InternalFailure', message: 'boom' }), {
          status: 500,
        });
      }) as typeof fetch;
      try {
        await assert.rejects(
          handler({ detail: { ip: '203.0.113.20', action: 'block' } }),
          WafApiError,
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in previous)) delete process.env[key];
      }
      Object.assign(process.env, previous);
    }
  });

  test('缺少 WAF 配置返回未处理，非法事件抛出校验错误', async () => {
    const skipped = await handleBlacklistEvent({ detail: { ip: '198.51.100.9', action: 'block' } });
    assert.equal(skipped.processed, false);
    assert.equal(skipped.reason, 'WAF_IPSET_NOT_CONFIGURED');

    await assert.rejects(
      handleBlacklistEvent(null),
      (error: unknown) => error instanceof ApiError && error.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      handleBlacklistEvent({ detail: { ip: 'bad', action: 'block' } }),
      (error: unknown) => error instanceof ApiError && error.code === 'VALIDATION_ERROR',
    );
    await assert.rejects(
      handleBlacklistEvent({ detail: { ip: '198.51.100.9', action: 'drop' } }),
      (error: unknown) => error instanceof ApiError && error.code === 'VALIDATION_ERROR',
    );
  });

  test('WAF IPSet 客户端使用 SigV4 JSON API 读取与更新', async () => {
    const requests: Array<{ target: string; body: Record<string, unknown>; auth: string }> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push({ target: headers['x-amz-target'] ?? '', body, auth: headers['authorization'] ?? '' });
      if (body['Addresses'] === undefined) {
        return new Response(
          JSON.stringify({
            IPSet: { Addresses: [BLACKLIST_IP_SET_PLACEHOLDER], LockToken: 'lock-1' },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ LockToken: 'lock-2' }), { status: 200 });
    };
    const client = createWafIpSetClient({
      name: 'yd-github-profiles-prod-blacklist',
      id: 'set-1',
      region: 'ap-southeast-2',
      credentials,
      fetchImpl,
    });
    const read = await client.getAddresses();
    assert.deepEqual(read, { addresses: [BLACKLIST_IP_SET_PLACEHOLDER], lockToken: 'lock-1' });
    assert.equal(requests[0]?.target, 'AWSWAF_20190729.GetIPSet');
    assert.match(requests[0]?.auth ?? '', /\/wafv2\/aws4_request/);
    assert.equal(requests[0]?.body['Name'], 'yd-github-profiles-prod-blacklist');
    assert.equal(requests[0]?.body['Scope'], 'REGIONAL');

    await client.putAddresses(['192.0.2.1/32', '203.0.113.9/32'], 'lock-1');
    assert.equal(requests[1]?.target, 'AWSWAF_20190729.UpdateIPSet');
    assert.deepEqual(requests[1]?.body['Addresses'], ['192.0.2.1/32', '203.0.113.9/32']);
    assert.equal(requests[1]?.body['LockToken'], 'lock-1');

    const broken = createWafIpSetClient({
      name: 'set',
      id: 'set-1',
      region: 'ap-southeast-2',
      credentials,
      fetchImpl: async () => new Response('denied', { status: 403 }),
    });
    await assert.rejects(broken.getAddresses(), /WAF GetIPSet 失败: HTTP 403/);

    const service = createBlacklistService({
      region: 'ap-southeast-2',
      credentials,
      waf: {
        async getAddresses() {
          return { addresses: [BLACKLIST_IP_SET_PLACEHOLDER, '198.51.100.20/32'], lockToken: 'l' };
        },
        async putAddresses() {},
      },
    });
    assert.deepEqual(await service.list(), { source: 'waf', items: [{ ip: '198.51.100.20/32' }] });
  });
});
