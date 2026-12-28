// 后端组合检查入口：typecheck -> 单元测试 -> esbuild 打包，任一失败立即退出非零。
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(label, args) {
  console.log(`\n[server] ${label}`);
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
    console.error(`[server] ${label} 失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

run('typecheck', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json']);
run('unit tests', ['--test']);
run('build', ['scripts/build.mjs']);
console.log('\n[server] 全部检查通过');
