import { randomUUID } from "node:crypto";
import {
  lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";

const featureIdPattern = /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u;
// 历史项目用 T-RI-06a 这类后缀表示独立子任务，不能归并到 T-RI-06。
const taskIdPattern = /^T(?:(?:-[A-Z0-9]+)*-)?\d+[a-z]?$/;
const taskPrefix = /^(?:\*\*)?(T(?:(?:-[A-Z0-9]+)*-)?\d+[a-z]?)(?![A-Za-z0-9_-])(?:\*\*)?\s*(.*)$/;
const kinds = ["code", "db", "test", "external", "other"];

// 不把旧项目的自然语言路径、举例或日志当作可并行写入的授权范围。
function metadata(line, feature, fail) {
  const match = line.match(/^<!--\s*yd(?:-feature)?\s+(.+?)\s*-->$/);
  if (!match) fail("yd 元数据应为独占一行的 JSON 注释");
  let value;
  try {
    value = JSON.parse(match[1]);
  } catch {
    fail("yd 元数据不是有效的 JSON");
  }
  const allowed = feature ? ["dependsOn"] : ["kind", "paths", "dependsOn"];
  if (!value || Array.isArray(value) || typeof value !== "object" ||
      Object.keys(value).some((key) => !allowed.includes(key))) {
    fail(`yd 元数据只支持 ${allowed.join(", ")}`);
  }
  const { dependsOn = [], paths = [], kind = "other" } = value;
  const pattern = feature ? featureIdPattern : taskIdPattern;
  if (!Array.isArray(dependsOn) || dependsOn.some((id) => typeof id !== "string" || !pattern.test(id))) {
    fail("dependsOn 必须是有效的 ID 数组");
  }
  if (feature) return { dependsOn };
  if (!kinds.includes(kind)) fail(`kind 必须为 ${kinds.join(", ")}`);
  if (!Array.isArray(paths)) fail("paths 必须是数组");
  const normalized = paths.map((path) => {
    if (typeof path !== "string") fail("paths 只允许项目内的相对路径");
    const name = path.replaceAll("\\", "/").replace(/\/$/, "");
    if (/[\x00-\x1f:*?"<>|[\]{}]/.test(name) ||
        name.split("/").some((part) => !part || part.trim() !== part || part.endsWith("."))) {
      fail("paths 只允许项目内的相对路径，不能含通配符、空段或 ..");
    }
    return name;
  });
  return { kind, paths: [...new Set(normalized)], dependsOn };
}

// 兼容 AC-RI-01/02、AC-01..AC-03、T1–T3 等旧写法。
function references(text, prefix, legacy) {
  const result = new Set();
  const suffix = prefix === "T" ? "[a-z]?" : "";
  const pattern = legacy ? new RegExp(
    `\\b(${prefix}(?:(?:-[A-Z0-9]+)*-)?)(\\d+)\\b((?:/\\d+)*)(?:\\s*(?:\\.\\.|~|–|至)\\s*\\1(\\d+)\\b)?`, "g",
  ) : new RegExp(
    `\\b(${prefix}(?:(?:-[A-Z0-9]+)*-)?)(\\d+${suffix})\\b((?:/\\d+${suffix}\\b)*)(?:\\s*(?:\\.\\.|~|–|至)\\s*(?:\\1)?(\\d+${suffix})\\b)?`, "g",
  );
  for (const [, base, first, rest, last] of text.matchAll(pattern)) {
    result.add(base + first);
    for (const n of rest.split("/").slice(1)) result.add(base + n);
    if (last) {
      const count = Number(last) - Number(first);
      if (!Number.isSafeInteger(Number(first)) || !Number.isSafeInteger(Number(last)) || count < 0 || count > 1000) {
        throw new Error(`无效的编号范围 ${base}${first} ~ ${base}${last}`);
      }
      for (let i = 1; i <= count; i++) {
        result.add(base + String(Number(first) + i).padStart(first.length, "0"));
      }
    }
  }
  return [...result];
}

function parse(file, id, source, legacy) {
  const lines = source.split(/(?<=\n)/);
  const tasks = [];
  const taskIds = new Set();
  const checkboxes = new Map();
  const explicit = new Set();
  let dependsOn = [];
  let hasFeatureMetadata = false;
  let heading;
  let previousTask;
  let fence;
  let inComment = false;

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    const fail = (message) => { throw new Error(`${file}:${index + 1} ${message}`); };
    if (inComment) {
      if (line.includes("-->")) inComment = false;
      continue;
    }
    if (fence) {
      if (fence.test(line)) fence = null;
      continue;
    }
    const start = line.match(/^(`{3,}|~{3,})/);
    if (start) {
      fence = new RegExp(`^${start[1][0]}{${start[1].length},}$`);
      continue;
    }
    if (/^<!--\s*yd\b/.test(line)) {
      const feature = /^<!--\s*yd-feature\s/.test(line);
      if (feature) {
        if (hasFeatureMetadata || tasks.length) fail("yd-feature 必须在全部任务前声明一次");
        ({ dependsOn } = metadata(line, true, fail));
        hasFeatureMetadata = true;
      } else {
        if (!previousTask || previousTask.line !== index - 1) fail("yd 必须紧跟任务行");
        const task = previousTask.task;
        const data = metadata(line, false, fail);
        explicit.add(task.id);
        data.dependsOn = [...new Set([...task.dependsOn, ...data.dependsOn])];
        Object.assign(task, data);
      }
      continue;
    }
    if (line.startsWith("<!--")) {
      inComment = !line.includes("-->");
      continue;
    }
    const header = line.match(/^#{1,6}\s+(.+)$/);
    if (header) heading = null;
    const box = line.match(/^(?:[-*+]|#{1,6})\s+\[([ xX])\]\s+(.+)$/);
    if (box && /^状态\s*[:：]/.test(box[2])) {
      if (!heading || checkboxes.has(heading.id)) fail("任务状态缺少唯一的任务标题");
      checkboxes.set(heading.id, index);
      heading.done = box[1] !== " ";
      continue;
    }
    const match = (box?.[2] ?? header?.[1])?.match(taskPrefix);
    if (match) {
      const [, taskId, title] = match;
      if (!title) fail(`${taskId} 缺少标题`);
      if (taskIds.has(taskId)) fail(`任务 ID 重复 ${taskId}`);
      taskIds.add(taskId);
      const dependency = title.match(/依赖\s*[:：]?\s*(T[-\dA-Z].*)/)?.[1] ?? "";
      const task = {
        id: taskId, title, done: Boolean(box && box[1] !== " "),
        dependsOn: references(dependency, "T", legacy), paths: [], kind: "other",
        ac: references(title, "AC", legacy),
      };
      tasks.push(task);
      previousTask = { line: index, task };
      heading = box ? null : task;
      if (box) checkboxes.set(taskId, index);
      continue;
    }
    if (box || /^(?:(?:[-*+]|#{1,6}|\d+[.)])\s+)?\[[^\]]?\]/.test(line)) {
      fail("无法识别任务复选框或任务 ID");
    }
    if (heading && /^-\s*AC\s*[:：]/.test(line)) {
      heading.ac = [...new Set([...heading.ac, ...references(line, "AC", legacy)])];
    }
    if (heading && /^-\s*依赖\s*[:：]/.test(line)) {
      heading.dependsOn = [...new Set([...heading.dependsOn, ...references(line, "T", legacy)])];
    }
  }
  if (fence || inComment) throw new Error(`${file} 有未闭合的代码块或注释`);
  if (!tasks.length) throw new Error(`${file} 没有可识别的任务，请先补全规格`);
  for (const task of tasks) {
    if (!checkboxes.has(task.id)) throw new Error(`${file} ${task.id} 缺少状态复选框`);
    // 早期 Better Stack 的已归档任务会引用其他功能的全局任务号。
    // 仅对这类历史文字过滤跨功能引用，所有待办和显式依赖交给调度器校验。
    if (task.done && !explicit.has(task.id)) {
      task.dependsOn = task.dependsOn.filter((dependency) => checkboxes.has(dependency));
    }
  }
  return { feature: { id, dependsOn, tasks }, checkboxes, lines };
}

function featuresDir(root) {
  let dir = root;
  for (const part of ["specs", "features"]) {
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error(`${dir} 必须是真实目录`);
  }
  return dir;
}

function load(dir, id, legacy = false) {
  if (!dir || typeof id !== "string" || !featureIdPattern.test(id)) {
    throw new Error(`无效或不存在的 feature 目录 ${id}`);
  }
  const folder = join(dir, id);
  const file = join(folder, "tasks.md");
  if (!lstatSync(folder).isDirectory() || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${file} 缺失或不是普通文件`);
  }
  // 拒绝损坏的 UTF-8，避免回写时悄悄将原始字节替换为 U+FFFD。
  const bytes = readFileSync(file);
  const source = bytes.toString("utf8");
  if (!Buffer.from(source, "utf8").equals(bytes)) throw new Error(`${file} 需要有效的 UTF-8 编码`);
  return { file, source, ...parse(file, id, source, legacy) };
}

export function readSpecs(root, state) {
  const dir = featuresDir(root);
  if (!dir) return [];
  const ids = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error(`${dir} 不支持符号链接 ${entry.name}`);
    if (entry.isDirectory()) ids.push(entry.name);
  }
  // 升级不能扩展已派发的验收范围。未记录格式的旧轮次沿用旧编号规则，下一轮重新解析。
  const legacy = state?.version === "dynamic-js/1" && !state.specFormat;
  return ids.sort().map((id) => load(dir, id, legacy).feature);
}

export function prepareDone(root, featureId, taskIds) {
  if (!Array.isArray(taskIds) || !taskIds.length || new Set(taskIds).size !== taskIds.length) {
    throw new Error("需要一批不重复的任务 ID");
  }
  const { file, source, lines, checkboxes, feature } = load(featuresDir(root), featureId);
  for (const id of taskIds) {
    const task = feature.tasks.find((item) => item.id === id);
    if (!task || task.done) throw new Error(`${file} ${id} 不存在或已完成，取消整批写入`);
    if (!task.ac.length) throw new Error(`${file} ${id} 缺少验收编号 AC，无法勾选`);
    const index = checkboxes.get(id);
    lines[index] = lines[index].replace("[ ]", "[x]");
  }
  return { file, source, updated: lines.join("") };
}

export function markDone(root, featureId, taskIds) {
  const { file, source, updated } = prepareDone(root, featureId, taskIds);
  // 保留 BOM、换行风格和未选中行。写完临时文件后再检查一次并发编辑。
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, updated, { flag: "wx", mode: lstatSync(file).mode });
    if (readFileSync(file, "utf8") !== source) throw new Error(`${file} 已被其他进程修改`);
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}
