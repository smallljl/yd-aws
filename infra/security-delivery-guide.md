# 安全建设交付文档（部署脚本 + 安全演练手册）

> 交付日期：2026-12-29
> 适用项目：GitHub 人员信息管理系统（`yd-aws`）
> 生产区域：`ap-southeast-2`（悉尼）。当前账号 SCP 仅允许该区域，所有资源不得部署到其他区域。
> 操作原则：AWS 资源变更默认通过控制浏览器打开 AWS 管理页面进行可视化操作，不使用 AWS CLI 或控制台命令行修改资源；GitHub Actions 中已有的自动化部署脚本除外。

---

## 1. 交付范围与文件索引

本交付覆盖 `任务.md` 中安全相关 5 项任务：QPS 压测（EC2 打爆演练）、Kali 与 Shield 漏洞学习、Synthetics Canary 巡检与 AWS 加白、WAF OWASP 10 + EventBridge 业务黑名单、安全运维数据可视化看板。

| 能力 | 实现要点 | 主要文件 |
| --- | --- | --- |
| WAF OWASP 10 与限流 | 区域 WAF WebACL，规则优先级见第 5.1 节；同时声明在生产 SAM 与 PR CDK | `infra/sam/template.yaml`、`infra/cdk/lib/pr-environment-stack.ts` |
| Shield | Shield Standard 默认启用说明；Shield Advanced 能力、费用与一年承诺期约束 | `infra/security-delivery-guide.md`、`infra/security-runbook.md`、`infra/security-lab/runbook.md` |
| 巡检与加白 | Synthetics Canary 每分钟巡检，每次 5 次 API 请求；WAF `AllowCanary` 精确匹配 `x-yd-canary-token`；失败告警联动 SAM 灰度 | `infra/sam/template.yaml`、`infra/cdk/lib/pr-environment-stack.ts` |
| 业务黑名单事件链路 | `POST /security/blacklist` → EventBridge 自定义总线 → 消费 Lambda → WAF IPSet；DynamoDB 版本顺序 + `eventId` 幂等 + 乐观锁重试 + 双路径 DLQ | `apps/server/src/security/blacklist.ts`、`blacklist-handler.ts`、`blacklist-state.ts`、`waf-client.ts` |
| 安全运营看板 | `GET /security/overview`（AWS CloudWatch/WAF 或 Demo 数据）+ `/security` 页面 + 黑名单管理（eventbridge 异步生效轮询）+ CloudFront 子路径重写 | `apps/server/src/security/metrics.ts`、`apps/app-view/src/components/security-dashboard.tsx`、`apps/app-view/src/app/security/page.tsx` |
| 压测与演练工具 | QPS 压测脚本、WAF/Shield 只读探针、演练手册与低成本 EC2 步骤 | `infra/load-test/load-test.mjs`、`infra/security-lab/probe.mjs`、`infra/security-lab/runbook.md` |
| 安全配置手册 | WAF/Shield/Canary/EventBridge 浏览器核对与黑名单重放步骤 | `infra/security-runbook.md` |
| 基础资源部署手册 | VPC、Aurora、跳板机、Lambda、API Gateway、S3 + CloudFront 与子路径重写函数 | `infra/aws-console-runbook.md` |
| 部署工作流 | 生产 SAM 灰度、Lambda + 前端常规发布、PR 单环境部署/销毁 | `.github/workflows/deploy-prod-sam.yml`、`deploy-aws.yml`、`pr-env.yml`、`ci.yml` |
| 共享契约与架构 | `/security/blacklist`、`/security/overview` 字段、错误码与数据流 | `specs/contracts/api.md`、`infra/architecture.md` |

---

## 2. 部署前准备

### 2.1 GitHub Secrets 与 Variables

所有敏感值只放在 GitHub Secrets 或 AWS Secrets Manager，禁止提交到仓库。

| 用途 | 名称 | 类型 | 说明 |
| --- | --- | --- | --- |
| 生产 SAM 部署 | `AWS_ROLE_TO_ASSUME` | Secret | GitHub OIDC 假定角色 ARN（`ap-southeast-2`） |
| 生产 SAM 部署 | `PROD_LAMBDA_SUBNET_IDS` | Secret | Lambda 私有子网 ID 列表，逗号分隔（`yd-app-a`、`yd-app-b`） |
| 生产 SAM 部署 | `PROD_LAMBDA_SECURITY_GROUP_ID` | Secret | Lambda 安全组 `yd-sg-lambda` |
| 生产 SAM 部署 | `PROD_DB_HOST` | Secret | Aurora 写入器终端节点（未配置 Go 服务时回退使用） |
| 生产 SAM 部署 | `PROD_GO_SERVICE_URL` | Secret | Go 数据服务内部 ALB 地址 |
| 生产 SAM 部署 | `PROD_DB_PASSWORD` | Secret | Aurora 密码 |
| 生产 SAM 部署 | `PROD_ADMIN_API_KEY` | Secret | 写接口 `X-Admin-Key` 密钥 |
| 生产 SAM 部署 | `PROD_CANARY_ALLOW_TOKEN` | Secret | Canary 加白密钥，**必填**；缺失时工作流直接失败 |
| 生产 SAM 部署 | `CANARY_WEBSITE_URL` | Variable | 可选，配置后 Canary 同时检查该网站 URL |
| 生产 SAM 部署 | `ALERT_EMAIL` | Variable | 可选，配置后创建 SNS 邮件告警订阅 |
| 生产 SAM 部署 | `CORS_ORIGIN` | Variable | 允许的前端来源，默认 `*`，上线后建议收紧为 CloudFront 域名 |
| 常规发布 | `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` | Secret | 兼容模式凭据（推荐逐步迁移到 OIDC） |
| 常规发布 | `AWS_REGION` | Secret | 固定 `ap-southeast-2` |
| 常规发布 | `WEB_BUCKET`、`CLOUDFRONT_DISTRIBUTION_ID` | Secret | 前端 S3 桶与 CloudFront 分发 ID |
| 常规发布 | `LAMBDA_FUNCTION_NAME` | Secret | 常规发布更新的 Lambda 函数名 |
| 常规发布 | `API_BASE_URL` | Secret | 可选，默认 `/api`（CloudFront `/api/*` 转发到 API Gateway） |
| PR 环境 | `AWS_ROLE_TO_ASSUME` | Secret | 启动 CodeBuild 项目的 OIDC 角色 |

### 2.2 本地前置检查

```powershell
# 业务全量检查（含 Android；仅局部可用 --skip-android）
node ci/check-all.mjs

# 安全与依赖审计（敏感信息扫描 + npm audit）
node ci/check-audit.mjs

# 单独运行安全演练工具自检
node infra/security-lab/scripts/check.mjs

# 单独运行基础设施/契约/部署手册一致性检查
node ci/check-infra.mjs
```

依赖审计默认访问 `https://registry.npmjs.org`，可使用 `NPM_AUDIT_REGISTRY` 覆盖镜像源。

---

## 3. 部署脚本与发布流程

### 3.1 首次基础资源（控制浏览器）

首次创建生产环境时，按 [infra/aws-console-runbook.md](aws-console-runbook.md) 顺序完成，每节均有验收条件：

1. 创建 VPC `yd-github-vpc`（`10.0.0.0/16`）、5 个子网、IGW、NAT 网关与 3 张路由表；数据库子网仅保留本地路由。
2. 创建 Aurora Serverless v2 集群 `yd-aurora`（0.5~2 ACU、数据库 `github_profiles`）与安全组 `yd-sg-db`（5432 仅允许 Lambda/跳板机安全组）。
3. 创建跳板机 `yd-bastion`，通过跳板机执行 `apps/server/db/schema.sql` 初始化表结构。
4. 创建 Lambda 执行角色、函数、API Gateway；配置环境变量（详见部署手册第 5 节）。
5. 配置 S3 桶 + CloudFront（OAC 始终签署请求），并按 3.4 节创建子路径重写函数。
6. 按部署手册第 7.3 节收紧 CORS，按第 7.4 节完成浏览器端到端验证。

安全相关资源（WAF WebACL、IPSet、Canary、EventBridge 总线/规则、消费 Lambda、DynamoDB 状态表、DLQ、SNS 告警）由生产 SAM 模板自动创建，无需手动逐个创建。

### 3.2 生产安全栈 SAM 灰度发布

工作流：[.github/workflows/deploy-prod-sam.yml](../.github/workflows/deploy-prod-sam.yml)

触发方式：

- `push` 到 `main`，且变更命中 `apps/server/**`、`infra/sam/**`、`.github/workflows/deploy-prod-sam.yml` 时自动执行；
- 支持 GitHub Actions 页面手动 `workflow_dispatch`。

执行步骤：

1. Checkout，安装 Node.js 22 并安装 `apps/server` 依赖。
2. `npm --prefix apps/server run build`，生成双入口 `dist/handler.mjs` 与 `dist/blacklist-handler.mjs`。
3. 通过 `AWS_ROLE_TO_ASSUME` 配置 `ap-southeast-2` 凭据。
4. 校验 `PROD_CANARY_ALLOW_TOKEN` 非空（为空则失败，避免 WAF Canary 加白无法配置）。
5. 执行：

```bash
sam deploy \
  --template-file infra/sam/template.yaml \
  --config-file samconfig.toml \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    "VpcSubnetIds=${VPC_SUBNET_IDS}" \
    "LambdaSecurityGroupId=${LAMBDA_SECURITY_GROUP_ID}" \
    "DatabaseHost=${DATABASE_HOST}" \
    "GoServiceUrl=${GO_SERVICE_URL}" \
    "DbPassword=${DB_PASSWORD}" \
    "AdminApiKey=${ADMIN_API_KEY}" \
    "CanaryAllowToken=${CANARY_ALLOW_TOKEN}" \
    "CanaryWebsiteUrl=${CANARY_WEBSITE_URL}" \
    "AlertEmail=${ALERT_EMAIL}" \
    "CorsOrigin=${CORS_ORIGIN}"
```

灰度与回滚机制：

- Lambda 使用 `AutoPublishAlias: live` 与 `DeploymentPreference: Canary10Percent5Minutes`，新版本先接收 10% 流量 5 分钟再全量切换。
- `CanaryFailureAlarm` 挂在 `DeploymentPreference.Alarms` 上：Canary 告警触发时自动中止并回滚本次灰度。
- API Gateway 需指向 Lambda 的 `live` 别名（模板输出 `FunctionLiveAlias`），否则灰度流量切分不生效。
- SAM 部署输出：`ApiUrl`（生产 API 根地址）、`FunctionName`、`FunctionLiveAlias`、`SecurityEventBusName`、`CanaryName`、`BusinessBlacklistIpSetId`。

### 3.3 前端与 Lambda 常规发布

工作流：[.github/workflows/deploy-aws.yml](../.github/workflows/deploy-aws.yml)

- 触发：`push` 到 `main` 或手动 `workflow_dispatch`。
- `deploy-lambda` 任务：`apps/server` 依次 `npm ci`、`typecheck`、`test`、`build`，将 `dist/handler.mjs` 压缩为 `lambda.zip`，执行 `aws lambda update-function-code` 并等待 `function-updated`。
- `deploy-web` 任务（依赖 `deploy-lambda`）：`apps/app-view` 依次 `npm ci`、`typecheck`、`test`，以 `NEXT_PUBLIC_API_BASE_URL=/api` 执行静态导出，`aws s3 sync out/ s3://$WEB_BUCKET --delete`，再执行 CloudFront `create-invalidation --paths "/*"`。
- 生产安全栈涉及 WAF、Canary、EventBridge、DynamoDB 等资源变更时，应优先使用 3.2 节的 SAM 灰度发布；本工作流用于常规前后端更新。

### 3.4 CloudFront 子路径重写（必须）

前端使用 Next.js 静态导出（`trailingSlash`），`/security/` 等子路径必须重写到对应的 `index.html`，否则直接访问或刷新会落回人员管理首页。

- **PR 环境**：CDK 已自动创建 CloudFront Function（`yd-profiles-pr-<n>-web-rewrite`，运行时 `cloudfront-js-2.0`）并关联默认行为的 `viewer-request`。
- **生产环境**：在控制浏览器中打开 CloudFront 页面 → 函数 → 创建函数，名称 `yd-app-view-rewrite`，运行时 `cloudfront-js-2.0`，粘贴以下代码并保存发布，再回到分发的默认行为→函数关联→查看器请求选择该函数：

```js
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri.endsWith('/')) request.uri = uri + 'index.html';
  else if (uri.indexOf('.') === -1) request.uri = uri + '/index.html';
  return request;
}
```

验证：直接访问并刷新 `https://<cloudfront-domain>/security/`，应返回安全运营看板页面。

### 3.5 PR 单环境部署（CDK）

工作流：[.github/workflows/pr-env.yml](../.github/workflows/pr-env.yml)，Buildspec：[infra/cdk/buildspec/pr-env.yml](../infra/cdk/buildspec/pr-env.yml)。

- 触发：`pull_request` 的 `opened`、`synchronize`、`reopened`、`closed`。
- 通过 `AWS_ROLE_TO_ASSUME` 配置凭据后，调用 CodeBuild 项目 `yd-profiles-pr-env` 并轮询构建状态。
- 环境变量：`ACTION=deploy|destroy`、`PR_NUMBER`、`IMAGE_TAG=pr-<pr>-<sha>`、`COMMIT_SHA`。
- `ACTION=deploy`：CodeBuild 运行 go-service / server / app-view / check-infra 检查，构建并推送 Go 镜像到 ECR，构建前端静态导出，依次 `cdk deploy YdProfilesShared` 与 `cdk deploy YdProfilesPr<PR_NUMBER>`。
- `ACTION=destroy`：执行 `cdk destroy YdProfilesPr<PR_NUMBER> --force`，清理该 PR 的全部资源。
- PR 栈自动包含：WAF WebACL、Synthetics Canary、随机 Canary 密钥（Secrets Manager）、EventBridge 安全总线与规则、业务黑名单 Lambda、DynamoDB 状态表、SQS DLQ、CloudFront 重写函数；REST API 显式使用 `REGIONAL` 端点，避免双层 CloudFront 改变 `X-Forwarded-For`。

相关本地检查：

```powershell
node infra/cdk/scripts/check.mjs   # 需要 Node 22 + Docker；覆盖单测与 synth
node apps/go-service/scripts/check.mjs
node apps/server/scripts/check.mjs
node apps/app-view/scripts/check.mjs
```

---

## 4. 安全资源配置速查

### 4.1 生产资源名称

| 资源 | 生产名称 |
| --- | --- |
| SAM 栈 | `yd-github-profiles-prod` |
| API Lambda | `yd-github-profiles-api-prod`（别名 `live`） |
| 业务黑名单消费 Lambda | `yd-github-profiles-blacklist-prod` |
| REST API / Stage | `yd-github-profiles-prod-api` / `prod` |
| WAF WebACL | `yd-github-profiles-prod-waf`（指标前缀 `ydGithubProfilesProdWaf`） |
| WAF IPSet | `yd-github-profiles-prod-blacklist`（占位地址 `192.0.2.1/32`） |
| EventBridge 总线 / 规则 | `yd-profiles-security-bus` / `yd-github-profiles-business-blacklist` |
| DynamoDB 状态表 | `yd-github-profiles-blacklist-state`（主键 `ip`，按请求计费） |
| SQS DLQ | `yd-github-profiles-blacklist-dlq`（保留 14 天） |
| Synthetics Canary | `yd-github-profiles-prod-canary`（`syn-nodejs-puppeteer-9.1`） |
| Canary 告警 / SNS | `yd-github-profiles-prod-canary-failure` / `yd-github-profiles-prod-security-alarms` |

PR 环境资源统一使用 `yd-profiles-pr-<n>-*` 前缀，WebACL 指标前缀为 `ydProfilesPr<n>Waf`。

### 4.2 后端关键环境变量

| 变量 | 说明 |
| --- | --- |
| `SECURITY_METRICS_MODE` | `aws` 使用 CloudWatch/WAF 指标；缺省或 `demo` 使用演示数据 |
| `WAF_WEB_ACL_NAME` | WAF 展示名称（不用于指标维度） |
| `WAF_METRICS_PREFIX` | WAF CloudWatch 指标名前缀，与模板 WebACL/规则的 `VisibilityConfig.MetricName` 一致 |
| `CANARY_NAME` | Canary 指标维度名称 |
| `METRICS_FUNCTION_NAME` / `AWS_LAMBDA_FUNCTION_NAME` | Lambda 指标维度函数名 |
| `SECURITY_EVENT_BUS_NAME` | EventBridge 自定义总线名称 |
| `BUSINESS_BLACKLIST_IP_SET_NAME` / `BUSINESS_BLACKLIST_IP_SET_ID` | WAF IPSet 名称与 ID |
| `BLACKLIST_STATE_TABLE` | DynamoDB 状态表名（未配置时本地跳过版本过滤） |
| `ADMIN_API_KEY` | 写接口 `X-Admin-Key` 校验值 |

---

## 5. 安全配置说明

### 5.1 WAF 规则优先级（生产与 PR 一致）

| 优先级 | 规则 | 说明 |
| --- | --- | --- |
| 0 | `AllowCanary` | 请求头 `x-yd-canary-token` 精确匹配密钥直接放行 |
| 1 | `BusinessBlacklist` | 匹配黑名单 IPSet；同时匹配直连 IP 与 CloudFront `X-Forwarded-For` 最右访客 IP（`FallbackBehavior: NO_MATCH`、`Position: LAST`） |
| 10 | `AWSManagedRulesCommonRuleSet` | OWASP 通用 Web 攻击 |
| 11 | `AWSManagedRulesKnownBadInputsRuleSet` | 已知恶意输入/命令注入 |
| 12 | `AWSManagedRulesSQLiRuleSet` | SQL 注入 |
| 13 | `AWSManagedRulesLinuxRuleSet` | 路径穿越/敏感文件访问 |
| 14 | `AWSManagedRulesAdminProtectionRuleSet` | 管理后台路径暴露 |
| 15 | `AWSManagedRulesAmazonIpReputationList` | AWS 威胁情报恶意 IP |
| 16 | `AWSManagedRulesAnonymousIpList` | 匿名代理/VPN/Tor 出口 |
| 20 | `RateLimitPerIp` | 每 IP 2000 请求/5 分钟限流 |

浏览器核对：WAF & Shield → Web ACLs → 对应 WebACL → Rules / Overview / Sampled requests；CloudWatch → Metrics → `AWS/WAFV2` 查看 `AllowedRequests`、`BlockedRequests` 与规则维度指标。

### 5.2 Shield Standard 与 Shield Advanced

- **Shield Standard**：默认自动启用，无需模板资源，提供 L3/L4 DDoS 自动缓解；学习观察使用 Shield 控制台事件与防护概览即可。
- **Shield Advanced**：付费订阅（约 $3000/月），支持 CloudFront、Route 53、ALB、EIP、Global Accelerator；API Gateway REST API 需通过前置 CloudFront 获得保护。
- **费用与承诺风险**：首次订阅有**一年最低订阅承诺期**，仅移除受保护资源不能解除承诺或停止计费，取消订阅只能在承诺期结束后进行。只允许已订阅 Advanced 的账户做资源级演练；未订阅账户只观察 Shield Standard，不要为短期演练开通 Advanced。

### 5.3 Synthetics Canary 巡检与加白

- 调度：`rate(1 minute)`，每次执行 5 次 API 请求（`https://<api>/prod/profiles`），校验 HTTP 200 且响应含 `items` 数组；`CANARY_WEBSITE_URL` 非空时追加检查网站首页。
- 配置方式：API 地址、网站地址、加白密钥通过 `RunConfig.EnvironmentVariables`（`API_URL`、`WEBSITE_URL`、`CANARY_ALLOW_TOKEN`）注入，脚本从 `process.env` 读取，避免密钥进入脚本正文。
- WAF 加白：`AllowCanary` 优先级 0，精确匹配请求头 `x-yd-canary-token`；生产密钥来自 GitHub Secret `PROD_CANARY_ALLOW_TOKEN`，PR 环境由 CDK 在 Secrets Manager 自动生成。
- 告警：`CanaryFailureAlarm` 使用 `CloudWatchSynthetics` `SuccessPercent`，统计周期 60 秒、连续 1 个周期低于 90 触发，首次缺数据 `notBreaching`；告警发送到 SNS `SecurityAlarmTopic`，并作为 Lambda 灰度失败中止条件。

### 5.4 EventBridge 业务黑名单

```text
POST /security/blacklist (X-Admin-Key)
  └─ API Lambda 校验 IPv4/CIDR → SigV4 PutEvents → EventBus yd-profiles-security-bus
       source=yd.profiles.security, detail-type=BusinessBlacklistUpdated
       detail={ ip, action, reason, requestedAt, eventId }
            └─ Rule → Lambda yd-github-profiles-blacklist-prod
                  ├─ DynamoDB 条件 UpdateItem：version 更新或同 eventId 重试才通过
                  ├─ 每轮读取 DynamoDB 最新期望状态 → WAFv2 GetIPSet/UpdateIPSet（乐观锁重试最多 5 次）
                  ├─ 写入后复核最新版本，若期间有新版本则继续按最新状态收敛
                  └─ WAF IPSet yd-github-profiles-prod-blacklist → WebACL BusinessBlacklist 拦截
```

- 顺序与幂等：事件 `detail.requestedAt` 为版本，`eventId` 标识单次提交；更旧版本或等版本不同 `eventId` 被判为 `STALE_EVENT` 不写 WAF；同 `eventId` 重试幂等。并发写入期间发生新版本时，消费端按 DynamoDB 最新状态重新收敛，避免延迟旧事件覆盖新操作。
- IPSet 占位：WAF IPSet 必须非空，使用 RFC 5737 `192.0.2.1/32` 占位，接口读取时过滤；`unblock` 会从 IPSet 移除目标地址。
- DLQ 两条路径共用 `yd-github-profiles-blacklist-dlq`：
  1. 投递失败：EventBridge 目标 `RetryPolicy`（最多 3 次、最长 1 小时）+ `DeadLetterConfig`；
  2. 消费失败：消费 Lambda `EventInvokeConfig`（`OnFailure` 指向同一 DLQ，最多重试 2 次、最长 1 小时），覆盖 WAF 更新失败、函数异常等异步失败。
- 重放：控制浏览器 SQS 控制台查看 DLQ 消息判断来源；修复权限/配置后，将消息 `detail` 在 EventBridge 控制台选中 `yd-profiles-security-bus` 执行 Send events，或通过 `POST /security/blacklist` 重新提交同一 IP/动作，确认 Lambda 日志成功且 WAF IPSet 更新后再删除旧消息。

### 5.5 安全运营看板与接口

- API：`GET /security/overview` 返回最近 24 小时 `overview`（`waf`、`lambda`、`canary`、`blacklist`、`source: aws|demo`）；`GET /security/blacklist`、`POST /security/blacklist`。完整字段与错误码见 `specs/contracts/api.md`。
- 指标来源：`SECURITY_METRICS_MODE=aws` 且配置 WAF/Canary/凭证时，使用 SigV4 调用 CloudWatch `GetMetricStatistics` 查询 `AWS/WAFV2`（`WebACL=<WAF_METRICS_PREFIX>`、`Rule=ALL` 或前缀 + 规则后缀）、`AWS/Lambda`、`CloudWatchSynthetics`；否则使用演示数据并显示“演示数据”徽标。CloudWatch 失败返回 502 `METRICS_UNAVAILABLE`。
- 看板：访问 `/security`，支持指标卡片、规则拦截排行、Canary/Lambda 状态、业务黑名单拉黑/移出；`eventbridge` 模式提交后显示等待状态，最多轮询 6 次（间隔 800ms）直到目标 IP 状态符合操作结果，再刷新概览。
- WAF 规则指标后缀映射（前后端与模板必须一致）：`Common`、`KnownBadInputs`、`Sqli`、`Linux`、`AdminProtection`、`IpReputation`、`AnonymousIp`、`Rate`、`Blacklist`。

---

## 6. 安全演练手册

> 仅限本人拥有或已获书面授权的站点与账号，禁止对未授权第三方目标进行扫描、压测或攻击。演练前确认预算与告警，优先使用最低成本资源，结束后及时清理。

### 6.1 QPS 压测与 EC2 打爆演练

目标区分：

- 压测 API / WAF / 后端容量：使用 `https://<你的 CloudFront 域名>/api/profiles`（CloudFront `/api/*` 转发到 API Gateway + WAF + Lambda）。
- 压测静态分发：使用 `https://<你的 CloudFront 域名>/`，仅代表 CloudFront + S3 缓存能力，不经过 WAF/Lambda。

本地冒烟与加压命令：

```powershell
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/api/profiles --concurrency 10 --duration 10
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/api/profiles --concurrency 200 --duration 60 --json
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/ --concurrency 50 --duration 10
# 携带 Canary 加白头对比 WAF 放行后的容量上限
node infra/load-test/load-test.mjs --url https://<你的 CloudFront 域名>/api/profiles --concurrency 200 --duration 60 --header "x-yd-canary-token: <加白密钥>"
```

输出字段：总请求数、QPS、成功率、状态码分布（403/429 表示 WAF 拦截或限流）、P50/P95/P99/max 延迟。

低成本 EC2 压测机（控制浏览器操作）：

1. EC2 页面 → 启动实例：Amazon Linux 2023 或 Ubuntu，实例类型 `t3.micro`/`t4g.micro`；选择公有子网并启用自动分配公有 IP；安全组入站不放行 22，仅保留出站 443，使用 EC2 Instance Connect 或 Session Manager 浏览器连接。
2. 实例详情 → 连接 → 浏览器终端；Amazon Linux 执行 `sudo dnf install -y nodejs` 安装 Node.js。
3. 将 `infra/load-test/load-test.mjs` 上传到临时 S3 桶，在实例终端下载后执行：
   `node load-test.mjs --url https://<域名>/api/profiles --concurrency 200 --duration 60`。
4. 梯度加压：并发 50 → 200 → 500 → 1000，观察 QPS、延迟、状态码分布；结合 CloudWatch `AWS/WAFV2` `AllowedRequests/BlockedRequests`、`AWS/ApiGateway`、`AWS/Lambda` 与 WAF 采样请求，判断瓶颈在 WAF 限流、API Gateway/Lambda 还是 Aurora/Go 服务。
5. 结束后终止 EC2 实例并删除临时 S3 对象/桶。

### 6.2 Kali 学习与只读探针

探针只发送只读 GET 查询参数载荷（SQLi/XSS/路径穿越/长查询），不包含漏洞利用或破坏性操作：

```bash
node infra/security-lab/probe.mjs --url https://<你的站点域名> --canary-token <加白密钥> --burst 20
node infra/security-lab/probe.mjs --url https://<你的站点域名> --json
```

结果语义：`blocked=true` 表示 WAF 拦截（403/406/429）；`error` 统计网络错误或 5xx；`allowed` 只统计明确成功响应；`canaryAllowlisted=true` 要求无 token 的同一 SQLi 载荷被拦截且携带加白 token 后成功放行，基线未被拦截时输出 `null` 表示无法确认。

Kali 常用工具与观察点：

| Kali 工具 | 用途 | 观察点 |
| --- | --- | --- |
| `whatweb`、`nmap -sV` | 识别技术栈与暴露面（仅授权目标、低速率） | CloudFront / WAF 日志与计数 |
| `curl -I`、`curl -v` | 验证安全响应头与错误契约 | WAF 采样请求、状态码 |
| `sqlmap -u "https://<域名>/api/profiles?q=1" --batch --level=1 --risk=1` | 学习注入探测流量形态（仅自有站点） | SQLi 与 KnownBadInputs 规则命中 |
| `node probe.mjs --burst 50` | 模拟短时突发 | `RateLimitPerIp`、Shield Standard 自动缓解 |
| WAF 控制台（浏览器） | 查看规则命中、采样请求、IPSet | `AWSManagedRules*` 与 `BusinessBlacklist` |

OWASP Top 10 与托管规则映射：

| OWASP 风险 | WAF 规则 |
| --- | --- |
| 注入（SQLi/命令注入） | `AWSManagedRulesSQLiRuleSet`、`AWSManagedRulesKnownBadInputsRuleSet` |
| 跨站脚本与通用 Web 攻击 | `AWSManagedRulesCommonRuleSet` |
| 路径穿越/敏感文件访问 | `AWSManagedRulesLinuxRuleSet` |
| 管理后台/敏感路径暴露 | `AWSManagedRulesAdminProtectionRuleSet` |
| 恶意 IP/匿名代理 | `AWSManagedRulesAmazonIpReputationList`、`AWSManagedRulesAnonymousIpList` |
| 业务黑名单 IP/CIDR | 自定义 `BusinessBlacklist`（EventBridge 联动 IPSet） |
| 高频请求 | 自定义 `RateLimitPerIp`（2000 请求/5 分钟/IP） |

AllowCanary 加白验证：不带 `--canary-token` 时 SQLi 载荷应返回 403；携带正确 token 时同一载荷返回 200（`canaryAllowlisted: true`）；WAF 控制台 Rules 页应看到 `AllowCanary` 优先级 0 且位于最前。

Shield 学习：只用 Shield Standard 观察与理解 L3/L4 缓解；Advanced 仅在已订阅账户做资源级演练并注意一年最低订阅承诺期（详见 5.2 节）。

演练检查清单：

- [ ] 能解释 WAF 优先级：`AllowCanary(0)` → `BusinessBlacklist(1)` → OWASP 托管规则(10~16) → `RateLimitPerIp(20)`
- [ ] 能用 load-test 梯度加压测出 API 路径 QPS/延迟瓶颈，并区分根路径静态分发结果
- [ ] 能用 probe 验证 SQLi/XSS/路径穿越拦截与 Canary 加白对照
- [ ] 能区分 Shield Standard / Advanced 的能力、支持资源、费用与承诺期
- [ ] 能在 CloudWatch/WAF 控制台定位拦截指标与采样请求，并清理 EC2、S3、黑名单测试地址等演练资源

---

## 7. 验收与上线核对

| 验收项 | 验证方式 | 通过标准 |
| --- | --- | --- |
| 代码与配置检查 | `node ci/check-all.mjs`（含 Android） | 全部子检查通过 |
| 安全与依赖审计 | `node ci/check-audit.mjs` | 敏感信息扫描与 npm audit 通过 |
| 基础设施一致性 | `node ci/check-infra.mjs` | 模板/工作流/手册/契约断言全部通过 |
| 压测与探针自检 | `node infra/security-lab/scripts/check.mjs` | 自检与 CLI 帮助全部通过 |
| WAF 规则 | 控制浏览器 WAF WebACL Rules 页 | 10 条规则顺序与优先级正确，指标开启 |
| 业务黑名单 | 看板或 `POST /security/blacklist` 提交测试 IP | 返回 202；等待生效后 `GET /security/blacklist` 包含该 IP；unblock 后移除 |
| Canary 加白 | `probe.mjs --canary-token <密钥>` | 无 token 被拦截、有 token 放行，`canaryAllowlisted: true` |
| Canary 巡检 | CloudWatch → Alarms / Synthetics Canary 运行记录 | SuccessPercent ≥ 90，无持续失败 |
| 安全看板 | 浏览器打开 `/security/` 并刷新 | 页面正常返回，指标、规则排行、黑名单管理与刷新正常 |
| 灰度发布 | SAM 部署输出 `FunctionLiveAlias` 与 Lambda 别名 | `live` 别名启用，新版本 10% 流量 5 分钟灰度，告警可中止 |
| 账务与清理 | 控制浏览器 Cost Explorer / EC2 / S3 / SQS | 无遗留临时 EC2、临时桶与测试黑名单地址 |

---

## 8. 常见故障排查

| 现象 | 排查与处理 |
| --- | --- |
| `deploy-prod-sam.yml` 直接失败 | 检查 GitHub Secret `PROD_CANARY_ALLOW_TOKEN` 是否配置；检查 `PROD_LAMBDA_SUBNET_IDS` 等 Secret 是否为空 |
| 灰度发布未自动中止或未切流 | 确认 API Gateway 指向 Lambda `live` 别名；检查 `CanaryFailureAlarm` 维度名与 Canary 名称一致 |
| Canary 失败但 API 正常 | 查看 Canary 日志：确认 WAF `AllowCanary` 与 `x-yd-canary-token` 值一致；确认 `CanaryWebsiteUrl` 可访问 |
| 黑名单请求返回 202 但 WAF 未更新 | 查看 EventBridge 总线与规则监控、消费 Lambda 日志；检查 DynamoDB 版本是否被较新事件占用（`STALE_EVENT`）；检查 DLQ 是否有投递/消费失败消息 |
| 看板 WAF 指标全为 0 | 核对 `WAF_METRICS_PREFIX` 是否与 WebACL/规则 `VisibilityConfig.MetricName` 一致（生产 `ydGithubProfilesProdWaf`，PR `ydProfilesPr<n>Waf`）；确认区域为 `ap-southeast-2` |
| 看板显示“演示数据” | `SECURITY_METRICS_MODE` 非 `aws`，或缺少 `WAF_WEB_ACL_NAME`、`CANARY_NAME`、AWS 凭证 |
| 直接访问 `/security/` 返回首页 | 检查 CloudFront 默认行为是否关联 `yd-app-view-rewrite`（PR 为 `yd-profiles-pr-<n>-web-rewrite`）`viewer-request` 函数 |
| 压测大量 403/429 | 区分 WAF 规则拦截与 `RateLimitPerIp` 限流；看 WAF 采样请求，必要时携带 Canary token 对比，勿盲目放宽生产规则 |
| 跨域或写接口 401 | 检查 `CORS_ORIGIN` 与 `ADMIN_API_KEY`；前端写请求需在页面填写“写入密钥”或携带 `X-Admin-Key` |

---

## 9. 成本与清理

- WAF、CloudFront、API Gateway、Lambda、CloudWatch 指标/告警、SNS、SQS、DynamoDB（按请求）、Synthetics Canary 均按用量计费；PR 环境在 PR 关闭时由 CDK 销毁。
- 压测 EC2 实例演练结束立即终止；临时 S3 桶与对象删除。
- 业务黑名单测试 IP/CIDR 演练后通过看板或 API 移出；避免占位地址 `192.0.2.1/32` 被误展示。
- 如配置了 `ALERT_EMAIL`，确认 SNS 订阅状态；不再需要时在浏览器 SNS 页面取消订阅或清理测试主题。
- Shield Advanced 费用风险最高：未订阅账户禁止为演练开通；已订阅账户移除受保护资源不会终止承诺期计费。

---

## 10. 交付检查命令汇总

```powershell
# 完整业务校验（含 Android，需本机 Android 工具链）
node ci/check-all.mjs

# 生产依赖审计与敏感信息扫描
node ci/check-audit.mjs

# 基础设施 / 工作流 / 部署手册 / 安全契约一致性
node ci/check-infra.mjs

# 压测与探针工具自检
node infra/security-lab/scripts/check.mjs

# CDK 单 PR 栈测试与 synth（Node 22 + Docker）
node infra/cdk/scripts/check.mjs

# 前端静态导出并校验 /security 产物
node apps/app-view/scripts/check.mjs
```

关联文档：[安全配置手册](security-runbook.md) · [安全演练手册](security-lab/runbook.md) · [浏览器部署手册](aws-console-runbook.md) · [架构说明](architecture.md) · [共享 API 契约](../specs/contracts/api.md)
