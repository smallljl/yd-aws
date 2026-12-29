// 全量检查入口：依次运行 go-service / server / app-view / infra/cdk / security-lab / android 组合检查与基础设施校验。
// 用法：node ci/check-all.mjs [--skip-android]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { androidCheckEnv } from './android-env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--skip-android')) {
  console.error('[check-all] 参数无效。用法：node ci/check-all.mjs [--skip-android]');
  process.exit(2);
}
const skipAndroid = args[0] === '--skip-android';

function run(label, args, env = process.env) {
  console.log(`\n[check-all] ${label}`);
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env,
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

run('go-service check', ['apps/go-service/scripts/check.mjs']);
run('server check', ['apps/server/scripts/check.mjs']);
run('app-view check', ['apps/app-view/scripts/check.mjs']);
run('cdk check', ['infra/cdk/scripts/check.mjs']);
run('security-lab check', ['infra/security-lab/scripts/check.mjs']);
if (skipAndroid) {
  console.warn(
    '[check-all] 已跳过 Android 构建（--skip-android）：本次未覆盖 Android 单元测试与 assembleDebug，交付时需说明。',
  );
} else {
  run('android check', ['apps/android/scripts/check.mjs'], androidCheckEnv());
}
run('infra check', ['ci/check-infra.mjs']);
console.log(skipAndroid
  ? '\n[check-all] 部分检查通过（go-service、server、app-view、cdk、security-lab、infra），未覆盖 Android'
  : '\n[check-all] 全部检查通过');
