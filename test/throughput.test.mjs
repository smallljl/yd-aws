import test from "node:test";
import assert from "node:assert/strict";
import { deriveExperience, learningSummary } from "../scripts/experience.mjs";
import { compareThroughput } from "../scripts/throughput.mjs";

function run(id, experienceBase) {
  const batches = [];
  const history = [];
  for (let batch = 1; batch <= 6; batch++) {
    const mode = batch % 2 ? "parallel" : "serial";
    const tasks = Array.from({ length: batch % 2 ? 2 : 1 }, (_, i) => ({ kind: "code", id: "T-" + i }));
    const context = { batch, feature: "faq", mode, tasks };
    batches.push({ ...context, qa: { tree: "ok", exit: 0 } });
    const add = (event, seconds, extra) => history.push({
      event, context, at: new Date(1000 * (batch * 100 + seconds)).toISOString(), ...extra,
    });
    add("plan", 0, { to: "03-implement" });
    add("implemented", 1);
    add("block", 2, { status: "blocked" });
    add("resume", 22);
    add("consolidated", mode === "parallel" ? 35 : 30);
  }
  return { run: id, experienceBase, history, commits: [{ batches }] };
}

test("单轮拒绝结论，跨轮扣除暂停按任务数计算中位数，同一轮不重复计入", () => {
  const a = run("a");
  const base = deriveExperience(a);
  const first = learningSummary(a).policies[0].throughput;
  assert.equal(first.serial.medianMs, 10000);
  assert.equal(first.parallel.medianMs, 7500);
  assert.equal(first.reductionPct, null);
  const b = run("b", base);
  const stats = learningSummary(b).policies[0].throughput;
  assert.equal(stats.serial.runs, 2);
  assert.equal(stats.parallel.tasks, 12);
  assert.equal(stats.comparable, false, "没有实际成员时间记录时不能声称并行提速");
  assert.equal(stats.reductionPct, null);
  assert.equal(stats.trial.excluded, 12);
  assert.equal(base.features.faq.timings.length, 6);
  assert.equal(deriveExperience(run("b", deriveExperience(b))).features.faq.timings.length, 12);
});

test("降级计入原并行组，跳过未提交、非代码、失败、缺少快照和逆序时间样本", () => {
  const state = run("a");
  state.history[1].event = "fallback";
  state.history[1].from = "03-implement";
  const tasks = state.commits[0].batches;
  tasks[0].mode = "serial";
  tasks[1].tasks[0].kind = "test";
  tasks[2].qa.exit = 1;
  tasks[3].qa.tree = null;
  state.history[24].at = new Date(0).toISOString();
  tasks.pop();
  const stats = learningSummary(state).policies[0].throughput;
  assert.equal(stats.serial.batches, 0);
  assert.equal(stats.parallel.batches, 1);
  assert.equal(stats.parallel.fallbacks, 1);
  assert.equal(stats.reductionPct, null);
});

test("未验证派发保留原始中位数，不输出收益比例", () => {
  const samples = Array.from({ length: 10 }, (_, i) => ({
    mode: i % 2 ? "parallel" : "serial", run: i < 4 ? "a" : "b",
    tasks: i % 2 ? 2 : 1, elapsedMs: i % 2 ? 3000 : 1000,
  }));
  samples[1].elapsedMs = 10;
  assert.equal(compareThroughput(samples).reductionPct, null);
  assert.equal(compareThroughput(samples).parallel.medianMs, 1500);
});
