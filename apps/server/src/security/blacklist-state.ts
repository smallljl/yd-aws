import { signAwsRequest, type AwsCredentials } from '../aws/sigv4.ts';

/** 每个 IP 的最新黑名单事件版本存储，用于拒绝 EventBridge 乱序/过期的旧事件。 */
export interface BlacklistStateStore {
  /** 仅当 incoming 版本不早于已存版本时返回 true；同一事件重试幂等通过，旧事件返回 false。 */
  claim(ip: string, requestedAt: string): Promise<boolean>;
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

/** 使用 DynamoDB UpdateItem 条件表达式持久化 IP 最新操作时间版本。 */
export function createDynamoBlacklistStateStore(
  options: DynamoBlacklistStateOptions,
): BlacklistStateStore {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? `https://dynamodb.${options.region}.amazonaws.com/`;
  return {
    async claim(ip: string, requestedAt: string): Promise<boolean> {
      const body = JSON.stringify({
        TableName: options.tableName,
        Key: { ip: { S: ip } },
        UpdateExpression: 'SET version = :version, updatedAt = :version',
        ConditionExpression: 'attribute_not_exists(version) OR version <= :version',
        ExpressionAttributeValues: { ':version': { S: requestedAt } },
      });
      const headers = signAwsRequest({
        method: 'POST',
        url: endpoint,
        body,
        service: 'dynamodb',
        region: options.region,
        credentials: options.credentials,
        headers: {
          'content-type': 'application/x-amz-json-1.0',
          'x-amz-target': 'DynamoDB_20120810.UpdateItem',
        },
      });
      let response: Response;
      try {
        response = await fetchImpl(endpoint, { method: 'POST', headers, body });
      } catch (error) {
        throw new Error(
          `DynamoDB 黑名单版本更新失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.ok) return true;
      let text = '';
      try {
        text = await response.text();
      } catch {
        // 读取错误响应失败时按 HTTP 状态处理
      }
      let errorBody: DynamoErrorBody = {};
      try {
        errorBody = JSON.parse(text) as DynamoErrorBody;
      } catch {
        // 非 JSON 错误响应
      }
      const code = errorBody.__type ?? '';
      if (response.status === 400 && code.includes('ConditionalCheckFailedException')) {
        return false;
      }
      throw new Error(`DynamoDB 黑名单版本更新失败: HTTP ${response.status} ${code}`.trim());
    },
  };
}
