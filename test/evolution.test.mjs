import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveExperience, experienceFor, learningSummary } from "../scripts/experience.mjs";
import { exerciseLearning } from "../scripts/learning-lab.mjs";
import { planBatch } from "../scripts/planner.mjs";
import { initialState, transition } from "../scripts/engine.mjs";
import { liveView } from "../web/live.mjs";

const job = (path, id = path) => ({ id, paths: [path], ac: ["AC-1"] });
function sample(batch, paths, exit = 1, extra = {}) {
  return {
    from: "06-batch-qa", event: exit ? "fail" : "verified",
    context: { feature: "cart", batch, tasks: paths.map(path => job(path)) },
    evidence: { tree: "tree", command: ["node", "test"], exit, ...extra },
  };
}
const policy = history => experienceFor({ history }, "cart");

test("首次降级收缩到两路，再降级转串行，降级当批及回退重测不贡献恢复进度", () => {
  const fallback = batch => ({ ...sample(batch, ["a"]), from: "03-implement", event: "fallback", evidence: null });
  const pass = batch => sample(batch, ["a"], 0);
  const history = [fallback(1), pass(1)];
  assert.equal(policy(history).maxParallel, 2);
  history.push(fallback(2), pass(2), pass(3));
  assert.equal(policy(history).maxParallel, 1);
  history.push(pass(4), { ...pass(4), from: "07-consolidate", event: "retest", evidence: null }, pass(4));
  assert.equal(policy(history).maxParallel, 1);
  history.push(pass(5));
  assert.equal(policy(history).maxParallel, 2);
  history.push(pass(6), pass(7));
  assert.equal(policy(history).maxParallel, 3);
});

test("时间线展示真实审查耗时与报告，回放不能提前透露后续结果", () => {
  const state = { node: "10-deliver", status: "running", history: [
    { from: "04-review", to: "05-fix", event: "reviewed", review: {
      scope: "point", point: 1, blockers: [1], durationMs: 120, file: "cp-1.json",
    } },
    { from: "10-deliver", to: "10-deliver", event: "reviewed", review: {
      scope: "branch", blockers: [], durationMs: 990, file: "delivery.json",
    } },
  ] };
  assert.deepEqual(liveView(state, 0).checks.map(item => item.reviewResult), ["需修复"]);
  assert.deepEqual(liveView(state).checks.map(item => [item.durationMs, item.log]),
    [[120, "cp-1.json"], [990, "delivery.json"]]);
});
const select = (history, paths) => planBatch([{ id: "cart", tasks: paths.map(path => job(path)) }],
  { policyFor: () => policy(history) }).tasks.map(task => task.id);

test("真实 Git 与 CLI 驱动两次缺陷、修复、对照、隔离和自动恢复三路并行", t => {
  const parent = fileURLToPath(new URL("../.scratch", import.meta.url));
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "evolution-test-"));
  t.after(() => {
    assert.equal(dirname(root), parent);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  exerciseLearning(root, { recover: true });
});

test("同批重跑、文字、命令启动异常、缺快照或路径不全不能激活隔离", () => {
  const fail = sample(1, ["A\\b.js"]);
  const history = [fail, fail, { ...fail, evidence: null }, sample(2, ["a/b.js"], 1, { tree: "" }),
    sample(3, ["a/b.js"], null), sample(4, ["a/b.js", ""]), sample(5, ["a/b.js", "../unbound"])];
  assert.equal(policy(history).hotspots[0].failures, 1);
  assert.equal(policy(history).hotspots[0].active, false);
  history.push(sample(6, ["a/b.js"]), sample(6, ["a/b.js"], 0));
  assert.equal(policy(history).hotspots[0].active, true);
  assert.equal(policy(history).hotspots[0].cleanPasses, 0);
  assert.deepEqual(select(history, ["a", "b", "c"]), ["b", "c"]);
  assert.deepEqual(experienceFor({ history }, "other").hotspots, []);
  assert.deepEqual(experienceFor({ history, experienceEnabled: false }, "cart").hotspots, []);
});

test("联合失败只拆原组合，恢复须覆盖整组，不能拿其他任务的成功清零", () => {
  const history = [sample(1, ["a", "b"]), sample(2, ["b", "a"])];
  assert.deepEqual(select(history, ["a", "b", "c"]), ["a", "c"]);
  assert.deepEqual(select(history, ["b", "c"]), ["b", "c"]);
  history.push(sample(3, ["c"], 0), sample(4, ["a"], 0), sample(5, ["a"], 0));
  assert.equal(policy(history).hotspots[0].active, true);
  history.push(sample(6, ["b"], 0));
  assert.deepEqual(select(history, ["a", "b", "c"]), ["a", "b", "c"]);
});

test("跨轮同批号各记一次，沿用基线时不改旧统计或复用未经证实的命令", () => {
  const base = deriveExperience({ run: "a", history: [sample(1, ["a"])] });
  base.features.cart.commands.push({ argv: ["old"], passes: 5, failures: 0 });
  const state = { experienceBase: base, run: "b", history: [sample(1, ["a"])] };
  const next = learningSummary(state).policies[0];
  assert.deepEqual(next.hotspots[0].sources.map(item => item.run), ["a", "b"]);
  assert.equal(next.hotspots[0].active, true);
  assert.equal(base.features.cart.hotspots[0].active, false);
  assert.deepEqual(next.suggestedChecks, []);
});

test("审查跨多个批次定位明确阻塞文件，重复、范围外和分支记录不加压", () => {
  const state = initialState({ head: "h1", branch: "cart" });
  state.node = "04-review";
  state.pending = ["a", "b"].map((path, i) => ({ batch: i + 1, feature: "cart", tasks: [job(path)] }));
  const reviewed = transition(state, { type: "reviewed", review: {
    scope: "point", tree: "fixture", blockers: [1, 2], blockingFiles: ["a", "outside"],
  } });
  const first = reviewed.history[0];
  const at = (point, patch = {}) => ({ ...first, review: { ...first.review, point, ...patch } });
  const history = [first, first, at(2, { scope: "branch" })];
  assert.equal(policy(history).hotspots.length, 1);
  assert.equal(policy(history).hotspots[0].active, false);
  history.push(at(2), sample(3, ["a"], 0), sample(4, ["a"], 0));
  assert.deepEqual(select(history, ["a", "b", "c"]), ["b", "c"]);
  history.push(at(3, { blockers: [] }), at(4, { blockers: [] }));
  assert.equal(policy(history).hotspots[0].active, false);
});

test("检查推荐按验收范围、可靠性和耗时排序，排除回归、无关范围及无效快照", () => {
  const check = (name, durationMs, extra = {}, path = "a") => sample(1, [path], 0, {
    command: [name], durationMs, ...extra,
  });
  const history = [check("slow", 100), check("fast", 10), check("matched", 120, { ac: ["AC-1"] }),
    check("regression", 1, { check: "regression" }), check("other", 1, {}, "z"), check("invalid", 1, { tree: null }),
    check("unstable", 1), sample(2, ["a"], 1, { command: ["unstable"] })];
  const p = experienceFor({ history }, "cart", [job("a")]);
  assert.deepEqual(p.suggestedChecks.map(item => item.command[0]), ["matched", "fast", "slow", "unstable"]);
});

test("修复说明只在对应批次的目标检查成功后进入下一批建议", () => {
  const fail = sample(1, ["a"]);
  const fixed = { from: "05-fix", to: "06-batch-qa", event: "fixed", note: "修复", context: fail.context };
  const lessons = (...rest) => experienceFor({ history: [fail, fixed, ...rest] }, "cart", [job("a")]).lessons;
  assert.deepEqual(lessons(sample(2, ["a"], 0)), []);
  assert.deepEqual(lessons(fail, sample(1, ["a"], 0)), []);
  assert.deepEqual(lessons({ ...sample(1, ["a"], 0), from: "08-regression" }), []);
  assert.equal(lessons(sample(1, ["a"], 0))[0].verified.event, 3);
});

test("并行槽位不足时优先推进最长依赖链，绝不提前派发依赖未完成的任务", () => {
  const tasks = ["a", "b", "c", "d"].map(id => job(id));
  tasks.push({ ...job("e"), dependsOn: ["d"] }, { ...job("f"), dependsOn: ["e"] });
  const plan = planBatch([{ id: "cart", tasks }]);
  assert.equal(plan.criticalDepth, 3);
  assert.deepEqual(plan.tasks.map(task => task.id), ["d", "a", "b"]);
});

test("交付检查重跑失败后不能复用过期成功记录", () => {
  for (const check of ["full", "audit"]) {
    const state = initialState({ head: "head", branch: "branch" });
    state.node = "10-deliver";
    state.delivery = { full: { tree: "head" }, review: { blockers: [] }, audit: { tree: "head" } };
    const blocked = transition(state, { type: "block", note: "检查失败", evidence: { check, exit: 1 } });
    const resumed = transition(blocked, { type: "resume", note: "已处理" });
    assert.equal(resumed.delivery.audit, null);
    assert.equal(!!resumed.delivery.full, check === "audit");
    assert.throws(() => transition(resumed, { type: "delivered", note: "交付" }), /证据不齐/);
  }
});
