import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { markDone, readSpecs } from "../scripts/specs.mjs";
import { checkProgress } from "../scripts/assurance.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "yd-specs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(feature, text) {
    const dir = join(root, "specs", "features", feature);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "tasks.md");
    if (text !== undefined) writeFileSync(file, text);
    return file;
  }
  return { root, write };
}

test("读取功能依赖和明确的代码归属，任务 ID 可在不同功能内复用", (t) => {
  const { root, write } = fixture(t);
  write("faq", [
    '# FAQ',
    '<!-- yd-feature {"dependsOn":["base"]} -->',
    '- [x] T-00 定义接口 (AC-00)',
    '- [ ] T-01 查询入口 (AC-01)',
    '  <!-- yd {"kind":"code","paths":["src/api/","src/api","src/config.js"],"dependsOn":["T-00"]} -->',
  ].join("\n"));
  write("base", "- [X] **T-01** 接口约定 (AC-01)");
  const [base, faq] = readSpecs(root);
  assert.equal(base.id, "base");
  assert.equal(base.tasks[0].done, true);
  assert.deepEqual(faq.dependsOn, ["base"]);
  assert.deepEqual(faq.tasks[1], {
    id: "T-01", title: "查询入口 (AC-01)", done: false, ac: ["AC-01"],
    dependsOn: ["T-00"], paths: ["src/api", "src/config.js"], kind: "code",
  });
});

test("兼容 Better Stack 的历史复选框，正文中的路径和进度说明不构成并行授权", (t) => {
  const { root, write } = fixture(t);
  write("remote", [
    "- [ ] T-RI-01 接通 Qdrant（AC-RI-01、AC-RI-07）。Paths: `scripts/`、`apps/ai-ops/.env`。部分完成。",
    "- [x] T-LR-01（AC-LR-01/02）：完成离线检验",
    "- [ ] T-DHP-08 Obtain a licensed model. Requires hardware.",
    "- [ ] **T1** 类型检查 | AC1–AC3 | 依赖无",
    "- [ ] T2 测试 依赖 T1 (AC-01..AC-03)",
  ].join("\n"));
  const [{ tasks }] = readSpecs(root);
  assert.equal(tasks.length, 5);
  assert.deepEqual(tasks.map((item) => item.done), [false, true, false, false, false]);
  assert.equal(tasks[0].id, "T-RI-01");
  assert.deepEqual(tasks[0].ac, ["AC-RI-01", "AC-RI-07"]);
  assert.deepEqual(tasks[1].ac, ["AC-LR-01", "AC-LR-02"]);
  assert.deepEqual(tasks[2].ac, []);
  assert.deepEqual(tasks[3].ac, ["AC1", "AC2", "AC3"]);
  assert.deepEqual(tasks[4].ac, ["AC-01", "AC-02", "AC-03"]);
  assert.deepEqual(tasks[4].dependsOn, ["T1"]);
  assert.ok(tasks.every((task) => task.kind === "other" && task.paths.length === 0));
  assert.throws(() => markDone(root, "remote", ["T-DHP-08"]), /缺少验收编号/);
});

test("旧项目的带后缀子任务不与主任务串号，识别省略前缀的验收范围", t => {
  const { root, write } = fixture(t);
  const source = [
    "- [ ] T-RI-06a 字幕适配器 (AC-RI-01..03)",
    "- [ ] T-RI-06 字幕集成 (AC-RI-04) 依赖 T-RI-06a",
    '  <!-- yd {"dependsOn":["T-RI-06a"]} -->',
  ].join("\n");
  const file = write("remote", source);
  const [adapter, integration] = readSpecs(root)[0].tasks;
  assert.deepEqual(adapter.ac, ["AC-RI-01", "AC-RI-02", "AC-RI-03"]);
  assert.deepEqual(integration.dependsOn, ["T-RI-06a"]);
  markDone(root, "remote", ["T-RI-06a"]);
  assert.equal(readFileSync(file, "utf8"), source.replace("[ ]", "[x]"));
  write("remote", source.replace("依赖 T-RI-06a", "依赖 T-RI-06a..T-RI-09"));
  assert.throws(() => readSpecs(root), /无效的编号范围/);
});

test("旧轮次按原验收口径恢复，下一轮才扩展简写范围，不能给旧证据补记", t => {
  const { root, write } = fixture(t);
  write("search", "- [ ] T-01 查询 (AC-X-01..03)");
  const state = { version: "dynamic-js/1", initialDone: [], commits: [], pending: [] };
  const [batch] = readSpecs(root, state);
  assert.deepEqual(batch.tasks[0].ac, ["AC-X-01"]);
  state.pending.push({ feature: batch.id, tasks: batch.tasks });
  markDone(root, "search", ["T-01"]);
  assert.doesNotThrow(() => checkProgress(state, readSpecs(root, state)));
  assert.deepEqual(readSpecs(root, { ...state, specFormat: 2 })[0].tasks[0].ac,
    ["AC-X-01", "AC-X-02", "AC-X-03"]);
});

test("标题任务的状态行、AC 与依赖属于该标题，支持范围写法", (t) => {
  const { root, write } = fixture(t);
  const text = [
    "## T-CS-01 骨架", "", "- [x] 状态：已完成", "- AC：AC-CS-01", "- 依赖：无",
    "## T-CS-02 协议", "- [x] 状态：已完成", "- AC：AC-CS-02", "- 依赖：T-CS-01",
    "## T-CS-03 测试", "- [ ] 状态：", "- AC：AC-CS-03、AC-CS-04", "- 依赖：T-CS-01 ~ T-CS-02",
  ].join("\n");
  const file = write("customer", text);
  const [{ tasks }] = readSpecs(root);
  assert.equal(tasks[2].title, "测试");
  assert.deepEqual(tasks[2].ac, ["AC-CS-03", "AC-CS-04"]);
  assert.deepEqual(tasks[2].dependsOn, ["T-CS-01", "T-CS-02"]);
  markDone(root, "customer", ["T-CS-03"]);
  assert.equal(readFileSync(file, "utf8"), text.replace("- [ ] 状态", "- [x] 状态"));
});

test("只过滤历史已完成任务的跨功能自然语言引用，保留显式依赖和待办依赖", (t) => {
  const { root, write } = fixture(t);
  write("dashboard", [
    "- [x] T-07 看板 (AC-07) 依赖 T-03",
    "- [x] T-08 扩展 (AC-08)",
    '  <!-- yd {"dependsOn":["T-04"]} -->',
    "- [ ] T-09 部署 (AC-09) 依赖 T-05",
  ].join("\n"));
  const [{ tasks }] = readSpecs(root);
  assert.deepEqual(tasks.map((task) => task.dependsOn), [[], ["T-04"], ["T-05"]]);
});

test("跳过围栏和注释内的示例，勾选时保留 BOM、混合换行及末行", (t) => {
  const { root, write } = fixture(t);
  const source = [
    "\ufeff# 示例\r", "````md", "- [ ] T-01 示例 (AC-01)", "```",
    '<!-- yd {"unknown":true} -->', "````", "~~~", "- [ ] T-02 示例", "~~~",
    "<!--", "## T-03 不应读取", "-->", "- [ ] T-01 实际 (AC-01)\r",
    "- [ ] T-02 保留 (AC-02)\r", "- [ ] T-03 实际 (AC-03)",
  ].join("\n");
  const file = write("demo", source);
  assert.equal(readSpecs(root)[0].tasks.length, 3);
  markDone(root, "demo", ["T-01", "T-03"]);
  const expected = source.replace("[ ] T-01 实际", "[x] T-01 实际").replace("[ ] T-03 实际", "[x] T-03 实际");
  assert.equal(readFileSync(file, "utf8"), expected);
});

test("无规格返回空列表，已创建却不完整或无法识别的规格报错", (t) => {
  const { root, write } = fixture(t);
  assert.deepEqual(readSpecs(root), []);
  write("demo");
  assert.throws(() => readSpecs(root), /tasks.md/);
  for (const text of [
    "", "# 计划", "- [ ] 缺少编号", "## T-01 未声明状态", "- [x] T-01 完成\n- [ ] T-01 重复",
    "- [x] T1 完成\n- [ ] 不可跳过", "- [x] T1 完成\n~~~\n- [ ] T2 未完成",
    "- [x] T1 完成\n1. [ ] T2 未完成", "- [x] T1 完成\n## [ ] T-xxx 不可跳过",
  ]) {
    write("demo", text);
    assert.throws(() => readSpecs(root), /tasks.md/, text);
  }
});

test("损坏的 UTF-8 不允许回写", (t) => {
  const { root, write } = fixture(t);
  const bytes = Buffer.concat([Buffer.from("- [ ] T-01 测试 (AC-01)"), Buffer.from([0xff])]);
  const file = write("broken", bytes);
  assert.throws(() => markDone(root, "broken", ["T-01"]), /UTF-8/);
  assert.deepEqual(readFileSync(file), bytes);
});

test("元数据必须可校验且紧随任务行，不能隐式扩大允许修改的范围", (t) => {
  const { root, write } = fixture(t);
  for (const metadata of [
    "<!-- yd abc -->", '<!-- yd {"kind":"docs"} -->', '<!-- yd {"path":["a.js"]} -->',
    '<!-- yd {"dependsOn":"T-01"} -->', '<!-- yd {"paths":["C:/outside"]} -->',
    '<!-- yd {"paths":["../outside"]} -->', '<!-- yd {"paths":["lib/**"]} -->',
    '<!-- yd-feature {"dependsOn":[]} -->', '\n<!-- yd {"kind":"code"} -->',
  ]) {
    write("code", "- [ ] T-02 测试 (AC-01)\n" + metadata);
    assert.throws(() => readSpecs(root), /tasks.md:\d/, metadata);
  }
});

test("批次有任一未知、重复或已完成任务时不修改文件，也禁止跨目录写入", (t) => {
  const { root, write } = fixture(t);
  const text = "- [ ] T-01 开发 (AC-01)\n- [x] T-02 测试 (AC-02)";
  const file = write("demo", text);
  for (const ids of [[], ["T-01", "T-03"], ["T-01", "T-01"], ["T-01", "T-02"]]) {
    assert.throws(() => markDone(root, "demo", ids));
    assert.equal(readFileSync(file, "utf8"), text);
  }
  assert.throws(() => markDone(root, "../features/demo", ["T-01"]));
  assert.equal(readFileSync(file, "utf8"), text);
});
