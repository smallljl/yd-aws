import { signAwsRequest, type AwsCredentials } from '../aws/sigv4.ts';
import type { BlacklistAction } from './blacklist.ts';

export interface BlacklistStateRecord {
  ip: string;
  version: string;
  eventId: string;
  action: BlacklistAction;
}

/** 每个 IP 的最新黑名单事件版本存储，用于拒绝乱序/过期事件并支持同事件幂等重试。 */
export interface BlacklistStateStore {
  /**
   * 条件写入事件版本：仅当版本更新，或版本相同且 eventId 相同（同事件重试）时返回 true；
   * 等版本但不同事件、或更旧版本返回 false。
   */
  claim(record: BlacklistStateRecord): Promise<boolean>;
  /** 读取该 IP 当前持久化的最新状态，不存在时返回 null。 */
  getLatest(ip: string): Promise<BlacklistStateRecord | null>;
}

export interface DynamoBlacklistStateOptions {
  tableName: string;
  region: string;
  credentials: AwsCredentials;
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

interface DynamoErrorBody {
  __type?: string;
  message?: string;
}

interface DynamoItem {
  ip?: { S?: string };
  version?: { S?: string };
  eventId?: { S?: string };
  action?: { S?: string };
}

async function parseDynamoError(response: Response): Promise<string> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    // 读取错误响应失败时仅返回 HTTP 状态
  }
  try {
    return (JSON.parse(text) as DynamoErrorBody).__type ?? '';
  } catch {
    return '';
  }
}

function parseRecord(ip: string, item: DynamoItem | undefined): BlacklistStateRecord | null {
  const version = item?.version?.S;
  const eventId = item?.eventId?.S;
  const action = item?.action?.S;
  if (!version || !eventId || (action !== 'block' && action !== 'unblock')) return null;
  return { ip, version, eventId, action };
}

/** 使用 DynamoDB 条件 UpdateItem/GetItem 持久化每个 IP 的最新期望状态。 */
export function createDynamoBlacklistStateStore(
  options: DynamoBlacklistStateOptions,
): BlacklistStateStore {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? `https://dynamodb.${options.region}.amazonaws.com/`;
  const call = async (target: string, payload: unknown): Promise<Response> => {
    const body = JSON.stringify(payload);
    const headers = signAwsRequest({
      method: 'POST',
      url: endpoint,
      body,
      service: 'dynamodb',
      region: options.region,
      credentials: options.credentials,
      headers: {
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': `DynamoDB_20120810.${target}`,
      },
    });
    return fetchImpl(endpoint, { method: 'POST', headers, body });
  };

  return {
    async claim(record: BlacklistStateRecord): Promise<boolean> {
      let response: Response;
      try {
        response = await call('UpdateItem', {
          TableName: options.tableName,
          Key: { ip: { S: record.ip } },
          UpdateExpression: 'SET version = :version, eventId = :eventId, action = :action',
          ConditionExpression:
            'attribute_not_exists(version) OR version < :version OR (version = :version AND eventId = :eventId)',
          ExpressionAttributeValues: {
            ':version': { S: record.version },
            ':eventId': { S: record.eventId },
            ':action': { S: record.action },
          },
        });
      } catch (error) {
        throw new Error(
          `DynamoDB 黑名单版本更新失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.ok) return true;
      const code = await parseDynamoError(response);
      if (response.status === 400 && code.includes('ConditionalCheckFailedException')) {
        return false;
      }
      throw new Error(`DynamoDB 黑名单版本更新失败: HTTP ${response.status} ${code}`.trim());
    },

    async getLatest(ip: string): Promise<BlacklistStateRecord | null> {
      let response: Response;
      try {
        response = await call('GetItem', {
          TableName: options.tableName,
          Key: { ip: { S: ip } },
          ConsistentRead: true,
        });
      } catch (error) {
        throw new Error(
          `DynamoDB 黑名单状态读取失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!response.ok) {
        const code = await parseDynamoError(response);
        throw new Error(`DynamoDB 黑名单状态读取失败: HTTP ${response.status} ${code}`.trim());
      }
      let body: { Item?: DynamoItem };
      try {
        body = (await response.json()) as { Item?: DynamoItem };
      } catch {
        throw new Error('DynamoDB 黑名单状态读取失败: 响应不是合法 JSON');
      }
      return parseRecord(ip, body.Item);
    },
  };
}
