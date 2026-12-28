# backend-api 验收要求

模块：`apps/server`（app → server，AWS Lambda + Aurora Serverless PostgreSQL）。
共享契约：[specs/contracts/api.md](../../contracts/api.md)。

## AC-SRV-01 类型契约与工程骨架

- 使用 TypeScript（strict），`apps/server/src/types.ts` 定义 `GitHubProfile`、`Profile`、`ApiError`、
  `HttpRequest`/`HttpResponse` 等类型，字段名与共享契约一致。
- `apps/server/package.json` 提供 `typecheck`、`test`、`build`、`dev` 脚本，依赖固定在 lockfile 之外的声明中；
  `tsconfig.json` 开启 strict、noUncheckedIndexedAccess。

## AC-SRV-02 校验与 GitHub 客户端

- `validateUsername` 按契约规则校验，返回规范化结果或错误原因。
- `validateProfileUpdate` 校验 `note`/`tags`，执行 trim、去重、长度与数量限制；未知字段忽略；两者都缺失时报错。
- `GitHubClient.fetchUser(username)` 调用 `GET {GITHUB_API_BASE_URL}/users/{username}`，携带约定请求头，
  8 秒超时，把 GitHub 响应映射为 `GitHubProfile`；GitHub 404 → `GITHUB_USER_NOT_FOUND`，
  429 或 403 且 rate limit 头/文案命中 → `GITHUB_RATE_LIMITED`，其余网络、超时、5xx、非法 JSON → `GITHUB_API_ERROR`。

## AC-SRV-03 数据层

- `db/schema.sql` 可重复执行，创建 `profiles` 表（字段与契约一致，1 参 `tags text[]`、时间戳、`lower(username)` 唯一索引）。
- `ProfileRepository` 接口包含：`list()`、`findByUsername(username)`、`upsertFromGithub(profile)`、
  `updateLocal(username, patch)`、`deleteByUsername(username)`。
- `PgProfileRepository` 使用 `pg` 参数化 SQL：`upsertFromGithub` 冲突时刷新 GitHub 字段并保留 `note`/`tags`、
  更新 `updated_at`，并区分新建与已存在；`updateLocal` 只更新传入字段并刷新 `updated_at`；
  查询用户名大小写不敏感；返回对象为契约 `Profile`（ISO 时间字符串）。

## AC-SRV-04 Lambda 入口与路由

- `createApp({ repository, github, corsOrigin })` 返回 `handle(request)`，可按契约路由与错误码处理。
- `handler.ts` 适配 API Gateway HTTP API v2 事件（`rawPath`、`requestContext.http.method`、
  `pathParameters`、`body`、`isBase64Encoded`），JSON 解析失败返回 `INVALID_JSON`。
- 所有响应带契约要求的 CORS 头；`OPTIONS` 返回 204；未知路由返回 404 `NOT_FOUND`；未捕获异常返回 500 `INTERNAL_ERROR`。
- 响应体中 `profile`/`items` 包装与契约一致；`DELETE` 成功返回 204 空体。

## AC-SRV-05 本地开发服务

- `local-server.ts` 启动 `node:http` 服务（`PORT` 默认 3000），复用 `createApp`。
- 配置了 `DB_HOST` 时使用 `PgProfileRepository`，否则使用内存仓储并在启动日志中明确提示（便于本地联调 UI）；Lambda 入口未配置 `DB_HOST` 时默认拒绝数据读写返回带 CORS 的 500 `INTERNAL_ERROR`，仅 `ALLOW_MEMORY_STORE=true` 时允许内存仓储（避免假成功与数据丢失）。
- PostgreSQL 连接池默认开启证书与主机名校验（可选 `DB_SSL_CA`），并注册 `error` 事件监听防止空闲连接异常终止进程。
- `scripts/build.mjs` 用 esbuild 把 `handler.ts` 打包为 `dist/handler.mjs`（Node 20、ESM，包含 `pg` 等运行依赖，仅 `pg-native` 保持 external）。

## AC-SRV-06 测试与检查

- `apps/server/test/*.test.ts` 使用 Node 内置 test runner（TypeScript 直接运行），覆盖：
  校验规则、GitHub 客户端成功/404/429/超时/5xx、内存与 SQL 仓储契约（含 UPSERT 保留本地字段）、
  全部路由的成功与错误分支、CORS/OPTIONS、API Gateway v2 事件适配。
- `apps/server/scripts/check.mjs` 顺序执行 typecheck、test、build，任一失败返回非零。
- 检查不依赖真实网络与真实数据库。
