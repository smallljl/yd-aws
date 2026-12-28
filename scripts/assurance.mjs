import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { matchesPolicy } from "./check-policy.mjs";
import { checkDeliveryReview, requireThat } from "./engine.mjs";
import { git, snapshot } from "./repository.mjs";
import { readSpecs } from "./specs.mjs";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// 已完成的旧任务只能来自本轮初始化时的基线，后续完成项必须能追溯到验收批次。
// 跨功能可复用任务号，因此索引同时包含功能编号。
export function completedTasks(features) {
  return features.flatMap(feature => feature.tasks.filter(task => task.done)
    .map(task => feature.id + "/" + task.id));
}

export function checkProgress(state, features) {
  if (!state.initialDone) return; // 不推测旧断点初始化时的清单
  const recorded = new Set(state.initialDone);
  const accepted = [...state.commits.flatMap(commit => commit.batches), ...state.pending];
  for (const batch of accepted) {
    for (const task of batch.tasks) recorded.add(batch.feature + "/" + task.id);
  }
  for (const id of completedTasks(features)) {
    requireThat(recorded.delete(id), id + " 未经批测验收，请撤销提前勾选，按批次执行 verify 和 next");
  }
  requireThat(!recorded.size, "已验收任务缺失或被取消勾选，请核对 " + [...recorded].slice(0, 5).join("、"));
  // 勾选相同的编号不能把批测结果转给另一套 AC、依赖或写入范围。
  // 比较本轮实际验收的任务，不推断初始化前已完成任务的含义。
  const byId = new Map(features.flatMap(feature =>
    feature.tasks.map(task => [feature.id + "/" + task.id, task])));
  for (const batch of accepted) {
    for (const task of batch.tasks) {
      const key = batch.feature + "/" + task.id;
      const current = byId.get(key);
      requireThat(isDeepStrictEqual({ ...task, done: true }, current),
        key + " 已验收任务的内容有变化，请恢复原规格，新增要求使用新任务编号");
    }
  }
}

export function checkRegression(state, tree) {
  const expected = state.review?.fixedTree || state.review?.tree;
  requireThat(expected && expected === tree,
    "工作区与审查或修复快照不一致。请恢复原文件，或用 next --result fail --note 记录问题并走修复流程");
}

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

// 用事件还原审查处置与日志路径。相同批次重测时，只认最后一次通过的记录。
function evidenceIndex(state) {
  const checks = new Map();
  const reviews = new Map();
  let point = 1;
  for (const [index, event] of state.history.entries()) {
    if (event.event === "committed") point++;
    if (event.event === "reviewed") {
      const { point: recorded, ...review } = event.review;
      requireThat(recorded === point && !reviews.has(point), "审查轮次与提交点不一致");
      reviews.set(point, review);
    }
    if (event.event === "fixed" && event.to === "08-regression") {
      const review = reviews.get(point);
      requireThat(review && oid.test(event.fixedTree), "缺少审查修复快照");
      if (review.blockers.length) review.resolution ??= event.note;
      review.fixedTree = event.fixedTree;
    }
    const phase = event.event === "verified"
      ? (event.from === "06-batch-qa" ? "batch" : "regression")
      : ["full", "audit"].includes(event.event) ? event.event : null;
    if (!phase) continue;
    const key = phase === "batch" ? event.context?.batch : point;
    const log = ".workflow/checks/" + state.run + "/" + (index + 1) + "-" + phase + ".log";
    checks.set(phase + "/" + key, { evidence: event.evidence, log, point });
  }
  requireThat(point === state.commits.length + 1 && point === state.point, "交付历史与提交点数量不一致");
  return { checks, reviews };
}

// 批测、提交与交付共用同一套核验。旧版断点没有分轮日志或摘要时保留原有兼容路径。
export function checkEvidence(root, state, { all = false, strict = state.specFormat === 2 } = {}) {
  const records = new Map();
  const index = strict ? evidenceIndex(state) : null;
  const add = (path, item, shared = false) => {
    requireThat(typeof path === "string" && path, "验收证据缺失，请核对日志或报告路径");
    if (strict) requireThat(/^[a-f0-9]{64}$/.test(item.digest), "验收证据缺少有效摘要");
    requireThat(!records.has(path) || (shared && records.get(path) === item.digest),
      "验收证据重复或摘要不一致，请核对 " + path);
    records.set(path, item.digest);
  };
  const check = (phase, item, point = state.point, batch) => {
    requireThat(item?.log, phase + " 验收证据缺失，请恢复原始日志记录");
    if (strict) {
      const key = phase === "batch" ? batch : point;
      const original = index.checks.get(phase + "/" + key);
      requireThat(original?.point === point && item.check === phase && item.exit === 0 &&
        oid.test(item.tree) && item.log === original.log &&
        isDeepStrictEqual(item, original.evidence) &&
        matchesPolicy(state, phase, item.command),
      phase + " 检查阶段、命令或日志与原始事件不一致");
    }
    add(item.log, item);
  };
  const review = (item, point, branch = false) => {
    requireThat(item?.file, "审查证据缺失，请恢复原始报告记录");
    if (strict) {
      const name = branch ? "delivery" : "cp-" + point;
      const original = index.reviews.get(point);
      // 交付原件记录处置说明，补交副本另有修复树。两份记录均须与同一次审查相符。
      const actual = branch && item === state.delivery.review && !item.fixedTree && original?.fixedTree
        ? { ...item, fixedTree: original.fixedTree } : item;
      requireThat(item.scope === (branch ? "branch" : "point") &&
        item.file === ".workflow/reviews/" + state.run + "/" + name + ".json" &&
        isDeepStrictEqual(actual, original),
      "审查报告与本轮提交点或修复事件不一致");
    }
    // 终审要求补交时，补交和交付共用一份分支报告。
    add(item.file, item, branch);
  };
  if (state.current?.qa || state.node === "07-consolidate") {
    check("batch", state.current?.qa, state.point, state.current?.batch);
  }
  for (const batch of state.pending) check("batch", batch.qa, state.point, batch.batch);
  if (state.review || ["08-regression", "09-commit"].includes(state.node)) {
    review(state.review, state.point, !state.pending.length);
  }
  if (state.regression || state.node === "09-commit") check("regression", state.regression);
  if (all) {
    let batches = state.pending.length + (state.current ? 1 : 0);
    const correction = state.commits.at(-1)?.review?.scope === "branch";
    for (const [offset, commit] of state.commits.entries()) {
      const point = offset + 1;
      batches += commit.batches.length;
      for (const batch of commit.batches) check("batch", batch.qa, point, batch.batch);
      check("regression", commit.regression, point);
      if (strict && !commit.batches.length) {
        requireThat(commit === state.commits.at(-1) && state.delivery.review?.blockers?.length,
          "缺少批测证据，仅允许终审修复作为最后一次补交");
        checkDeliveryReview(state, commit.regression.tree);
      }
      review(commit.review, point, !commit.batches.length);
    }
    if (strict) requireThat(batches === state.batch, "批测证据数量与派发记录不一致");
    const done = state.status === "done";
    if (state.delivery.full || done) check("full", state.delivery.full);
    if (state.delivery.review || done) review(state.delivery.review, correction ? state.point - 1 : state.point, true);
    if (state.delivery.audit || done) check("audit", state.delivery.audit);
  }
  let verified = 0;
  const prefix = join(realpathSync(root), ".workflow") + sep;
  for (const [path, expected] of records) {
    let file;
    try {
      file = realpathSync(join(root, path));
    } catch {
      throw new Error("验收证据缺失，请恢复原始文件 " + path);
    }
    requireThat(file.startsWith(prefix), "验收证据超出工作流目录");
    if (expected) {
      requireThat(digest(readFileSync(file)) === expected, "验收证据内容变化，请恢复原始文件 " + path);
      verified++;
    }
  }
  return { verified, legacy: records.size - verified };
}

export function precommit(root, state, repo) {
  requireThat(state?.status === "running" && state.node === "09-commit", "请先完成提交点回归");
  requireThat(repo.branch === state.branch && repo.head === state.head, "分支或 HEAD 已变化，若已提交请用 next 核验");
  const tree = state.regression?.tree;
  requireThat(tree && snapshot(root, state) === tree, "工作区与回归快照不一致，请核对变更并重新验证");
  checkProgress(state, readSpecs(root, state));
  const mismatch = git(root, ["diff", "--cached", "--no-renames", "--name-only", "-z", tree, "--"])
    .split("\0").filter(Boolean);
  requireThat(!mismatch.length, "暂存区与回归快照不一致，请逐项核对 " + mismatch.slice(0, 8).join("、"));
  const files = git(root, ["diff", "--cached", "--name-only", "-z", "HEAD", "--"]).split("\0").filter(Boolean);
  requireThat(files.length, "暂存区没有可提交的改动");
  return { ready: true, branch: repo.branch, point: state.point, tree, files, evidence: checkEvidence(root, state) };
}
