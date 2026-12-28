# web-console（Next.js app-view 前端）

<!-- yd-feature {"dependsOn":["backend-api"]} -->

- [x] T-WEB-01 Next.js 工程骨架与 API 客户端：静态导出配置、类型、请求封装、格式化工具与 Vitest 配置 (AC-WEB-01)
  <!-- yd {"kind":"code","paths":["apps/app-view/package.json","apps/app-view/tsconfig.json","apps/app-view/next.config.mjs","apps/app-view/vitest.config.ts","apps/app-view/src/lib","apps/app-view/test/setup.ts"],"dependsOn":[]} -->
- [x] T-WEB-02 界面实现：搜索预览添加、列表筛选、编辑备注标签、删除确认、空态/错误提示与响应式可访问样式 (AC-WEB-02、AC-WEB-03、AC-WEB-04、AC-WEB-05)
  <!-- yd {"kind":"code","paths":["apps/app-view/src/app","apps/app-view/src/components"],"dependsOn":["T-WEB-01"]} -->
- [x] T-WEB-03 前端测试与检查：API 客户端与页面交互测试、typecheck、next build 静态导出检查脚本 (AC-WEB-06)
  <!-- yd {"kind":"test","paths":["apps/app-view/test","apps/app-view/scripts/check.mjs"],"dependsOn":["T-WEB-02"]} -->
