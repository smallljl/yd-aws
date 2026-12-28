import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildPage } from "./build-web.mjs";
import { doctor } from "./doctor.mjs";
import { projectSnapshot, safeRead } from "./preview-api.mjs";

const { values } = parseArgs({
  options: { project: { type: "string" }, dev: { type: "boolean" } },
});
const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const projects = [];

async function register(id, path, label) {
  const root = await realpath(path);
  if (!(await stat(root)).isDirectory()) throw new Error(`不是项目目录：${path}`);
  if (!projects.some((project) => project.root === root)) {
    projects.push({ id, name: label || basename(root), root });
  }
}

// 显式选择优先。即使选择的是工作区自身，也应保留 selected 标记。
const explicit = values.project !== undefined;
if (explicit) await register("selected", values.project);
await register("workspace", source);
try {
  await register("better-stack", resolve(source, "../better-stack-app"));
} catch {
  // 其他机器不一定存在此项目。
}
try {
  const live = JSON.parse(await readFile(resolve(source, ".scratch/live-result.json"), "utf8"));
  await register("acceptance", live.root, "隔离验收项目（真实执行记录）");
} catch {
  // 仅在本机已完成隔离验收并且目录仍然存在时提供。
}

for (const [id, manifest, label] of [
  ["trial", "trial-result.json", "串并行对照（隔离实验）"],
  ["verified", "verified-result.json", "独立读仓验收（隔离项目）"],
  ["ready", "ready-result.json", "项目体检（隔离验收）"],
  ["learning", "learning-result.json", "自进化实验（隔离项目）"],
  ["evolution", "evolution-live-result.json", "完整交付（真实审查）"],
]) {
  try {
    const result = JSON.parse(await readFile(resolve(source, ".scratch", manifest), "utf8"));
    await register(id, result.root, label);
  } catch {
    // 仅在本地执行实验后提供。
  }
}

function json(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}

const pages = new Set(["/", "/index.html", "/flow.html", "/workflow.html"]);
// 开发模式在刷新页面时重新打包。轮询 JSON 接口不会触发编译。
const page = values.dev ? null : await buildPage();
const server = createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    if (request.method !== "GET") return json(response, 405, { error: "预览接口只读" });
    if (pages.has(url.pathname)) {
      const html = page ?? (await buildPage());
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return response.end(html);
    }
    if (url.pathname === "/api/projects") {
      return json(response, 200, {
        projects: projects.map(({ id, name }) => ({ id, name })),
        defaultId: explicit ? "selected" : "workspace",
        explicit,
      });
    }
    if (["/api/state", "/api/evidence", "/api/doctor"].includes(url.pathname)) {
      const project = projects.find((item) => item.id === url.searchParams.get("project"));
      if (!project) return json(response, 404, { error: "项目未注册" });
      if (url.pathname === "/api/doctor") return json(response, 200, doctor(project.root));
      if (url.pathname === "/api/state") {
        return json(response, 200, await projectSnapshot(project.root));
      }
      const path = url.searchParams.get("path");
      return json(response, 200, { path, text: await safeRead(project.root, path) });
    }
    return json(response, 404, { error: "地址不存在" });
  } catch (error) {
    return json(response, 400, { error: error.message });
  }
});

server.listen(Number(process.env.PORT || 4173), "127.0.0.1", () => {
  console.log(`YD Flow http://127.0.0.1:${server.address().port} · 真实状态只读接口已开启`);
});
