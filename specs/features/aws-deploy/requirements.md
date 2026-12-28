# aws-deploy 验收要求

模块：通过控制浏览器进行 AWS 可视化部署（不使用 AWS CLI 或控制台命令变更资源）、GitHub Actions CI/CD、部署手册与校验脚本。
需求来源：任务.md 第 2~6 条。

## AC-AWS-01 AWS 浏览器可视化部署手册

`infra/aws-console-runbook.md` 逐条给出通过浏览器打开 AWS 页面进行可视化点击操作的参数化步骤，且满足：

- VPC `10.0.0.0/16`（区域 ap-southeast-2）；一个公有子网 `10.0.1.0/24` 关联 IGW 路由表（`0.0.0.0/0 → IGW`），
  并在该子网放置 NAT Gateway（带 Elastic IP），作为私有子网唯一出网通道；
- 两个 Lambda 私有子网 `10.0.11.0/24`、`10.0.12.0/24`（不同 AZ），路由 `0.0.0.0/0 → NAT Gateway`；
- 两个数据库子网 `10.0.21.0/24`、`10.0.22.0/24`（DB 子网组），无默认路由到 IGW/NAT；
- 安全组：`sg-lambda`（出站全部，入站无）、`sg-db`（入站 5432 仅来自 `sg-lambda` 与 `sg-bastion`）、
  `sg-bastion`（入站仅 SSH 22 或使用 SSM 不开放入站）；
- Aurora Serverless v2 PostgreSQL 集群位于数据库子网组，公有访问关闭，与 Lambda 同 VPC；
- 跳板机 EC2 位于公有子网，安装 PostgreSQL 客户端，给出 SSH 端口转发与在跳板机执行 `schema.sql` 的完整命令；
- Lambda 函数加入 VPC 私有子网与 `sg-lambda`，配置环境变量，通过 NAT 访问 GitHub API；
- API Gateway HTTP API 路由指向 Lambda，启用 CORS；S3 + CloudFront（OAC）托管 `app-view` 静态导出；
- 每节包含浏览器可视化页面导航路径与验收检查方法，不要求使用任何控制台命令或 CLI。

## AC-AWS-02 CI 工作流

- `.github/workflows/ci.yml` 在 `push` 与 `pull_request` 触发：`server`（typecheck/test/build）、
  `app-view`（typecheck/test/build）、`android`（JDK 17 + setup-android，`testDebugUnitTest assembleDebug`）三个 job。
- 使用 lockfile 与 `npm ci`；不含任何明文密钥；设置 `concurrency` 避免重复运行。

## AC-AWS-03 部署工作流

- `.github/workflows/deploy-aws.yml` 支持 `workflow_dispatch` 与 `main` 分支 push：
  - `deploy-web`：`npm ci && npm run build` 后 `aws s3 sync out/ s3://$WEB_BUCKET --delete`，
    再 `aws cloudfront create-invalidation --distribution-id $CLOUDFRONT_DISTRIBUTION_ID --paths "/*"`；
  - `deploy-lambda`：`npm ci && npm run build` 后打包 `dist/handler.mjs` 为 zip，
    `aws lambda update-function-code --function-name $LAMBDA_FUNCTION_NAME --zip-file fileb://...`，
    再 `aws lambda wait function-updated`。
- 通过 GitHub Secrets（`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_REGION`、`WEB_BUCKET`、
  `CLOUDFRONT_DISTRIBUTION_ID`、`LAMBDA_FUNCTION_NAME`）注入，不写明文；说明推荐切换 OIDC 角色。
- 本地 `ci/check-infra.mjs` 用正则/简易 YAML 结构检查工作流文件存在、触发条件、关键命令与无明文密钥。

## AC-AWS-04 控制浏览器可视化操作创建 VPC 网络（外部）

通过控制浏览器打开 AWS 页面可视化点击完成：VPC、IGW、1 个公有子网、NAT Gateway、2 个 Lambda 私有子网、2 个 DB 子网、
3 张路由表与关联、3 个安全组（不使用 AWS CLI 或控制台命令）。验收证据：浏览器页面显示公有子网路由 `0.0.0.0/0 → igw-*`，
Lambda 子网路由 `0.0.0.0/0 → nat-*`，DB 子网路由表无 `0.0.0.0/0` 条目，各子网 AZ 与 CIDR 正确。

## AC-AWS-05 控制浏览器可视化操作创建 Aurora Serverless v2 与跳板机（外部）

通过控制浏览器打开 AWS 页面可视化点击创建 Aurora PostgreSQL Serverless v2 集群与实例（数据库子网组包含两个 DB 子网、公有访问否、
安全组 `sg-db`），创建跳板机 EC2 于公有子网（不使用 AWS CLI 或控制台命令）。验收证据：浏览器页面集群状态 `Available`、引擎版本与容量配置、
EC2 实例运行中且安全组正确。

## AC-AWS-06 通过跳板机初始化数据库（外部）

通过跳板机连接到 Aurora 并执行 `apps/server/db/schema.sql`。验收证据：跳板机上 `psql` 命令输出
`CREATE TABLE` / `CREATE INDEX`，`\d profiles` 显示字段、主键与唯一索引。

## AC-AWS-07 控制浏览器可视化操作部署 Lambda 与 API Gateway 并联调（外部）

通过控制浏览器打开 AWS 页面可视化点击创建 IAM 角色、Lambda（VPC 私有子网、环境变量）、API Gateway HTTP API 路由与 CORS，
上传 `dist/handler.mjs` 部署包（不使用 AWS CLI 或控制台命令）。验收证据：`curl "$API_BASE/github/users/octocat"` 返回 200 与用户信息，
`POST /profiles` 落库、`GET /profiles` 返回列表、`PUT`/`DELETE` 生效，未知用户返回 404，证明 Lambda 在私有子网经 NAT 出网访问 GitHub。

## AC-AWS-08 控制浏览器可视化操作部署 S3 + CloudFront 并端到端验证（外部）

通过控制浏览器打开 AWS 页面可视化点击创建 S3 桶与 CloudFront 分发（OAC、默认根 `index.html`），上传 `apps/app-view/out/`，并通过浏览器在
CloudFront 域名上完成搜索、添加、编辑、删除流程（不使用 AWS CLI 或控制台命令）。验收证据：CloudFront 域名页面可用且数据库数据同步变化。

## AC-AWS-09 本地校验脚本

- `ci/check-infra.mjs` 校验：手册必备章节与安全约束、工作流 YAML 关键字段、`ci` 脚本引用文件存在、
  仓库内无明文 AWS 密钥或 `.env` 文件。
- `ci/check-all.mjs` 依次运行 `apps/server/scripts/check.mjs`、`apps/app-view/scripts/check.mjs`、
  `apps/android/scripts/check.mjs`（可通过参数跳过 android 并说明）与 `ci/check-infra.mjs`。
- `ci/check-audit.mjs` 对两个 Node 包执行 `npm audit --omit=dev` 并做敏感信息扫描，任一失败返回非零。
