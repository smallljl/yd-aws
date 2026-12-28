# android-app 验收要求

模块：`apps/android`（Kotlin + Jetpack Compose Android 应用，展示已加入系统的 GitHub 人员信息）。
共享契约：[specs/contracts/api.md](../../contracts/api.md)。

## AC-AND-01 项目骨架与数据层

- 使用 Kotlin Gradle DSL（Gradle 8.9 + version catalog，AGP 8.7.3、Kotlin 2.0.21），`minSdk 26`，`compileSdk 35`，`targetSdk 35`。
  仓库不提交 `gradle-wrapper.jar` 二进制文件（yd-workflow 审查拒绝二进制变更），本地与 CI 直接使用 Gradle 8.9。
- 应用包名 `com.yd.githubprofiles`，使用 Jetpack Compose Material3、Retrofit + OkHttp + kotlinx.serialization、
  Coil（头像加载）。
- `BuildConfig.API_BASE_URL` 来自 Gradle 属性 `API_BASE_URL`（`-PAPI_BASE_URL` 或环境变量），默认 `http://10.0.2.2:3000`；
  允许明文 HTTP 以便模拟器调试（仅 debug 配置 network security config）。
- 数据模型字段与契约 JSON 对齐（`ProfileResponse { profile }`、`ProfilesResponse { items }`、`ApiErrorBody`），
  `ProfileApi` 定义 `GET profiles` 等接口；`ProfileRepository` 暴露 `suspend fun getProfiles(): Result<List<Profile>>`，
  非 2xx / 网络错误转为失败结果。

## AC-AND-02 UI 设计稿

- 提供独立可视化的设计稿 `design/android-ui-mockup.html`：包含列表页与详情页两个手机画板、配色、字体、
  间距、组件状态（加载/空/错误）说明，浏览器打开可直接查看。
- 设计稿与实际 Compose 主题使用同一套设计令牌（深色背景、蓝色主色、卡片圆角、标签 Chip）。

## AC-AND-03 人员列表页

- 列表页展示接口返回的人员：头像、昵称、`@username`、bio（最多 2 行）、标签 Chip、仓库数与粉丝数。
- 顶部搜索框按 username/name/tags 本地筛选（大小写不敏感）；无匹配时展示空结果文案。
- 包含加载中、空列表（带「下拉刷新」提示）与加载失败（显示错误与「重试」按钮）状态。
- 支持下拉刷新（Material3 PullToRefresh）重新请求接口。

## AC-AND-04 详情页

- 点击列表项进入详情页，展示全部字段：头像、昵称、`@username`、bio、公司、地区、博客、公开邮箱、
  公开仓库/粉丝/关注、标签、备注、入库与更新时间。
- 提供「打开 GitHub」按钮通过系统浏览器打开 `htmlUrl`，并提供返回按钮。
- 详情页数据来自列表已加载的 `Profile`（按 username 参数导航，进程重建时可重新从接口加载）。

## AC-AND-05 单元测试与构建检查

- JVM 单元测试使用 fake repository 覆盖：加载成功、加载失败、本地筛选（用户名/昵称/标签、空结果）、
  刷新重置错误状态。
- `apps/android/scripts/check.mjs` 查找可用 Gradle 8.9（`GRADLE_HOME`/`GRADLE_BIN`/PATH）并运行
  `testDebugUnitTest assembleDebug`，需要 JDK 17+ 与 Android SDK（platform 35、build-tools 35.0.0）；
  若本机缺少工具链则输出明确的缺失项与安装指引并返回非零。

## AC-AND-06 主题与视觉

- 支持深色/浅色主题（固定品牌色，不依赖动态取色），状态栏适配 edge-to-edge。
- 卡片圆角 20dp、标签 Chip 圆角 999dp、页面水平内边距 16dp，颜色与设计稿一致。
