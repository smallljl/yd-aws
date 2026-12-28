# android-app（Android 客户端）

<!-- yd-feature {"dependsOn":["backend-api"]} -->

- [x] T-AND-01 Android 工程骨架与数据层：Gradle 配置、Wrapper、Manifest、主题资源、契约模型、Retrofit 接口与 Repository (AC-AND-01)
  <!-- yd {"kind":"code","paths":["apps/android/settings.gradle.kts","apps/android/build.gradle.kts","apps/android/gradle.properties","apps/android/gradle","apps/android/gradlew","apps/android/gradlew.bat","apps/android/app/build.gradle.kts","apps/android/app/proguard-rules.pro","apps/android/app/src/main/AndroidManifest.xml","apps/android/app/src/main/res","apps/android/app/src/main/java/com/yd/githubprofiles/data"],"dependsOn":[]} -->
- [x] T-AND-02 UI 设计稿与 Compose 页面：mockup、主题、列表页（筛选/刷新/状态）、详情页与 ViewModel、导航 (AC-AND-02、AC-AND-03、AC-AND-04、AC-AND-06)
  <!-- yd {"kind":"code","paths":["design/android-ui-mockup.html","apps/android/app/src/main/java/com/yd/githubprofiles/MainActivity.kt","apps/android/app/src/main/java/com/yd/githubprofiles/ui"],"dependsOn":["T-AND-01"]} -->
- [x] T-AND-03 Android 单元测试与检查脚本：ViewModel/筛选/刷新测试、gradle 构建检查入口 (AC-AND-05)
  <!-- yd {"kind":"test","paths":["apps/android/app/src/test","apps/android/scripts/check.mjs"],"dependsOn":["T-AND-02"]} -->
