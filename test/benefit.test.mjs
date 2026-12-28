import assert from "node:assert/strict";
import test from "node:test";
import { benefitFor, observationDays, renderBenefit, summarizeBenefits } from "../scripts/benefit.mjs";

const day = 86_400_000;

// 时间仅供内存单元测试，不能写入项目的实际交付记录。
function samples(span = observationDays) {
  return Array.from({ length: 5 }, (_, i) => ["serial", "parallel"].map((mode, index) => {
    const start = (i < 3 ? 0 : span * day) + (i < 3 ? i : i - 3) * 10000 + index * 3000;
    const parallel = mode === "parallel";
    const elapsedMs = parallel ? 1500 : 2000;
    return {
      run: i < 3 ? "one" : "two", batch: i * 2 + index + 1, tasks: 2, mode, elapsedMs,
      startedAt: start, endedAt: start + elapsedMs, rework: false, fallback: false,
      trial: { mode, pair: String(i), confirmed: true, match: "same", overlap: parallel,
        ...(parallel ? { overlapAt: start + 200 } : {}) },
    };
  })).flat();
}

test("长周期达标时只给本项四分，不推断其他验收项", () => {
  const approved = benefitFor("cart", samples());
  assert.equal(approved.days, observationDays);
  assert.equal(approved.actualRuns, 2);
  assert.equal(approved.reductionPct, 25);
  assert.equal(approved.points, 4);
  assert.equal(approved.status, "passed");
  assert.deepEqual(approved.reasons, []);
  const summary = summarizeBenefits([approved]);
  assert.equal(summary.maxPoints, 4);
  assert.match(renderBenefit(summary), /本项 4 \/ 4 分/);
  assert.equal(summarizeBenefits([]).points, 0);
});

test("同日多轮、跨日暂停与延迟收口都不能补足真实并行时间跨度", () => {
  const sameDay = samples(0.5);
  sameDay.at(-1).endedAt += 90 * day;
  assert.equal(benefitFor("cart", sameDay).days, 0);
  assert.equal(benefitFor("cart", sameDay).points, 0);
  assert.equal(benefitFor("cart", samples(observationDays - 1)).points, 0);
  const intraRun = samples(1);
  for (const row of intraRun.slice(-2)) {
    row.startedAt += 30 * day;
    row.endedAt += 30 * day;
    if (row.trial.overlap) row.trial.overlapAt += 30 * day;
  }
  assert.equal(benefitFor("cart", intraRun).days, 1);
});

test("模拟数据、缺失的进程区间和未经确认的记录不参与自动加分", () => {
  const rows = samples();
  for (const row of rows) row.trial.simulated = true;
  const demo = benefitFor("sample", rows, { simulated: rows.length });
  assert.equal(demo.status, "simulated");
  assert.equal(demo.actualPairs, 0);
  assert.equal(demo.actualRuns, 0);
  assert.equal(demo.days, 0);
  assert.equal(demo.points, 0);
  const invalid = samples();
  delete invalid[1].trial.overlapAt;
  assert.equal(benefitFor("sample", invalid).status, "review");
  const missing = samples();
  missing.push({ ...missing[0], batch: 100, trial: { ...missing[0].trial, pair: "other", confirmed: false } });
  assert.equal(benefitFor("sample", missing).points, 0);
  assert.equal(benefitFor("sample", samples(), { invalid: 1 }).points, 0);
});

test("不同功能不能凑对，不能掩盖另一功能变慢或返工增加", () => {
  const rows = samples();
  const approved = benefitFor("a", rows);
  const rework = samples();
  rework[1].rework = true;
  const risk = benefitFor("b", rework);
  assert.equal(risk.points, 0);
  assert.equal(summarizeBenefits([approved, risk]).points, 0);
  const slower = samples();
  for (const row of slower) if (row.mode === "parallel") {
    row.elapsedMs = 2300;
    row.endedAt = row.startedAt + row.elapsedMs;
  }
  const regression = benefitFor("c", slower);
  assert.equal(regression.reductionPct, -15);
  assert.equal(summarizeBenefits([approved, regression]).points, 0);
  assert.equal(summarizeBenefits([
    benefitFor("b", rows.slice(0, 6)), benefitFor("c", rows.slice(6)),
  ]).points, 0);
});

test("首尾轮次包含真实重叠才计入跨度，降级仍按原组记成本", () => {
  const rows = samples();
  for (const row of rows.slice(6)) if (row.mode === "parallel") {
    row.fallback = true;
    row.trial.overlap = false;
  }
  const outcome = benefitFor("fallback", rows);
  assert.equal(outcome.actualPairs, 3);
  assert.equal(outcome.paired, 5);
  assert.equal(outcome.actualRuns, 1);
  assert.equal(outcome.days, 0);
  assert.equal(outcome.points, 0);
});

test("一轮内较早的真实并行即使尚未配成对也不能跳过，单独的无配对轮次不能增加跨度", () => {
  const rows = samples();
  const early = structuredClone(rows[7]);
  early.batch = 1;
  early.trial.pair = "unpaired";
  early.startedAt = rows[1].startedAt + day;
  early.endedAt = early.startedAt + early.elapsedMs;
  early.trial.overlapAt = early.startedAt + 200;
  const result = benefitFor("cart", [early, ...rows]);
  assert.equal(result.days, 1);
  assert.equal(result.points, 0);
  early.run = "unpaired";
  assert.equal(benefitFor("cart", [early, ...samples(1)]).days, 1);
});

test("重用同轮同批、降级与并行证据相互矛盾时不能加分", () => {
  const duplicate = samples();
  duplicate[1].batch = duplicate[3].batch;
  assert.equal(benefitFor("cart", duplicate).points, 0);
  const fallback = samples();
  fallback[1].fallback = true;
  assert.equal(benefitFor("cart", fallback).points, 0);
});
