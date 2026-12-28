import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 根目录、Lambda 和 Vitest 使用不同运行器。显式枚举，兼容不展开通配符的 Windows 终端。
const root = fileURLToPath(new URL("../", import.meta.url));
const files = readdirSync(join(root, "test")).filter(name => name.endsWith(".test.mjs")).sort();
if (!files.length) throw new Error("未找到工作流测试文件");
const result = spawnSync(process.execPath, [
  "--test", ...process.argv.slice(2), ...files.map(name => "test/" + name),
], { cwd: root, stdio: "inherit", windowsHide: true });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
