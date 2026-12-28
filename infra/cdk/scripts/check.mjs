// CDK 组合检查：typecheck -> 单元测试 -> synth（使用临时前端资产目录避免依赖构建产物）。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(label, command, args, options = {}) {
  console.log(`\n[cdk] ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[cdk] ${label} 失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

run('typecheck', process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']);
run('unit tests', process.execPath, ['--import', 'tsx', '--test', 'test/stack.test.ts']);

const assetDir = mkdtempSync(join(tmpdir(), 'yd-cdk-web-'));
try {
  writeFileSync(join(assetDir, 'index.html'), '<!doctype html><title>yd</title>');
  run('synth', process.execPath, ['--import', 'tsx', 'scripts/synth.ts', assetDir]);
} finally {
  rmSync(assetDir, { recursive: true, force: true });
}
console.log('\n[cdk] 全部检查通过');
