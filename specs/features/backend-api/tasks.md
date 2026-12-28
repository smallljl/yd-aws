# backend-api（Lambda 后端接口）

- [x] T-SRV-01 后端骨架：共享类型、配置、用户名与编辑载荷校验、GitHub 客户端 (AC-SRV-01、AC-SRV-02)
  <!-- yd {"kind":"code","paths":["apps/server/package.json","apps/server/tsconfig.json","apps/server/src/types.ts","apps/server/src/config.ts","apps/server/src/validation.ts","apps/server/src/github.ts"],"dependsOn":[]} -->
- [x] T-SRV-02 数据层：profiles 表结构、ProfileRepository 接口、PostgreSQL 与内存实现 (AC-SRV-03)
  <!-- yd {"kind":"code","paths":["apps/server/db/schema.sql","apps/server/src/repository.ts"],"dependsOn":["T-SRV-01"]} -->
- [x] T-SRV-03 Lambda 入口：路由、错误映射、CORS、createApp、AWS v2 适配、本地 HTTP 服务与构建脚本 (AC-SRV-04、AC-SRV-05)
  <!-- yd {"kind":"code","paths":["apps/server/src/router.ts","apps/server/src/app.ts","apps/server/src/handler.ts","apps/server/src/local-server.ts","apps/server/scripts/build.mjs"],"dependsOn":["T-SRV-02"]} -->
- [x] T-SRV-04 后端测试与检查脚本：覆盖全部 AC 的单元测试、typecheck/test/build 检查入口 (AC-SRV-06)
  <!-- yd {"kind":"test","paths":["apps/server/test","apps/server/scripts/check.mjs"],"dependsOn":["T-SRV-03"]} -->
