import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { schedule } from "../scripts/actions.mjs";
import { readSpecs, markDone } from "../scripts/specs.mjs";
import { git } from "../scripts/repository.mjs";
import { forecastTrials } from "../scripts/trial-planning.mjs";

function fixture(t, count = 4) {
  const root = mkdtempSync(join(tmpdir(), "yd-trials-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "specs/features/search");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "tasks.md");
  const lines = [];
  for (let i = 1; i <= count; i++) {
    lines.push("- [ ] T-" + i + " 搜索 (AC-" + i + ")",
      '  <!-- yd {"kind":"code","paths":["item' + i + '.js"]} -->');
  }
  writeFileSync(file, lines.join("\n"));
  return { root, file };
}

const options = () => ({ agents: true, experiment: true, run: "trial", pending: [], commits: [] });

test("四个就绪任务不开对照仍选三项，显式对照组成两批，预演与实际取批一致", t => {
  const { root } = fixture(t);
  assert.equal(schedule(root, { agents: true }).tasks.length, 3);
  const state = options();
  const preview = forecastTrials(readSpecs(root));
  const first = schedule(root, state, { compare: true });
  assert.deepEqual(first.comparison.baseline.tasks, ["T-1", "T-2", "T-3"]);
  assert.equal(first.balanced, true);
  markDone(root, first.feature, first.tasks.map(task => task.id));
  state.pending.push(first);
  const second = schedule(root, state);
  assert.equal(first.trial.pair, second.trial.pair);
  assert.notEqual(first.mode, second.mode);
  const ids = [first, second].map(batch => batch.tasks.map(task => task.id));
  assert.deepEqual(ids, [["T-1", "T-2"], ["T-3", "T-4"]]);
  assert.deepEqual(preview.features[0].pairs[0].map(batch => batch.tasks), ids);
  assert.equal(preview.features[0].unmatched.length, 0);
});

test("已有三项组优先配对，四项尾批不能借调整跳过依赖、冲突、规模和隔离要求", t => {
  const { root } = fixture(t, 7);
  const state = options();
  const first = schedule(root, state);
  markDone(root, first.feature, first.tasks.map(task => task.id));
  state.commits.push({ batches: [first] });
  const next = schedule(root, state);
  assert.equal(next.tasks.length, 3);
  assert.equal(next.trial.pair, first.trial.pair);

  for (const patch of [{ dependsOn: ["T-5"] }, { paths: ["item6.js"] }, { ac: ["AC-7", "AC-8"] }]) {
    const features = readSpecs(root);
    Object.assign(features[0].tasks.at(-1), patch);
    assert.equal(forecastTrials(features).features[0].pairs.length, 0);
  }
  const experienceBase = { version: 1, features: { search: {
    hotspots: [{ active: true, paths: ["item6.js", "item7.js"] }],
  } } };
  assert.equal(forecastTrials(readSpecs(root), { experienceBase }).features[0].pairs.length, 0);
});

test("旧版只读预演保留断点和任务原文，路径不明和缺少验收时不给配对", t => {
  const { root, file } = fixture(t);
  const source = readFileSync(file, "utf8").replace("AC-2", "待补充").replace("item1.js", "item2.js");
  writeFileSync(file, source);
  const dir = join(root, ".workflow");
  mkdirSync(dir);
  const checkpoint = JSON.stringify({ version: 2, node: "04-review", status: "blocked" });
  writeFileSync(join(dir, "state.json"), checkpoint);
  const preview = JSON.parse(execFileSync(process.execPath,
    ["workflow.mjs", "forecast", "--project", root], { windowsHide: true }));
  assert.equal(preview.legacy, true);
  assert.equal(preview.tracking, false);
  assert.deepEqual(preview.features[0].missingAC, ["T-2"]);
  assert.deepEqual(preview.features[0].pairs, []);
  assert.match(preview.reason, /验收/);
  assert.equal(readFileSync(file, "utf8"), source);
  assert.equal(readFileSync(join(dir, "state.json"), "utf8"), checkpoint);
  assert.deepEqual(readdirSync(dir), ["state.json"]);
  const cli = action => execFileSync(process.execPath, ["workflow.mjs", action, "--project", root],
    { windowsHide: true, stdio: "pipe" });
  git(root, ["init", "-b", "legacy"]);
  git(root, ["add", "specs"]);
  git(root, ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-m", "legacy tasks"]);
  assert.throws(() => cli("init"), /其他版本/);
  assert.equal(readFileSync(join(dir, "state.json"), "utf8"), checkpoint);
  writeFileSync(join(dir, "state.json"), "{");
  for (const action of ["plan", "forecast"]) assert.throws(() => cli(action), /JSON/);
});

test("预演区分不同功能的重复编号，不跨功能拼对，也不修改原始任务", t => {
  const { root } = fixture(t, 2);
  const [feature] = readSpecs(root);
  const features = [feature, { ...structuredClone(feature), id: "other" }];
  const before = structuredClone(features);
  const preview = forecastTrials(features);
  assert.deepEqual(preview.features.map(item => [item.pairs.length, item.unmatched.length]), [[0, 1], [0, 1]]);
  assert.deepEqual(features, before);
  assert.equal(forecastTrials(features, {}, 1).truncated, true);
});

test("预演和真实取批都排除 Git 与运行目录，避免把无法执行的批次列为候选", t => {
  const { root, file } = fixture(t);
  writeFileSync(file, readFileSync(file, "utf8")
    .replace("item1.js", ".GIT/config").replace("item2.js", ".workflow/runs"));
  const preview = forecastTrials(readSpecs(root));
  assert.equal(preview.eligible, 2);
  assert.deepEqual(preview.features[0].invalidPaths, ["T-1", "T-2"]);
  assert.equal(preview.features[0].pairs.length, 0);
  assert.deepEqual(schedule(root, options()).tasks.map(task => task.id), ["T-3", "T-4"]);
});
