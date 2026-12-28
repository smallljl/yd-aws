import assert from "node:assert/strict";
import test from "node:test";
import { deriveExperience, experienceFor, renderExperience } from "../scripts/experience.mjs";
import { initialState, transition } from "../scripts/engine.mjs";

function event(type, { feature = "faq", from = "06-batch-qa", batch = 1,
  evidence = type === "verified" ? { command: ["node", "check.mjs"], exit: 0, tree: "fixture" } : undefined, note } = {}) {
  return { event: type, from, context: { feature, batch, tasks: [{ id: "T-01", paths: ["faq.js"] }] }, evidence, note, at: "2026-12-24T16:00:00Z" };
}
function state(history, extra = {}) { return { history, run: "test-run", ...extra }; }

test("无证据不降级，重复计算同一事件不重复累计", () => {
  assert.equal(experienceFor(state([]), "faq").serial, false);
  const source = state([event("fallback")]);
  const once = deriveExperience(source);
  assert.equal(once.features.faq.fallbacks, 1);
  assert.equal(experienceFor(source, "faq").serial, false);
  assert.deepEqual(deriveExperience(source), once);
  assert.equal(source.experienceBase, undefined);
});

test("两次同功能代理降级后串行，其他功能不受影响", () => {
  const source = state([event("fallback"), event("fallback")]);
  assert.equal(experienceFor(source, "faq").serial, true);
  assert.equal(experienceFor(source, "other").serial, false);
  assert.equal(experienceFor({ ...source, experienceEnabled: false }, "faq").serial, false);
});

test("连续两批真实测试通过后重新开放并行评估，失败会打断恢复计数", () => {
  const history = [event("fallback"), event("fallback"), event("verified"), event("fail"), event("verified", { batch: 2 })];
  assert.equal(experienceFor(state(history), "faq").serial, true);
  history.push(event("verified", { batch: 3 }));
  const profile = deriveExperience(state(history));
  assert.equal(profile.features.faq.pressure, 1);
  assert.equal(experienceFor(state(history), "faq").serial, false);
  assert.equal(profile.features.faq.batchFailures, 1);
});

test("只从批测成功恢复策略，回归成功不能冒充两批通过", () => {
  const source = state([event("fallback"), event("fallback"),
    event("verified", { from: "08-regression" }), event("verified", { from: "08-regression" })]);
  assert.equal(experienceFor(source, "faq").serial, true);
});

test("重复重测同一批或缺少真实证据不能冒充两个成功批次", () => {
  const history = [event("fallback"), event("fallback"), event("verified"), event("verified"),
    event("verified", { batch: 2, evidence: { exit: 0 } })];
  assert.equal(experienceFor(state(history), "faq").serial, true);
  assert.equal(deriveExperience(state(history)).features.faq.batchPasses, 1);
  history.push(event("verified", { batch: 2 }));
  assert.equal(experienceFor(state(history), "faq").serial, false);
});

test("跨轮经验作基线，新轮只追加自身历史", () => {
  const base = deriveExperience(state([event("fallback")]));
  const second = state([event("fallback")], { experienceBase: base });
  assert.equal(deriveExperience(second).features.faq.fallbacks, 2);
  assert.equal(experienceFor(second, "faq").serial, true);
  assert.equal(base.features.faq.fallbacks, 1);
});

test("修复记录可追溯，命令统计同时保留成功、失败与实测耗时", () => {
  const evidence = { command: ["node", "check.mjs"], exit: 0, tree: "fixture", durationMs: 100 };
  const source = state([
    event("verified", { evidence }),
    event("fail", { evidence: { ...evidence, exit: 1, durationMs: 200 } }),
    event("fixed", { from: "05-fix", note: "#1 修复空引用并增加回归" }),
  ]);
  const policy = experienceFor(source, "faq");
  assert.deepEqual(policy.suggestedChecks[0], { command: evidence.command, passes: 1, failures: 1, averageMs: 150 });
  assert.equal(policy.lessons[0].source.event, 3);
  assert.match(renderExperience(source)["lessons.md"], /修复空引用/);
  assert.equal(JSON.parse(renderExperience(source)["experience.json"]).observed, 3);
});

test("历史缺少上下文时保留兼容，功能名称不会读写对象原型", () => {
  assert.equal(deriveExperience({ history: [{ event: "fallback" }] }).observed, 0);
  const source = state([event("fallback", { feature: "constructor" }), event("fallback", { feature: "constructor" })]);
  assert.equal(experienceFor(source, "constructor").serial, true);
  assert.equal({}.pressure, undefined);
});

test("记录学习上下文不改变当前批次和审查门禁", () => {
  let source = transition(initialState({ head: "head", branch: "feature" }), { type: "init" });
  source = transition(source, { type: "plan", plan: { status: "ready", feature: "faq", mode: "parallel",
    tasks: [{ id: "T-01", paths: ["faq.js"] }, { id: "T-02", paths: ["ui.js"] }] } });
  const next = transition(source, { type: "fallback", note: "成员无法执行" });
  assert.equal(next.history.at(-1).context.mode, "parallel");
  assert.equal(next.current.tasks.length, 2);
  assert.equal(source.current.mode, "parallel");
  assert.throws(() => transition(next, { type: "reviewed", review: { blockers: [] } }), /尚未开发完成/);
});

