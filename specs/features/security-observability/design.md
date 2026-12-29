# security-observability 设计

## 服务端

- `src/security/metrics.ts`：`SecurityOverview` 类型、`SecurityMetricsProvider` 接口、`DemoSecurityMetricsProvider`
  与 `AwsSecurityMetricsProvider`。AWS 提供者按窗口 24h、Period 3600 调用 `GetMetricStatistics`：
  - WAF：`Namespace=AWS/WAFV2`，`MetricName=AllowedRequests|BlockedRequests`，维度 `WebACL=<名称>`、`Region=<区域>`、`Rule=ALL`；
    规则排行对固定列表（OWASP 7 组 + RateLimitPerIp + BusinessBlacklist）查询 `BlockedRequests`，维度 `Rule=<规则名>`；
  - Lambda：`Namespace=AWS/Lambda`，`Invocations|Errors`，维度 `FunctionName=<当前函数名>`（`AWS_LAMBDA_FUNCTION_NAME`）；
  - Canary：`Namespace=CloudWatchSynthetics`，`SuccessPercent`，维度 `CanaryName=<名称>`，取平均并映射 status：
    `>= 90` healthy、`< 90` degraded、无数据 unknown。
- XML 数据点解析用小型正则提取 `<Sum>`/`<Average>`，不引入新依赖；SigV4 复用 `src/aws/sigv4.ts`，端点
  `https://monitoring.<region>.amazonaws.com/`，表单体 `Action=GetMetricStatistics&Version=2010-08-01&...`。
- `createApp` 注入 `security?: SecurityRuntime`（`blacklist` + `metrics`），handler 与 local-server 根据配置创建默认实现：
  `SECURITY_METRICS_MODE=aws` 且有 `WAF_WEB_ACL_NAME`/`CANARY_NAME`/凭证时使用 AWS，否则 demo；路由：
  - `GET /security/overview` → `{ overview }`；
  - `GET /security/blacklist` → `{ source, items }`；
  - `POST /security/blacklist` → 需 `X-Admin-Key`，走 `security-edge` 的 BlacklistService。
- 环境变量新增：`SECURITY_METRICS_MODE`、`WAF_WEB_ACL_NAME`、`CANARY_NAME`、`METRICS_FUNCTION_NAME`（默认取
  `AWS_LAMBDA_FUNCTION_NAME`）。SAM/CDK 注入对应值并授予 `cloudwatch:GetMetricStatistics` 权限。

## 前端 `/security`

- `src/app/security/page.tsx`（`'use client'`）+ `src/components/security-dashboard.tsx`：加载 `getSecurityOverview` 与
  `listBlacklist`，卡片布局 + 规则拦截 CSS 比例条 + 表格；黑名单表单调用 `updateBlacklist(ip, action, reason)`。
- `lib/api.ts` 扩展 `getSecurityOverview`/`listBlacklist`/`updateBlacklist`，`request` 已支持 `X-Admin-Key`；
  `lib/types.ts` 增加 `SecurityOverview`、`BlacklistItem`、`BlacklistResponse`、`BlacklistUpdateResult`。
- 写入密钥从 sessionStorage `yd-admin-key` 读取并调用 `setAdminKey`；提交成功后刷新列表；`source=demo` 显示“演示数据”徽标。
- `app/page.tsx` 页头增加导航链接；`globals.css` 追加 `.security-*` 样式；`scripts/check.mjs` 断言 `out/security/index.html` 含“安全运营看板”。
