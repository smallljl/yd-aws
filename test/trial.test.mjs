import assert from "node:assert/strict";
import test from "node:test";
import { codexWorker } from "../scripts/codex-worker.mjs";
import { deriveExperience } from "../scripts/experience.mjs";
import { assignTrial, compareTrial } from "../scripts/trial.mjs";
import { compareThroughput, recordThroughput } from "../scripts/throughput.mjs";

function group() {
  return {
    mode: "parallel", feature: "orders",
    tasks: ["a", "b"].map(id => ({ id, kind: "code", paths: [id + ".js"], ac: ["AC-" + id] })),
  };
}

test("只有明确开启对照的可并行批次才分组，预览稳定，跨提交的同规模两批顺序互补", () => {
  const state = { run: "run1", agents: true, experiment: true, commits: [], pending: [] };
  for (const options of [{ agents: false }, { experiment: false }, { run: undefined }]) {
    const plan = group();
    assignTrial(plan, { ...state, ...options });
    assert.equal(plan.trial, undefined);
  }
  const serial = { ...group(), mode: "serial" };
  assignTrial(serial, state);
  assert.equal(serial.trial, undefined);

  const first = group();
  assignTrial(first, state);
  const preview = group();
  assignTrial(preview, state);
  assert.deepEqual(first, preview);
  state.commits.push({ batches: [first] });
  const different = group();
  different.tasks[0].ac.push("AC-C");
  assignTrial(different, state);
  assert.notEqual(first.trial.pair, different.trial.pair);
  state.pending.push(different);
  const second = group();
  assignTrial(second, state);
  assert.equal(second.trial.pair, first.trial.pair);
  assert.notEqual(first.mode, second.mode);
  state.pending.push(second);
  const third = group();
  assignTrial(third, state);
  assert.notEqual(third.trial.pair, first.trial.pair);
});

function batchScenario(mode = "parallel", fallback = false) {
  const actual = fallback ? "serial" : mode;
  const plan = group();
  const batch = {
    ...plan, batch: mode === "serial" ? 1 : 2, mode: actual,
    trial: { pair: "pair", mode, stratum: "orders-2", tree: "before" },
    execution: {
      baseline: "before", expectedTree: "after", commandDigest: "worker",
      workers: plan.tasks.map(({ id }, i) => ({
        task: id, pid: i + 1, files: [id + ".js"], exit: 0,
        startMs: actual === "parallel" ? 100 : 100 + i * 200, endMs: 300 + i * 200,
      })),
    },
    qa: { command: ["node", "test.js"], exit: 0, log: "qa.log", tree: "after" },
  };
  const context = { feature: batch.feature, batch: batch.batch };
  const history = [];
  const add = (time, event, extra = {}) => history.push({ event, at: new Date(time).toISOString(), context, ...extra });
  add(0, "plan", { to: "03-implement", dispatch: { ...context, mode, tasks: ["a", "b"] } });
  if (fallback) add(10, "fallback");
  add(600, "workers");
  add(700, "implemented", { integratedTree: "after" });
  add(800, "block", { status: "blocked" });
  add(1000, "resume");
  add(1100, "verified", { from: "06-batch-qa", evidence: { ...batch.qa } });
  add(1200, "consolidated");
  const read = () => {
    const profile = { features: { orders: {} } };
    recordThroughput(profile, { run: "r1", commits: [{ batches: [batch] }], history });
    return profile.features.orders.timings[0];
  };
  return { batch, history, read };
}

test("派发、成员、合入和首次验证必须对应同一批次，扣除明确暂停，漏证据的批次保留原始记录", () => {
  const row = batchScenario().read();
  assert.equal(row.trial.confirmed, true);
  assert.equal(row.elapsedMs, 1000);
  for (const mutate of [
    ({ history }) => { history[0].dispatch.tasks = ["a", "c"]; },
    ({ history }) => { history[1].event = "manual"; },
    ({ history }) => { history[2].integratedTree = "manual"; },
    ({ history }) => { history[5].evidence.log = "substitution.log"; },
    ({ batch, history }) => { batch.qa.tree = history[5].evidence.tree = "foreign"; },
    ({ batch }) => { batch.execution.baseline = "other"; },
    ({ batch }) => { batch.execution.workers[0].task = "b"; },
    ({ batch }) => { batch.execution.workers[0].exit = 7; },
    ({ batch }) => { batch.execution.workers[0].timedOut = true; },
    ({ batch }) => { batch.execution.workers[0].files = ["b.js"]; },
    ({ batch }) => { batch.execution.workers[0].files = ["a.js/../b.js"]; },
    ({ batch }) => { batch.execution.workers[0].endMs = 701; },
    ({ batch }) => { batch.execution.workers[0].pid = 2; },
    ({ batch }) => { batch.execution.workers[1].startMs = 300; },
    ({ batch }) => { delete batch.execution; },
  ]) {
    const scenario = batchScenario();
    mutate(scenario);
    assert.equal(scenario.read().trial.confirmed, false, mutate.toString());
  }
});

test("首测命中成员结果后修复重测仍统计返工，降级保留原派发组，不冒充并发", () => {
  const { history, batch, read } = batchScenario("parallel", true);
  const finalTest = history.at(-2);
  history.splice(-2, 0, {
    ...finalTest, event: "fail", at: new Date(1050).toISOString(),
    evidence: { ...batch.qa, exit: 1 },
  });
  finalTest.evidence.tree = batch.qa.tree = "fixed";
  const row = read();
  assert.equal(row.mode, "parallel");
  assert.ok(row.trial.confirmed && row.rework && row.fallback);
  assert.equal(row.trial.overlap, false);
  const trial = compareTrial([batchScenario("serial").read(), row]);
  assert.equal(trial.paired, 1);
  assert.equal(trial.actualPairs, 0);
  assert.equal(trial.parallelRework, 1);
  assert.equal(trial.reductionPct, null);
});

test("启动验证失败后继续执行应计返工，中途换批测命令不能确认对照", () => {
  const { history, batch, read } = batchScenario();
  const blocked = history[3];
  blocked.from = "06-batch-qa";
  blocked.evidence = { ...batch.qa, exit: null, log: "launch-error.log" };
  const row = read();
  assert.equal(row.rework, true);
  assert.equal(row.trial.confirmed, true);
  blocked.evidence.command = ["other"];
  assert.equal(read().trial.confirmed, false);
});

test("已提交的对照即使时序损坏也保留未确认记录，不参与计时或计分", () => {
  for (const mutate of [
    history => { history[1].at = new Date(-1).toISOString(); },
    history => { history[2].context = { feature: "elsewhere", batch: 2 }; },
    history => { history.splice(4, 1); },
    history => { history.pop(); },
  ]) {
    const { history, read } = batchScenario();
    mutate(history);
    const row = read();
    assert.equal(row.trial.confirmed, false);
    const stats = compareThroughput([row]);
    assert.equal(stats.parallel.batches, 0);
    assert.equal(stats.parallel.medianMs, null);
    assert.equal(stats.trial.unconfirmed, 1);
  }
});

test("被扣除的暂停内不能有实际执行，同一 PID 不能在同一时刻运行两个任务", () => {
  const paused = batchScenario();
  const pause = paused.history.splice(3, 2);
  pause[0].at = new Date(150).toISOString();
  pause[1].at = new Date(250).toISOString();
  paused.history.splice(1, 0, ...pause);
  assert.equal(paused.read().trial.confirmed, false);
  const serial = batchScenario("serial");
  const [a, b] = serial.batch.execution.workers;
  b.pid = a.pid;
  assert.equal(serial.read().trial.confirmed, true, "进程退出后允许复用 PID");
  b.startMs = a.endMs - 1;
  assert.equal(serial.read().trial.confirmed, false);
});

test("不同执行器、验证命令、功能规模、轮次、重复样本均不构成对照", () => {
  const a = batchScenario("serial").read();
  const b = batchScenario().read();
  assert.equal(compareTrial([a, b]).paired, 1);
  for (const mutate of [
    ({ batch }) => { batch.execution.commandDigest = "different"; },
    ({ batch, history }) => { batch.qa.command = history[5].evidence.command = ["other"]; },
    ({ batch }) => { batch.trial.stratum = "different"; },
  ]) {
    const scenario = batchScenario();
    mutate(scenario);
    assert.equal(compareTrial([a, scenario.read()]).paired, 0);
  }
  assert.equal(compareTrial([a, { ...b, run: "other" }]).paired, 0);
  assert.equal(compareTrial([a, b, a]).paired, 0);
});

test("内置成员使用独立命令参数和受限工作区，敏感任务在启动前整批拦截", () => {
  const batch = { ...group(), trial: { mode: "parallel" } };
  const resolve = () => ({ file: "codex", prefix: [] });
  batch.tasks[0].title = "文字内容 --help";
  const worker = codexWorker(batch, resolve);
  assert.deepEqual(worker.command, ["codex", "-a", "never", "exec", "--sandbox", "workspace-write", "--ephemeral", "-"]);
  assert.match(worker.preamble, /task.paths/);
  batch.tasks[1].title = "secret=1234567890example";
  assert.throws(() => codexWorker(batch, resolve), /敏感/);
  batch.tasks[1].title = "配置";
  batch.tasks[1].paths = [".env"];
  assert.throws(() => codexWorker(batch, resolve), /凭据/);
});

test("进程失败后重试通过不抵消之前的降级", () => {
  const events = ["fallback", "workers-failed", "verified", "verified"].map((event, i) => ({
    context: { feature: "cart", batch: [1, 2, 2, 3][i], tasks: group().tasks },
    from: i < 2 ? "03-implement" : "06-batch-qa", event,
    ...(i < 2 ? {} : { evidence: { tree: "test", exit: 0 } }),
  }));
  const profile = deriveExperience({ run: "x", history: events });
  assert.equal(profile.features.cart.pressure, 1);
  assert.equal(profile.features.cart.recoveryPasses, 1);
});

function samples() {
  return Array.from({ length: 6 }, (_, i) => ["serial", "parallel"].map(mode => {
    const row = batchScenario(mode).read();
    row.run = i < 5 ? "first" : "second";
    row.batch += 2 * i;
    row.trial.pair = String(i);
    if (i === 5) {
      row.startedAt += 86400000;
      row.endedAt += 86400000;
    }
    if (mode === "parallel") row.elapsedMs = 750;
    return row;
  })).flat();
}

test("最少五对且真实重叠跨两轮，第二轮只有降级时拒绝发布比值", () => {
  const rows = samples();
  assert.equal(compareTrial(rows.slice(0, 10)).comparable, false);
  const result = compareTrial(rows);
  assert.equal(result.actualRuns, 2);
  assert.equal(result.days, 1);
  assert.equal(result.reductionPct, 25);
  assert.equal(result.wins, 6);
  rows.at(-1).trial.overlap = false;
  rows.at(-1).fallback = true;
  const partial = compareTrial(rows);
  assert.equal(partial.runs, 2);
  assert.equal(partial.actualRuns, 1);
  assert.equal(partial.actualPairs, 5);
  assert.equal(partial.reductionPct, null);
});

test("模拟组和正常开发分开统计，演练不能替业务补足样本", () => {
  const rows = samples();
  for (const row of rows) row.trial.simulated = true;
  assert.equal(compareTrial(rows).simulated, true);
  assert.equal(compareTrial(rows).paired, 6);
  const mixed = compareTrial([...rows, batchScenario("serial").read(), batchScenario().read()]);
  assert.equal(mixed.simulated, false);
  assert.equal(mixed.paired, 1);
  assert.equal(mixed.comparable, false);
  assert.equal(mixed.excluded, 12);
  const raw = compareThroughput([...rows, batchScenario().read()]);
  assert.equal(raw.parallel.batches, 1);
  assert.equal(raw.parallel.medianMs, 500);
  assert.equal(raw.serial.batches, 0);
});

test("保留变慢结果，返工和未确认提示优先于提速建议", () => {
  const rows = samples();
  for (const row of rows) if (row.mode === "parallel") row.elapsedMs = 1100;
  assert.equal(compareTrial(rows).reductionPct, -10);
  assert.match(compareTrial(rows).recommendation, /尚无一致提速/);
  rows[3].rework = true;
  assert.match(compareTrial(rows).recommendation, /返工更多/);
  rows[1].trial.confirmed = false;
  const result = compareTrial(rows);
  assert.equal(result.excluded, 2);
  assert.match(result.recommendation, /未证实/);
});
