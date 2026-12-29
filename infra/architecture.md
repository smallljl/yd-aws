# 系统架构

## 目标架构

```text
                             Internet
                                │
        ┌───────────────────────┼──────────────────────────┐
        │                       │                          │
        ▼                       ▼                          ▼
  CloudFront (OAC)      API Gateway HTTP API        跳板机 EC2
  S3: app-view 静态导出   ($default stage)            yd-bastion
        │                       │                    (公有子网 yd-public-a)
        │ HTTPS                 │ Lambda Proxy           │ SSH / SSM
        │                       ▼                        │
        │               Lambda yd-github-profiles-api    │
        │               (私有子网 yd-app-a / yd-app-b)     │
        │                       │                        │
        │          ┌────────────┴────────────┐           │
        │          ▼                         ▼           │
        │   0.0.0.0/0 → NAT Gateway    5432/TCP          │
        │   (公有子网 yd-public-a)       │                │
        │          │                    │                │
        │          ▼                    ▼                ▼
        │   0.0.0.0/0 → IGW     Aurora Serverless v2 (PostgreSQL 16)
        │          │            yd-aurora（DB 子网 yd-db-a / yd-db-b，无出网路由）
        │          ▼
        │   GitHub API (api.github.com)
```

## VPC 网络规划（ap-southeast-2，VPC 10.0.0.0/16）

| 子网 | CIDR | AZ | 路由表 | 用途 |
| --- | --- | --- | --- | --- |
| `yd-public-a` | `10.0.1.0/24` | ap-southeast-2a | `yd-public-rt`：`0.0.0.0/0 → IGW` | IGW 出网子网：NAT Gateway、跳板机 |
| `yd-app-a` | `10.0.11.0/24` | ap-southeast-2a | `yd-app-rt`：`0.0.0.0/0 → NAT` | Lambda（私有） |
| `yd-app-b` | `10.0.12.0/24` | ap-southeast-2b | `yd-app-rt`：`0.0.0.0/0 → NAT` | Lambda（私有，跨 AZ） |
| `yd-db-a` | `10.0.21.0/24` | ap-southeast-2a | `yd-db-rt`：仅 local | Aurora（DB 子网组） |
| `yd-db-b` | `10.0.22.0/24` | ap-southeast-2b | `yd-db-rt`：仅 local | Aurora（DB 子网组） |

安全组：

| 安全组 | 入站 | 出站 |
| --- | --- | --- |
| `yd-sg-lambda` | 无 | 全部（经 NAT 访问 GitHub 与 Aurora 5432） |
| `yd-sg-db` | 5432 仅来自 `yd-sg-lambda`、`yd-sg-bastion` | 默认 |
| `yd-sg-bastion` | 22 仅来自管理员公网 IP（或使用 SSM 不开放入站） | 默认 |

## 应用模块

| 模块 | 目录 | 部署位置 | 说明 |
| --- | --- | --- | --- |
| `app-view` | `apps/app-view` | S3 + CloudFront | Next.js 静态导出，人员搜索/添加/筛选/编辑/删除与 `/security` 安全运营看板；生产默认 `/api` 同源请求 Lambda；CloudFront Function 将目录路径重写为 `index.html` |
| `app → server` | `apps/server` | Lambda + API Gateway HTTP API | REST 接口（含 `/security/overview`、`/security/blacklist`）、GitHub 客户端；配置 `GO_SERVICE_URL` 时经内部 ALB 调用 Go 数据服务，保留 `DB_HOST` 回退 |
| `go-service` | `apps/go-service` | ECS Fargate + 内部 ALB + CloudMap | Go HTTP 数据服务，读写 Aurora `profiles`，镜像来自 ECR |
| 数据库 | `apps/server/db/schema.sql` | Aurora Serverless v2 PostgreSQL 16 | `profiles` 表，通过跳板机初始化；单 PR 环境由 Go 服务 `AUTO_MIGRATE=true` 自动建表 |
| Android 客户端 | `apps/android` | 用户设备（APK 由 CI 构建） | Compose 列表/详情，只读展示已入库人员 |
| CI/CD | `.github/workflows` | GitHub Actions | 测试构建 + 部署 S3/CloudFront/Lambda；PR 环境经 CodeBuild 部署/销毁，生产经 SAM 灰度发布 |
| 单 PR 环境 | `infra/cdk` | CDK 共享栈 + `YdProfilesPr<n>` | 每 PR 独立 Aurora、Fargate/ALB/CloudMap、Lambda、API Gateway + WAF、S3/CloudFront |
| 生产灰度 | `infra/sam` | SAM Stack | Lambda `AutoPublishAlias: live` + `Canary10Percent5Minutes`，关联 WAF |

接口与数据模型：[specs/contracts/api.md](../specs/contracts/api.md)。Go 内部契约与 `/api` 前缀说明见同一文档。

## 平台化架构（Go 服务 + CDK/CodeBuild 单 PR 环境 + SAM 灰度）

```text
用户浏览器
  │ HTTPS
  ▼
CloudFront (OAC)
  ├─ default /*  → S3 (app-view 静态导出)
  └─ /api/*      → API Gateway REST API (prod stage) + WAF(CommonRuleSet + IP 限流)
                         │ Lambda Invoke（私有子网）
                         ▼
                   Lambda yd-profiles-pr-<n>-api
                         │ GO_SERVICE_URL = http://<内部 ALB DNS>
                         ▼
                   内部 ALB (private subnets, HTTP 80 → target 8080, /healthz)
                         │ 目标组 IP 注册 + CloudMap 服务 go-service-pr-<n>（私有 DNS yd-go.internal）
                         ▼
                   ECS Fargate 服务（Go 服务 :8080，AUTO_MIGRATE=true 建表）
                         │ 5432/TLS
                         ▼
                   Aurora Serverless v2 PostgreSQL（隔离子网，仅 Go 安全组可入）
```

发布流程：

- **单 PR 环境**：GitHub PR 事件触发 `.github/workflows/pr-env.yml` → `aws codebuild start-build`
  调用共享栈 `YdProfilesShared` 中的 `yd-profiles-pr-env` 项目。buildspec `infra/cdk/buildspec/pr-env.yml`
  执行 Go/Server/App/CDK/Infra 检查、Docker 构建并推送 ECR、前端构建（`NEXT_PUBLIC_API_BASE_URL=/api`）、
  CDK 部署独立栈 `YdProfilesPr<n>`；PR 关闭时以 `ACTION=destroy` 执行 `cdk destroy` 清理。
- **生产灰度**：`.github/workflows/deploy-prod-sam.yml` 构建 Lambda 后执行 `sam deploy`，
  `infra/sam/template.yaml` 中 `AutoPublishAlias: live` + `DeploymentPreference: Canary10Percent5Minutes`
  由 SAM 原生控制 10% 流量观察 5 分钟再切换；REST API 与区域 WAF 同步声明（区域 WAF 不支持直接关联 HTTP API）。
- **镜像与仓库**：GitHub 中 Go 代码 → `docker build apps/go-service` → ECR `yd-go-service`（保留最近 20 个标签）→
  Fargate 任务定义按 `-c imageTag=<PR-SHA 标签>` 拉取。

## 关键设计决策

- 单一公有子网承担 IGW 出网：NAT Gateway 放在 `yd-public-a`，私有 Lambda 子网仅通过 NAT 出网访问 GitHub，
  满足“一个子网负责 IGW 出网、其他子网部署 Lambda”。
- Aurora 与 Lambda 同 VPC：数据库位于独立 DB 子网（无默认路由），公有访问关闭，仅安全组放通 5432。
- 数据库管理走跳板机：跳板机在公有子网，通过 SSH 登录执行 `psql` 或建立 SSH 端口转发，不暴露数据库到公网。
- Lambda 使用 Node.js 20、esbuild 单文件产物 `dist/handler.mjs`（已内置 `pg` 等依赖），通过浏览器可视化页面上传 zip。
- 前端生产默认 `NEXT_PUBLIC_API_BASE_URL=/api`：CloudFront `/api/*` 行为把请求转发到 API Gateway + Lambda，
  与静态站点同源，无需额外 CORS；Lambda 路由同时兼容 `/api` 前缀与无前缀路径。
- Go 数据服务与 Lambda 解耦：Lambda 只负责 GitHub 查询、参数校验与密钥鉴权，数据读写经内部 ALB 交给
  Fargate Go 服务；Aurora 仅对 Go 服务安全组放通 5432，Lambda 不再需要数据库凭据（配置 `GO_SERVICE_URL` 时）。
- 内部 ALB 不暴露公网：安全组仅允许 Lambda 安全组访问 80，ALB 到 Fargate 仅开放 8080；CloudMap 注册
  `go-service.yd-go.internal` 供 ECS 服务发现，ALB 目标组健康检查 `/healthz`。
- 单 PR 环境隔离：CodeBuild 为每个 PR 创建独立 `YdProfilesPr<n>` 栈与独立 Aurora，PR 关闭即销毁；
  共享栈仅保留 VPC、ECR、ECS 集群、CloudMap 命名空间与 CodeBuild 项目控制成本。
- AWS 资源的创建与修改默认通过控制浏览器进行可视化点击操作完成（不使用 AWS CLI 或控制台命令），见
  [aws-console-runbook.md](aws-console-runbook.md)；CDK/SAM/CodeBuild 为经版本控制的代码化部署路径，
  既有生产手工资源仍可通过 `GO_SERVICE_URL` 留空回退 `DB_HOST` 兼容。
- 安全演练与压测工具：`infra/load-test/load-test.mjs` 提供无第三方依赖的 QPS 压测（并发/时长/延迟分位/状态分布），
  `infra/security-lab/probe.mjs` 提供 WAF/Shield 只读探针（SQLi/XSS/路径穿越/限流突发）与 Canary 加白验证，
  操作手册与低成本 EC2 步骤见 `infra/security-lab/runbook.md`（[操作手册](security-lab/runbook.md)），仅限自有或已授权站点。
  业务黑名单消费函数使用 DynamoDB 表（`BLACKLIST_STATE_TABLE`）按 IP 持久化最新事件 `requestedAt` 版本，条件更新拒绝
  EventBridge 乱序/过期事件；PR 环境 REST API 显式使用 REGIONAL 端点，与站点 CloudFront 组成单层 CloudFront，
  确保 WAF `X-Forwarded-For` 最右值为真实访客 IP；Canary 每分钟巡检 5 次 API 且告警 Period=60、EvaluationPeriods=1，
  确保灰度窗口内可触发告警中止。
- 边界安全与业务黑名单：WAF WebACL 规则顺序为 `AllowCanary`(0，Synthetics Canary 请求头加白) →
  `BusinessBlacklist`(1，直连 IP 与 CloudFront `X-Forwarded-For` 最右访客 IP) → OWASP 10 AWS 托管规则组(10~16) →
  `RateLimitPerIp`(20)；Shield Standard 默认自动启用，Shield Advanced 按需在控制浏览器订阅；Synthetics Canary
  巡检与 CloudWatch 告警联动 SAM 灰度回滚；业务黑名单由 `POST /security/blacklist` 发布 EventBridge
  `yd-profiles-security-bus` 事件，经消费 Lambda 更新 WAF IPSet 并配置 SQS DLQ。详见
  `infra/security-runbook.md`（[安全配置手册](security-runbook.md)）与 [specs/contracts/api.md](../specs/contracts/api.md)。
- 安全数据可视化（`/security`）：前端 `SecurityDashboard` 加载 `GET /security/overview` 与 `GET /security/blacklist`，
  展示 WAF 允许/拦截/拦截率、规则拦截排行、Lambda 调用与错误、Canary 成功率与业务黑名单；黑名单表单经
  `POST /security/blacklist` 提交，eventbridge 模式轮询等待目标 IP 生效后刷新概览。服务端 `SECURITY_METRICS_MODE=aws`
  且 WAF/Canary/凭证齐全时使用 `AwsSecurityMetricsProvider`，经 SigV4 调用 CloudWatch `GetMetricStatistics`
  查询 `AWS/WAFV2`（WebACL 与规则维度按 `WAF_METRICS_PREFIX` 对应 SAM/CDK 的 `VisibilityConfig.MetricName`）、
  `AWS/Lambda` 与 `CloudWatchSynthetics` 指标；否则使用 `DemoSecurityMetricsProvider` 返回 `source=demo` 的演示数据，
  看板显示“演示数据”徽标；CloudWatch 调用失败返回 502 `METRICS_UNAVAILABLE`。CloudFront Function 负责把
  `/security/` 等静态导出子路径重写到对应 `index.html`。
