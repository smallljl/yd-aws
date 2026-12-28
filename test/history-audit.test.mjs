import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../", import.meta.url));
const execute = (...args) => spawnSync(process.execPath, [join(source, "scripts/audit-history.mjs"), ...args],
  { encoding: "utf8", windowsHide: true });

function fixture(t) {
  const parent = resolve(source, ".scratch");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "private-audit-"));
  t.after(() => {
    assert.equal(dirname(root), parent);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const write = (project, file, data) => {
    const path = join(root, project, ".workflow", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data));
    return path;
  };
  const inspect = () => {
    const result = execute("--root", root);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.doesNotMatch(result.stdout, /private-|SensitiveData/);
    return JSON.parse(result.stdout);
  };
  return { root, write, inspect };
}

const first = { from: "02-plan", to: "03-implement", result: "pass",
  at: "2026-11-10T00:00:00Z", note: "SensitiveData" };
const legacy = { version: 2, history: [first], taskSchedule: { waves: [["SensitiveData"]] } };

test("只读历史盘点匿名汇总旧版，去重跨项目备份，不合并新版档案", t => {
  const { write, inspect } = fixture(t);
  const original = write("private-a", "state.json", legacy);
  write("private-a", "state.json.bak", legacy);
  write("private-a", "archive/b/state.json", { version: 2, history: [
    first, { ...first, at: "2026-11-11T09:00:00+08:00" },
  ] });
  write("private-a", "evidence.json", [{ command: "SensitiveData", durationMs: 200 }]);
  write("private-b", "state.json", "\uFEFF" + JSON.stringify(legacy));
  write("private-c", "state.json", { version: "dynamic-js/1", history: [first] });
  write("private-c", "runs/state.json", legacy);
  const result = inspect();
  assert.deepEqual(result.versions, { v2: 2, dynamicJs1: 1 });
  assert.equal(result.legacy.currentEvents, 2);
  assert.equal(result.legacy.rawEvents, 5);
  assert.equal(result.legacy.distinctEvents, 2);
  assert.equal(result.legacy.firstAt, "2026-11-10T00:00:00.000Z");
  assert.equal(result.legacy.lastAt, "2026-11-11T01:00:00.000Z");
  assert.equal(result.legacy.rawCommandRecords, 1);
  assert.equal(result.legacy.eligibleDevelopmentBatches, 0);
  assert.equal(readFileSync(original, "utf8"), JSON.stringify(legacy));
});

test("排除临时目录、嵌套项目与依赖，坏文件和未知版本只计跳过数", t => {
  const { write, inspect } = fixture(t);
  for (const project of ["parent/live", "parent/live/embedded", ".scratch/demo", "node_modules/foo", "dist/archive"]) {
    write(project, "state.json", legacy);
  }
  write("parent/live", "runtime/state.json", legacy);
  write("bad", "state.json", "{SensitiveData");
  write("unknown", "state.json", { version: "SensitiveData" });
  write("empty", "logs.txt", "SensitiveData");
  const result = inspect();
  assert.equal(result.legacy.snapshots, 1);
  assert.equal(result.skipped.excludedDirectories, 3);
  assert.equal(result.skipped.malformed, 1);
  assert.equal(result.skipped.unsupported, 1);
  assert.equal(result.skipped.noState, 1);
});

test("忽略递归链接，错误路径不返回本地目录名", t => {
  const { root, inspect } = fixture(t);
  symlinkSync(root, join(root, "loop"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(inspect().skipped.links, 1);
  const invalid = execute("--root", join(root, "private-missing"));
  assert.equal(invalid.status, 1);
  assert.doesNotMatch(invalid.stderr, /private-/);
});
