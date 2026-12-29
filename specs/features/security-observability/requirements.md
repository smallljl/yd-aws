# security-observability 验收要求

模块：在 `apps/server` 提供安全运营概览 API，在 `apps/app-view` 提供 `/security` 可视化页面。
需求来源：任务.md 末尾第 5 条“运维安全数据可视化功能平台 AWS CloudWatch/waf 数据”。

## AC-OBS-01 服务端安全运营指标 API

- `GET /security/overview`（兼容 `/api` 前缀）返回 200 `{ "overview": SecurityOverview }`，字段 camelCase：
  - `generatedAt`（ISO 8601）、`windowHours`（24）、`source`（`aws` | `demo`）；
  - `waf`: `webAclName`、`allowedRequests`、`blockedRequests`、`blockRate`（0~1）、`topBlockedRules`（`{ ruleName, blockedRequests }[]` 按拦截数降序最多 5 条）；
  - `lambda`: `functionName`、`invocations`、`errors`、`errorRate`；
  - `canary`: `name`、`successPercent`、`status`（`healthy` | `degraded` | `unknown`）；
  - `blacklist`: `source`（`waf` | `memory`）、`count`。
- 指标提供者接口 `SecurityMetricsProvider`：
  - `AwsSecurityMetricsProvider` 通过 SigV4 调用 CloudWatch `GetMetricStatistics`（`AWS/WAFV2` 的 AllowedRequests/BlockedRequests、
    各规则 BlockedRequests、`AWS/Lambda` Invocations/Errors、`CloudWatchSynthetics` SuccessPercent），解析 XML 数据点；
  - `SECURITY_METRICS_MODE` 不为 `aws`、缺少 WAF/Canary/凭证配置或未注入时使用 `DemoSecurityMetricsProvider`，`source=demo`；
  - AWS 调用失败返回 502 `METRICS_UNAVAILABLE`；测试注入假实现或假 fetch 覆盖解析、聚合与错误路径，不访问真实 AWS。

## AC-OBS-02 前端安全可视化页面

- `/security` 页面（静态导出 `out/security/index.html`）：展示 WAF 允许/拦截/拦截率卡片、按规则拦截排行（含比例条）、
  Lambda 调用/错误、Canary 成功率与状态、业务黑名单数量与条目；支持刷新、加载与错误状态，`source=demo` 时展示数据源提示。
- 业务黑名单表单支持输入 IP/CIDR 与原因执行“拉黑”和“移出”，复用页面“写入密钥”（sessionStorage `yd-admin-key`）
  通过 `X-Admin-Key` 调用 `POST /security/blacklist`；成功后刷新列表与概览。
- 首页提供进入 `/security` 的链接；API 客户端 `getSecurityOverview`/`listBlacklist`/`updateBlacklist` 与类型定义用 vitest 覆盖；
  `npm --prefix apps/app-view run test` 与静态构建通过。

## AC-OBS-03 契约、文档与校验

- `specs/contracts/api.md` 增加 `GET /security/overview` 与黑名单契约；`infra/architecture.md` 描述安全看板与数据流。
- `apps/app-view/scripts/check.mjs` 校验 `out/security/index.html` 存在；`ci/check-infra.mjs` 校验看板/指标文档与代码关键词。
