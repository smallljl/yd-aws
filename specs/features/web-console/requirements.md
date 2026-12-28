# web-console 验收要求

模块：`apps/app-view`（Next.js 静态站点，部署到 S3 + CloudFront，调用共享契约 REST API）。
共享契约：[specs/contracts/api.md](../../contracts/api.md)。

## AC-WEB-01 API 客户端

- `src/lib/types.ts` 定义与契约一致的 `GitHubProfile`、`Profile`、`ApiErrorBody`。
- `src/lib/api.ts` 读取 `NEXT_PUBLIC_API_BASE_URL`（构建时注入，默认 `http://localhost:3000`），实现
  `searchGithubUser(username)`、`addProfile(username)`、`listProfiles()`、`updateProfile(username, patch)`、
  `deleteProfile(username)`；非 2xx 解析 `{ error, message }` 并抛出带用户可读中文信息的 `ApiRequestError`；
  网络异常转换为可读错误。

## AC-WEB-02 搜索与添加

- 页面顶部提供 GitHub 用户名搜索框与按钮；空值或非法用户名在前端拦截并提示。
- 搜索中显示加载状态；成功展示预览卡片（头像、昵称、`@username`、bio、公司、地区、公开仓库数、粉丝数、关注数）；
  失败显示明确错误（如用户不存在、速率限制、网络错误）。
- 预览卡片提供「添加到数据库」按钮；成功后提示并刷新已保存列表（重复添加刷新资料且保留本地备注/标签）。

## AC-WEB-03 列表、筛选与修改

- 展示已保存人员列表：头像、昵称、`@username`、bio、统计、标签、备注、更新时间。
- 提供关键词筛选（匹配 username、name、tags，大小写不敏感）与空结果提示。
- 每条记录提供「编辑」按钮，打开表单修改备注与标签（标签以逗号分隔，提交前 trim 去空去重），保存调用
  `PUT /profiles/{username}` 并更新列表；取消关闭表单不修改数据。

## AC-WEB-04 删除

- 每条记录提供「删除」按钮，必须二次确认后才调用 `DELETE /profiles/{username}`，成功后从列表移除并提示；
  取消不删除；失败显示错误且保留记录。

## AC-WEB-05 可访问性与响应式

- 表单控件均有关联 `<label>` 或 `aria-label`；按钮有明确文本；对话框使用 `role="dialog"` 与 `aria-modal="true"`；
  键盘焦点样式可见。
- 桌面端（≥ 900px）列表为多列网格，移动端（< 640px）单列；不出现横向滚动。
- 首次加载、列表为空、接口错误均有对应状态展示。

## AC-WEB-06 构建与测试

- `next.config.mjs` 配置 `output: 'export'`，`next build` 生成 `apps/app-view/out/` 静态文件。
- Vitest + Testing Library + jsdom 测试覆盖：API 客户端各方法与错误转换、搜索添加流程、列表筛选、
  编辑保存、删除确认与取消、失败提示。
- `apps/app-view/scripts/check.mjs` 顺序执行 typecheck、test、build，任一失败返回非零。
