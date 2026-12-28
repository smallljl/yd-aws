# aws-go-platform（Go 服务 + ECS/ALB/CloudMap + WAF + CDK/CodeBuild 单 PR 环境 + SAM 灰度）

<!-- yd-feature {"dependsOn":[]} -->

- [x] T-PLAT-01 Go 人员数据服务：HTTP API、PostgreSQL 仓储、自动建表、Dockerfile 与组合检查脚本 (AC-PLAT-01)
  <!-- yd {"kind":"code","paths":["apps/go-service"],"dependsOn":[]} -->
- [x] T-PLAT-02 Lambda 通过 Go 服务读写：GO_SERVICE_URL、HttpProfileRepository、/api 前缀路由与测试 (AC-PLAT-02)
  <!-- yd {"kind":"code","paths":["apps/server"],"dependsOn":[]} -->
- [ ] T-PLAT-03 前端生产默认 API 基地址 /api 与单元测试 (AC-PLAT-03)
  <!-- yd {"kind":"code","paths":["apps/app-view"],"dependsOn":[]} -->
- [x] T-PLAT-04 CDK 单 PR 环境：共享栈 ECR/ECS/CloudMap/CodeBuild 与 PR 栈 Aurora/Fargate/ALB/Lambda/WAF/CloudFront + 测试 (AC-PLAT-04、AC-PLAT-05)
  <!-- yd {"kind":"code","paths":["infra/cdk"],"dependsOn":[]} -->
- [ ] T-PLAT-05 生产灰度 SAM 模板、samconfig、deploy-prod-sam 工作流与架构文档更新 (AC-PLAT-07)
  <!-- yd {"kind":"code","paths":["infra/sam","infra/architecture.md",".github/workflows/deploy-prod-sam.yml"],"dependsOn":[]} -->
- [ ] T-PLAT-06 CI/CD 与本地校验接入：go/cdk/docker jobs、pr-env 工作流、deploy-aws /api、check-all / check-infra (AC-PLAT-05、AC-PLAT-06、AC-PLAT-08)
  <!-- yd {"kind":"code","paths":[".github/workflows/ci.yml",".github/workflows/pr-env.yml",".github/workflows/deploy-aws.yml","ci/check-all.mjs","ci/check-infra.mjs"],"dependsOn":["T-PLAT-01","T-PLAT-04"]} -->
