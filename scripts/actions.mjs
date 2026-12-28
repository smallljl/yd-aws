import { spawnSync } from "node:child_process";
import { checkCommand } from "./check-policy.mjs";
import { checkEvidence, checkProgress, checkRegression, digest } from "./assurance.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { workflow } from "../workflow.config.mjs";
import { requireThat } from "./engine.mjs";
import { assignTrial } from "./trial.mjs";
import { balanceTrialTail } from "./trial-planning.mjs";
import { renderBenefit } from "./benefit.mjs";
import { planBatch } from "./planner.mjs";
import { markDone, prepareDone, readSpecs } from "./specs.mjs";
import { assertSameCheckout, atomicWrite, changedLines, git, snapshot, snapshotReader, validateCommit } from "./repository.mjs";
import { deriveExperience, limitsFor, policyForProfile } from "./experience.mjs";

const taskIds = batch => batch.tasks.map(task => task.id);
const checklist = batch => "specs/features/" + batch.feature + "/tasks.md";

export function schedule(root, state = {}, { compare = false, profile = deriveExperience(state) } = {}) {
  const features = readSpecs(root, state);
  checkProgress(state, features);
  const options = {
    agents: state.agents ?? false, maxParallel: workflow.maxParallel,
    preferFeature: state.pending?.[0]?.feature,
  };
  const selectedOptions = { ...options, policyFor: id => limitsFor(state, profile, id) };
  const plan = planBatch(features, selectedOptions);
  if (plan.status === "ready") {
    balanceTrialTail(plan, features, selectedOptions, state);
    const learning = policyForProfile(state, profile, plan.feature, plan.tasks);
    plan.learning = { ...learning, hotspots: learning.hotspots.filter(item => item.active).slice(0, 5) };
    assignTrial(plan, state);
    if (plan.balanced) plan.reason += "剩余四项按同规模的两批安排，下一批取批时重新核验。";
    if (compare) {
      const summarize = batch => ({ feature: batch.feature, mode: batch.mode, tasks: taskIds(batch) });
      const baseline = summarize(planBatch(features, options));
      const selected = summarize(plan);
      plan.comparison = {
        baseline, selected, changed: JSON.stringify(baseline) !== JSON.stringify(selected),
        ...(plan.trial ? { experiment: true } : {}),
      };
    }
    const missing = plan.tasks.filter(task => !task.ac.length).map(task => task.id);
    if (missing.length) return { status: "blocked", reason: "请为 " + missing.join("、") + " 补充验收编号 AC" };
  }
  return plan;
}

export function ensureBatch(root, state) {
  // 只验证已冻结的任务。不能用后加的任务替换已派发的工作。
  const batch = state.current;
  const features = readSpecs(root, state);
  checkProgress(state, features);
  const feature = features.find(item => item.id === batch.feature);
  const byId = new Map(feature?.tasks.map(task => [task.id, task]));
  const selected = batch.tasks.map(task => byId.get(task.id));
  requireThat(JSON.stringify(selected) === JSON.stringify(batch.tasks),
    "本批任务的状态、依赖或描述已变化，请核对派发时的规格");
  const ready = planBatch(features, { agents: false, preferFeature: batch.feature });
  requireThat(ready.status === "ready" && ready.feature === batch.feature, "任务依赖或可执行批次已变化，请核对规格");
  const done = new Set(feature.tasks.filter(task => task.done).map(task => task.id));
  requireThat(selected.every(task => task.dependsOn.every(id => done.has(id))), "本批任务的前置依赖尚未完成");
  return feature;
}

export function assertCleanDelivery(root, state, tree) {
  requireThat(schedule(root, state).status === "done", "还有未完成的任务，不能交付");
  requireThat(tree === git(root, ["rev-parse", "HEAD^{tree}"]) &&
    !git(root, ["diff", "--cached", "--name-only", "HEAD"]), "交付前请先核对未提交的工作区与暂存区");
}

export function verify(root, state, command, kind) {
  const batchTest = state.node === "06-batch-qa";
  const delivery = state.node === "10-deliver";
  requireThat(batchTest || delivery || state.node === "08-regression", "当前节点不能执行 verify");
  requireThat(command.length, "请在 -- 后提供测试程序及参数");
  requireThat(kind === undefined || (delivery && kind === "audit"), "仅交付时可指定 --kind audit");
  if (kind === "audit") requireThat(state.delivery.full && state.delivery.review, "先完成全量测试与分支审查");
  const check = delivery ? (kind || "full") : batchTest ? "batch" : "regression";
  checkCommand(state, check, command);
  const capture = snapshotReader(root, state);
  const tree = capture();
  if (delivery) assertCleanDelivery(root, state, tree);
  if (batchTest) ensureBatch(root, state);
  if (state.node === "08-regression") {
    checkRegression(state, tree);
    if (state.review.scope === "branch") {
      requireThat(schedule(root, state).status === "done", "终审修复不能新增待办，请将新任务放在下一轮");
    } else {
      checkProgress(state, readSpecs(root, state));
    }
    checkEvidence(root, state);
  }
  const started = performance.now();
  const result = spawnSync(command[0], command.slice(1), {
    cwd: root, encoding: "utf8", windowsHide: true, shell: false,
    maxBuffer: 32 * 1024 * 1024, timeout: 30 * 60_000,
  });
  const log = ".workflow/checks/" + (state.run ? state.run + "/" : "") + (state.history.length + 1) + "-" + check + ".log";
  const output = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join("\n");
  atomicWrite(join(root, log), output);
  const evidence = { tree, check, command, exit: result.status, log, digest: digest(output),
    durationMs: Math.round(performance.now() - started), at: new Date().toISOString() };
  if (result.error || result.status !== 0) {
    const note = (result.error?.message || check + " 失败，退出码 " + result.status) + "，见 " + log;
    return { type: delivery || result.error ? "block" : "fail", note, evidence };
  }
  assertSameCheckout(root, state);
  requireThat(capture() === tree, "验证过程中工作区发生改变，证据作废，请重新验证");
  if (batchTest) {
    const batch = state.current;
    const { updated } = prepareDone(root, batch.feature, taskIds(batch));
    evidence.checkedDigest = digest(updated);
    evidence.ac = [...new Set(batch.tasks.flatMap(task => task.ac))];
  }
  return { type: delivery ? check : "verified", evidence };
}

function consolidate(root, state) {
  checkEvidence(root, state);
  const batch = state.current;
  const capture = snapshotReader(root, state);
  const tree = capture();
  const file = checklist(batch);
  const changes = tree === batch.qa.tree ? [] : git(root, ["diff", "--name-only", "-z", batch.qa.tree, tree, "--"])
    .split("\0").filter(Boolean);
  // W7a 按图更新索引与经验文档，代码变更仍必须回到批测。
  const bookkeeping = new Set(["AGENTS.md", "specs/INDEX.md"]);
  const checked = digest(readFileSync(join(root, file))) === batch.qa.checkedDigest;
  requireThat(changes.every(path => bookkeeping.has(path) || (checked && path === file)),
    "自批次测试后文件发生改变，请用 retest 返回批次测试");
  const previousLines = changedLines(root, state.head, tree);
  if (!checked) {
    ensureBatch(root, state);
    const change = prepareDone(root, batch.feature, taskIds(batch));
    requireThat(digest(change.updated) === batch.qa.checkedDigest, "任务清单已变化，请用 retest 重测");
    markDone(root, batch.feature, taskIds(batch));
  }
  const feature = readSpecs(root, state).find(item => item.id === batch.feature);
  const pending = feature.tasks.filter(task => !task.done).length;
  const lines = checked ? previousLines : changedLines(root, state.head, capture());
  return { type: "consolidated", pending, lines };
}

export function nextEvent(root, state, head, { result = "pass", note }) {
  requireThat(["pass", "fail", "blocked"].includes(result), "无效的 --result");
  if (result === "blocked") return { type: "block", note };
  if (result === "fail") {
    requireThat(note?.trim(), "失败时请用 --note 指明证据");
    return { type: "fail", note };
  }
  switch (state.node) {
    case "02-plan": {
      const plan = schedule(root, state);
      if (plan.trial) plan.trial.tree = snapshot(root, state);
      return { type: "plan", plan };
    }
    case "03-implement": {
      ensureBatch(root, state);
      if (!state.current.execution) return { type: "implemented", note };
      const integratedTree = snapshot(root, state);
      requireThat(integratedTree === state.current.execution.expectedTree || note?.trim(),
        "工作区尚未匹配成员结果。请核对并应用补丁，若已人工调整请用 --note 说明，当前批将不计入对照");
      return { type: "implemented", note, integratedTree };
    }
    case "07-consolidate":
      return consolidate(root, state);
    case "05-fix": {
      const fixedTree = state.fixReturn === "08-regression" ? snapshot(root, state) : undefined;
      return { type: "fixed", note, fixedTree };
    }
    case "09-commit":
      checkEvidence(root, state);
      return validateCommit(root, state, head);
    case "10-deliver":
      assertCleanDelivery(root, state, snapshot(root, state));
      checkEvidence(root, state, { all: true });
      return { type: "delivered", note };
    default:
      throw new Error("本节点需要真实证据，请执行 " + (state.node === "04-review" ? "review" : "verify -- <测试程序>"));
  }
}

export function renderDelivery(state) {
  const reviewFile = review => review.file + (review.simulated ? "（模拟审查，未独立读仓）" : "");
  const lines = ["# 工作流交付报告", "", state.delivery.note, "",
    "分支 " + state.branch + "，基线 " + state.base + "，交付版本 " + state.head, ""];
  for (const commit of state.commits) {
    lines.push("## 提交点 " + commit.point + " · " + commit.head);
    for (const batch of commit.batches) {
      lines.push("- " + batch.feature + " / " + taskIds(batch).join("、") + " / " +
        batch.qa.ac.join("、") + " / " + batch.qa.log);
    }
    lines.push("- 审查 " + reviewFile(commit.review), "- 回归 " + commit.regression.log);
    if (commit.review.resolution) lines.push("- 处置 " + commit.review.resolution);
    lines.push("");
  }
  lines.push("## 交付核对", "- 全量测试 " + state.delivery.full.log,
    "- 分支整体审查 " + reviewFile(state.delivery.review), "- 安全与依赖审计 " + state.delivery.audit.log);
  if (state.assessment) lines.push("", renderBenefit(state.assessment));
  return lines.join("\n") + "\n";
}

// 人可读留痕由同一份状态生成，便于中断后核对原命令、结果和审查处置。
export function renderArtifacts(state) {
  const checks = state.history.filter(item => item.evidence);
  const report = ["# 测试报告", ""];
  for (const item of checks) {
    const evidence = item.evidence;
    report.push("## " + item.at + " · " + evidence.check,
      "- 结果 " + (evidence.exit === 0 ? "通过" : "失败或执行异常"),
      "- 命令 " + JSON.stringify(evidence.command),
      "- 内容快照 " + evidence.tree, "- 原始输出 " + evidence.log);
    if (evidence.ac?.length) report.push("- 验收编号 " + evidence.ac.join("、"));
    report.push("");
  }
  const commands = [...new Set(checks.filter(item => item.evidence.exit === 0)
    .map(item => JSON.stringify(item.evidence.command)))];
  const reviews = [...state.commits.map(item => item.review), state.review, state.delivery.review].filter(Boolean);
  const seen = new Set();
  const log = ["# 审查与修复记录", ""];
  for (const review of reviews) {
    if (seen.has(review.file)) continue;
    seen.add(review.file);
    log.push("## " + review.file, "- 范围 " + review.scope, "- 审查快照 " + review.tree,
      "- 阻塞项 " + (review.blockers.map(index => "#" + index).join("、") || "无"));
    if (review.simulated) log.push("- 隔离演练使用模拟报告，未调用模型");
    else if (review.access) log.push("- 独立读仓 " + review.access.path + " · " + review.access.blob);
    if (review.resolution) log.push("- 处置 " + review.resolution);
    log.push("");
  }
  return {
    "test-report.md": report.join("\n") + "\n",
    "checks.md": report.join("\n") + "\n",
    "regression.md": "# 固化检查入口\n\n" + commands.map(command => "- " + command).join("\n") + "\n",
    "review-log.md": log.join("\n") + "\n",
  };
}
