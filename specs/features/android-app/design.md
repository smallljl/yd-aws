# android-app 设计

## 技术选型

- Kotlin 2.0.x + Compose Compiler Gradle 插件，AGP 8.7.x，Gradle 8.9。
- 依赖：Compose BOM、Material3、Activity Compose、Navigation Compose、Lifecycle ViewModel Compose、
  Retrofit 2.11 + kotlinx.serialization converter、OkHttp、Coil Compose、kotlinx-coroutines。
- 测试：JUnit4、kotlinx-coroutines-test、Turbine 可选（仅用 runTest 即可）。

## 目录结构

```text
apps/android/
  settings.gradle.kts / build.gradle.kts / gradle.properties
  gradle/libs.versions.toml
  app/build.gradle.kts / app/proguard-rules.pro
  app/src/main/AndroidManifest.xml
  app/src/main/res/values/{strings.xml,themes.xml,colors.xml}
  app/src/main/res/xml/network_security_config.xml
  app/src/main/java/com/yd/githubprofiles/
    MainActivity.kt
    data/
      model/profile.kt          # @Serializable Profile 等
      remote/profile-api.kt     # ProfileApi
      repository/profile-repository.kt
    ui/
      theme/theme.kt / color.kt / type.kt
      profile-list/profile-list-view-model.kt
      profile-list/profile-list-screen.kt
      profile-detail/profile-detail-screen.kt
  app/src/test/java/com/yd/githubprofiles/...
  scripts/check.mjs
design/android-ui-mockup.html
```

## 设计令牌

| 令牌 | 深色 | 浅色 |
| --- | --- | --- |
| background | `#0B1120` | `#F8FAFC` |
| surface/card | `#111C33` | `#FFFFFF` |
| primary | `#3B82F6` | `#2563EB` |
| onBackground | `#E2E8F0` | `#0F172A` |
| muted | `#94A3B8` | `#64748B` |
| success | `#22C55E` | `#16A34A` |
| error | `#EF4444` | `#DC2626` |
| 圆角 | 卡片 20dp、Chip 999dp、输入框 14dp | 同左 |
| 间距 | 页面 16dp、卡片内 16dp、元素间 8/12dp | 同左 |

## 网络与状态

- Retrofit `baseUrl` 必须 `/` 结尾：`BuildConfig.API_BASE_URL.trimEnd('/') + "/"`。
- `ProfileApi.getProfiles()` 返回 `ProfilesResponse`；Repository 捕获 `HttpException`/`IOException` 为 `Result.failure`。
- `ProfileListViewModel` 状态：
  ```kotlin
  data class ProfileListUiState(
    val loading: Boolean = false,
    val refreshing: Boolean = false,
    val error: String? = null,
    val query: String = "",
    val profiles: List<Profile> = emptyList(),
  )
  ```
- `visibleProfiles` 为派生计算（在 ViewModel 中按 query 过滤），不在状态中重复存储。
- Navigation：`profile_list` ↔ `profile_detail/{username}`；详情页用 username 从列表状态/缓存中取数据，
  详情页 UI 为纯函数组件便于预览。

## 本地构建环境

Android 构建需要 Gradle 8.9、JDK 17+ 与 Android SDK（platform 35、build-tools 35.0.0）。
仓库不提交 `gradle-wrapper.jar`（yd-workflow 独立审查拒绝二进制差异），`apps/android/scripts/check.mjs`
通过 `GRADLE_BIN`/`GRADLE_HOME`/PATH 查找 Gradle 8.9，并检查 `JAVA_HOME`/`java` 与
`ANDROID_HOME`/`ANDROID_SDK_ROOT`，齐全时执行 `gradle testDebugUnitTest assembleDebug`，否则给出缺失项说明并返回非零。
GitHub Actions 的 `ci.yml` 使用 ubuntu + Temurin 17 + `android-actions/setup-android` + `gradle/actions/setup-gradle`
（`gradle-version: 8.9`）执行同样的构建。
