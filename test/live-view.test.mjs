import test from "node:test";
import assert from "node:assert/strict";
import { initialState, transition } from "../scripts/engine.mjs";
import {
  eventBatch, eventTitle, formatEvent, liveView, nodeLabel, stageFor, stages,
} from "../web/live.mjs";

function run(...events) {
  return events.reduce(transition, initialState({ branch: "example", head: "base" }));
}

const plan = {
  type: "plan", plan: { status: "ready", feature: "faq", tasks: [{ id: "T-01" }] },
};
const batch = [
  { type: "init" }, plan, { type: "implemented" },
  { type: "verified", evidence: { check: "batch", tree: "abc", log: "a.log", exit: 0 } },
  { type: "consolidated", lines: 7, pending: 0 },
];

test("未初始化和没有历史的断点不推断之前阶段已通过", () => {
  const empty = liveView({ status: "uninitialized", history: [], checks: [] });
  assert.equal(empty.active, -1);
  assert.equal(empty.status, "未初始化");
  assert.deepEqual(empty.states, stages.map(() => "pending"));
  const stopped = liveView({ status: "blocked", node: "06-batch-qa", reason: "缺少测试数据" });
  assert.equal(stopped.reason, "缺少测试数据");
  assert.deepEqual(stopped.states, ["pending", "blocked", "pending", "pending", "pending"]);
  assert.equal(nodeLabel(stopped.node), "批次测试");
  assert.equal(stageFor("08-regression"), 3);
  assert.equal(stageFor("unknown"), -1);
});

test("同一批次内暂停与恢复保留规划记录", () => {
  const state = run(
    { type: "init" }, plan,
    { type: "block", note: "等待权限" }, { type: "resume", note: "已恢复" },
  );
  assert.deepEqual(liveView(state, 2).states, ["done", "blocked", "pending", "pending", "pending"]);
  assert.deepEqual(liveView(state).states, ["done", "active", "pending", "pending", "pending"]);
});

test("回放逐条应用真实事件，保留失败的退出码、日志和缺失耗时", () => {
  const state = run(
    ...batch,
    { type: "reviewed", review: { blockers: [1] } },
    { type: "fixed", note: "#1 修复空值处理" },
    { type: "fail", note: "命令失败", evidence: {
      check: "regression", exit: 1, log: "r.log", durationMs: 48,
    } },
    { type: "block", note: "缺少环境" },
  );
  const before = JSON.stringify(state);
  const early = liveView(state, 2);
  assert.equal(early.node, "06-batch-qa");
  assert.equal(early.status, "运行中");
  assert.equal(early.reason, "");
  assert.deepEqual(early.checks, []);
  const review = liveView(state, 4);
  assert.deepEqual(review.states, ["done", "done", "active", "pending", "pending"]);
  assert.equal(review.checks.length, 1);
  assert.equal(review.checks[0].durationMs, undefined);
  assert.equal(review.checks[0].eventIndex, 3);
  assert.deepEqual(liveView(state, 5).states, ["done", "active", "pending", "pending", "pending"]);
  assert.deepEqual(liveView(state, 6).states, ["done", "done", "done", "active", "pending"]);
  const latest = liveView(state);
  assert.equal(latest.status, "已暂停");
  assert.equal(latest.node, "05-fix");
  assert.equal(latest.reason, "缺少环境");
  assert.deepEqual(latest.checks.at(-1), {
    node: "08-regression", event: "fail", eventIndex: 7, label: "回归验证",
    check: "regression", exit: 1, log: "r.log", durationMs: 48,
  });
  assert.equal(JSON.stringify(state), before);
});

test("交付以真实证据收尾，新批次不会继承上一批已完成的 CR 与回归", () => {
  const committed = [
    ...batch,
    { type: "reviewed", review: { blockers: [] } },
    { type: "verified", evidence: { check: "regression", tree: "abc" } },
    { type: "committed", tree: "abc", head: "def" },
  ];
  const next = liveView(run(...committed, plan));
  assert.deepEqual(next.states, ["done", "active", "pending", "pending", "pending"]);
  const completed = liveView(run(
    ...committed,
    { type: "plan", plan: { status: "done" } },
    { type: "full", evidence: { tree: "abc", check: "full", durationMs: 0 } },
    { type: "reviewed", review: { blockers: [] } },
    { type: "audit", evidence: { tree: "abc", check: "audit" } },
    { type: "delivered", note: "文档核对完成" },
  ));
  assert.equal(completed.status, "已交付");
  assert.deepEqual(completed.states, stages.map(() => "done"));
  assert.equal(completed.checks[2].durationMs, 0);
  assert.deepEqual(completed.checks.map(item => item.label), ["批次测试", "回归验证", "全量测试", "安全审计"]);
});

test("v2 的 done 和 blocked 是状态，重置与恢复后的回放使用实际节点", () => {
  const snapshot = {
    legacy: true, status: "running", node: "04-review",
    history: [
      { from: "10-deliver", to: "done", result: "pass" },
      { from: "done", to: "06-batch-qa", result: "reset" },
      { from: "06-batch-qa", to: "07-consolidate", result: "pass" },
      { from: "07-consolidate", to: "04-review", result: "pass" },
      { from: "04-review", to: "blocked", result: "blocked", note: "超时", at: "2026-06-01T03:14:00Z" },
      { from: "04-review", to: "04-review", result: "resume" },
    ],
  };
  assert.equal(liveView(snapshot, 0).statusCode, "done");
  assert.equal(liveView(snapshot, 1).states[4], "pending");
  const paused = liveView(snapshot, 4);
  assert.equal(paused.node, "04-review");
  assert.equal(paused.states[2], "blocked");
  assert.equal(paused.reason, "超时");
  assert.match(formatEvent(paused.history.at(-1)), /11:14:00.*独立审查.*已暂停.*超时/);
  assert.equal(liveView(snapshot, 5).states[2], "active");
  assert.doesNotMatch(formatEvent({ from: "02-plan", to: "10-deliver", result: "fail" }), /失败/);
});

test("取第二批的事件仍带第一批上下文，回放不能读取未来的证据", () => {
  const state = run(
    ...batch.slice(0, -1), { type: "consolidated", lines: 12, pending: 1 },
    ...batch.slice(1),
  );
  assert.equal(state.history[5].context.batch, 1);
  assert.equal(eventBatch(state.history.slice(0, 6), 5), 2);
  assert.equal(eventBatch(state.history, 0), null);
  assert.equal(eventBatch(state.history, 1), 1);
  assert.equal(eventBatch(state.history, 4), 1);
  assert.equal(eventBatch(state.history, 5), 2);
  assert.equal(eventBatch(state.history, 99), null);
  assert.equal(eventBatch(state.history.slice(1), 0), null);
  assert.equal(eventTitle(state.history[5]), "开始开发");
  assert.deepEqual(liveView(state, 4).transition, { from: 1, to: 0, label: "继续取批" });
  const developing = liveView(state, 5);
  assert.equal(developing.transition, null);
  assert.deepEqual(developing.checks.map(check => check.label), ["批次测试"]);
  assert.deepEqual(liveView(state).checks.map(check => check.label), ["第 1 批测试", "第 2 批测试"]);
});

test("批次失败、修复和重测只在本阶段内回跳，重试不会增加批次号", () => {
  const state = run(
    ...batch.slice(0, 3),
    { type: "fail", evidence: { check: "batch", exit: 1, durationMs: -1 } },
    { type: "fixed", note: "修复断言" }, batch[3], { type: "retest" }, batch[3],
  );
  assert.equal(eventTitle(state.history[3]), "验证失败");
  assert.equal(eventTitle(state.history[5]), "批次测试通过");
  assert.deepEqual(liveView(state, 3).transition, { from: 1, to: 1, label: "批测转修复" });
  assert.deepEqual(liveView(state, 4).transition, { from: 1, to: 1, label: "修复后批测" });
  assert.deepEqual(liveView(state, 6).transition, { from: 1, to: 1, label: "重新批测" });
  const view = liveView(state);
  assert.equal(view.checks[0].durationMs, undefined);
  assert.equal(view.transition, null);
  assert.equal(eventBatch(view.history), 1);
  assert.deepEqual(view.checks.map(check => check.label), ["第 1 批测试", "第 1 批测试 · 2", "第 1 批测试 · 3"]);
});

test("审查转修复、重跑回归、提交回规划与分支终审按真实去向展示", () => {
  const regression = { type: "verified", evidence: { check: "regression", tree: "abc" } };
  const state = run(
    ...batch,
    { type: "reviewed", review: { blockers: [1] } },
    { type: "fixed", note: "#1 修复逻辑错误" },
    regression, { type: "retest" }, regression,
    { type: "fail", note: "提交内容不同" },
    { type: "fixed", note: "重新核对提交" }, regression,
    { type: "committed", head: "updated", tree: "abc" },
    { type: "plan", plan: { status: "done" } },
    { type: "full", evidence: { tree: "abc", check: "full" } },
    { type: "reviewed", review: { scope: "branch", blockers: [2] } },
    { type: "fixed", note: "#2 修复分支审查发现的问题" },
  );
  const at = index => liveView(state, index);
  assert.equal(eventTitle(state.history[5]), "审查转修复");
  assert.deepEqual(at(5).transition, { from: 2, to: 1, label: "审查转修复" });
  assert.deepEqual(at(6).transition, { from: 1, to: 3, label: "修复后回归" });
  assert.deepEqual(at(8).transition, { from: 4, to: 3, label: "重新回归" });
  assert.deepEqual(at(10).states, ["done", "active", "done", "pending", "pending"]);
  assert.deepEqual(at(13).transition, { from: 4, to: 0, label: "返回规划" });
  assert.equal(eventTitle(state.history[13]), "已提交");
  assert.equal(eventBatch(state.history, 13), 1);
  assert.equal(at(14).transition, null);
  assert.equal(eventBatch(state.history, 14), null);
  assert.deepEqual(at(16).transition, { from: 4, to: 1, label: "终审转修复" });
  assert.deepEqual(at(16).states, ["done", "active", "done", "pending", "pending"]);
  assert.equal(eventBatch(state.history, 17), null);
  assert.deepEqual(at(17).states, ["done", "done", "done", "active", "pending"]);
});

test("v2 的条件分支不会误报失败，暂停和恢复不会制造回跳", () => {
  const state = { history: [
    { from: "07-consolidate", to: "02-plan", result: "fail" },
    { from: "02-plan", to: "10-deliver", result: "fail" },
    { from: "10-deliver", to: "blocked", result: "blocked" },
    { from: "10-deliver", to: "10-deliver", result: "resume" },
  ] };
  assert.deepEqual(state.history.map(eventTitle), ["返回规划", "进入交付", "已暂停", "恢复"]);
  assert.deepEqual(liveView(state, 0).transition, { from: 1, to: 0, label: "继续取批" });
  for (const i of [1, 2, 3]) assert.equal(liveView(state, i).transition, null);
});
