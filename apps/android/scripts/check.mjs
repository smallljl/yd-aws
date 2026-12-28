// Android 组合检查入口：核对设计稿与本地工具链后运行单元测试与 debug 构建。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const projectRoot = resolve(root, '..', '..');

function fail(message) {
  console.error(`[android] ${message}`);
  process.exit(1);
}

function resolveGradle() {
  if (process.env.GRADLE_BIN && existsSync(process.env.GRADLE_BIN)) {
    return process.env.GRADLE_BIN;
  }
  const names = process.platform === 'win32' ? ['gradle.bat', 'gradle.cmd'] : ['gradle'];
  if (process.env.GRADLE_HOME) {
    for (const name of names) {
      const candidate = join(process.env.GRADLE_HOME, 'bin', name);
      if (existsSync(candidate)) return candidate;
    }
  }
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function hasJava() {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  if (process.env.JAVA_HOME) {
    if (existsSync(join(process.env.JAVA_HOME, 'bin', exe))) return true;
  }
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((dir) => dir && existsSync(join(dir, exe)));
}

const mockupPath = join(projectRoot, 'design', 'android-ui-mockup.html');
if (!existsSync(mockupPath)) fail('缺少设计稿 design/android-ui-mockup.html');
const mockup = readFileSync(mockupPath, 'utf8');
if (!mockup.includes('人员列表页设计稿') || !mockup.includes('人员详情页设计稿')) {
  fail('设计稿缺少列表页或详情页画板');
}

const gradle = resolveGradle();
if (!gradle) {
  fail(
    '未找到 Gradle 8.9：请设置 GRADLE_BIN 或 GRADLE_HOME，或将 gradle 加入 PATH（需要 Gradle 8.9）。',
  );
}
if (!hasJava()) {
  fail('未找到 JDK 17+：请设置 JAVA_HOME 指向 JDK 17 安装目录。');
}
const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!androidHome || !existsSync(androidHome)) {
  fail('未找到 Android SDK：请设置 ANDROID_HOME（需包含 platform android-35 与 build-tools 35.0.0）。');
}
if (!existsSync(join(androidHome, 'platforms', 'android-35'))) {
  fail(`Android SDK 缺少 platforms/android-35（${androidHome}）。`);
}

console.log(`[android] Gradle: ${gradle}`);
console.log(`[android] ANDROID_HOME: ${androidHome}`);
console.log('[android] 运行 testDebugUnitTest 与 assembleDebug');

const needsShell = process.platform === 'win32' && /\.(bat|cmd)$/i.test(gradle);
const result = spawnSync(
  gradle,
  ['-p', root, 'testDebugUnitTest', 'assembleDebug', '--console=plain', '--no-daemon'],
  { stdio: 'inherit', shell: needsShell, env: process.env },
);
if (result.error) fail(result.error.message);
if (result.status !== 0) {
  console.error(`[android] Gradle 检查失败，退出码 ${result.status}`);
  process.exit(result.status ?? 1);
}
console.log('\n[android] 全部检查通过');
