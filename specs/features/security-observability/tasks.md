# security-observability（运维安全数据可视化：CloudWatch/WAF 指标看板）

<!-- yd-feature {"dependsOn":["security-edge"]} -->

- [x] T-OBS-01 服务端安全运营指标 API 与 CloudWatch/WAF 指标提供者 (AC-OBS-01)
  <!-- yd {"kind":"code","paths":["apps/server"],"dependsOn":[]} -->
- [x] T-OBS-02 前端安全可视化页面 /security 与 API 客户端、交互和单测 (AC-OBS-02)
  <!-- yd {"kind":"code","paths":["apps/app-view"],"dependsOn":[]} -->
- [ ] T-OBS-03 契约、架构文档、构建产物校验与 check-infra 断言 (AC-OBS-03)
  <!-- yd {"kind":"code","paths":["specs/contracts/api.md","infra/architecture.md","ci/check-infra.mjs","apps/app-view/scripts/check.mjs"],"dependsOn":["T-OBS-01","T-OBS-02"]} -->
