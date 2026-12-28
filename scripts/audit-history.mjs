// 只读盘点。旧版调度计划和检查用时无法还原每批真实的开发模式。
// 不加载项目代码，不输出路径、备注、命令、任务编号或原始异常。
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const excluded = new Set(["node_modules", "vendor", "dist", "build", "target", "coverage", "runtime", "venv"]);
const skipped = { excludedDirectories: 0, links: 0, noState: 0, unsupported: 0,
  unreadable: 0, malformed: 0, oversized: 0, invalidEvents: 0 };
const versions = { v2: 0, dynamicJs1: 0 };
const legacy = {
  currentEvents: 0, snapshots: 0, rawEvents: 0, distinctEvents: 0,
  firstAt: null, lastAt: null, eventsWithBatchMode: 0,
  evidenceFiles: 0, rawCommandRecords: 0,
};
const eventKeys = new Set();

function list(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(entry => {
      if (!entry.isSymbolicLink()) return true;
      skipped.links++;
      return false;
    });
  } catch {
    skipped.unreadable++;
    return [];
  }
}

function json(file) {
  let text;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) {
      skipped.oversized++;
      return;
    }
    text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    skipped.unreadable++;
    return;
  }
  try {
    return JSON.parse(text);
  } catch {
    skipped.malformed++;
  }
}

function scanSnapshot(state) {
  if (state?.version !== 2 || !Array.isArray(state.history) || !state.history.length) return;
  legacy.snapshots++;
  legacy.rawEvents += state.history.length;
  for (const event of state.history) {
    const time = typeof event?.at === "string" ? Date.parse(event.at) : NaN;
    if (!Number.isFinite(time)) {
      skipped.invalidEvents++;
      continue;
    }
    // 同一段历史可能出现在多个备份和工作树中，按事件元数据近似去重。
    const key = JSON.stringify([time, event.from, event.to, event.result]);
    if (eventKeys.has(key)) continue;
    eventKeys.add(key);
    const at = new Date(time).toISOString();
    if (!legacy.firstAt || at < legacy.firstAt) legacy.firstAt = at;
    if (!legacy.lastAt || at > legacy.lastAt) legacy.lastAt = at;
    if (event.context?.batch && ["serial", "parallel"].includes(event.context.mode)) {
      legacy.eventsWithBatchMode++;
    }
  }
}

function scanWorkflow(dir) {
  const entries = list(dir);
  if (!entries.some(e => e.isFile() && e.name === "state.json")) {
    skipped.noState++;
    return;
  }
  const state = json(join(dir, "state.json"));
  if (state === undefined) return;
  if (state?.version === "dynamic-js/1") {
    versions.dynamicJs1++;
    return; // 不跨项目聚合新版经验，也不读取新版归档
  }
  if (state?.version !== 2 || !Array.isArray(state.history)) {
    skipped.unsupported++;
    return;
  }
  versions.v2++;
  legacy.currentEvents += state.history.length;
  scanSnapshot(state);
  const pending = [{ folder: dir, files: entries }];
  while (pending.length) {
    const { folder, files } = pending.pop();
    for (const entry of files) {
      const file = join(folder, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith(".") && !excluded.has(entry.name.toLowerCase()) &&
          (folder !== dir || ["archive", "runs"].includes(entry.name))) {
        pending.push({ folder: file, files: list(file) });
      } else if (entry.isFile() && !(folder === dir && entry.name === "state.json") &&
          /^state(?:[.-].*)?\.json(?:[.-].*)?$/i.test(entry.name)) {
        scanSnapshot(json(file));
      } else if (entry.isFile() && entry.name === "evidence.json") {
        const records = json(file);
        if (Array.isArray(records)) {
          legacy.evidenceFiles++;
          legacy.rawCommandRecords += records.length;
        }
      }
    }
  }
}

function audit(root) {
  if (!root || !lstatSync(root).isDirectory()) throw new Error();
  const pending = [root];
  while (pending.length) {
    const folder = pending.pop();
    const entries = list(folder);
    if (entries.some(e => e.isDirectory() && e.name === ".workflow")) {
      scanWorkflow(join(folder, ".workflow"));
      continue; // 到达项目边界，不重复计入嵌套工作区或测试副本
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || excluded.has(entry.name.toLowerCase())) skipped.excludedDirectories++;
      else pending.push(join(folder, entry.name));
    }
  }
  legacy.distinctEvents = eventKeys.size;
  if (legacy.distinctEvents && !legacy.eventsWithBatchMode) {
    legacy.eligibleDevelopmentBatches = 0;
    legacy.gap = "历史事件缺少逐批派发模式，无法还原可比的串行与并行开发批次。";
  }
  return {
    versions, legacy, skipped,
    limits: "旧版事件按时间、来源节点、目标节点与结果近似去重。检查用时与调度计划不计入开发批次。",
    next: "新版项目分别运行 workflow.mjs learn 查看同功能已提交的代码批次，本次仅盘点新版项目数量。",
  };
}

try {
  const { values } = parseArgs({ options: { root: { type: "string" } } });
  console.log(JSON.stringify(audit(values.root), null, 2));
} catch {
  console.error("请使用 --root 指定可读取的项目父目录，不能是符号链接。");
  process.exitCode = 1;
}
