# aws-deploy 设计

## 目标架构

```text
Internet
  ├─ CloudFront (OAC) ── S3 (app-view 静态导出)
  ├─ API Gateway HTTP API ── Lambda (apps/server, 私有子网 10.0.11.0/24 / 10.0.12.0/24)
  │                               │ 默认路由 0.0.0.0/0 → NAT Gateway (公有子网 10.0.1.0/24) → IGW
  │                               └─ 5432 → Aurora Serverless v2 (DB 子网 10.0.21.0/24 / 10.0.22.0/24)
  └─ SSH/SSM ── 跳板机 EC2 (公有子网 10.0.1.0/24) ── 5432 → Aurora
```

区域 ap-southeast-2；VPC `10.0.0.0/16`；Lambda 运行环境 Node.js 20.x，架构 x86_64。

## 资源配置清单（通过控制浏览器可视化操作创建）

| 资源 | 名称 | 关键参数 |
| --- | --- | --- |
| VPC | `yd-github-vpc` | `10.0.0.0/16` |
| 公有子网 | `yd-public-a` | `10.0.1.0/24`, ap-southeast-2a, 自动分配公网 IP |
| Lambda 子网 | `yd-app-a` / `yd-app-b` | `10.0.11.0/24` ap-southeast-2a / `10.0.12.0/24` ap-southeast-2b |
| DB 子网 | `yd-db-a` / `yd-db-b` | `10.0.21.0/24` ap-southeast-2a / `10.0.22.0/24` ap-southeast-2b |
| IGW | `yd-igw` | 关联 VPC |
| 弹性 IP + NAT | `yd-nat` | 位于 `yd-public-a` |
| 路由表 | `yd-public-rt` / `yd-app-rt` / `yd-db-rt` | 见 requirements AC-AWS-01 |
| 安全组 | `yd-sg-lambda` / `yd-sg-db` / `yd-sg-bastion` | 最小权限，见 AC-AWS-01 |
| Aurora | `yd-aurora` | PostgreSQL 16, Serverless v2, 0.5~2 ACU, db `github_profiles` |
| 跳板机 | `yd-bastion` | Amazon Linux 2023, t3.micro 或 t4g.micro, `yd-public-a` |
| Lambda | `yd-github-profiles-api` | Node.js 20.x, VPC 两个 app 子网, 环境变量见下 |
| API Gateway | `yd-github-profiles-http` | HTTP API, `$default` stage, CORS |
| S3 / CloudFront | `yd-app-view-web` | 静态导出, OAC, 默认根 `index.html` |

## Lambda 环境变量（通过浏览器可视化操作配置）

`DB_HOST`（Aurora Writer 端点）、`DB_PORT=5432`、`DB_NAME=github_profiles`、`DB_USER`、`DB_PASSWORD`、
`DB_SSL=true`、`ADMIN_API_KEY`（写接口鉴权密钥，请求头 `X-Admin-Key`）、`GITHUB_TOKEN`（可选）、
`CORS_ORIGIN`（CloudFront 域名，如 `https://xxxx.cloudfront.net`）；Handler 为 `handler.handler`。

## GitHub Actions

- `ci.yml`：三个 job（server / app-view / android），`working-directory` 指向各自目录，`npm ci`。
- `deploy-aws.yml`：两个 job；AWS 凭证来自 Secrets，后续可改为 OIDC `role-to-assume`。
  部署前由 CI 运行测试；`deploy-web` 依赖 `deploy-lambda` 完成后执行。
- Android 构建在 CI 中执行 `./gradlew testDebugUnitTest assembleDebug`，上传 APK artifact。

## 本地校验脚本（ci/）

- `ci/check-infra.mjs`：纯 Node，无外部依赖；检查手册章节关键词（VPC、子网、IGW、NAT、安全组、Aurora、
  跳板机、Lambda、API Gateway、CloudFront）、工作流 YAML 文本关键字段、密钥模式（`AKIA[0-9A-Z]{16}` 等）、
  脚本引用文件存在性。
- `ci/check-all.mjs`：`spawnSync` 依次调用各模块 `scripts/check.mjs` 与 `ci/check-infra.mjs`，
  支持 `--skip-android`（需要如实说明未覆盖 Android 构建）。
- `ci/check-audit.mjs`：在 `apps/server`、`apps/app-view` 目录执行 `npm audit --omit=dev --audit-level=high`，
  并对仓库自有源码做敏感信息扫描（排除 node_modules、.git、.workflow、dist、out、build）。
