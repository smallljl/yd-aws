// 全量检查入口：依次运行 server / app-view / android 组合检查与基础设施校验。
// 用法：node ci/check-all.mjs [--skip-android]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const skipAndroid = process.argv.includes('--skip-android');

function run(label, args) {
  console.log(`\n[check-all] ${label}`);
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env: process.env,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[check-all] ${label} 失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

run('server check', ['apps/server/scripts/check.mjs']);
run('app-view check', ['apps/app-view/scripts/check.mjs']);
if (skipAndroid) {
  console.warn(
    '[check-all] 已跳过 Android 构建（--skip-android）：本次未覆盖 Android 单元测试与 assembleDebug，交付时需说明。',
  );
} else {
  run('android check', ['apps/android/scripts/check.mjs']);
}
run('infra check', ['ci/check-infra.mjs']);
console.log('\n[check-all] 全部检查通过');
