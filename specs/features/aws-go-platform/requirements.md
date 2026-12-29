# aws-go-platform 验收要求

模块：在现有 GitHub 人员管理系统上补充 Go 数据服务、ECS Fargate/ALB/CloudMap/ECR、Lambda + WAF、
CloudFront `/api` 转发、CDK + CodeBuild 单 PR 单环境，以及 SAM 生产灰度发布配置。
需求来源：任务.md 第 1~7 条与补充第 1~5 条。

## AC-PLAT-01 Go 人员数据服务

- `apps/go-service` 使用 Go 标准库 HTTP 服务 + PostgreSQL 驱动，实现与共享契约一致的接口：
  - `GET /healthz` 返回 200 `{"status":"ok"}`；
  - `GET /profiles` 按 `updatedAt` 降序、`username` 升序返回 `{"items": Profile[]}`；
  - `GET /profiles/{username}` 返回 `{"profile": Profile}`，不存在返回 404 `PROFILE_NOT_FOUND`；
  - `POST /profiles` 接收 `GitHubProfile` 字段，按 `lower(username)` upsert，新增返回 201、更新返回 200，
    已存在时保留 `note`/`tags` 与 `addedAt`；
  - `PUT /profiles/{username}` 只更新 `note`/`tags`，按共享校验规则返回 400/404/200；
  - `DELETE /profiles/{username}` 成功 204，不存在 404；
  - 错误体统一 `{ "error": "...", "message": "..." }`，JSON 字段全部 camelCase；
  - 支持环境变量 `PORT`、`DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER`、`DB_PASSWORD`、`DB_SSL`、
    `AUTO_MIGRATE`；`AUTO_MIGRATE=true` 时启动执行 `CREATE TABLE IF NOT EXISTS profiles ...` 与唯一索引。
- 提供 `apps/go-service/Dockerfile`（多阶段构建、非 root 运行、暴露 8080、内置 RDS CA 以支持
  `verify-full` TLS 校验、`/healthz` 健康检查）与
  `apps/go-service/scripts/check.mjs`（`gofmt`、`go vet`、`go test ./...`、`go build ./...`）。
- Go 单元测试覆盖路由、校验、内存仓储 CRUD、配置解析与字段契约，不依赖真实数据库。

## AC-PLAT-02 Lambda 通过 Go 服务读写

- `apps/server` 新增 `GO_SERVICE_URL` 配置与 `HttpProfileRepository`（实现 `ProfileRepository`），
  通过 HTTP JSON 调用 Go 服务的 `/profiles` 接口完成 list/find/upsert/update/delete；
  当 `GO_SERVICE_URL` 配置时优先使用它，未配置时保持 `DB_HOST` → PostgreSQL 的既有行为。
- 部署模式（配置 `GO_SERVICE_URL` 或 `DB_HOST`）下写接口仍要求 `X-Admin-Key`。
- 路由层兼容 CloudFront 转发带来的 `/api` 前缀：`/api/profiles` 与 `/profiles` 等价，
  `/api/github/users/{username}` 与 `/github/users/{username}` 等价；其他路径不变。
- 单元测试覆盖 `HttpProfileRepository` 的正常与错误响应、`GO_SERVICE_URL` 优先级以及 `/api` 前缀路由。

## AC-PLAT-03 CloudFront 前端请求 Lambda

- 前端生产构建（`NODE_ENV=production`）在未显式指定 `NEXT_PUBLIC_API_BASE_URL` 时默认使用相对路径 `/api`；
  本地开发保持 `http://localhost:3000`；可被 `NEXT_PUBLIC_API_BASE_URL` 显式覆盖。
- 前端单元测试覆盖生产默认 `/api` 与显式覆盖行为。

## AC-PLAT-04 CDK 单 PR 环境（ALB/CloudMap → ECS Fargate，ECR，Lambda + WAF，S3 + CloudFront）

- `infra/cdk` 提供 TypeScript CDK 应用与 `package.json`，`bin/app.ts` 按 `-c prNumber=<n>` 生成独立栈
  `YdProfilesPr<n>`，共享栈 `YdProfilesShared` 保存 ECR 仓库、ECS 集群、CloudMap 私有 DNS 命名空间、
  CodeBuild 项目与共享网络（如被引用）。
- 单 PR 栈资源需满足：
  - 独立 VPC（2 AZ，公有/私有子网，NAT Gateway）或复用共享 VPC；
  - Aurora Serverless v2 PostgreSQL 集群位于私有子网，仅允许 Go 服务安全组访问 5432；
  - Go Fargate 服务位于私有子网，镜像来自 ECR 仓库与 `-c imageTag=<tag>`，任务定义注入
    `DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD`/`DB_SSL`/`AUTO_MIGRATE=true` 与容器端口 8080；
  - 内部 ALB + 目标组（健康检查 `/healthz`）转发到 Fargate 服务，CloudMap 私有命名空间按 PR 注册
    `go-service-pr-<n>`；
  - Node Lambda（`apps/server` handler）位于私有子网，环境变量 `GO_SERVICE_URL` 指向内部 ALB DNS，
    `ADMIN_API_KEY` 来自 Secrets Manager，写鉴权开启；
  - API Gateway REST API 路由到 Lambda，并对其 stage 关联 AWS WAF WebACL（至少包含
    `AWSManagedRulesCommonRuleSet` 与速率限制规则；区域 WAF 不支持直接关联 HTTP API）；
  - S3 桶 + CloudFront（OAC）托管 `apps/app-view/out`，`/api/*` 行为转发到 API Gateway/Lambda，
    默认行为返回静态站点；支持 `-c webAssetPath=<目录>` 便于测试。
- CDK 单元测试使用 `aws-cdk-lib/assertions` 校验上述关键资源与关联关系；
  `infra/cdk/scripts/check.mjs` 依次运行 typecheck、测试与 synth 校验。

## AC-PLAT-05 CDK + CodeBuild 完成一个 PR 一个环境

- 共享栈定义 CodeBuild 项目 `yd-profiles-pr-env`（Docker 特权开启，GitHub 源，buildspec 指向
  `infra/cdk/buildspec/pr-env.yml`），服务角色具备 ECR 推送及 CDK bootstrap/CloudFormation 部署与销毁所需最小权限。
- `pr-env.yml` buildspec 支持 `ACTION=deploy|destroy`、`PR_NUMBER`、`IMAGE_TAG`：
  - deploy：安装 Node/Go 依赖并运行 Go、server、app-view、infra 检查；登录 ECR 后
    `docker build apps/go-service`、推送镜像；构建 app-view（`NEXT_PUBLIC_API_BASE_URL=/api`）；
    部署共享栈与 PR 栈并输出 CloudFront/API/ALB/ECR 信息；
  - destroy：执行 `cdk destroy YdProfilesPr<PR_NUMBER> --force`。
- `.github/workflows/pr-env.yml` 在 `pull_request` 的 opened/synchronize/reopened/closed 时触发，
  通过 GitHub Secrets 配置 AWS 凭据后调用 `aws codebuild start-build` 传递 PR 编号、动作与镜像标签，
  并等待构建结束；不包含明文凭据。
- `infra/cdk` 测试校验 CodeBuild 项目配置、buildspec 关键步骤与工作流文件。

## AC-PLAT-06 CI 与部署工作流增强

- `.github/workflows/ci.yml` 增加：
  - `go-service` job（setup-go + `node apps/go-service/scripts/check.mjs` 或等价 go 命令）；
  - `cdk` job（setup-node + `apps/app-view` 构建 + `node infra/cdk/scripts/check.mjs`）；
  - `docker` job 验证 `docker build -t yd-go-service:ci apps/go-service`。
- `.github/workflows/deploy-aws.yml` 构建前端时使用 `NEXT_PUBLIC_API_BASE_URL=/api`（或 Secrets 覆盖）。
- `ci/check-all.mjs` 增加 Go 服务与 CDK 检查（可继续 `--skip-android`）；
  `ci/check-infra.mjs` 校验新架构文档、CDK、CodeBuild、SAM、PR 环境与生产灰度工作流关键内容，
  并保持无明文密钥扫描。

## AC-PLAT-07 生产灰度发布（SAM Canary）

- `infra/sam/template.yaml` 定义 `AWS::Serverless::Function`：
  - `AutoPublishAlias: live`；
  - `DeploymentPreference` 使用 `Canary10Percent5Minutes`（或等价灰度策略，注释说明）；
  - 环境变量支持 `GO_SERVICE_URL`、`DB_HOST` 等，敏感参数使用 `NoEcho: true`；
  - 定义 `AWS::Serverless::Api`（REST API，区域 WAF 不支持直接关联 HTTP API）与 WAF WebACL/关联，
    并通过 `ProfilesRestApi.Stage` 引用确保 Stage 创建后再关联。
- `infra/sam/samconfig.toml` 固定区域 `ap-southeast-2`、栈名与 `Capabilities`，不含明文密钥。
- `.github/workflows/deploy-prod-sam.yml` 支持 `workflow_dispatch` 与 main push，构建 server 后执行
  `sam deploy --no-confirm-changeset --no-fail-on-empty-changeset`，参数经 GitHub Secrets 注入。
- 文档 `infra/architecture.md` 更新整体架构图与单 PR 环境/生产灰度说明，并保留已有 VPC/Aurora/跳板机约束。

## AC-PLAT-08 校验与交付

- `node ci/check-all.mjs`（本地可加 `--skip-android` 并说明）全部通过；
- `node ci/check-audit.mjs` 通过；
- 所有新增代码遵循 TypeScript strict / Go fmt / 2 空格等既有约定，不含真实密钥、`.env` 与构建产物。
