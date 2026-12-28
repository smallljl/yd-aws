# backend-api 设计

## 目录与职责

```text
apps/server/
  package.json / tsconfig.json
  db/schema.sql               # Aurora PostgreSQL 表结构
  src/
    types.ts                  # 共享契约类型
    config.ts                 # 环境变量读取与默认值
    validation.ts             # 用户名与编辑载荷校验
    github.ts                 # GitHubClient（global fetch）
    repository.ts             # ProfileRepository 接口 + PgProfileRepository + InMemoryProfileRepository
    app.ts                    # createApp：路由与业务编排（纯依赖注入，无 AWS 依赖）
    router.ts                 # 路径匹配工具
    handler.ts                # Lambda handler（API Gateway HTTP API v2）
    local-server.ts           # 本地 HTTP 服务入口
  scripts/build.mjs           # esbuild 打包 dist/handler.mjs（内含 pg 等运行依赖，仅 pg-native external）
  scripts/check.mjs           # typecheck + test + build
  test/*.test.ts
```

## 关键实现约定

- 时间统一由数据库 `now()` 生成，映射为 `Date.toISOString()`；`InMemoryProfileRepository` 使用同一格式。
- `upsertFromGithub` 返回 `{ profile, created }`，SQL 使用
  `ON CONFLICT (username) DO UPDATE SET ..., updated_at = now() RETURNING *, (xmax = 0) AS created`。
- `InMemoryProfileRepository` 与 `PgProfileRepository` 都实现 `ProfileRepository`，路由测试使用内存实现。
- 路由匹配基于 `pathname.split('/').filter(Boolean)` 分段，`username` 段 `decodeURIComponent` 后校验。
- 错误统一由 `ApiError` 类（`status`、`code`、`message`）表示，`createApp` 捕获后转 JSON 响应。
- 本地开发内存仓储预置空列表；`npm run dev` 默认端口 3000，与 `apps/app-view` 的 dev 代理目标一致。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DB_HOST` | 无 | Aurora Writer 端点；缺省时本地服务使用内存仓储 |
| `DB_PORT` | `5432` | PostgreSQL 端口 |
| `DB_NAME` | `github_profiles` | 数据库名 |
| `DB_USER` | `postgres` | 用户名 |
| `DB_PASSWORD` | 空 | 密码（AWS 上通过 Secrets Manager 获取后在浏览器页面配置为环境变量） |
| `DB_SSL` | `true` | 是否启用 TLS；开启时校验证书链与主机名（RDS CA 由系统信任链或 `DB_SSL_CA` 提供），仅本地调试可显式设 `false` |
| `DB_SSL_CA` | 空 | 可选自定义 CA 证书 PEM 文本 |
| `ALLOW_MEMORY_STORE` | `false` | 仅调试用开关；Lambda 未配置 `DB_HOST` 时默认拒绝数据请求（500），显式设为 `true` 才使用内存仓储 |
| `GITHUB_TOKEN` | 空 | 可选 GitHub Token |
| `GITHUB_API_BASE_URL` | `https://api.github.com` | GitHub API 地址 |
| `CORS_ORIGIN` | `*` | 允许的来源 |
| `PORT` | `3000` | 仅本地服务使用 |
