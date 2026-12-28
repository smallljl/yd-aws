// 用 esbuild 打包 Lambda 入口：dist/handler.mjs（Node 20、ESM，包含 pg 等依赖）。
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outfile = fileURLToPath(new URL('../dist/handler.mjs', import.meta.url));

rmSync(fileURLToPath(new URL('../dist', import.meta.url)), { recursive: true, force: true });

await build({
  absWorkingDir: root,
  entryPoints: ['src/handler.ts'],
  outfile,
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
