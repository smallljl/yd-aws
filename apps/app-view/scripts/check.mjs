// 前端组合检查入口：typecheck -> vitest -> next build 静态导出，并核对 out/ 产物。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(label, args) {
  console.log(`\n[app-view] ${label}`);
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
    console.error(`[app-view] ${label} 失败，退出码 ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

run('typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']);
run('unit tests', ['node_modules/vitest/vitest.mjs', 'run']);
run('static export build', ['node_modules/next/dist/bin/next', 'build']);

const indexHtml = join(root, 'out', 'index.html');
if (!existsSync(indexHtml)) {
  console.error('[app-view] 构建未生成 out/index.html');
  process.exit(1);
}
const html = readFileSync(indexHtml, 'utf8');
if (!html.includes('GitHub 人员管理')) {
  console.error('[app-view] out/index.html 缺少页面内容');
  process.exit(1);
}
if (!existsSync(join(root, 'out', '_next'))) {
  console.error('[app-view] out/_next 静态资源目录缺失');
  process.exit(1);
}
const securityHtmlPath = join(root, 'out', 'security', 'index.html');
if (!existsSync(securityHtmlPath)) {
  console.error('[app-view] 构建未生成 out/security/index.html');
  process.exit(1);
}
if (!readFileSync(securityHtmlPath, 'utf8').includes('安全运营看板')) {
  console.error('[app-view] out/security/index.html 缺少安全运营看板内容');
  process.exit(1);
}
console.log('\n[app-view] 全部检查通过');
