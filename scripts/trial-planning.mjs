import { workflow } from "../workflow.config.mjs";
import { deriveExperience, limitsFor } from "./experience.mjs";
import { normalizePath, planBatch } from "./planner.mjs";
import { assignTrial, trialStratum } from "./trial.mjs";

// 只在开启对照且本功能剩下四个就绪任务时考虑 2 + 2。
// 保留已有三项组的配对机会，第二批仍须经过依赖、路径和经验校验。
export function balanceTrialTail(plan, features, options, state) {
  if (!state.experiment || !state.agents || plan.mode !== "parallel" || plan.tasks.length !== 3) return;
  const feature = features.find(item => item.id === plan.feature);
  const remaining = feature.tasks.filter(task => !task.done);
  if (remaining.length !== 4 || remaining.some(task => !task.ac.length)) return;
  const ids = new Set(remaining.map(task => task.id));
  if (remaining.some(task => task.dependsOn.some(id => ids.has(id)))) return;
  const triple = trialStratum(feature.id, plan.tasks);
  const recorded = [...state.commits.flatMap(commit => commit.batches), ...state.pending];
  if (recorded.filter(batch => batch.trial?.stratum === triple).length % 2) return;

  const first = plan.tasks.slice(0, 2);
  const rest = remaining.filter(task => !first.includes(task));
  if (trialStratum(feature.id, first) !== trialStratum(feature.id, rest)) return;
  const after = {
    id: feature.id,
    tasks: feature.tasks.map(task => first.includes(task) ? { ...task, done: true } : task),
  };
  if (planBatch([after], options).mode !== "parallel") return;
  plan.tasks = first;
  plan.balanced = true;
}

// 从剩余任务开始预演一轮，历史策略保持不变。模拟结果只保留任务编号，
// 不写回任务、事件、派发号或经验。限定预演长度，避免大型规格阻塞体检。
export function forecastTrials(features, state = {}, limit = 200) {
  const profile = deriveExperience(state);
  const options = {
    agents: true, maxParallel: workflow.maxParallel,
    policyFor: id => limitsFor(state, profile, id),
  };
  const simulated = { run: "preview", agents: true, experiment: true, commits: [], pending: [] };
  const copy = structuredClone(features);
  const groups = new Map();
  const pairs = new Map();
  const result = {
    scope: "仅模拟剩余任务从新一轮开始的安排。假设每批通过、经验策略不变。候选配对不计入实测和评分。",
    pending: 0, eligible: 0, batches: 0, features: [], truncated: false,
  };
  for (const feature of copy) {
    const tasks = feature.tasks.filter(task => !task.done);
    if (!tasks.length) continue;
    const eligible = tasks.filter(task => task.kind === "code" && task.paths.length && task.ac.length &&
      task.paths.every(normalizePath));
    result.pending += tasks.length;
    result.eligible += eligible.length;
    const group = {
      feature: feature.id, pending: tasks.length, eligible: eligible.length,
      missingAC: tasks.filter(task => !task.ac.length).map(task => task.id),
      missingPaths: tasks.filter(task => task.kind === "code" && !task.paths.length).map(task => task.id),
      invalidPaths: tasks.filter(task => task.kind === "code" && !task.paths.every(normalizePath)).map(task => task.id),
      unspecified: tasks.filter(task => task.kind === "other").map(task => task.id),
      pairs: [], unmatched: [], serial: [],
    };
    result.features.push(group);
    groups.set(feature.id, group);
  }
  while (result.batches < limit) {
    const plan = planBatch(copy, options);
    if (plan.status !== "ready") {
      if (plan.status !== "done") result.reason = plan.reason;
      break;
    }
    const group = groups.get(plan.feature);
    if (plan.tasks.some(task => !task.ac.length)) {
      result.reason = plan.feature + " 缺少验收编号，预演在本批前停止。";
      break;
    }
    balanceTrialTail(plan, copy, options, simulated);
    assignTrial(plan, simulated);
    const batch = { batch: ++result.batches, tasks: plan.tasks.map(task => task.id) };
    if (plan.trial) {
      const key = plan.trial.pair;
      if (pairs.has(key)) {
        group.pairs.push([pairs.get(key).batch, batch]);
        pairs.delete(key);
      } else {
        pairs.set(key, { group, batch });
      }
      simulated.pending.push({ trial: plan.trial });
    } else {
      group.serial.push({ ...batch, reason: plan.reason });
    }
    for (const task of plan.tasks) task.done = true;
    options.preferFeature = plan.feature;
  }
  for (const { group, batch } of pairs.values()) group.unmatched.push(batch);
  result.truncated = result.batches === limit && copy.some(feature => feature.tasks.some(task => !task.done));
  return result;
}
