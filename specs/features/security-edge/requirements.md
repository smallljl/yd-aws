# security-edge 验收要求

模块：在现有生产 SAM 模板与 CDK 单 PR 环境上补齐 WAF OWASP Top 10 规则、Shield 说明、Synthetics Canary 巡检与 WAF 加白，并新增 EventBridge 驱动的业务黑名单（IP/CIDR）联动 WAF IPSet。
需求来源：任务.md 末尾 1~5 条中的第 3、4 条。

## AC-SEC-01 WAF OWASP Top 10 与 Shield

- SAM `ProfilesWebAcl` 与 CDK `webAcl` 均声明 AWS 托管规则组（VendorName AWS，OverrideAction None）：
  `AWSManagedRulesCommonRuleSet`、`AWSManagedRulesKnownBadInputsRuleSet`、`AWSManagedRulesSQLiRuleSet`、
  `AWSManagedRulesLinuxRuleSet`、`AWSManagedRulesAdminProtectionRuleSet`、`AWSManagedRulesAmazonIpReputationList`、
  `AWSManagedRulesAnonymousIpList`，保留按 IP 限流规则，全部开启 CloudWatch 指标与采样。
- 文档说明 Shield Standard 默认开启、Shield Advanced 可选（控制浏览器步骤与费用提醒），不默认开启付费 Shield Advanced。

## AC-SEC-02 Synthetics Canary 巡检与加白

- SAM 与 CDK 均创建 CloudWatch Synthetics Canary（生产名 `yd-github-profiles-prod-canary`，PR 栈名 `yd-profiles-pr-<n>-canary`），
  运行时 `syn-nodejs-puppeteer-9.1`，每 5 分钟执行，脚本请求 `GET <API>/profiles`（生产可选同时检查网站 URL），携带
  `x-yd-canary-token` 请求头，非 200 或非 JSON `items` 时失败；生产模板包含产物桶、执行角色与 `SuccessPercent < 90` 告警，
  并挂入 Lambda `DeploymentPreference.Alarms`。
- WAF 优先规则 `AllowCanary` 匹配 `x-yd-canary-token` 等于加白密钥时放行；生产模板通过 `NoEcho` 参数
  `CanaryAllowToken` 与部署工作流 Secret `PROD_CANARY_ALLOW_TOKEN` 注入，PR 栈使用随机生成的 Secrets Manager 密钥。

## AC-SEC-03 EventBridge 业务黑名单

- SAM 与 CDK 定义自定义 EventBridge 总线 `yd-profiles-security-bus`、规则匹配
  `source = yd.profiles.security` 且 `detail-type = BusinessBlacklistUpdated`、目标 Lambda 消费并更新 WAF IPSet
  （`yd-github-profiles-prod-blacklist` / `yd-profiles-pr-<n>-blacklist`，初始仅含 RFC 5737 占位地址 `192.0.2.1/32`），
  WebACL 在托管规则之前以 `BusinessBlacklist` Block 规则引用该 IPSet。
- 服务端提供 `GET /security/blacklist` 与 `POST /security/blacklist`（写操作需 `X-Admin-Key`，契约见 `specs/contracts/api.md`）：
  校验 IPv4/CIDR、限制 reason 长度；有总线配置时用 SigV4 调用 EventBridge PutEvents 返回 202，本地未配置时使用内存模式。
- `blacklist-handler` Lambda 入口处理 EventBridge 事件，调用 WAFv2 `GetIPSet`/`UpdateIPSet` 增删地址并保留 LockToken 语义；
  服务端测试覆盖签名、路由、校验、发布与消费，构建脚本输出 `dist/handler.mjs` 与 `dist/blacklist-handler.mjs`。

## AC-SEC-04 构建与测试

- `node apps/server/scripts/check.mjs` 通过（typecheck + 单测 + 双入口构建），新增用例不依赖真实 AWS/GitHub。

## AC-SEC-05 文档、契约与校验

- `specs/contracts/api.md` 同步 `/security/blacklist` 契约；`infra/architecture.md` 与 `infra/security-runbook.md`
  说明 WAF OWASP 10、Shield、Canary 加白与 EventBridge 黑名单的浏览器可视化配置与验证步骤。
- `.github/workflows/deploy-prod-sam.yml` 以步骤环境变量注入 `PROD_CANARY_ALLOW_TOKEN`/`CANARY_WEBSITE_URL` 并传入参数；
  `ci/check-infra.mjs` 校验上述 SAM/CDK/工作流/文档关键内容，`node ci/check-infra.mjs` 通过。
