# 安全配置手册（WAF OWASP 10 / Shield / Synthetics Canary 加白 / EventBridge 业务黑名单）

> 所有 AWS 资源与配置操作默认通过控制浏览器打开 AWS 管理页面进行可视化点击，不使用 AWS CLI/控制台命令行。
> 生产资源位于 `ap-southeast-2`。临时演练资源使用最低成本配置，结束后及时清理避免持续计费。

## 1. WAF OWASP Top 10 与规则优先级

生产 SAM 模板 `infra/sam/template.yaml` 与单 PR CDK 栈 `infra/cdk/lib/pr-environment-stack.ts` 同步声明区域 WAF WebACL，
规则顺序（数字越小优先级越高）：

| 优先级 | 规则 | 说明 |
| --- | --- | --- |
| 0 | `AllowCanary` | 请求头 `x-yd-canary-token` 精确匹配加白密钥时直接放行 |
| 1 | `BusinessBlacklist` | 匹配业务黑名单 WAF IPSet（同时匹配直连来源 IP 与 CloudFront `X-Forwarded-For` 最右访客 IP） |
| 10 | `AWSManagedRulesCommonRuleSet` | OWASP 通用 Web 攻击防护 |
| 11 | `AWSManagedRulesKnownBadInputsRuleSet` | 已知恶意输入/命令注入特征 |
| 12 | `AWSManagedRulesSQLiRuleSet` | SQL 注入 |
| 13 | `AWSManagedRulesLinuxRuleSet` | Linux 路径穿越/敏感文件访问 |
| 14 | `AWSManagedRulesAdminProtectionRuleSet` | 管理后台路径暴露 |
| 15 | `AWSManagedRulesAmazonIpReputationList` | AWS 威胁情报恶意 IP |
| 16 | `AWSManagedRulesAnonymousIpList` | 匿名代理/VPN/Tor 出口 |
| 20 | `RateLimitPerIp` | 每 IP 2000 请求/5 分钟限流 |

浏览器核对步骤：

1. 控制浏览器打开 AWS 管理页面 → WAF & Shield → Web ACLs → 选择 `yd-github-profiles-prod-waf`（PR 环境为 `yd-profiles-pr-<n>-waf`）。
2. 在 Rules 标签确认上述优先级、`Action`/`OverrideAction: None`、CloudWatch metrics 已开启；在 Overview 查看
   `AllowedRequests`/`BlockedRequests` 与 Sampled requests。
3. CloudWatch → Metrics → `AWS/WAFV2` 可查看 WebACL 与各规则维度的拦截指标；按 IP 限流超限表现为 403/429。

## 2. Shield Standard 与 Shield Advanced

- **Shield Standard**：AWS 默认自动开启，无需在模板中显式创建资源，对所有 AWS 资源提供 L3/L4 DDoS 自动缓解。
  学习与验证：控制浏览器打开 Shield 控制台查看事件与防护概览。
- **Shield Advanced**：订阅制付费服务（约 $3000/月，模板不默认开启），支持 CloudFront、Route 53、ALB、Elastic IP、
  Global Accelerator，提供 DDoS Response Team、健康感知与费用保护；API Gateway REST API 不直接作为保护资源，
  需前置 CloudFront 并在 Shield Advanced 中保护该分配。
- **订阅承诺与演练限制**：Shield Advanced 首次订阅有 **一年最低订阅承诺期**（按 AWS 定价说明，费用按整个承诺期计收），
  仅移除受保护资源不能解除承诺或停止计费，取消订阅只能在承诺期结束后进行。因此只允许**已经订阅 Advanced 的账户**做
  资源级演练（在 Shield 控制台 Add resources 为已有 CloudFront 分配启用保护、观察仪表盘后移除受保护资源）；
  学习账户或未订阅账户不要为短期验证开通 Advanced，只用默认的 Shield Standard 观察与验证。

## 3. Synthetics Canary 巡检与 AWS 加白

- 生产模板创建 `AWS::Synthetics::Canary`（`yd-github-profiles-prod-canary`，运行时 `syn-nodejs-puppeteer-9.1`，
  每 5 分钟检查 `https://<API>/prod/profiles`，`CanaryWebsiteUrl` 非空时追加检查该网站 URL），脚本携带
  `x-yd-canary-token` 请求头并校验 200 与 `items` 数组；PR 栈自动创建对应 Canary 与随机加白密钥。
- 部署前在 GitHub 仓库 Secrets 配置 `PROD_CANARY_ALLOW_TOKEN`（加白密钥），按需在 Variables 配置
  `CANARY_WEBSITE_URL` 与 `ALERT_EMAIL`；`.github/workflows/deploy-prod-sam.yml` 会校验密钥非空并传入
  `CanaryAllowToken`/`CanaryWebsiteUrl`/`AlertEmail` 参数。
- 加白规则 `AllowCanary` 优先级 0 精确匹配 `x-yd-canary-token`，确保巡检请求不被托管规则或限流拦截；
  Canary 失败告警 `CanaryFailureAlarm`（`CloudWatchSynthetics` `SuccessPercent < 90`，2×300s，首次缺数据按 `notBreaching` 处理）
  同时挂到 Lambda 灰度 `DeploymentPreference.Alarms`，灰度期间巡检失败自动中止；SNS 主题 `SecurityAlarmTopic` 发送通知。
- 浏览器验证：控制浏览器打开 Synthetics 控制台查看 Canary 运行记录与截图失败信息；CloudWatch → Alarms 查看
  `yd-github-profiles-prod-canary-failure`；使用 `infra/security-lab/probe.mjs --canary-token <token>` 对比同载荷
  无 token 被 403、有 token 放行（`canaryAllowlisted: true`）。
- 产物桶启用公共访问阻断，执行角色仅授予 `/aws/lambda/cwsyn-*` 日志、产物桶对象读写与 `cloudwatch:PutMetricData`。

## 4. EventBridge 业务黑名单（自建事件总线）

```text
POST /security/blacklist (X-Admin-Key: <ADMIN_API_KEY>)
  └─ API Lambda 校验 IPv4/CIDR 后 SigV4 PutEvents → EventBus yd-profiles-security-bus
        source=yd.profiles.security, detail-type=BusinessBlacklistUpdated
        detail={ ip, action, reason, requestedAt }
             └─ Rule yd-github-profiles-business-blacklist → Lambda yd-github-profiles-blacklist-prod
                   └─ WAFv2 GetIPSet + UpdateIPSet（WAFOptimisticLockException 自动重试最多 3 次）
                        └─ WAF IPSet yd-github-profiles-prod-blacklist → WebACL BusinessBlacklist 规则拦截
```

- 浏览器操作示例：在 CloudShell 之外使用任意 HTTP 客户端（页面或 Postman）携带 `X-Admin-Key` 调用
  `POST https://<API>/prod/security/blacklist`，或在前端安全看板表单提交；返回 202 后到控制浏览器 EventBridge 控制台
  选择自定义总线 `yd-profiles-security-bus` → Monitoring 查看事件与规则指标，Lambda 控制台查看消费函数日志与调用。
- `GET /security/blacklist` 读取 WAF IPSet（过滤占位地址 `192.0.2.1/32`）；`unblock` 事件会从 IPSet 移除对应地址。
  WAF IPSet 必须保持非空，模板使用 RFC 5737 `192.0.2.1/32` 占位，接口层会过滤，业务黑名单用于补充托管规则之外的业务 IP/CIDR。
- CloudFront 场景：`BusinessBlacklist` 同时匹配直连来源 IP 与 `X-Forwarded-For` 最右值（`Position: LAST`、
  `FallbackBehavior: NO_MATCH`），避免只信任客户端伪造转发头绕过。
- 失败接收（两条独立路径，共用同一 SQS 死信队列 DLQ `yd-github-profiles-blacklist-dlq`，保留 14 天）：
  1. **投递失败**：EventBridge 目标配置 `RetryPolicy`（最多 3 次、最大 1 小时）与 `DeadLetterConfig`，目标不可用或限流等
     投递重试耗尽后进入 DLQ（队列策略允许 `events.amazonaws.com` 按规则 ARN 发送）。
  2. **消费失败**：消费 Lambda 配置 `AWS::Lambda::EventInvokeConfig` / CDK `configureAsyncInvoke`（最多重试 2 次、
     最长 1 小时）与 `OnFailure` 目的地指向同一 DLQ（队列策略允许 `lambda.amazonaws.com` 按函数 ARN 发送），
     覆盖 WAF 更新持续失败、函数异常或超时等异步调用失败。
- 重放步骤：在控制浏览器 SQS 控制台打开 DLQ 查看消息内容判断失败来源；修复 WAF 权限/配置或函数问题后，
  将消息体中的 `detail` 作为 `detail` 在 EventBridge 控制台选中自定义总线 `yd-profiles-security-bus` 执行 Send events
  （`source=yd.profiles.security`、`detail-type=BusinessBlacklistUpdated`）重新投递，或通过 `POST /security/blacklist`
  重新提交同一 IP/动作，确认 Lambda 日志成功且 WAF IPSet 已更新后再删除 DLQ 中的旧消息。
- 本地/测试未配置 `SECURITY_EVENT_BUS_NAME` 与凭证时回退内存模式，便于 `apps/server` 测试与本地联调。

## 5. 费用与最小化提醒

- WAF、Synthetics Canary、CloudWatch 指标/告警、SNS、SQS 按用量计费；PR 环境随 PR 关闭销毁。
- 演练前确认预算与告警，结束后删除临时 EC2、清理业务黑名单测试地址、按需关闭 SNS 邮件订阅。
- 服务端仅在 SAM/CDK 中授予 `events:PutEvents`、`wafv2:GetIPSet/UpdateIPSet`、`cloudwatch:GetMetricStatistics` 所需最小权限。
- 安全看板 WAF 指标查询使用 `WAF_METRICS_PREFIX`（生产 `ydGithubProfilesProdWaf`、PR 环境 `ydProfilesPr<n>Waf`）拼接规则后缀，与 SAM/CDK WebACL 的 `VisibilityConfig.MetricName` 一致（如 `...Blacklist`、`...Common`、`...Sqli`）；`WAF_WEB_ACL_NAME` 仅用于展示。CloudFront 静态站点需配置查看器请求函数将 `/security/` 重写为 `/security/index.html`（PR 栈已自动创建，生产见部署手册 7.2）。
