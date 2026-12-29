# 共享契约：GitHub Profiles REST API

所有模块（`apps/server`、`apps/app-view`、`apps/android`）共用本契约，实现时不得单方面改动字段名。

## 通用约定

- 传输：HTTPS JSON，UTF-8，请求与响应 `Content-Type: application/json`（204 除外）。
- 部署入口：CloudFront 前端同源 `/api/*` 行为转发到 API Gateway（HTTP API 或带区域 WAF 的 REST API 阶段）→ Lambda；
  Lambda 同时兼容无前缀路径（`/profiles`）与 `/api` 前缀路径（`/api/profiles`）。前端生产构建默认
  `NEXT_PUBLIC_API_BASE_URL=/api`，本地开发默认 `http://localhost:3000`。
- 内部 Go 数据服务（`apps/go-service`，由 Lambda 通过 `GO_SERVICE_URL` 访问）：使用相同资源路径与
  错误格式，供 Lambda 代读写数据库；接口细节见文末「Go 服务内部契约」。
- 认证：GET 接口公开只读；写接口（`POST /profiles`、`PUT /profiles/{username}`、
  `DELETE /profiles/{username}`、`POST /security/blacklist`）必须携带请求头 `X-Admin-Key`，其值需与服务端环境变量
  `ADMIN_API_KEY` 一致，否则返回 401 `UNAUTHORIZED`。部署环境（配置了 `DB_HOST`）未配置
  `ADMIN_API_KEY` 时写接口返回 500 `INTERNAL_ERROR` 拒绝写入；仅本地内存联调可匿名写入。
  前端不打包密钥，由操作者在页面「写入密钥」输入并保存在 sessionStorage，写请求时发送该请求头。
- CORS：所有响应带 `Access-Control-Allow-Origin`（来自环境变量 `CORS_ORIGIN`，默认 `*`），
  `Access-Control-Allow-Headers: Content-Type,X-Admin-Key`，`Access-Control-Allow-Methods: GET,POST,PUT,DELETE,OPTIONS`。
- 错误响应统一为 `{ "error": "<CODE>", "message": "<人类可读说明>" }`，错误码：
  - `UNAUTHORIZED`（401，写接口缺少或错误的 `X-Admin-Key`）
  - `INVALID_USERNAME`（400）
  - `VALIDATION_ERROR`（400）
  - `INVALID_JSON`（400）
  - `GITHUB_USER_NOT_FOUND`（404）
  - `PROFILE_NOT_FOUND`（404）
  - `NOT_FOUND`（404，未知路由）
  - `GITHUB_RATE_LIMITED`（429）
  - `GITHUB_API_ERROR`（502）
  - `SECURITY_EVENT_FAILED`（502，EventBridge 发布业务黑名单事件失败）
  - `WAF_UNAVAILABLE`（502，WAF 黑名单 IPSet 读取失败）
  - `METRICS_UNAVAILABLE`（502，CloudWatch/WAF 安全指标读取失败）
  - `INTERNAL_ERROR`（500）

## 数据模型

### GitHubProfile

从 GitHub `GET /users/{username}` 映射，字段一律 camelCase：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `username` | string | GitHub `login` 原样（唯一键，查询时大小写不敏感） |
| `githubId` | number | GitHub 用户数字 ID |
| `avatarUrl` | string | 头像 URL |
| `htmlUrl` | string | GitHub 主页 URL |
| `name` | string \| null | 昵称 |
| `company` | string \| null | 公司 |
| `blog` | string \| null | 博客 |
| `location` | string \| null | 地区 |
| `email` | string \| null | 公开邮箱 |
| `bio` | string \| null | 简介 |
| `twitterUsername` | string \| null | Twitter 用户名 |
| `publicRepos` | number | 公开仓库数 |
| `followers` | number | 粉丝数 |
| `following` | number | 关注数 |
| `githubCreatedAt` | string | GitHub 账号创建时间（ISO 8601） |

### Profile

`GitHubProfile` 全部字段，外加：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `note` | string | 本地备注，默认 `""`，最长 500 字符 |
| `tags` | string[] | 本地标签，最多 10 个，每个去首尾空格后 1~30 字符且不重复 |
| `addedAt` | string | 入库时间（ISO 8601） |
| `updatedAt` | string | 最近更新时间（ISO 8601） |

## 校验规则

- `username`：`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$`，且不允许连续 `--`。
- `PUT /profiles/{username}` 请求体：`{ "note"?: string, "tags"?: string[] }`，至少包含一个字段；
  未知字段忽略。`note` 必须是 string，长度 ≤ 500；`tags` 必须是字符串数组，trim 后非空、≤ 30 字符、
  去重后 ≤ 10 个。

## 接口

### 1. `GET /github/users/{username}`

实时查询 GitHub 用户信息，不写库。成功：200 `{ "profile": GitHubProfile }`（不含本地字段）。
失败：`INVALID_USERNAME`(400)、`GITHUB_USER_NOT_FOUND`(404)、`GITHUB_RATE_LIMITED`(429)、`GITHUB_API_ERROR`(502)。

### 2. `POST /profiles`

请求体 `{ "username": string }`。服务端重新查询 GitHub 并写入/更新数据库：

- 新记录：201 `{ "profile": Profile }`
- 已存在：200 `{ "profile": Profile }`，刷新 GitHub 字段，**保留**已有 `note`/`tags`，更新 `updatedAt`。
- 写接口鉴权：需 `X-Admin-Key`，错误码 `UNAUTHORIZED`(401)。
- 失败同上。

### 3. `GET /profiles`

200 `{ "items": Profile[] }`，按 `updatedAt` 降序、`username` 升序。

### 4. `GET /profiles/{username}`

200 `{ "profile": Profile }`；不存在 404 `PROFILE_NOT_FOUND`。

### 5. `PUT /profiles/{username}`

请求体见校验规则。需 `X-Admin-Key`（否则 401 `UNAUTHORIZED`）。200 `{ "profile": Profile }`；参数错误 `VALIDATION_ERROR`(400)；不存在 `PROFILE_NOT_FOUND`(404)。

### 6. `DELETE /profiles/{username}`

需 `X-Admin-Key`（否则 401 `UNAUTHORIZED`）。204 无响应体；不存在 404 `PROFILE_NOT_FOUND`。

### 7. `OPTIONS {任意路径}`

204，返回 CORS 响应头。

### 8. `GET /security/blacklist`

公开只读，返回业务黑名单（IP/CIDR）。成功：200

```json
{ "source": "waf", "items": [{ "ip": "203.0.113.10/32", "reason": "暴力探测" }] }
```

- `source` 为 `waf`（生产：读取 WAF IPSet 并过滤 RFC 5737 占位地址 `192.0.2.1/32`）或 `memory`（本地回退）；
  `memory` 模式项可带 `reason`，`waf` 模式仅返回 `ip`。
- 读取 WAF 失败返回 502 `WAF_UNAVAILABLE`。

### 9. `POST /security/blacklist`

写接口，需 `X-Admin-Key`（否则 401 `UNAUTHORIZED`）。请求体：

```json
{ "ip": "203.0.113.10", "action": "block", "reason": "暴力探测" }
```

- `ip`：IPv4 或 IPv4 CIDR（普通 IP 规范化为 `/32`，掩码范围 1~32，拒绝前导零）；非法返回 400 `VALIDATION_ERROR`。
- `action`：`block` | `unblock`；`reason` 可选，trim 后最长 200 字符。
- 成功：202 `{ "accepted": true, "mode": "eventbridge" | "memory", "entry": { "ip": "203.0.113.10/32", "action": "block", "reason": "暴力探测", "requestedAt": "ISO 8601" } }`。
- `eventbridge` 模式向自定义总线 `yd-profiles-security-bus` 发布 `source=yd.profiles.security`、
  `detail-type=BusinessBlacklistUpdated` 事件，由消费 Lambda 写入 WAF IPSet；发布失败返回 502 `SECURITY_EVENT_FAILED`。
  事件 detail 在 entry 字段外携带 `eventId`（每次提交唯一），消费端以 `requestedAt` 版本与 `eventId` 做 DynamoDB 条件更新：
  更旧版本或等版本但不同 `eventId` 的事件返回未处理 `STALE_EVENT`，仅同 `eventId` 重试幂等；写入 WAF 后校验最新版本并收敛，
  避免并发/乱序旧事件覆盖新操作。
- 未配置总线/凭证时使用 `memory` 模式（本地联调与测试）。

### 10. `GET /security/overview`

公开只读，返回最近 24 小时安全运营概览。成功：200 `{ "overview": SecurityOverview }`，字段 camelCase：

- `generatedAt`（ISO 8601）、`windowHours`（固定 24）、`source`（`aws` | `demo`）：
  `SECURITY_METRICS_MODE=aws` 且配置 `WAF_WEB_ACL_NAME`、`CANARY_NAME` 与 AWS 凭证时使用 `aws`，否则返回
  `demo` 演示数据（前端显示“演示数据”徽标）。
- `waf`: `webAclName`（展示名）、`allowedRequests`、`blockedRequests`、`blockRate`（0~1）、
  `topBlockedRules`（`{ "ruleName": string, "blockedRequests": number }[]`，按拦截数降序、最多 5 条且仅含拦截数 >0 的规则）。
  CloudWatch `AWS/WAFV2` 查询维度：`WebACL=<WAF_METRICS_PREFIX>`（生产 `ydGithubProfilesProdWaf`，PR 环境
  `ydProfilesPr<n>Waf`）、`Region=<区域>`、`Rule=ALL` 或规则指标名（前缀 + 后缀：`Common`、`KnownBadInputs`、
  `Sqli`、`Linux`、`AdminProtection`、`IpReputation`、`AnonymousIp`、`Rate`、`Blacklist`），必须与 SAM/CDK
  WebACL 的 `VisibilityConfig.MetricName` 一致；`WAF_WEB_ACL_NAME` 仅用于展示。
- `lambda`: `functionName`、`invocations`、`errors`、`errorRate`；`AWS/Lambda` 维度 `FunctionName`，
  默认取 `METRICS_FUNCTION_NAME` 或 `AWS_LAMBDA_FUNCTION_NAME`。
- `canary`: `name`、`successPercent`（`CloudWatchSynthetics` `SuccessPercent` 数据点平均值，保留两位小数，
  无数据为 0）、`status`（`healthy`：≥90；`degraded`：<90；`unknown`：无数据）。
- `blacklist`: `{ "source": "waf" | "memory", "count": number }`，由业务黑名单列表汇总。
- CloudWatch 调用失败返回 502 `METRICS_UNAVAILABLE`。

## 外部依赖

- GitHub API 基础地址默认 `https://api.github.com`，可通过 `GITHUB_API_BASE_URL` 覆盖（测试用）。
- 可选 `GITHUB_TOKEN` 以提升速率限制；请求头：`Accept: application/vnd.github+json`、
  `User-Agent: yd-github-profiles-api`、`X-GitHub-Api-Version: 2022-11-28`。
- 上游请求超时 8 秒。

## 数据库表 `profiles`

见 `apps/server/db/schema.sql`：主键 `username`，`lower(username)` 唯一索引，`tags text[] NOT NULL DEFAULT '{}'`，
`created_at` / `updated_at` 为 `timestamptz NOT NULL DEFAULT now()`。

## Go 服务内部契约

`apps/go-service` 部署在 ECS Fargate（私有子网），由内部 ALB 暴露，Lambda 通过 `GO_SERVICE_URL`
（如 `http://<internal-alb-dns>`）访问。请求/响应均为 JSON camelCase，错误体与公开接口一致。

| 方法与路径 | 请求体 | 成功响应 | 失败 |
| --- | --- | --- | --- |
| `GET /healthz` | 无 | 200 `{ "status": "ok" }` | — |
| `GET /profiles` | 无 | 200 `{ "items": Profile[] }` | 500 `INTERNAL_ERROR` |
| `GET /profiles/{username}` | 无 | 200 `{ "profile": Profile }` | 404 `PROFILE_NOT_FOUND` |
| `POST /profiles` | `GitHubProfile`（全部字段） | 新增 201 / 更新 200 `{ "profile": Profile }` | 400 `VALIDATION_ERROR`、400 `INVALID_JSON` |
| `PUT /profiles/{username}` | `{ "note"?: string, "tags"?: string[] }` | 200 `{ "profile": Profile }` | 400 `VALIDATION_ERROR`、404 `PROFILE_NOT_FOUND` |
| `DELETE /profiles/{username}` | 无 | 204 无响应体 | 404 `PROFILE_NOT_FOUND` |

- `POST /profiles` 按 `lower(username)` upsert，已存在时保留 `note`/`tags` 与 `addedAt` 并更新 `updatedAt`。
- `PUT` 校验规则与公开接口一致；未知字段忽略。
- 环境变量 `AUTO_MIGRATE=true` 时服务启动执行与 `apps/server/db/schema.sql` 等价的
  `CREATE TABLE IF NOT EXISTS profiles ...` 与唯一索引，便于单 PR 环境自动初始化。
