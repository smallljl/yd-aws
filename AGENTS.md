# AGENTS.md

## 项目概述

GitHub 人员信息管理系统：搜索 GitHub 用户名、查看公开信息、加入数据库、修改（备注/标签）、删除、展示。

- `apps/server`：TypeScript Lambda API（`app → server`），生产通过 `GO_SERVICE_URL` 经内部 ALB 调用 Go 数据服务，保留 `DB_HOST` → Aurora PostgreSQL 回退；经 NAT/IGW 出网访问 GitHub；含 `/security/blacklist` 业务黑名单 API、EventBridge 事件发布/消费入口与 `GET /security/overview` 安全指标接口（CloudWatch/WAF 或演示数据）。
- `apps/go-service`：Go HTTP 数据服务（`/profiles` 读写/Aurora、`/healthz`、`AUTO_MIGRATE`），部署到 ECS Fargate + ALB/CloudMap，镜像经 ECR。
- `apps/app-view`：Next.js（`output: 'export'`）前端，部署到 S3 + CloudFront；生产默认 `NEXT_PUBLIC_API_BASE_URL=/api`，由 CloudFront `/api/*` 转发到 Lambda；含人员管理首页与 `/security` 安全运营看板（指标展示、业务黑名单管理）。
- `apps/android`：Kotlin + Jetpack Compose Android 应用，展示已入库人员。
- `infra/`、`.github/workflows/`、`ci/`：AWS 部署手册、CDK 单 PR 环境（`infra/cdk`）、SAM 生产灰度（`infra/sam`）、GitHub Actions、校验脚本；实网资源部署在 `ap-southeast-2`（账号 SCP 仅允许该区域）。安全基线含 WAF OWASP 10 托管规则、Shield 说明、Synthetics Canary 巡检与加白、EventBridge 业务黑名单（`infra/security-runbook.md`）以及安全压测/演练脚本（`infra/load-test`、`infra/security-lab`）。
- 根目录的 `workflow.mjs`、`scripts/`、`web/`、`docs/`、`test/` 属于 yd-workflow 工作流引擎本身，业务开发不要修改。

## 共享契约

接口与数据模型以 [specs/contracts/api.md](specs/contracts/api.md) 为准，改动需同步三端。

## 常用命令

```powershell
# 后端
npm --prefix apps/server test             # 需要 Node 22（原生运行 .ts）
node apps/server/node_modules/typescript/bin/tsc -p apps/server/tsconfig.json

# Go 数据服务（需要 Go 1.23+）
node apps/go-service/scripts/check.mjs

# 前端
npm --prefix apps/app-view run test
npm --prefix apps/app-view run build

# CDK 单 PR 环境（需要 Node 22 + Docker，测试覆盖 synth）
node infra/cdk/scripts/check.mjs

# Android（本机工具链：JDK 17 + Gradle 8.9 + Android SDK 35）
# 设置 JAVA_HOME、ANDROID_HOME、GRADLE_HOME 后：
node apps/android/scripts/check.mjs

# 业务全量检查与审计（根目录）
node ci/check-all.mjs                 # 含 Android，局部检查才可加 --skip-android
node ci/check-audit.mjs               # 根项目、server、app-view 生产依赖审计和业务敏感信息扫描

# yd-workflow 引擎
npm test                              # 只运行根目录 test/ 下的工作流测试
npm run acceptance -- --project .     # 含构建、界面和长期收益复核
```

依赖审计默认访问 `https://registry.npmjs.org`（镜像源可能不支持 audit 端点），可用 `NPM_AUDIT_REGISTRY` 覆盖。

Windows 下 yd-workflow 的 verify 不要直接调用 `npm.cmd`（spawnSync EINVAL），使用 `node` 直接执行脚本。

`workflow.checks.json` 在新轮次初始化时生效。批测和回归按本批验收条件选命令，W8 全测固定为
`node ci/check-all.mjs`，审计固定为 `node ci/check-audit.mjs`。Windows 全测入口可从本机
`D:\AndroidBuildTools` 补齐已安装的工具链，仅影响 Android 子进程。显式设置优先。

## 开发约定

- 统一 TypeScript strict；缩进 2 空格、行宽 100、句尾分号；文件/目录 kebab-case，变量 camelCase，组件 PascalCase。
- 敏感信息只放环境变量或 GitHub Secrets，禁止提交真实密钥、`.env`、构建产物与依赖目录。
- AWS 资源变更默认通过控制浏览器打开 AWS 页面进行可视化操作；当前账号 SCP 仅允许 `ap-southeast-2`，浏览器控制台内容页不可用时，经用户明确同意可使用 AWS CLI。
- 注释与提交信息使用中文；接口字段与契约保持 camelCase。
