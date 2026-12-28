# 客服常见问题

前后端约定查询结果为 { answer, sources }，未命中时 sources 为空数组。

- [ ] T-FAQ-01 查询 FAQ 并返回引用来源 (AC-FAQ-01)
  <!-- yd {"kind":"code","paths":["apps/api/faq.js"],"dependsOn":[]} -->
- [ ] T-FAQ-02 聊天面板展示回答和引用来源 (AC-FAQ-02)
  <!-- yd {"kind":"code","paths":["apps/web/chat.js"],"dependsOn":[]} -->
- [ ] T-FAQ-03 验证未命中、来源缺失与正常回答 (AC-FAQ-01、AC-FAQ-02)
  <!-- yd {"kind":"test","paths":["test/faq.test.js"],"dependsOn":["T-FAQ-01","T-FAQ-02"]} -->
