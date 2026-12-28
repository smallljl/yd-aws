# 共享契约：GitHub Profiles REST API

所有模块（`apps/server`、`apps/app-view`、`apps/android`）共用本契约，实现时不得单方面改动字段名。

## 通用约定

- 传输：HTTPS JSON，UTF-8，请求与响应 `Content-Type: application/json`（204 除外）。
- 部署入口：API Gateway HTTP API（`$default` stage），无路径前缀。
- 认证：GET 接口公开只读；写接口（`POST /profiles`、`PUT /profiles/{username}`、
  `DELETE /profiles/{username}`）必须携带请求头 `X-Admin-Key`，其值需与服务端环境变量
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

## 外部依赖

- GitHub API 基础地址默认 `https://api.github.com`，可通过 `GITHUB_API_BASE_URL` 覆盖（测试用）。
- 可选 `GITHUB_TOKEN` 以提升速率限制；请求头：`Accept: application/vnd.github+json`、
  `User-Agent: yd-github-profiles-api`、`X-GitHub-Api-Version: 2022-11-28`。
- 上游请求超时 8 秒。

## 数据库表 `profiles`

见 `apps/server/db/schema.sql`：主键 `username`，`lower(username)` 唯一索引，`tags text[] NOT NULL DEFAULT '{}'`，
`created_at` / `updated_at` 为 `timestamptz NOT NULL DEFAULT now()`。
