// 安全压测/演练工具检查：运行两份 Node 自检并验证 CLI 帮助可加载。
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));

function run(label, args) {
  console.log(`[security-lab] ${label}`);
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[security-lab] ${label} 失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

run('load-test 自检', ['--test', 'infra/load-test/load-test.test.mjs']);
run('probe 自检', ['--test', 'infra/security-lab/probe.test.mjs']);
run('load-test CLI 帮助', ['infra/load-test/load-test.mjs', '--help']);
run('probe CLI 帮助', ['infra/security-lab/probe.mjs', '--help']);
console.log('[security-lab] 压测与演练工具检查通过');
