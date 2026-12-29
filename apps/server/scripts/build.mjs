// 用 esbuild 打包 Lambda 入口：dist/handler.mjs 与 dist/blacklist-handler.mjs（Node 20、ESM）。
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outdir = fileURLToPath(new URL('../dist', import.meta.url));

rmSync(outdir, { recursive: true, force: true });

await build({
  absWorkingDir: root,
  entryPoints: {
    handler: 'src/handler.ts',
    'blacklist-handler': 'src/blacklist-handler.ts',
  },
  outdir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  // pg 的可选原生扩展不会被使用，保持 external 避免打包报错。
  external: ['pg-native'],
  banner: {
    // 部分 CJS 依赖在 ESM 下需要 require，借助 createRequire 提供。
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: 'info',
});
