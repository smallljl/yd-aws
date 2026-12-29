import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { buildHttpResponse, createApp, type App } from './app.ts';
import { loadConfig } from './config.ts';
import { createGitHubClient } from './github.ts';
import {
  InMemoryProfileRepository,
  PgProfileRepository,
  createPgPoolAsync,
  type ProfileRepository,
} from './repository.ts';
import { createSecurityRuntime } from './security/runtime.ts';

const MAX_BODY_BYTES = 1024 * 1024;

async function readBody(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error('请求体超过 1MB 限制');
    }
    chunks.push(buffer);
  }
  if (size === 0) return null;
  return Buffer.concat(chunks).toString('utf8');
}

/** 启动本地 HTTP 服务，复用 Lambda 的 createApp 路由逻辑。 */
async function main(): Promise<void> {
  const config = loadConfig();
  const github = createGitHubClient({
    baseUrl: config.githubApiBaseUrl,
    token: config.githubToken,
  });

  let repository: ProfileRepository;
  let storeLabel: string;
  if (config.dbHost) {
    const pool = await createPgPoolAsync(config, (error) => {
      console.error('PostgreSQL 连接池异常', error.message);
    });
    repository = new PgProfileRepository(pool);
    storeLabel = `PostgreSQL ${config.dbHost}:${config.dbPort}/${config.dbName}`;
  } else {
    repository = new InMemoryProfileRepository();
    storeLabel = '内存仓储（未配置 DB_HOST，重启后数据丢失）';
  }

  const app: App = createApp({
    repository,
    github,
    corsOrigin: config.corsOrigin,
    writeKey: config.writeKey,
    writeAuthRequired: Boolean(config.dbHost),
    security: createSecurityRuntime(config),
  });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const method = req.method ?? 'GET';
      const path = req.url ?? '/';
      let body: string | null;
      try {
        body = await readBody(req);
      } catch (error) {
        const message = error instanceof Error ? error.message : '读取请求体失败';
        const response = buildHttpResponse(
          { statusCode: 400, body: { error: 'VALIDATION_ERROR', message } },
          app.corsOrigin,
        );
        res.writeHead(response.statusCode, response.headers);
        res.end(response.body);
        return;
      }
      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers[key] = value;
        else if (Array.isArray(value)) headers[key] = value.join(', ');
      }
      const result = await app.handle({ method, path, body, headers });
      const response = buildHttpResponse(result, app.corsOrigin);
      res.writeHead(response.statusCode, response.headers);
      res.end(response.body);
    } catch (error) {
      console.error('本地服务未捕获异常', error);
      if (!res.headersSent) {
        const response = buildHttpResponse(
          { statusCode: 500, body: { error: 'INTERNAL_ERROR', message: '服务器内部错误' } },
          app.corsOrigin,
        );
        res.writeHead(response.statusCode, response.headers);
        res.end(response.body);
      } else {
        res.end();
      }
    }
  });

  server.listen(config.port, () => {
    console.info(`本地 API 服务已启动: http://localhost:${config.port}`);
    console.info(`数据存储: ${storeLabel}`);
    console.info(`GitHub API: ${config.githubApiBaseUrl}`);
  });
}

main().catch((error) => {
  console.error('本地服务启动失败', error);
  process.exitCode = 1;
});
