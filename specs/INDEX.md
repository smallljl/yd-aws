# 规格索引

共享契约：[specs/contracts/api.md](contracts/api.md)

| 功能 | 模块 | 依赖 | 状态 | 文档 |
| --- | --- | --- | --- | --- |
| `backend-api` | `apps/server`（Lambda + Aurora） | — | 已完成（本地验证：43 项单测 + typecheck + esbuild，待 AWS 实网验证） | [任务](features/backend-api/tasks.md) · [验收](features/backend-api/requirements.md) · [设计](features/backend-api/design.md) |
| `web-console` | `apps/app-view`（Next.js 静态站点 → CloudFront） | backend-api | 已完成（typecheck + 27 项测试 + 静态导出构建通过） | [任务](features/web-console/tasks.md) · [验收](features/web-console/requirements.md) · [设计](features/web-console/design.md) |
| `android-app` | `apps/android`（Kotlin + Compose） | backend-api | 已完成（单元测试与 assembleDebug 通过；UI 设计稿 design/android-ui-mockup.html） | [任务](features/android-app/tasks.md) · [验收](features/android-app/requirements.md) · [设计](features/android-app/design.md) |
| `aws-deploy` | `infra/`、`.github/workflows/`、`ci/`（控制台部署与 CI/CD） | backend-api、web-console、android-app | 进行中（T-AWS-01~04 完成：部署手册、CI/CD 工作流、本地校验脚本；T-AWS-05~08 需 AWS 控制台操作） | [任务](features/aws-deploy/tasks.md) · [验收](features/aws-deploy/requirements.md) · [设计](features/aws-deploy/design.md) |
