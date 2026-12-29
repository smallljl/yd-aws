# aws-go-platform 设计

## 目标架构

```text
Internet
  ├─ CloudFront (OAC)
  │    ├─ default /*      → S3 (app-view 静态导出)
  │    └─ /api/*          → API Gateway HTTP API → Lambda (Node, 私有子网)
  │                              │  X-Admin-Key / WAF(WebACL + 限流)
  │                              │  GO_SERVICE_URL
  │                              ▼
  │                       内部 ALB (private subnets)
  │                              │  target group /healthz
  │                              ▼
  │                       ECS Fargate (Go 服务, 私有子网, CloudMap go-service)
  │                              │  5432 TLS
  │                              ▼
  │                       Aurora Serverless v2 PostgreSQL (私有子网)
  └─ GitHub Actions
       ├─ pr-env.yml → CodeBuild (CDK deploy/destroy) → 每 PR 独立栈
       └─ deploy-prod-sam.yml → SAM deploy (AutoPublishAlias live + Canary10Percent5Minutes)
```

## 模块与目录

| 模块 | 目录 | 职责 |
| --- | --- | --- |
| Go 服务 | `apps/go-service` | HTTP API、PostgreSQL 仓储、自动建表、Dockerfile、组合检查脚本 |
| Node Lambda | `apps/server` | 保留 GitHub 查询与既有接口，新增 `HttpProfileRepository` 代理 Go 服务、`/api` 前缀 |
| 前端 | `apps/app-view` | 生产默认 API 基地址 `/api`，经 CloudFront 同源请求 Lambda |
| CDK | `infra/cdk` | 共享栈 + 单 PR 栈（VPC/Aurora/ECR/ECS/ALB/CloudMap/Lambda/API Gateway/WAF/S3/CloudFront/CodeBuild） |
| CodeBuild | `infra/cdk/buildspec/pr-env.yml` | 测试、Docker 构建推送 ECR、前端构建、CDK 部署/销毁 |
| SAM | `infra/sam` | 生产 Lambda `AutoPublishAlias: live` + `Canary10Percent5Minutes` 灰度 |
| 工作流 | `.github/workflows/` | `ci.yml` 增量 job、`pr-env.yml`、`deploy-prod-sam.yml`、`deploy-aws.yml` `/api` |

## Go 服务设计

- 入口 `apps/go-service/cmd/server/main.go`：读取配置，连接 PostgreSQL（`pgxpool`），可选自动迁移，启动 HTTP。
- 领域 `internal/profile`：`Profile`/`GitHubProfile`/`ProfilePatch` 结构体（JSON camelCase 标签），
  `Store` 接口（内存与 PostgreSQL 实现），校验函数（用户名正则、note ≤ 500、tags ≤ 10 且单个 1~30）。
- HTTP `internal/httpapi`：标准库 `http.ServeMux` 与自定义路由（兼容 Go 1.22+ 方法路由），
  统一 JSON 错误体、`/healthz`、CORS 头可选（内部服务）。
- PostgreSQL 仓储：`profiles` 表与 Node 端完全相同的列名，upsert 使用
  `ON CONFLICT (lower(username)) DO UPDATE ... RETURNING *, (xmax = 0) AS created`。
- 环境变量：`PORT`（默认 8080）、`DB_HOST`、`DB_PORT`（5432）、`DB_NAME`（github_profiles）、
  `DB_USER`（postgres）、`DB_PASSWORD`、`DB_SSL`（默认 true，`sslmode=verify-full`；false 则 `disable`）、
  `AUTO_MIGRATE`（默认 false）。
- Dockerfile：`golang:1.23-alpine` 构建 + `gcr.io/distroless/static-debian12:nonroot` 运行，`EXPOSE 8080`。
  构建阶段下载 RDS 全局 CA 证书包并合并进系统信任库，支持 `DB_SSL_MODE=verify-full` 校验 Aurora TLS。
  非 root 用户、无 shell；健康检查由 ALB `/healthz` 承担，镜像内不安装 curl。

## Lambda → Go 服务

- `HttpProfileRepository` 以 `GO_SERVICE_URL` 为基地址，使用 Node 原生 `fetch`（Node 20+），
  超时 5 秒；请求 `Content-Type: application/json`。
- 映射关系：
  - `list()` → `GET /profiles` → `items`
  - `findByUsername(u)` → `GET /profiles/{u}` → 200 `profile` / 404 `null`
  - `upsertFromGithub(p)` → `POST /profiles` 请求体为 `p`（GitHubProfile）→ 201 `created=true` / 200 `created=false`
  - `updateLocal(u, patch)` → `PUT /profiles/{u}` → 200 `profile` / 404 `null`
  - `deleteByUsername(u)` → `DELETE /profiles/{u}` → 204 `true` / 404 `false`
- Go 服务不可达或 5xx 时抛出 `ApiError(500, 'INTERNAL_ERROR', '数据服务暂不可用')`；未知响应抛出同类错误。
- `handler.ts` 选择顺序：`GO_SERVICE_URL` > `DB_HOST` > `ALLOW_MEMORY_STORE` > 拒绝式仓储；
  写鉴权在配置 `GO_SERVICE_URL` 或 `DB_HOST` 时强制。

## 路由 `/api` 前缀

- `matchRoute` 在解析前剥离可选前缀：路径为 `/api` 或 `/api/...` 时去掉 `/api`，再按既有规则匹配。
- API Gateway 直接访问与 CloudFront `/api/*` 访问都复用同一 Lambda。

## CDK 设计

- `infra/cdk/bin/app.ts`：
  - 若 `-c env=shared` 或默认入口：可部署 `YdProfilesSharedStack`；
  - 若 `-c prNumber=<n>`：部署 `YdProfilesPr<n>`，依赖共享栈导出（ECR 仓库名、ECS 集群名、CloudMap 命名空间 ID/ARN、
    CodeBuild 项目名可由共享栈内部创建；PR 栈读取共享栈 `Fn.importValue`）。
  - 为简化单栈测试与部署，PR 栈自包含 VPC/Aurora/ECS/ALB/Lambda/API Gateway/WAF/S3/CloudFront，
    共享栈仅承载 ECR 仓库、ECS 集群、CloudMap 命名空间与 CodeBuild 项目；PR 栈通过输出/导入使用共享资源。
- 关键构造：
  - `ecr.Repository`（共享栈，`RemovalPolicy.DESTROY`，生命周期 10 个镜像）；
  - `ecs.Cluster` + `servicediscovery.PrivateDnsNamespace`（共享栈）；
  - `codebuild.Project`（共享栈，`privileged: true`，`Source.gitHub`，`buildspec` 指向 `buildspec/pr-env.yml`；
    服务角色授予 ECR 推送、CDK bootstrap 角色 AssumeRole/PassRole、S3 资产与 CloudFormation 栈部署/销毁权限）；
  - PR 栈：`ec2.Vpc`（2 AZ、NAT）、`rds.DatabaseCluster`（Aurora Serverless v2，`defaultDatabaseName: github_profiles`）、
    `ecs.FargateTaskDefinition` + `FargateService`（私有子网、CloudMap 服务名 `go-service-pr-<n>` 按 PR 隔离、ALB target group）、
    `elbv2.ApplicationLoadBalancer`（internal、`/healthz` 健康检查）、`NodejsFunction`（Lambda，VPC 私有子网，
    `GO_SERVICE_URL` 指向 ALB DNS）、`RestApi` + `CfnWebACLAssociation`（区域 WAF）、`s3.Bucket` + `CloudFront WebDistribution`
    （OAC，`/api/*` → HttpOrigin API Gateway，originPath `/prod`）、`s3deploy.BucketDeployment`
    （资产默认 `apps/app-view/out`，`-c webAssetPath=` 可覆盖）。
  - 生产环境不依赖 PR 栈；SAM 负责 Lambda 灰度。
- 校验：`infra/cdk/test/stack.test.ts` 使用 `Template.fromStack` 断言关键资源类型、安全组、环境变量、
  WAF 关联、CloudFront 行为路径与 `/api/*`；测试用临时目录作为 `webAssetPath`。

## CodeBuild 与 GitHub Actions

- `pr-env-buildspec.yml` 阶段：
  - install：`runtime-versions` Node.js 22 / Go 1.23，安装 dependencies；
  - pre_build：运行 `node apps/go-service/scripts/check.mjs`、`apps/server/scripts/check.mjs`、
    `apps/app-view/scripts/check.mjs`、`node ci/check-infra.mjs`；ECR 登录并使用 `PR_NUMBER`/`IMAGE_TAG` 构建推送；
  - build：构建 app-view（`NEXT_PUBLIC_API_BASE_URL=/api`）；`cdk deploy YdProfilesShared`；
    `cdk deploy YdProfilesPr$PR_NUMBER -c prNumber=... -c imageTag=...`；
  - destroy 分支：`cdk destroy YdProfilesPr$PR_NUMBER --force`。
- `pr-env.yml` 工作流在 PR 事件时通过 `aws codebuild start-build` 触发并轮询 `batch-get-builds` 直到结束，
  失败时退出非零。

## SAM 生产灰度

- `infra/sam/template.yaml`：
  - 参数：`DatabaseHost`、`DatabaseName`、`DatabaseUser`、`DbPassword`（NoEcho）、
    `AdminApiKey`（NoEcho）、`GoServiceUrl`、`CorsOrigin`、`VpcSubnetIds`、`LambdaSecurityGroupId`；
  - 函数：`Runtime: nodejs22.x`、`Handler: handler.handler`、`CodeUri: ../../apps/server/dist/`、
    `AutoPublishAlias: live`、`DeploymentPreference: { Type: Canary10Percent5Minutes, Enabled: true }`；
  - `Api`（REST API）默认路由到函数，stage 固定 `prod`，CORS 允许 `*`；
  - WAF WebACL + `CfnWebACLAssociation` 关联 REST API stage（区域 WAF 不支持直接关联 HTTP API）；
    通过 `!Ref ProfilesRestApi.Stage` 引用 SAM 生成的 Stage 建立依赖，避免首次部署时 Stage 尚未创建。
- `samconfig.toml`：`stack_name = "yd-github-profiles-prod"`、`region = "ap-southeast-2"`、
  `capabilities = "CAPABILITY_IAM CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND"`、`resolve_s3 = true`。
- `deploy-prod-sam.yml`：构建 server 后调用 `sam deploy --no-confirm-changeset --no-fail-on-empty-changeset`，
  Secrets 绑定到步骤环境变量后经 `--parameter-overrides` 传入；`--config-file` 相对模板目录解析为 `samconfig.toml`。

## 共享契约变更

在 `specs/contracts/api.md` 增加 Go 内部服务接口小节与 `/api` 前缀说明，字段保持 camelCase，三端一致。
