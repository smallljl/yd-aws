import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import { loadAwsCredentials, signAwsRequest } from '../src/aws/sigv4.ts';

const credentials = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
};

describe('AWS SigV4 签名', () => {
  test('loadAwsCredentials 读取环境变量并处理会话令牌', () => {
    assert.equal(loadAwsCredentials({}), undefined);
    assert.deepEqual(
      loadAwsCredentials({ AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b' }),
      { accessKeyId: 'a', secretAccessKey: 'b' },
    );
    assert.deepEqual(
      loadAwsCredentials({
        AWS_ACCESS_KEY_ID: 'a',
        AWS_SECRET_ACCESS_KEY: 'b',
        AWS_SESSION_TOKEN: 'c',
      }),
      { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c' },
    );
  });

  test('signAwsRequest 生成标准请求头且查询参数排序不影响签名', () => {
    const now = new Date('2026-12-29T04:45:47.930Z');
    const body = '{"ok":true}';
    const base = {
      method: 'post',
      headers: { 'Content-Type': 'application/x-amz-json-1.1' },
      body,
      service: 'events',
      region: 'ap-southeast-2',
      credentials,
      now,
    };
    const first = signAwsRequest({ ...base, url: 'https://events.ap-southeast-2.amazonaws.com/?b=2&a=1' });
    assert.equal(first['x-amz-date'], '20261229T044547Z');
    assert.equal(first['host'], 'events.ap-southeast-2.amazonaws.com');
    assert.equal(first['content-type'], 'application/x-amz-json-1.1');
    assert.equal(
      first['x-amz-content-sha256'],
      createHash('sha256').update(body).digest('hex'),
    );
    assert.match(
      first['authorization'] ?? '',
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261229\/ap-southeast-2\/events\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );

    const reordered = signAwsRequest({
      ...base,
      url: 'https://events.ap-southeast-2.amazonaws.com/?a=1&b=2',
    });
    assert.equal(reordered['authorization'], first['authorization']);

    const otherBody = signAwsRequest({
      ...base,
      body: '{"ok":false}',
      url: 'https://events.ap-southeast-2.amazonaws.com/?a=1&b=2',
    });
    assert.notEqual(otherBody['authorization'], first['authorization']);

    const withToken = signAwsRequest({
      ...base,
      url: 'https://events.ap-southeast-2.amazonaws.com/',
      credentials: { ...credentials, sessionToken: 'session-token' },
    });
    assert.equal(withToken['x-amz-security-token'], 'session-token');
    assert.match(withToken['authorization'] ?? '', /x-amz-security-token/);
  });
});
