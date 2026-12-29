import { createHash, createHmac } from 'node:crypto';

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface SignAwsRequestInput {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  service: string;
  region: string;
  credentials: AwsCredentials;
  now?: Date;
}

/** 从环境变量读取 Lambda/本地提供的临时或长期凭证；缺少关键字段返回 undefined。 */
export function loadAwsCredentials(env: NodeJS.ProcessEnv = process.env): AwsCredentials | undefined {
  const accessKeyId = env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return undefined;
  const sessionToken = env.AWS_SESSION_TOKEN?.trim();
  return sessionToken
    ? { accessKeyId, secretAccessKey, sessionToken }
    : { accessKeyId, secretAccessKey };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function formatAmzDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function normalizeHeaderValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function canonicalQueryString(searchParams: URLSearchParams): string {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of searchParams.entries()) {
    entries.push([encodeRfc3986(key), encodeRfc3986(value)]);
  }
  entries.sort(([leftKey, leftValue], [rightKey, rightValue]) => {
    if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1;
    if (leftValue === rightValue) return 0;
    return leftValue < rightValue ? -1 : 1;
  });
  return entries.map(([key, value]) => `${key}=${value}`).join('&');
}

/**
 * AWS Signature Version 4 签名：不依赖 SDK，供 EventBridge、WAFv2、CloudWatch 的 REST/JSON 调用复用。
 * 返回包含 host、x-amz-date、authorization 等全部待发送请求头（键名统一小写）。
 */
export function signAwsRequest(input: SignAwsRequestInput): Record<string, string> {
  const url = new URL(input.url);
  const method = input.method.toUpperCase();
  const body = input.body ?? '';
  const now = input.now ?? new Date();
  const amzDate = formatAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);

  const merged = new Map<string, string>();
  for (const [key, value] of Object.entries(input.headers ?? {})) {
    merged.set(key.toLowerCase(), normalizeHeaderValue(value));
  }
  merged.set('host', url.host);
  merged.set('x-amz-date', amzDate);
  merged.set('x-amz-content-sha256', payloadHash);
  if (input.credentials.sessionToken) {
    merged.set('x-amz-security-token', input.credentials.sessionToken);
  }

  const headerNames = [...merged.keys()].sort();
  const canonicalHeaders = headerNames
    .map((name) => `${name}:${merged.get(name) ?? ''}\n`)
    .join('');
  const signedHeaders = headerNames.join(';');
  const canonicalRequest = [
    method,
    url.pathname || '/',
    canonicalQueryString(url.searchParams),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const dateKey = hmac(`AWS4${input.credentials.secretAccessKey}`, dateStamp);
  const regionKey = hmac(dateKey, input.region);
  const serviceKey = hmac(regionKey, input.service);
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  const result: Record<string, string> = {};
  for (const name of headerNames) result[name] = merged.get(name) ?? '';
  result['authorization'] =
    `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return result;
}
