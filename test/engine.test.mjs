import assert from "node:assert/strict";
import test from "node:test";
import { describe, initialState, transition } from "../scripts/engine.mjs";
import { planBatch } from "../scripts/planner.mjs";

// 只构造宿主回传的事件，避免在状态机单测中启动 Git、代理或外部审查。
const start = (mode = "feature") => initialState({ head: "h0", branch: "work", mode, agents: true });
const run = (state, ...events) => events.reduce(transition, state);
const init = { type: "init" };
const planned = (ids = ["T-01"], id = "faq") => ({
  type: "plan",
  plan: planBatch([{ id, tasks: ids.map(task => ({ id: task, paths: ["src/" + task] })) }]),
});
const finished = { type: "plan", plan: { status: "done" } };
const implemented = { type: "implemented" };
const verified = tree => ({ type: "verified", evidence: { tree } });
const consolidate = (pending = 0, lines = 10) => ({ type: "consolidated", pending, lines });
const review = (blockers = [], scope = "checkpoint") => ({
  type: "reviewed", review: { scope, blockers },
});
const fail = { type: "fail", note: "断言失败" };
const fix = { type: "fixed", note: "修复边界条件并补测试" };
const commit = (head = "h1", tree = "r1") => ({ type: "committed", head, tree });
const atReview = () => run(start(), init, planned(), implemented, verified("b1"), consolidate());

test("W1 到 W4 只能按节点推进，代理降级保留任务与批号", () => {
  assert.throws(() => start("invalid"), /--commit/);
  const initial = start();
  assert.throws(() => transition(initial, planned()), /初始化/);
  const state = run(initial, init, planned(["T-01", "T-02"]));
  assert.equal(describe(state).role, "yd-queen");
  assert.equal(describe(state).position, "developing");
  const serial = transition(state, { type: "fallback", note: "成员返回空结果" });
  assert.equal(describe(serial).role, "yd-coder");
  assert.equal(serial.current.batch, 1);
  assert.deepEqual(serial.current.tasks, state.current.tasks);
  assert.equal(state.current.mode, "parallel");
  assert.equal(initial.history.length, 0);
  assert.throws(() => transition(serial, { type: "fallback" }), /串行/);
  assert.throws(() => transition(serial, verified("t")), /开发/);
});

test("规格为空不能交付，依赖阻塞可从原调度节点恢复", () => {
  const state = transition(start(), init);
  assert.throws(() => transition(state, { type: "plan", plan: planBatch([]) }), /规格/);
  const missing = planBatch([{ id: "a", tasks: [{ id: "T-01", dependsOn: ["T-02"] }] }]);
  const blocked = transition(state, { type: "plan", plan: missing });
  assert.equal(blocked.status, "blocked");
  assert.match(describe(blocked).reason, /T-02/);
  assert.throws(() => transition(blocked, planned()), /暂停/);
  const resumed = transition(blocked, { type: "resume", note: "已补齐依赖" });
  assert.equal(resumed.node, "02-plan");
  assert.equal(resumed.reason, undefined);
  assert.equal(transition(resumed, planned()).node, "03-implement");
});

test("W6 批测缺少证据不能进入 W7a，重新测试会清除旧证据", () => {
  const qa = run(start(), init, planned(), implemented);
  assert.throws(() => transition(qa, { type: "verified", evidence: {} }), /本批测试/);
  const tested = transition(qa, verified("b1"));
  assert.equal(describe(tested).position, "tested");
  const reset = transition(tested, { type: "retest" });
  assert.equal(reset.node, "06-batch-qa");
  assert.equal(reset.current.qa, undefined);
  assert.equal(tested.current.qa.tree, "b1");
  assert.throws(() => transition(reset, consolidate()), /本批测试/);
});

test("W7a 累计两批后一起审查，未提交时拒绝换功能或进入交付", () => {
  const first = run(start(), init, planned(), implemented, verified("b1"), consolidate(2, 799));
  assert.equal(first.node, "02-plan");
  assert.deepEqual(describe(first).pending, [1]);
  assert.throws(() => transition(first, planned(["T-02"], "chat")), /未提交/);
  assert.throws(() => transition(first, finished), /尚有批次/);
  const second = run(first, planned(["T-02"]), implemented, verified("b2"), consolidate(1, 800));
  assert.equal(second.node, "04-review");
  assert.deepEqual(describe(second).pending, [1, 2]);
  const after = run(second, review(), verified("r1"), commit());
  assert.equal(after.node, "02-plan");
  assert.equal(after.point, 2);
  assert.equal(after.commits.length, 1);
  assert.deepEqual(after.commits[0].batches.map(batch => batch.qa.tree), ["b1", "b2"]);
  assert.deepEqual(after.pending, []);
  assert.equal(after.review, null);
  assert.equal(after.regression, null);
  const task = run(start("task"), init, planned(), implemented, verified("b1"), consolidate(2, 1));
  assert.equal(task.node, "04-review");
});

test("批测连续失败三次后停在修复断点，恢复后仍须重测当前批", () => {
  let state = run(start(), init, planned(), implemented);
  for (let round = 1; round <= 3; round++) {
    state = transition(state, fail);
    assert.equal(state.failures["06-batch-qa"], round);
    assert.equal(state.node, "05-fix");
    assert.equal(state.fixReturn, "06-batch-qa");
    if (round < 3) state = transition(state, fix);
  }
  assert.equal(state.status, "blocked");
  assert.match(state.reason, /3 次/);
  assert.throws(() => transition(state, fix), /暂停/);
  assert.throws(() => transition(state, { type: "resume", note: " " }), /note/);
  const restored = run(JSON.parse(JSON.stringify(state)), { type: "resume", note: "已修复测试环境" }, fix);
  assert.equal(restored.node, "06-batch-qa");
  assert.equal(restored.batch, 1);
  assert.deepEqual(restored.failures, {});
  assert.equal(transition(restored, verified("b2")).node, "07-consolidate");
});

test("回归连续三次失败也会暂停，恢复后复用本提交点的审查结果", () => {
  const state = run(atReview(), review(), fail, fix, fail, fix, fail);
  assert.equal(state.status, "blocked");
  assert.equal(state.fixReturn, "08-regression");
  assert.deepEqual(state.failures, { "08-regression": 3 });
  const after = run(state, { type: "resume", note: "已修正测试配置" }, fix, verified("r1"), commit());
  assert.equal(after.node, "02-plan");
  assert.equal(after.history.filter(item => item.event === "reviewed").length, 1);
});

test("主动暂停与恢复都需要说明，恢复到原节点并保留批次", () => {
  const state = run(start(), init, planned());
  assert.throws(() => transition(state, { type: "block", note: " " }), /原因/);
  assert.throws(() => transition(state, { type: "resume", note: "无阻塞" }), /暂停/);
  const paused = transition(state, { type: "block", note: "等待数据库目标确认" });
  assert.equal(paused.status, "blocked");
  assert.throws(() => transition(paused, implemented), /暂停/);
  const resumed = transition(paused, { type: "resume", note: "已确认开发库" });
  assert.equal(resumed.node, state.node);
  assert.deepEqual(resumed.current, state.current);
  assert.equal(resumed.history.at(-1).note, "已确认开发库");
});

test("W5 阻塞项逐条处置，回归或提交失败修复后只回到回归", () => {
  const state = atReview();
  assert.throws(() => transition(state, verified("b1")), /独立审查/);
  const findings = transition(state, review([1, 10]));
  assert.throws(() => transition(findings, { type: "fixed", note: "#10 已修复" }), /#1/);
  assert.throws(() => transition(findings, { type: "fixed", note: "#1 已修复" }), /#10/);
  assert.equal(findings.review.resolution, undefined);
  const resolved = transition(findings, { type: "fixed", note: "#1 修复输入检查，#10 补回归用例" });
  assert.equal(resolved.node, "08-regression");
  assert.throws(() => transition(resolved, review()), /回归/);
  const retry = run(resolved, fail, fix);
  assert.equal(retry.node, "08-regression");
  const rejected = transition(run(retry, verified("r1")), fail);
  assert.equal(rejected.regression, null);
  const recovered = transition(rejected, fix);
  assert.equal(recovered.node, "08-regression");
  assert.deepEqual(recovered.failures, { "09-commit": 1 });
  const after = run(recovered, verified("r2"), commit("h1", "r2"));
  assert.equal(after.history.filter(item => item.event === "reviewed").length, 1);
  assert.deepEqual(after.failures, {});
});

test("W7b 校验 HEAD 前进和回归快照，拒绝事件不改原断点", () => {
  const state = run(atReview(), review(), verified("r1"));
  const before = structuredClone(state);
  assert.throws(() => transition(state, { type: "committed", tree: "r1" }));
  assert.throws(() => transition(state, commit("")));
  assert.throws(() => transition(state, commit("h0")), /新提交/);
  assert.throws(() => transition(state, commit("h1", "other")), /内容不一致/);
  assert.deepEqual(state, before);
  const retry = transition(state, { type: "retest" });
  assert.equal(retry.node, "08-regression");
  assert.equal(retry.regression, null);
  assert.throws(() => transition(retry, commit()), /回归/);
});

test("W8 全测、分支审查、审计与说明缺一不可，重跑全测使旧审计失效", () => {
  const startDelivery = run(atReview(), review(), verified("r1"), commit(), finished);
  const full = { type: "full", evidence: { tree: "r1" } };
  const audit = { type: "audit", evidence: { tree: "r1" } };
  const deliver = { type: "delivered", note: "核对文档，覆盖本地验收范围" };
  assert.throws(() => transition(startDelivery, { type: "full", evidence: {} }));
  assert.throws(() => transition(startDelivery, review([], "branch")), /全量测试/);
  assert.throws(() => transition(startDelivery, audit), /分支审查/);
  const reviewed = run(startDelivery, full, review([], "branch"));
  assert.throws(() => transition(reviewed, { type: "audit", evidence: {} }));
  assert.throws(() => transition(reviewed, { type: "audit", evidence: { tree: "other" } }));
  const checked = transition(reviewed, audit);
  assert.throws(() => transition(checked, review([], "branch")), /一轮审查/);
  assert.throws(() => transition(checked, { type: "delivered" }), /note/);
  const rerun = transition(checked, full);
  assert.throws(() => transition(rerun, deliver), /证据不齐/);
  const done = run(rerun, audit, deliver);
  assert.equal(done.status, "done");
  assert.equal(describe(done).position, "done");
  assert.throws(() => transition(done, init), /结束/);
});

test("无阻塞的分支终审只覆盖同一快照，重跑全测和恢复历史断点都要重新核对", () => {
  const ready = run(atReview(), review(), verified("r1"), commit(), finished,
    { type: "full", evidence: { tree: "r1" } });
  const branch = tree => ({ type: "reviewed", review: { scope: "branch", blockers: [], tree } });
  assert.throws(() => transition(ready, branch("other")), /分支终审与全量测试/);
  const reviewed = transition(ready, branch("r1"));
  const rerun = transition(reviewed, { type: "full", evidence: { tree: "other" } });
  assert.throws(() => transition(rerun, { type: "audit", evidence: { tree: "other" } }),
    /分支终审与全量测试/);
  const checked = transition(reviewed, { type: "audit", evidence: { tree: "r1" } });
  checked.delivery.audit.tree = "other";
  assert.throws(() => transition(checked, { type: "delivered", note: "交付" }), /审计与全量测试/);
});

function correctedBranch() {
  const state = run(atReview(), review(), verified("r1"), commit(), finished,
    { type: "full", evidence: { tree: "r1" } },
    { type: "reviewed", review: { scope: "branch", blockers: [2], tree: "r1", file: "delivery.json" } });
  assert.equal(state.node, "05-fix");
  assert.equal(state.delivery.full, null);
  const resolved = transition(JSON.parse(JSON.stringify(state)),
    { type: "fixed", fixedTree: "r2", note: "#2 修复分页越界" });
  assert.equal(resolved.node, "08-regression");
  assert.match(resolved.delivery.review.resolution, /#2/);
  return run(resolved, verified("r2"), commit("h2", "r2"));
}

test("W8 分支终审发现阻塞后补交修复，重新全测、审计，保留原终审记录", () => {
  const back = transition(correctedBranch(), finished);
  assert.equal(back.commits.length, 2);
  assert.equal(back.commits[1].review.scope, "branch");
  assert.equal(back.node, "10-deliver");
  assert.throws(() => transition(back, { type: "audit", evidence: { tree: "r2" } }), /全量测试/);
  const done = run(back, { type: "full", evidence: { tree: "r2" } },
    { type: "audit", evidence: { tree: "r2" } }, { type: "delivered", note: "已更新文档和回归记录" });
  assert.equal(done.status, "done");
  assert.equal(done.delivery.full.tree, "r2");
  assert.equal(done.history.filter(item => item.from === "10-deliver" && item.event === "reviewed").length, 1);
});

test("终审补交后拒绝新增任务，暂停恢复仍可按原规格交付", () => {
  const state = correctedBranch();
  const paused = transition(state, { type: "block", note: "核对补交内容" });
  const resumed = transition(JSON.parse(JSON.stringify(paused)),
    { type: "resume", note: "已确认原修复范围" });
  for (const point of [state, resumed]) {
    assert.throws(() => transition(point, planned(["T-02"])), /新增任务留到下一轮/);
    assert.equal(point.batch, 1);
    assert.equal(point.node, "02-plan");
  }
  const done = run(resumed, finished, { type: "full", evidence: { tree: "r2" } },
    { type: "audit", evidence: { tree: "r2" } }, { type: "delivered", note: "已核对补交" });
  assert.equal(done.status, "done");
});

test("旧断点中补交后还有普通提交或补交记录不一致，审计和交付均拒绝复用终审", () => {
  const checked = run(correctedBranch(), finished, { type: "full", evidence: { tree: "r2" } },
    { type: "audit", evidence: { tree: "r2" } });
  for (const change of [
    state => {
      const extra = structuredClone(state.commits[0]);
      extra.head = state.head = "h3";
      extra.regression.tree = state.delivery.full.tree = state.delivery.audit.tree = "r3";
      state.commits.push(extra);
    },
    state => { state.commits.at(-1).review.fixedTree = "other"; },
    state => { state.commits.at(-1).review.file = "other.json"; },
    state => { state.delivery.full.tree = state.delivery.audit.tree = "other"; },
  ]) {
    const state = structuredClone(checked);
    change(state);
    assert.throws(() => transition(state, { type: "delivered", note: "交付" }), /终审补交/);
    const evidence = state.delivery.audit;
    state.delivery.audit = null;
    assert.throws(() => transition(state, { type: "audit", evidence }), /终审补交/);
  }
});
