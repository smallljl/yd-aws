import { compareTrial } from "./trial.mjs";

// “长期”原来没有约定天数。两周是本地工程自评的观察窗口，不是开发或交付门禁。
export const observationDays = 14;
const day = 86_400_000;

// 输入只来自已交付并复核过的轮次。按功能单独判断，不跨项目、功能凑样本。
export function benefitFor(feature, samples, { invalid = 0, simulated = 0 } = {}) {
  const rows = samples.filter(row => row.trial && !row.trial.simulated);
  const trial = compareTrial(rows);
  // 轮次靠有效配对入选，起点取该轮首次已确认的并行执行。较早的单批即使
  // 还没有同规模的搭档，也不能跳过它而把多日暂停当成新的跨轮跨度。
  const qualifyingRuns = new Set(trial.pairs.filter(pair => pair.overlap).map(pair => pair.run));
  const firstOverlap = new Map();
  const invalidRuns = new Set();
  for (const sample of rows) {
    if (!qualifyingRuns.has(sample.run) || !sample.trial.confirmed || !sample.trial.overlap) continue;
    const at = sample.trial.overlapAt;
    if (!Number.isFinite(at) || at < sample.startedAt || at >= sample.endedAt) {
      invalidRuns.add(sample.run);
      continue;
    }
    firstOverlap.set(sample.run, Math.min(at, firstOverlap.get(sample.run) ?? Infinity));
  }
  invalid += invalidRuns.size;
  const starts = [...firstOverlap.values()];
  const days = starts.length < 2 ? 0 : Math.floor((Math.max(...starts) - Math.min(...starts)) / day);
  const reasons = [];
  const onlyDemo = !rows.length && simulated > 0 && !invalid;
  if (onlyDemo) reasons.push("本轮含模拟审查，对照记录不计入真实开发收益。");
  if (invalid) reasons.push(invalid + " 轮证据不完整或与原记录不一致，请核对归档、补丁及审查来源。");
  if (trial.unconfirmed) reasons.push(trial.unconfirmed + " 批执行未确认，暂不推断收益。");
  if (!trial.comparable && !onlyDemo) {
    const gaps = [];
    if (trial.actualPairs < trial.target) gaps.push((trial.target - trial.actualPairs) + " 对有效对照");
    if (trial.actualRuns < trial.runTarget) gaps.push((trial.runTarget - trial.actualRuns) + " 轮实际并行交付");
    reasons.push("同一功能还差 " + gaps.join("、") + "。");
  }
  if (days < observationDays && trial.actualRuns >= trial.runTarget) {
    reasons.push("已交付轮次的首次并行时间还需拉开 " + (observationDays - days) + " 天，等待本身不增加进度。");
  }
  if (trial.comparable) {
    if (trial.reductionPct <= 0 || trial.wins * 2 <= trial.paired) reasons.push("每项中位数和多数配对尚未同时体现提速。");
    if (trial.parallelRework > trial.serialRework) reasons.push("并行组返工更多，需先核对返工原因。");
  }
  const status = onlyDemo ? "simulated" : invalid || trial.unconfirmed ? "review" :
    reasons.length ? "pending" : "passed";
  return {
    feature, status, points: status === "passed" ? 4 : 0, maxPoints: 4,
    actualPairs: trial.actualPairs, actualRuns: trial.actualRuns, days,
    target: trial.target, runTarget: trial.runTarget, dayTarget: observationDays,
    paired: trial.paired, wins: trial.wins, reductionPct: trial.reductionPct,
    serialRework: trial.serialRework, parallelRework: trial.parallelRework,
    fallback: trial.fallback, unconfirmed: trial.unconfirmed, simulated, invalid, reasons,
  };
}

export function summarizeBenefits(features) {
  // 按同一功能完成整项验证。其他功能若有足够样本且出现反向结果，不能只选最快的一组。
  const conflict = features.some(item => item.status === "review" ||
    (item.reductionPct !== null && (item.reductionPct <= 0 || item.wins * 2 <= item.paired ||
      item.parallelRework > item.serialRework)));
  const passed = !conflict && features.some(item => item.status === "passed");
  return {
    criterion: "长期并行收益", points: passed ? 4 : 0, maxPoints: 4, features,
    conclusion: passed ? "已通过本地长期并行收益核验。" :
      conflict ? "有待复核的证据或相反结果，本项暂不计分。" : "长期真实开发证据尚不足，本项暂不计分。",
  };
}

export function renderBenefit(assessment) {
  const lines = ["## 长期并行收益 · 本地工程自评", "",
    "本项 " + assessment.points + " / 4 分。" + assessment.conclusion];
  for (const item of assessment.features) {
    lines.push("- " + item.feature + " · 有效重叠 " + item.actualPairs + " / " + item.target +
      " 对，交付 " + item.actualRuns + " / " + item.runTarget + " 轮，跨度 " + item.days +
      " / " + item.dayTarget + " 天。");
    if (item.reductionPct !== null) {
      const change = item.reductionPct === 0 ? "持平" :
        (item.reductionPct > 0 ? "减少 " : "增加 ") + Math.abs(item.reductionPct) + "%";
      lines.push("  - 并行更快 " + item.wins + " / " + item.paired + " 对，每项耗时中位数" +
        change + "。串行、并行分别返工 " + item.serialRework + "、" + item.parallelRework + " 批。");
    }
    for (const reason of item.reasons) lines.push("  - " + reason);
    for (const issue of item.issues ?? []) lines.push("  - 轮次 " + issue.run + " · " + issue.reason);
  }
  return lines.join("\n") + "\n";
}
