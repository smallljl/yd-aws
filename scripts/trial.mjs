import { createHash } from "node:crypto";
import { normalizePath } from "./planner.mjs";

const keyOf = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const minimumPairs = 5;
const minimumRuns = 2;

export function trialStratum(feature, tasks) {
  const size = tasks.map(task => [task.ac.length, task.paths.length]).sort();
  return keyOf([feature, size]);
}

// 同一个可并行任务组可以整批顺序执行。保持任务数、验收范围和批测边界不变。
// 按同功能的任务规模分层，轮内每两批组成一对。随机运行号决定每对的先后顺序。
export function assignTrial(plan, state) {
  if (!state.experiment || !state.agents || !state.run || plan.mode !== "parallel") return;
  const stratum = trialStratum(plan.feature, plan.tasks);
  const prior = [...state.commits.flatMap(commit => commit.batches), ...state.pending]
    .filter(batch => batch.trial?.stratum === stratum).length;
  const pair = keyOf([state.run, stratum, Math.floor(prior / 2)]);
  const mode = parseInt(pair[0], 16) % 2 === prior % 2 ? "serial" : "parallel";
  plan.trial = { mode, pair, stratum };
  plan.mode = mode;
  plan.reason = "对照任务共 " + plan.tasks.length + " 项，本批" +
    (mode === "parallel" ? "并行执行。" : "逐项顺序执行，统一批测。");
}

function matchesTask(worker, task) {
  if (!task || worker.exit !== 0 || worker.timedOut || worker.signal ||
      !Array.isArray(worker.files) || !worker.files.length || !Array.isArray(task.paths)) return false;
  const scopes = task.paths.map(path => path.replaceAll("\\", "/"));
  return worker.files.every(file => normalizePath(file) && !file.includes("\\") &&
    scopes.some(scope => file === scope || file.startsWith(scope + "/")));
}

// 只认真实启动且成功结束、完整覆盖任务、基线及合入快照均相符的执行。
// 有降级时仍按原派发组统计，另列出实际重叠数。
export function trialObservation(batch, interval) {
  if (!batch.trial) return null;
  const { trial, execution } = batch;
  const result = { pair: trial.pair, mode: trial.mode, confirmed: false, overlap: false };
  const workers = execution?.workers;
  if (!execution?.baseline || execution.error || execution.baseline !== trial.tree || !execution.commandDigest ||
      !execution.expectedTree || execution.expectedTree !== interval.integrated ||
      execution.expectedTree !== interval.firstTested ||
      !Array.isArray(batch.qa?.command) || !batch.qa.command.length ||
      !Array.isArray(workers) || workers.length !== batch.tasks.length ||
      workers.length < 2 || !interval.bound || !interval.verified) return result;
  if (!Number.isFinite(interval.completed) || interval.completed > interval.last) return result;
  const remaining = new Map(batch.tasks.map(task => [task.id, task]));
  for (const worker of workers) {
    if (!worker || !matchesTask(worker, remaining.get(worker.task)) ||
        !Number.isSafeInteger(worker.pid) || worker.pid <= 0 ||
        !Number.isFinite(worker.startMs) || !Number.isFinite(worker.endMs) ||
        worker.startMs < interval.start || worker.endMs > interval.completed || worker.endMs <= worker.startMs) return result;
    remaining.delete(worker.task);
  }
  // 用真实重叠区间的起点衡量观察跨度，避免长暂停和延迟交付虚增长期样本。
  let overlapAt = Infinity;
  for (const [i, a] of workers.entries()) {
    if (interval.pauses?.some(([start, end]) => a.startMs < end && start < a.endMs)) return result;
    for (const b of workers.slice(i + 1)) {
      if (a.startMs >= b.endMs || b.startMs >= a.endMs) continue;
      // PID 可以在进程退出后复用，但不能同时代表两项运行中的任务。
      if (a.pid === b.pid) return result;
      overlapAt = Math.min(overlapAt, Math.max(a.startMs, b.startMs));
    }
  }
  const overlap = Number.isFinite(overlapAt);
  if (overlap !== (batch.mode === "parallel")) return result;
  if (interval.fallback) {
    if (trial.mode !== "parallel" || batch.mode !== "serial") return result;
  } else if (trial.mode !== batch.mode) return result;
  result.confirmed = true;
  result.overlap = overlap;
  if (overlap) result.overlapAt = overlapAt;
  result.match = keyOf([trial.stratum, execution.commandDigest, batch.qa.command]);
  return result;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

export function compareTrial(samples, enrolled = false) {
  const grouped = new Map();
  const records = samples.filter(row => row.trial);
  // 隔离演练可以核对计算方法，但不可与正常开发混在同一个结果里。
  const simulated = records.length > 0 && records.every(row => row.trial.simulated);
  const eligible = records.filter(row => Boolean(row.trial.simulated) === simulated);
  const serial = eligible.filter(row => row.trial.mode === "serial");
  const parallel = eligible.filter(row => row.trial.mode === "parallel");
  const batchCounts = new Map();
  const batchKey = row => JSON.stringify([row.run, row.batch]);
  for (const row of eligible) {
    const key = JSON.stringify([row.run, row.trial.pair]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
    batchCounts.set(batchKey(row), (batchCounts.get(batchKey(row)) ?? 0) + 1);
  }
  // 每个已提交批次只能使用一次。损坏的标记不能靠更换配对编号重复计入。
  const confirmed = new Set(eligible.filter(row =>
    row.trial.confirmed === true && row.run && row.trial.pair && row.trial.match &&
    Number.isSafeInteger(row.batch) && row.batch > 0 && batchCounts.get(batchKey(row)) === 1 &&
    row.mode === row.trial.mode && ["serial", "parallel"].includes(row.mode) &&
    (!row.fallback || row.mode === "parallel") && row.trial.overlap === (row.mode === "parallel" && !row.fallback) &&
    Number.isInteger(row.tasks) && row.tasks >= 2 && Number.isFinite(row.elapsedMs) && row.elapsedMs > 0 &&
    Number.isFinite(row.startedAt) && Number.isFinite(row.endedAt) && row.endedAt - row.startedAt >= row.elapsedMs));
  const pairs = [];
  for (const rows of grouped.values()) {
    if (rows.length !== 2 || !rows.every(row => confirmed.has(row))) continue;
    const a = rows.find(row => row.trial.mode === "serial");
    const b = rows.find(row => row.trial.mode === "parallel");
    if (!a || !b || a.trial.match !== b.trial.match || a.tasks !== b.tasks) continue;
    pairs.push({
      run: a.run, serialBatch: a.batch, parallelBatch: b.batch,
      serialMs: a.elapsedMs / a.tasks, parallelMs: b.elapsedMs / b.tasks,
      serialRework: a.rework, parallelRework: b.rework, overlap: b.trial.overlap, fallback: b.fallback,
      first: Math.min(a.startedAt, b.startedAt), last: Math.max(a.endedAt, b.endedAt),
    });
  }
  const paired = pairs.length;
  const runs = new Set(pairs.map(pair => pair.run)).size;
  const days = paired ? Math.floor((Math.max(...pairs.map(p => p.last)) - Math.min(...pairs.map(p => p.first))) / 86400000) : 0;
  const overlapped = pairs.filter(pair => pair.overlap);
  const actualPairs = overlapped.length;
  const actualRuns = new Set(overlapped.map(pair => pair.run)).size;
  const unconfirmed = eligible.length - confirmed.size;
  const comparable = actualRuns >= minimumRuns && actualPairs >= minimumPairs;
  const serialMs = comparable ? median(pairs.map(pair => pair.serialMs)) : null;
  const parallelMs = comparable ? median(pairs.map(pair => pair.parallelMs)) : null;
  const reductionPct = comparable ? Math.round(1000 * (1 - parallelMs / serialMs)) / 10 : null;
  const serialRework = pairs.filter(pair => pair.serialRework).length;
  const parallelRework = pairs.filter(pair => pair.parallelRework).length;
  const wins = pairs.filter(pair => pair.parallelMs < pair.serialMs).length;
  const reason = !comparable
    ? "需至少 5 对有进程重叠证据的样本并覆盖 2 轮。目前有效重叠 " + actualPairs + " 对，覆盖 " + actualRuns + " 轮。"
    : "并行组在 " + paired + " 对中有 " + wins + " 对更快。降级成本计入原组。";
  let recommendation = "";
  if (unconfirmed) recommendation = "存在未证实的派发，请核对执行日志，避免只比较成功批次。";
  else if (comparable && parallelRework > serialRework) recommendation = "并行组返工更多，建议先核对接口与写入范围。";
  else if (comparable && (reductionPct <= 0 || wins <= paired / 2)) recommendation = "尚无一致提速，建议保留串行对照。";
  else if (comparable) recommendation = "本组观察到提速，仍需结合样本跨度与项目复杂度判断。";
  return {
    enrolled, simulated, serial: serial.length, parallel: parallel.length, paired, target: minimumPairs, runs,
    runTarget: minimumRuns, days, comparable, serialMs, parallelMs, reductionPct, serialRework, parallelRework,
    overlap: parallel.filter(row => confirmed.has(row) && row.trial.overlap).length,
    fallback: parallel.filter(row => row.fallback).length,
    unconfirmed, excluded: samples.length - 2 * paired, actualPairs, actualRuns, wins, pairs, reason, recommendation,
  };
}
