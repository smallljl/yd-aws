# web-console 设计

## 目录与职责

```text
apps/app-view/
  package.json / tsconfig.json / next.config.mjs / vitest.config.ts
  src/
    lib/types.ts        # 契约类型
    lib/api.ts          # fetch 封装与错误转换
    lib/format.ts       # 数字/时间格式化等纯函数
    app/layout.tsx      # 根布局与全局样式
    app/page.tsx        # 客户端主页面：状态编排
    app/globals.css     # 设计令牌与响应式样式
    components/
      search-panel.tsx        # 搜索输入 + 预览卡片 + 添加按钮
      profile-list.tsx        # 列表容器、筛选、空态
      profile-card.tsx        # 单条人员卡片
      edit-profile-dialog.tsx # 编辑备注/标签对话框
      confirm-dialog.tsx      # 删除二次确认对话框
  test/
    api.test.ts
    page.test.tsx
  scripts/check.mjs
```

## 页面状态

- `query`：已保存列表筛选词（客户端过滤）。
- `search`：`{ status: 'idle'|'loading'|'success'|'error', username, preview?, message? }`。
- `profiles`：`{ status: 'loading'|'ready'|'error', items, message? }`。
- `editing`：正在编辑的 `Profile | null`；`deleting`：待确认删除的 `Profile | null`。
- `toast`：操作反馈消息 `{ kind: 'success'|'error', text }`。

## 设计方向

- 深色友好、卡片式控制台风格；主色 `#2563eb`，背景 `#0b1120`，卡片 `#111c33`，文字 `#e2e8f0`，
  边框 `rgba(148,163,184,0.18)`，成功 `#22c55e`，危险 `#ef4444`。
- 中文界面文案；头像使用 `<img>` 加 `alt`，加 `width/height` 与 `loading="lazy"`。
- API 基地址 `process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000'`。
- 部署：静态导出 `out/`，通过 CloudFront 访问；无服务端渲染与运行时环境变量。
