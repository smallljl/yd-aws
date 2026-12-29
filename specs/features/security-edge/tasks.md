# security-edge（WAF OWASP 10 + Shield + Synthetics Canary 加白 + EventBridge 业务黑名单）

<!-- yd-feature {"dependsOn":[]} -->

- [x] T-SEC-01 生产 SAM 模板安全增强：OWASP 10 托管规则、Canary 巡检与告警、请求头加白、EventBridge 业务黑名单 (AC-SEC-01、AC-SEC-02、AC-SEC-03)
  <!-- yd {"kind":"code","paths":["infra/sam/template.yaml"],"dependsOn":[]} -->
- [x] T-SEC-02 CDK 单 PR 栈同步安全资源：WAF 规则组/加白/黑名单 IPSet、Synthetics Canary、EventBridge 规则与测试断言 (AC-SEC-01、AC-SEC-02、AC-SEC-03)
  <!-- yd {"kind":"code","paths":["infra/cdk/lib/pr-environment-stack.ts","infra/cdk/test/stack.test.ts"],"dependsOn":[]} -->
- [x] T-SEC-03 服务端业务黑名单 API、EventBridge 发布/消费 Lambda、SigV4 客户端与单测 (AC-SEC-03、AC-SEC-04)
  <!-- yd {"kind":"code","paths":["apps/server"],"dependsOn":[]} -->
- [ ] T-SEC-04 部署工作流参数、共享契约、安全手册与 check-infra 断言 (AC-SEC-05)
  <!-- yd {"kind":"code","paths":["ci/check-infra.mjs","infra/architecture.md","infra/security-runbook.md","specs/contracts/api.md",".github/workflows/deploy-prod-sam.yml"],"dependsOn":["T-SEC-01","T-SEC-02","T-SEC-03"]} -->
