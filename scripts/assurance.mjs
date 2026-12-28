import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { requireThat } from "./engine.mjs";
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

// 比对关键原始文件，避免查看报告时引用已丢失或被覆盖的证据。
// 旧版本记录无摘要，仅检查文件存在，明确返回未校验数量。
export function checkEvidence(root, state, { all = false } = {}) {
  const records = new Map();
  const add = item => {
    const path = item?.log || item?.file;
    if (path) records.set(path, item.digest);
  };
  const point = (batches, review, regression) => {
    for (const batch of batches) add(batch.qa);
    add(review);
    add(regression);
  };
  add(state.current?.qa);
  point(state.pending, state.review, state.regression);
  if (all) {
    for (const commit of state.commits) point(commit.batches, commit.review, commit.regression);
    add(state.delivery.full);
    add(state.delivery.review);
    add(state.delivery.audit);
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
