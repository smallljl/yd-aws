import { compareThroughput, recordThroughput } from "./throughput.mjs";
import { workflow } from "../workflow.config.mjs";
import { normalizePath, overlaps } from "./planner.mjs";

// 状态只保存事件和上轮的基线。策略每次从它们重建，不依赖可编辑的报告。
// 保持 v1 兼容，旧记录缺少的证据只用于统计，不作为新规则的依据。
const PROFILE_VERSION = 1;
const recoveryThreshold = 2;
const failureThreshold = 2;

function pathsOf(tasks = []) {
  const paths = tasks.flatMap(task => task.paths || []).map(normalizePath);
  return [...new Set(paths.filter(Boolean))].sort();
}

function statsFor(profile, id) {
  if (!Object.hasOwn(profile.features, id)) {
    Object.defineProperty(profile.features, id, {
      enumerable: true, configurable: true, writable: true,
      value: { fallbacks: 0, pressure: 0, recoveryPasses: 0, batchFailures: 0, batchPasses: 0, commands: [] },
    });
  }
  const stats = profile.features[id];
  stats.hotspots ??= [];
  return stats;
}

// 不根据日志文字猜测根因。联合测试失败只对整组范围计一次，不能单独惩罚成员。
// 审查则有明确的 findings 文件，可逐个定位。两类证据分别计算、分别恢复。
function recordFailure(stats, kind, paths, key, source) {
  if (!paths.length) return;
  let risk = stats.hotspots.find(item => item.kind === kind && item.paths.length === paths.length &&
    item.paths.every((path, i) => path === paths[i]));
  if (!risk) {
    risk = { kind, path: paths.join(" + "), paths, failures: 0, sources: [], active: false };
    stats.hotspots.push(risk);
  }
  if (risk.lastFailure === key) return;
  risk.lastFailure = key;
  risk.failures++;
  risk.cleanPasses = 0;
  risk.covered = [];
  risk.sources = [...risk.sources, source].slice(-failureThreshold);
  risk.active = risk.failures >= failureThreshold;
}

function recordRecovery(stats, kind, passedPaths, key) {
  for (const risk of stats.hotspots) {
    if (risk.kind !== kind || !risk.failures || risk.lastFailure === key || risk.lastClean === key) continue;
    // 只认原范围。不同文件的通过、同批重跑、同一提交点都不能冲掉失败。
    const matched = risk.paths.filter(path => passedPaths.includes(path));
    if (!matched.length) continue;
    risk.lastClean = key;
    risk.covered = [...new Set([...risk.covered, ...matched])];
    risk.cleanPasses = Math.min(recoveryThreshold, risk.cleanPasses + 1);
    if (risk.cleanPasses >= recoveryThreshold && risk.covered.length === risk.paths.length) {
      risk.active = false;
      risk.failures = 0;
    }
  }
}

function recordBatch(stats, event, source, retested) {
  const { context, evidence } = event;
  const numbered = Number.isSafeInteger(context.batch) && context.batch > 0;
  const key = source.run + ":" + context.batch;
  const paths = pathsOf(context.tasks);
  if (event.event === "fail" || event.event === "block") {
    stats.recoveryPasses = 0;
    if (numbered) stats.lastFailedBatch = key;
    if (event.event !== "fail") return;
    stats.batchFailures++;
    const completeScope = context.tasks?.length && context.tasks.every(task =>
      task.paths?.length && task.paths.every(normalizePath));
    if (numbered && completeScope && evidence?.tree && Number.isInteger(evidence.exit) && evidence.exit !== 0) {
      recordFailure(stats, "batch", paths, key, source);
    }
    return;
  }
  if (!numbered || event.event !== "verified" || evidence?.exit !== 0 || !evidence.tree ||
      stats.lastPassKey === key) return;
  stats.lastPassKey = key;
  stats.batchPasses++;
  // 修好后同批通过是必需的门禁，不是另一个一次成功的样本。
  if (stats.lastFailedBatch === key || retested) return;
  recordRecovery(stats, "batch", paths, key);
  if (stats.fallbackBatch !== key && stats.pressure > 0 && ++stats.recoveryPasses >= recoveryThreshold) {
    stats.pressure--;
    stats.recoveryPasses = 0;
  }
}

function recordReview(stats, event, source) {
  const review = event.review;
  if (review?.scope !== "point" || !review.tree || !Number.isSafeInteger(review.point) ||
      review.point < 1 || !Array.isArray(review.blockers)) return;
  const key = source.run + ":point:" + review.point;
  const scope = pathsOf(event.context.tasks);
  // 目录声明只界定允许范围。新记录按真实 Git 变更中的具体文件计数，
  // 旧记录仍须精确声明原文件才能恢复，不能用同目录其他文件代替。
  const changed = review.changedFiles === undefined ? null : new Set(
    (Array.isArray(review.changedFiles) ? review.changedFiles : []).map(normalizePath)
      .filter(path => path && scope.some(target => path === target || path.startsWith(target + "/"))),
  );
  if (!review.blockers.length) {
    recordRecovery(stats, "review", changed ? [...changed] : scope, key);
    return;
  }
  for (const file of review.blockingFiles || []) {
    const path = normalizePath(file);
    if (path && (changed ? changed.has(path) : scope.some(target => overlaps(target, path)))) {
      recordFailure(stats, "review", [path], key, source);
    }
  }
}

function recordCommand(stats, commands, item, source) {
  const { evidence, context } = item;
  if (!Array.isArray(evidence?.command) || !evidence.command.length) return;
  const check = evidence.check || (item.from === "06-batch-qa" ? "batch" : "other");
  const key = JSON.stringify([check, ...evidence.command]);
  let command = commands.get(key);
  if (!command) {
    command = { argv: evidence.command, check, passes: 0, failures: 0, totalMs: 0, measured: 0, paths: [], ac: [] };
    commands.set(key, command);
    stats.commands.push(command);
  }
  if (evidence.exit === 0 && evidence.tree && item.event === "verified") {
    command.passes++;
    command.paths = [...new Set([...command.paths, ...pathsOf(context.tasks)])];
    command.ac = [...new Set([...command.ac, ...(evidence.ac || [])])];
    command.lastPass = source;
  } else {
    command.failures++;
  }
  if (Number.isFinite(evidence.durationMs) && evidence.durationMs >= 0) {
    command.totalMs += evidence.durationMs;
    command.measured++;
  }
}

export function deriveExperience(state = {}) {
  const base = state.experienceBase;
  const profile = base?.version === PROFILE_VERSION
    ? structuredClone(base)
    : { version: PROFILE_VERSION, features: {}, lessons: [], observed: 0 };
  const commands = new Map();
  const pendingFix = new Map();
  // 批测通过后又返回重测，历史通过仍留档，但不能当作一次通过来解除限制。
  const history = state.history || [];
  const retested = new Set(history.filter(e => e.event === "retest" && e.from === "07-consolidate")
    .map(e => e.context?.batch));
  for (const [index, item] of history.entries()) {
    const { context, evidence } = item;
    if (!context?.feature) continue;
    const id = context.feature;
    const stats = statsFor(profile, id);
    const source = { run: state.run || "initial", event: index + 1, at: item.at };
    profile.observed++;
    if (item.event === "workers-failed") {
      stats.recoveryPasses = 0;
      stats.lastFailedBatch = source.run + ":" + context.batch;
    }
    if (item.event === "fallback") {
      stats.fallbacks++;
      stats.pressure = Math.min(3, stats.pressure + 1);
      stats.recoveryPasses = 0;
      stats.lastFallback = source;
      if (item.from === "03-implement") stats.fallbackBatch = source.run + ":" + context.batch;
    }
    if (item.from === "06-batch-qa") recordBatch(stats, item, source, retested.has(context.batch));
    if (item.event === "reviewed" && !item.review?.simulated) recordReview(stats, item, source);
    if (evidence?.command) {
      if (!commands.has(id)) {
        commands.set(id, new Map(stats.commands.map(command => [JSON.stringify([command.check, ...command.argv]), command])));
      }
      recordCommand(stats, commands.get(id), item, source);
    }
    if (item.event === "fixed" && item.note) {
      const lesson = {
        feature: id, tasks: (context.tasks || []).map(task => task.id),
        paths: pathsOf(context.tasks), note: item.note, source,
      };
      profile.lessons.push(lesson);
      pendingFix.set(id, { lesson, target: item.to, batch: context.batch });
    }
    const fix = pendingFix.get(id);
    if (fix && item.from === fix.target && context.batch === fix.batch && item.event === "verified" &&
        evidence?.tree && evidence.exit === 0) {
      fix.lesson.verified = source;
      pendingFix.delete(id);
    } else if (item.event === "fail" || item.event === "block") {
      pendingFix.delete(id);
    }
  }
  recordThroughput(profile, state);
  return profile;
}

// 命令只是提示。先匹配验收编号和写入范围，再比较可靠性和耗时。
// 旧统计缺少节点或快照来源时保留展示，不自动升级成可推荐的检查。
function rankChecks(stats, tasks) {
  const paths = pathsOf(tasks);
  const ac = new Set(tasks.flatMap(task => task.ac || []));
  return stats.commands
    .filter(item => item.check === "batch" && item.passes && item.lastPass)
    .map(item => {
      const pathMatch = item.paths.some(path => paths.some(target => overlaps(path, target)));
      const acHits = item.ac.filter(id => ac.has(id)).length;
      return { item, pathMatch, acHits, reliability: (item.passes + 1) / (item.passes + item.failures + 2),
        cost: item.measured ? item.totalMs / item.measured : Infinity };
    })
    .filter(result => !tasks.length || result.pathMatch || result.acHits)
    .sort((a, b) => b.acHits - a.acHits || Number(b.pathMatch) - Number(a.pathMatch) ||
      b.reliability - a.reliability || a.cost - b.cost)
    .slice(0, 5)
    .map(({ item, cost }) => ({
      command: item.argv, passes: item.passes, failures: item.failures,
      averageMs: Number.isFinite(cost) ? Math.round(cost) : null,
    }));
}

export function limitsFor(state, profile, feature) {
  const stats = Object.hasOwn(profile.features, feature) ? profile.features[feature] : null;
  const enabled = state.experienceEnabled !== false;
  const pressure = stats?.pressure || 0;
  const serial = enabled && pressure >= 2;
  const maxParallel = !enabled ? workflow.maxParallel : serial ? 1 : Math.max(1, workflow.maxParallel - pressure);
  const hotspots = enabled ? stats?.hotspots || [] : [];
  const active = hotspots.filter(item => item.active);
  let reason = "按任务依赖、下游链长和互斥路径取批。";
  if (!enabled) reason = "本轮只记录结果，取批不采用历史策略。";
  else if (serial) reason = "同功能多次发生代理降级，本批先串行。连续两批一次通过后逐级恢复。";
  else if (pressure) reason = "代理仍在恢复观察期，并行上限暂为 " + maxParallel + "。";
  if (active.length) {
    const target = active[0].path;
    const scope = active.length > 1 ? target + " 等 " + active.length + " 处" : target;
    reason += scope + (active[0].paths.length > 1 ? " 曾共同失败，拆开验证。" : " 多次出现问题，单独验证。");
  }
  return { enabled, feature, serial, maxParallel, reason, hotspots };
}

export function policyForProfile(state, profile, feature, tasks = []) {
  const limits = limitsFor(state, profile, feature);
  const stats = Object.hasOwn(profile.features, feature) ? profile.features[feature] : null;
  const paths = pathsOf(tasks);
  const lessons = profile.lessons.filter(item => item.feature === feature && (!tasks.length ||
    item.verified && item.paths?.some(path => paths.some(target => overlaps(target, path)))));
  return {
    ...limits,
    evidence: stats ? { fallbacks: stats.fallbacks, pressure: stats.pressure, batchPasses: stats.batchPasses } : null,
    suggestedChecks: stats && limits.enabled ? rankChecks(stats, tasks) : [],
    lessons: limits.enabled ? lessons.slice(-5).reverse() : [],
  };
}

export function learningSummary(state, profile = deriveExperience(state)) {
  return {
    enabled: state.experienceEnabled !== false, agents: !!state.agents,
    policies: Object.keys(profile.features).map(id => ({
      ...policyForProfile(state, profile, id),
      throughput: compareThroughput(profile.features[id].timings, !!state.experiment),
    })),
  };
}

export function experienceFor(state, feature, tasks = []) {
  return policyForProfile(state, deriveExperience(state), feature, tasks);
}

export function renderExperience(state) {
  const profile = deriveExperience(state);
  const lines = ["# 工作流经验", "", "只影响后续取批。检查建议需要对照本批验收范围核对，不能代替实际验证。", ""];
  for (const policy of learningSummary(state, profile).policies) {
    const stats = profile.features[policy.feature];
    lines.push("## " + policy.feature, policy.reason,
      "- 并行上限 " + policy.maxParallel + "，代理降级 " + stats.fallbacks + " 次，批测通过 " + stats.batchPasses + " 次，批测失败 " + stats.batchFailures + " 次");
    const { trial } = policy.throughput;
    lines.push("- 实际对照 " + trial.paired + " 对，覆盖 " + trial.runs + " 轮，重叠 " + trial.overlap + " 批。"
      + trial.reason + trial.recommendation);
    for (const risk of policy.hotspots.filter(item => item.active)) {
      lines.push("- 隔离 " + risk.path + "，来源 " + risk.sources.map(s => s.run + " / #" + s.event).join("、"));
    }
    lines.push("- 建议检查入口 " + JSON.stringify(policy.suggestedChecks.map(item => item.command)), "");
  }
  for (const lesson of profile.lessons) {
    lines.push("## 修复经验 · " + lesson.feature, lesson.note, "- 任务 " + lesson.tasks.join("、"),
      "- 来源 " + lesson.source.run + " / 事件 " + lesson.source.event + " / " + lesson.source.at,
      lesson.verified ? "- 后续验证通过，事件 " + lesson.verified.event : "- 没有对应的验证通过记录", "");
  }
  return {
    "experience.json": JSON.stringify(profile, null, 2) + "\n",
    "lessons.md": lines.join("\n") + "\n",
  };
}
