# 规格索引

共享契约：[specs/contracts/api.md](contracts/api.md)

| 功能 | 模块 | 依赖 | 状态 | 文档 |
| --- | --- | --- | --- | --- |
| `backend-api` | `apps/server`（Lambda + Aurora） | — | 已完成（46 项单测 + typecheck + esbuild 通过；AWS ap-southeast-2 实网联调通过） | [任务](features/backend-api/tasks.md) · [验收](features/backend-api/requirements.md) · [设计](features/backend-api/design.md) |
| `web-console` | `apps/app-view`（Next.js 静态站点 → CloudFront） | backend-api | 已完成（typecheck + 27 项测试 + 静态导出构建通过） | [任务](features/web-console/tasks.md) · [验收](features/web-console/requirements.md) · [设计](features/web-console/design.md) |
| `android-app` | `apps/android`（Kotlin + Compose） | backend-api | 已完成（单元测试与 assembleDebug 通过；UI 设计稿 design/android-ui-mockup.html） | [任务](features/android-app/tasks.md) · [验收](features/android-app/requirements.md) · [设计](features/android-app/design.md) |
| `aws-deploy` | `infra/`、`.github/workflows/`、`ci/`（AWS 部署与 CI/CD） | backend-api、web-console、android-app | 已完成（T-AWS-01~08；实网资源部署于 ap-southeast-2，CloudFront 端到端验证通过，见 `infra/aws-console-setup-guide.md`） | [任务](features/aws-deploy/tasks.md) · [验收](features/aws-deploy/requirements.md) · [设计](features/aws-deploy/design.md) |
| `aws-go-platform` | `apps/go-service`、`apps/server`、`apps/app-view`、`infra/cdk`、`infra/sam` | backend-api、web-console、aws-deploy | 已完成（T-PLAT-01~06；批次检查 `check-all --skip-android` 通过） | [任务](features/aws-go-platform/tasks.md) · [验收](features/aws-go-platform/requirements.md) · [设计](features/aws-go-platform/design.md) |
| `security-edge` | `infra/sam`、`infra/cdk`、`apps/server`（安全黑名单 API 与 EventBridge Lambda） | aws-go-platform | 已完成（T-SEC-01~04：WAF OWASP10、Canary 加白、EventBridge 黑名单、安全手册与契约校验） | [任务](features/security-edge/tasks.md) · [验收](features/security-edge/requirements.md) · [设计](features/security-edge/design.md) |
| `security-lab` | `infra/load-test`、`infra/security-lab`、`ci/check-all.mjs`、`ci/check-infra.mjs` | - | 已完成（T-LAB-01~03，`check-all --skip-android` 通过） | [任务](features/security-lab/tasks.md) · [验收](features/security-lab/requirements.md) · [设计](features/security-lab/design.md) |
| `security-observability` | `apps/server`（安全指标 API）、`apps/app-view`（安全看板） | security-edge | 已完成（T-OBS-01~03：/security/overview + /security 看板 + 契约文档校验，批次检查通过） | [任务](features/security-observability/tasks.md) · [验收](features/security-observability/requirements.md) · [设计](features/security-observability/design.md) |
