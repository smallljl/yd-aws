import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assessProject, confirmDelivery, inheritAssessments } from "../scripts/assessment.mjs";
import { checkEvidence, digest } from "../scripts/assurance.mjs";
import { runReview } from "../scripts/codex-review.mjs";
import { initialState, transition } from "../scripts/engine.mjs";
import { deriveExperience } from "../scripts/experience.mjs";
import { atomicWrite, git } from "../scripts/repository.mjs";
import { readProbe } from "../scripts/review-access.mjs";
import { assignTrial } from "../scripts/trial.mjs";

// 只在测试仓中模拟审查收据，实际执行 Git 提交和工作流状态转移。
// 不启动模型，没有成员进程，整轮只能得到「未确认」。
function fixture(t, fix = false) {
  const parent = fileURLToPath(new URL("../.scratch/", import.meta.url));
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "assessment-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const run = randomUUID();
  const file = join(root, "item.js");
  git(root, ["init", "-b", "test"]);
  git(root, ["config", "user.name", "Assessment Test"]);
  git(root, ["config", "user.email", "test@example.invalid"]);
  const commit = () => {
    git(root, ["commit", "-qm", "assessment fixture"]);
    return git(root, ["rev-parse", "HEAD"]);
  };
  const stage = value => {
    writeFileSync(file, "export const value = " + value + ";\n");
    git(root, ["add", "item.js"]);
    return git(root, ["write-tree"]);
  };
  const baseline = stage(1);
  const base = commit();
  let state = { ...initialState({ head: base, branch: "test", agents: true }), experiment: true, run };
  const step = event => {
    // 每个 CLI 命令读取上一步落盘的状态，终审与补交的记录不共享引用。
    state = JSON.parse(JSON.stringify(transition(state, event)));
  };
  const check = (check, tree) => {
    const log = ".workflow/checks/" + run + "/" + (state.history.length + 1) + "-" + check + ".log";
    atomicWrite(join(root, log), check);
    const evidence = { check, tree, log, digest: digest(check), command: ["node", "test.js"], exit: 0 };
    step({ type: ["batch", "regression"].includes(check) ? "verified" : check, evidence });
  };
  const review = (tree, branch, blocker) => {
    const path = ".workflow/reviews/" + run + "/" + (branch ? "delivery" : "cp-1") + ".json";
    const report = { summary: "test fixture", findings: blocker ? [
      { file: "item.js", priority: "P1", title: "fixture", body: "fix value", line: 1 },
    ] : [] };
    atomicWrite(join(root, path), JSON.stringify({
      head: state.head, base, tree, report, source: "codex-read-trace-v1",
      access: readProbe(root, base, tree).proof,
    }));
    step({ type: "reviewed", review: runReview(root, state, tree) });
  };
  step({ type: "init" });
  const tasks = ["a", "b"].map(id => ({ id, kind: "code", ac: ["AC-" + id], paths: [id + ".js"] }));
  const plan = { status: "ready", mode: "parallel", feature: "catalog", tasks };
  assignTrial(plan, state);
  plan.trial.tree = baseline;
  step({ type: "plan", plan });
  const tree = stage(2);
  step({ type: "implemented" });
  check("batch", tree);
  step({ type: "consolidated", lines: 1, pending: 0 });
  review(tree, false, false);
  check("regression", tree);
  step({ type: "committed", head: commit(), tree });
  step({ type: "plan", plan: { status: "done" } });
  check("full", tree);
  review(tree, true, fix);
  const finalTree = fix ? stage(3) : tree;
  if (fix) {
    step({ type: "fixed", note: "#1 修复返回值", fixedTree: finalTree });
    check("regression", finalTree);
    step({ type: "committed", head: commit(), tree: finalTree });
    step({ type: "plan", plan: { status: "done" } });
    check("full", finalTree);
  }
  check("audit", finalTree);
  step({ type: "delivered", note: "测试夹具" });
  return { root, state };
}

test("终审阻塞后补交只复用同一份终审报告，修复、回归和新全测必须完整", t => {
  const { root, state } = fixture(t, true);
  assert.deepEqual(checkEvidence(root, state, { all: true }), { verified: 7, legacy: 0 });
  const misplaced = structuredClone(state);
  misplaced.commits[1].batches.push(misplaced.commits[0].batches[0]);
  assert.throws(() => checkEvidence(root, misplaced, { all: true }), /原始事件/);
  assert.doesNotThrow(() => confirmDelivery(root, state));
  assert.equal(assessProject(root, state).features[0].unconfirmed, 1);
  for (const change of [
    copy => { delete copy.commits[1].review.fixedTree; },
    copy => { copy.delivery.review.resolution = ""; },
    copy => { copy.history = copy.history.filter(item => item.event !== "fixed"); },
    copy => { copy.delivery.full = copy.history.find(item => item.event === "full").evidence; },
  ]) {
    const copy = structuredClone(state);
    change(copy);
    assert.throws(() => confirmDelivery(root, copy));
  }
});

test("交付和体检拒绝缺失、复用、跨阶段和偏离原始命令的证据", t => {
  const { root, state } = fixture(t);
  const verify = copy => checkEvidence(root, copy, { all: true });
  assert.deepEqual(verify(state), { verified: 6, legacy: 0 });
  for (const change of [
    copy => { copy.delivery.audit = copy.delivery.full; },
    copy => { delete copy.delivery.full; },
    copy => { delete copy.commits[0].batches[0].qa.log; },
    copy => { delete copy.commits[0].regression; },
    copy => { delete copy.delivery.review.digest; },
    copy => { copy.delivery.review.blockers = [1]; },
    copy => { copy.commits[0].batches = []; copy.commits[0].review = copy.delivery.review; },
    copy => {
      delete copy.commits[0].batches[0].qa.command;
      delete copy.history.find(event => event.evidence?.check === "batch").evidence.command;
    },
    copy => { copy.commits[0].review = copy.delivery.review; },
    copy => { copy.commits[0].batches.push(copy.commits[0].batches[0]); },
    copy => { copy.delivery.audit.command = ["node", "-v"]; },
    copy => { copy.delivery.full.exit = 1; },
    copy => { copy.checkPolicy = { batch: ["node", "another-test.js"] }; },
  ]) {
    const copy = structuredClone(state);
    change(copy);
    assert.throws(() => verify(copy), /证据|原始事件|审查报告/);
  }
  const beforeDelivery = structuredClone(state);
  beforeDelivery.status = "running";
  beforeDelivery.delivery.audit = beforeDelivery.delivery.full;
  assert.throws(() => verify(beforeDelivery), /audit/);
});

test("评分拒绝互换全测与审计、借用其他轮次的日志和错误的审查基线", t => {
  const { root, state } = fixture(t);
  assert.doesNotThrow(() => confirmDelivery(root, state));
  const swapped = structuredClone(state);
  [swapped.delivery.full, swapped.delivery.audit] = [swapped.delivery.audit, swapped.delivery.full];
  assert.throws(() => confirmDelivery(root, swapped));
  const borrowed = structuredClone(state);
  const audit = borrowed.delivery.audit;
  audit.log = audit.log.replace(state.run, randomUUID());
  atomicWrite(join(root, audit.log), "audit");
  assert.throws(() => confirmDelivery(root, borrowed));
  const review = state.delivery.review;
  const path = join(root, review.file);
  const raw = JSON.parse(readFileSync(path));
  raw.head = state.base;
  atomicWrite(path, JSON.stringify(raw));
  review.digest = digest(readFileSync(path));
  state.history.find(item => item.review?.scope === "branch").review.digest = review.digest;
  assert.throws(() => confirmDelivery(root, state));
});

test("归档损坏只影响评分，问题可按轮次定位且不泄漏绝对路径", t => {
  const { root, state } = fixture(t);
  const next = { ...initialState(state), run: randomUUID(), experienceBase: deriveExperience(state) };
  const archive = randomUUID();
  const text = JSON.stringify(state);
  const path = join(root, ".workflow", "runs", archive + ".json");
  inheritAssessments(next, state, archive, text);
  atomicWrite(path, text);
  assert.equal(assessProject(root, next).features[0].invalid, 0);
  atomicWrite(path, text + " ");
  const result = assessProject(root, next).features[0];
  assert.equal(result.invalid, 1);
  assert.deepEqual(result.issues, [{ run: state.run, reason: "交付归档内容有变化" }]);
  rmSync(path);
  const missing = assessProject(root, next).features[0];
  assert.equal(missing.issues[0].run, state.run);
  assert.doesNotMatch(missing.issues[0].reason, /assessment-|ENOENT|\.workflow/);
});
