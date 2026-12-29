# security-edge 设计

## WAF 规则顺序与加白

| 优先级 | 规则 | 动作 | 说明 |
| --- | --- | --- | --- |
| 0 | AllowCanary | Allow | `x-yd-canary-token` 精确匹配加白密钥，保证 Synthetics 巡检不被拦截/限流 |
| 1 | BusinessBlacklist | Block | 引用业务黑名单 IPSet（`IPSetReferenceStatement`），由 EventBridge 消费 Lambda 动态更新 |
| 10~16 | AWS 托管规则组 | None（Block） | Common、KnownBadInputs、SQLi、Linux、AdminProtection、AmazonIpReputationList、AnonymousIpList 覆盖 OWASP 10 |
| 20 | RateLimitPerIp | Block | 沿用 2000 请求/5 分钟 IP 限流 |

Shield Standard 自动启用；Shield Advanced 为订阅制，不在模板默认开启，在 `infra/security-runbook.md` 提供控制浏览器开启步骤与费用提醒。

## Synthetics Canary

- 生产 SAM：`AWS::Synthetics::Canary`（`yd-github-profiles-prod-canary`）内联脚本，`Rate(5 minutes)`，
  `ArtifactS3Location` 指向新建产物桶；执行角色最小权限：产物桶 PutObject/GetBucketLocation、`/aws/lambda/cwsyn-*` 日志、
  `cloudwatch:PutMetricData`。`CanaryFailureAlarm`（SuccessPercent < 90，2×300s）同时挂到 SAM Lambda 灰度
  `DeploymentPreference.Alarms`，灰度期间巡检失败自动回滚；SNS 主题接收告警，`AlertEmail` 非空时创建邮件订阅。
- Canary 脚本检查 `${ProfilesRestApi}` 生成的 `https://.../prod/profiles`；设置 `CanaryWebsiteUrl` 时追加检查该 URL。
  请求统一携带 `x-yd-canary-token: ${CanaryAllowToken}`。
- PR CDK：`synthetics.Canary` 使用 `Code.fromInline`，通过环境变量 `API_URL`/`CANARY_ALLOW_TOKEN` 注入；CDK 自动创建
  产物桶与角色。加白密钥由 Secrets Manager `GenerateSecretString` 生成后写入 WAF `SearchString` 与 Canary 环境变量。

## EventBridge 业务黑名单

```text
POST /security/blacklist (X-Admin-Key, action=block/unblock)
  └─ 服务端 SigV4 PutEvents → EventBus yd-profiles-security-bus
        source: yd.profiles.security, detail-type: BusinessBlacklistUpdated
        detail: { ip, action, reason, requestedAt }
             └─ Rule BusinessBlacklistRule → Lambda blacklist-handler
                   └─ WAFv2 GetIPSet + UpdateIPSet → BusinessBlacklistIpSet
                        └─ WebACL 规则 BusinessBlacklist 优先 Block
```

- WAF IPSet 是生产真实来源（`GET /security/blacklist` 调 `GetIPSet` 读取并过滤 `192.0.2.1/32` 占位）；
  未配置 `SECURITY_EVENT_BUS_NAME` 时服务端使用内存模式，便于本地联调与测试。
- 服务端模块：`src/aws/sigv4.ts`（无第三方依赖的 SigV4 签名）、`src/security/blacklist.ts`（校验、内存仓储、
  WAF IPSet 客户端、EventBridge 发布器与 BlacklistService）、`src/security/waf-client.ts`、`src/blacklist-handler.ts`。
- 路径：`GET/POST /security/blacklist` 同时兼容 `/api` 前缀；错误沿用 `{ error, message }`。
- 构建：esbuild 双入口输出 `dist/handler.mjs`、`dist/blacklist-handler.mjs`；SAM `Handlers` 分别指向 `handler.handler`
  与 `blacklist-handler.handler`。
- IAM：API Lambda 允许 `events:PutEvents`、`wafv2:GetIPSet`、`cloudwatch:GetMetricStatistics`；消费 Lambda 允许
  `wafv2:GetIPSet`/`UpdateIPSet`；WebACL 与 EventBridge 规则通过 `SourceArn`/资源引用建立依赖。
