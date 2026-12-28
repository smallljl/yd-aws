import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(source, "dist");

// 将 React、样式和本地资源合进一个文件，离线打开时无需启动服务器。
export async function buildPage() {
  const template = await readFile(resolve(source, "web/index.html"), "utf8");
  const { outputFiles } = await build({
    absWorkingDir: source,
    entryPoints: ["web/main.jsx"],
    outfile: "dist/app.js",
    bundle: true,
    write: false,
    jsx: "automatic",
    target: "es2020",
    charset: "utf8",
    minify: true,
    legalComments: "inline",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: {
      ".png": "dataurl",
      ".jpg": "dataurl",
      ".webp": "dataurl",
      ".svg": "dataurl",
      ".woff2": "dataurl",
    },
  });
  const css = outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "";
  const js = outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  if (!js || !template.includes('id="root"') || !template.includes("<!-- app -->") ||
      !template.includes("<!-- styles -->")) {
    throw new Error("请检查 React 入口及 web/index.html 模板");
  }
  // 使用替换函数，避免打包结果中的 $& 等字符串被 String.replace 解析。
  return template
    .replace("<!-- styles -->", () => `<style>${css}</style>`)
    .replace("<!-- app -->", () => `<script>${js}</script>`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const html = await buildPage();
  await mkdir(output, { recursive: true });
  const target = resolve(output, "index.html");
  await writeFile(target, html);
  console.log(`已生成 ${target}`);
}
