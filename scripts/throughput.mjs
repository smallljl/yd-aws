import { compareTrial, trialObservation } from "./trial.mjs";

// 每段计时从派发到批测收口，减掉明确的暂停区间。旧版没有 dispatch，仍可计算原始耗时。
function batchIntervals(history) {
  const intervals = new Map();
  let current;
  for (const event of history) {
    const time = Date.parse(event.at);
    if (event.event === "plan") {
      current = event.to === "03-implement" && Number.isFinite(time)
        ? { start: time, last: time, paused: 0, pauses: [], fallback: false, rework: false, dispatch: event.dispatch } : null;
      continue;
    }
    if (!current) continue;
    if (!Number.isFinite(time) || time < current.last) {
      current = null;
      continue;
    }
    current.last = time;
    if (event.status === "blocked") current.pauseAt ??= time;
    if (event.event === "resume" && current.pauseAt !== undefined) {
      current.paused += time - current.pauseAt;
      if (time > current.pauseAt) current.pauses.push([current.pauseAt, time]);
      delete current.pauseAt;
    }
    const dispatched = current.dispatch;
    const matching = dispatched && event.context?.batch === dispatched.batch &&
      event.context?.feature === dispatched.feature;
    if (dispatched && event.context && !matching) {
      current = null;
      continue;
    }
    if (matching && event.event === "workers") current.completed = time;
    if (matching && current.completed && event.event === "implemented") current.integrated = event.integratedTree;
    // 首次批测必须使用进程合入的树。失败后可以正常修复和重测，全部时间仍计入成本。
    if (matching && event.from === "06-batch-qa" && event.evidence) {
      // 只核对最后一次验证会漏掉失败后切换检查命令的情况。
      const command = JSON.stringify(event.evidence.command);
      if (!current.integrated || !event.evidence.tree || !command ||
          (current.command && current.command !== command)) current.inconsistent = true;
      current.command = command;
      current.firstTested ??= event.evidence.tree;
      if (event.event === "block") current.rework = true;
    }
    if (matching && event.event === "verified" && event.from === "06-batch-qa") current.qa = event.evidence;
    if (event.event === "fallback") current.fallback = true;
    if (event.event === "workers-failed") current.rework = true;
    if (event.event === "fail" || event.event === "retest") current.rework = true;
    if (event.event !== "consolidated") continue;

    const elapsed = time - current.start - current.paused;
    if (elapsed > 0 && current.pauseAt === undefined && event.context) {
      intervals.set(event.context.batch, { ...current, elapsed, feature: event.context.feature });
    }
    current = null;
  }
  return intervals;
}

// 按已提交批次逐一核对，不能因时序损坏而静默丢掉一次已派发的对照。
export function recordThroughput(profile, state) {
  if (!state.run || !state.commits?.length) return;
  const intervals = batchIntervals(state.history || []);
  const simulated = state.delivery?.review?.simulated || state.commits.some(commit => commit.review?.simulated);
  for (const batch of state.commits.flatMap(commit => commit.batches)) {
    if (!Object.hasOwn(profile.features, batch.feature) || !batch.tasks.length ||
        !batch.tasks.every(task => task.kind === "code") || !["serial", "parallel"].includes(batch.mode)) continue;
    const stats = profile.features[batch.feature];
    const interval = intervals.get(batch.batch);
    const measured = interval?.feature === batch.feature && batch.qa?.tree && batch.qa.exit === 0;
    if (!measured && !batch.trial) continue;
    const current = measured ? interval : {};
    const { dispatch, qa } = current;
    const mode = batch.trial?.mode ?? (current.fallback ? "parallel" : batch.mode);
    const bound = dispatch?.mode === mode &&
      JSON.stringify(dispatch.tasks) === JSON.stringify(batch.tasks.map(task => task.id));
    const verified = !current.inconsistent && Boolean(qa?.log) && qa.exit === 0 &&
      qa.tree === batch.qa.tree && qa.log === batch.qa.log &&
      current.command === JSON.stringify(batch.qa.command);
    const trial = trialObservation(batch, { ...current, bound, verified });
    if (trial && simulated) trial.simulated = true;
    stats.timings ??= [];
    if (stats.timings.some(item => item.run === state.run && item.batch === batch.batch)) continue;
    stats.timings.push({
      run: state.run, batch: batch.batch, mode, tasks: batch.tasks.length,
      elapsedMs: current.elapsed ?? null, fallback: !!current.fallback, rework: !!current.rework,
      ...(trial ? { trial, startedAt: current.start ?? null, endedAt: current.last ?? null } : {}),
      ...(simulated && !trial ? { simulated: true } : {}),
    });
    stats.timings = stats.timings.slice(-100);
  }
}

export function compareThroughput(samples = [], enrolled = false) {
  const real = samples.filter(row => !row.trial?.simulated && !row.simulated);
  const measured = (real.length ? real : samples).filter(row =>
    Number.isFinite(row.elapsedMs) && row.elapsedMs > 0 && Number.isSafeInteger(row.tasks) && row.tasks > 0);
  function group(mode) {
    const rows = measured.filter(item => item.mode === mode);
    const values = rows.map(item => item.elapsedMs / item.tasks).sort((a, b) => a - b);
    const n = rows.length;
    return {
      batches: n, runs: new Set(rows.map(item => item.run)).size,
      tasks: rows.reduce((count, item) => count + item.tasks, 0),
      medianMs: n ? (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2 : null,
      rework: rows.filter(item => item.rework).length,
      fallbacks: rows.filter(item => item.fallback).length,
    };
  }
  const serial = group("serial");
  const parallel = group("parallel");
  // 旧版只有派发记录。继续展示原始分组耗时，但不能将它们当作实际并行证据。
  const trial = compareTrial(samples, enrolled);
  return { serial, parallel, comparable: trial.comparable, reductionPct: trial.reductionPct, trial };
}
