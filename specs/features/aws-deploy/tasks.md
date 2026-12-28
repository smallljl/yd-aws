# aws-deploy（AWS 浏览器可视化部署与 CI/CD）

<!-- yd-feature {"dependsOn":["backend-api","web-console","android-app"]} -->

- [x] T-AWS-01 AWS 控制台部署手册与架构说明：VPC 出网子网/私有 Lambda 子网/DB 子网、Aurora、跳板机、Lambda、API Gateway、S3+CloudFront 步骤 (AC-AWS-01)
  <!-- yd {"kind":"code","paths":["infra/aws-console-runbook.md","infra/architecture.md"],"dependsOn":[]} -->
- [x] T-AWS-02 GitHub Actions CI 工作流：server/app-view/android 检查与构建 (AC-AWS-02)
  <!-- yd {"kind":"code","paths":[".github/workflows/ci.yml"],"dependsOn":[]} -->
- [x] T-AWS-03 GitHub Actions 部署工作流：S3 同步 + CloudFront 失效 + Lambda 更新 (AC-AWS-03)
  <!-- yd {"kind":"code","paths":[".github/workflows/deploy-aws.yml"],"dependsOn":[]} -->
- [x] T-AWS-04 本地校验脚本：基础设施/文档校验、全量检查入口、依赖与敏感信息审计 (AC-AWS-09)
  <!-- yd {"kind":"test","paths":["ci/check-infra.mjs","ci/check-all.mjs","ci/check-audit.mjs"],"dependsOn":["T-AWS-01","T-AWS-02","T-AWS-03"]} -->
- [x] T-AWS-05 控制浏览器可视化操作 AWS 创建 VPC 网络：IGW 公有子网、NAT、Lambda 私有子网、DB 子网、路由表与安全组 (AC-AWS-04)
  <!-- yd {"kind":"external","paths":[],"dependsOn":["T-AWS-01"]} -->
- [x] T-AWS-06 控制浏览器可视化操作 AWS 创建 Aurora Serverless v2 与跳板机，并通过跳板机执行 schema.sql (AC-AWS-05、AC-AWS-06)
  <!-- yd {"kind":"external","paths":[],"dependsOn":["T-AWS-05"]} -->
- [x] T-AWS-07 控制浏览器可视化操作 AWS 部署 Lambda、API Gateway 与 IAM，联调搜索/添加/修改/删除接口 (AC-AWS-07)
  <!-- yd {"kind":"external","paths":[],"dependsOn":["T-AWS-06"]} -->
- [x] T-AWS-08 控制浏览器可视化操作 AWS 部署 S3 + CloudFront 并完成浏览器端到端验证 (AC-AWS-08)
  <!-- yd {"kind":"external","paths":[],"dependsOn":["T-AWS-07"]} -->
