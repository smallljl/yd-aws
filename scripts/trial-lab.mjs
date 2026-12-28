// 同日、隔离的命令行验收。两轮真实派发与本地 Git 交付。
// 审查仅用模拟缓存，不启动模型，实验结果不代表长期业务开发收益。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { atomicWrite, snapshot } from "./repository.mjs";
import { readProbe } from "./review-access.mjs";

const source = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const scratch = join(source, ".scratch");
mkdirSync(scratch, { recursive: true });
assert.equal(realpathSync(scratch), scratch, "实验目录不能是链接");
const root = mkdtempSync(join(scratch, "trial-"));
assert.equal(dirname(realpathSync(root)), scratch);
for (const key of Object.keys(process.env)) {
  if (/^GIT_/i.test(key)) delete process.env[key];
}
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : "/dev/null";

function run(file, args) {
  const result = spawnSync(file, args, { cwd: root, windowsHide: true, encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024, timeout: 120_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, (result.stderr + result.stdout).slice(0, 1600));
  return result.stdout.trim();
}

const git = (...args) => run("git", args);
const cli = (action, ...args) => JSON.parse(run(process.execPath,
  [join(source, "workflow.mjs"), action, "--project", root, ...args]));
const state = () => JSON.parse(readFileSync(join(root, ".workflow/state.json"), "utf8"));
const write = (path, content) => writeFileSync(join(root, path), content);
const file = n => "orders-" + String(n).padStart(2, "0") + ".mjs";
const id = n => "T-" + String(n).padStart(2, "0");
const checklist = "specs/features/orders/tasks.md";
const check = ["--", "node", "check.mjs"];
const batches = [];

// 每个成员独立生成一个区域的筛选及排序实现，并实际处理三组等量数据。
// 从子进程内记录工作区间，确保观测到的是计算重叠，而非仅有启动时间相交。
const worker = `import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const { task, feature, batch } = JSON.parse(readFileSync(0, "utf8"));
assert.equal(feature, "orders");
assert.ok(!existsSync(".workflow/state.json"), "成员不得在主工作区执行");
const region = Number(task.id.slice(2));
const target = "orders-" + task.id.slice(2) + ".mjs";
assert.deepEqual(task.paths, [target]);
function rank(rows) {
  return rows.filter(r => r.region === region && r.paid && r.cents > 0)
    .sort((a, b) => b.cents - a.cents || a.id - b.id);
}
const started = Date.now();
let cents = 0;
let count = 0;
for (let offset = 0; offset < 3; offset++) {
  const rows = Array.from({ length: 200000 }, (_, i) => ({
    id: i, region: i % 7 ? region : region + 1, paid: i % 5 !== 0,
    cents: (i * 1543 + offset * 137) % 100003 - 100,
  }));
  const paid = rank(rows);
  for (let i = 0; i < paid.length; i++) {
    if (i) assert.ok(paid[i - 1].cents >= paid[i].cents);
    cents += paid[i].cents;
  }
  count += paid.length;
}
const sample = { batch, started, ended: Date.now(), pid: process.pid, count, cents };
writeFileSync(target, [
  "export const region = " + region + ";",
  "export " + rank.toString(),
  "export const sample = " + JSON.stringify(sample) + ";", "",
].join("\\n"));
console.log(JSON.stringify({ task: task.id, ...sample }));
`;

// 逐项核对本批和历史产物，使用不同算法复算聚合结果。
const checks = `import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
const state = JSON.parse(readFileSync(".workflow/state.json", "utf8"));
const files = readdirSync(".").filter(file => /^orders-\\d{2}\\.mjs$/.test(file));
const expected = state.initialDone.length + 2 * state.batch;
assert.equal(files.length, expected);
let count = 0;
let cents = 0;
for (let k = 0; k < 3; k++) {
  for (let i = 1; i < 200000; i++) {
    if (!(i % 5) || !(i % 7)) continue;
    const value = (i * 1543 + k * 137) % 100003 - 100;
    if (value <= 0) continue;
    count++;
    cents += value;
  }
}
for (const file of files) {
  const { region, rank, sample } = await import("./" + file);
  assert.equal(region, Number(file.slice(7, 9)));
  assert.equal(sample.count, count);
  assert.equal(sample.cents, cents);
  const row = (id, price) => ({ id, region, cents: price, paid: true });
  const input = [row(3, 200), row(1, 100), row(2, 200), row(4, 0), row(5, -20),
    { ...row(6, 400), paid: false }, { ...row(7, 700), region: region + 1 }];
  assert.deepEqual(rank(input).map(item => item.id), [2, 3, 1]);
  assert.equal(input[0].id, 3);
  assert.deepEqual(rank([]), []);
}
console.log("validated order modules", files.length);
`;

function appendTasks(start, end) {
  const lines = [];
  for (let n = start; n <= end; n++) {
    const first = n - ((n - 1) % 2);
    const dependsOn = first === 1 ? [] : [id(first - 2), id(first - 1)];
    lines.push("- [ ] " + id(n) + " 区域 " + n + " 已支付订单排序 (AC-" + String(n).padStart(2, "0") + ")",
      "  <!-- yd " + JSON.stringify({ kind: "code", paths: [file(n)], dependsOn }) + " -->");
  }
  const previous = start === 1 ? "# 隔离实验 · 订单排行\n\n" : readFileSync(join(root, checklist), "utf8");
  assert.equal(previous.match(/\[x\]/g)?.length ?? 0, start - 1);
  write(checklist, previous + lines.join("\n") + "\n");
}

function simulatedReview(scope) {
  const s = state();
  const tree = snapshot(root);
  const branch = scope === "branch";
  const access = readProbe(root, branch ? s.base : s.head, tree).proof;
  const path = join(root, ".workflow/reviews", s.run, branch ? "delivery.json" : "cp-" + s.point + ".json");
  atomicWrite(path, JSON.stringify({
    head: s.head, base: s.base, tree, access, simulated: true,
    report: { summary: "模拟报告，仅测试审查断点恢复，未调用模型。", findings: [] },
  }, null, 2) + "\n");
  assert.equal(cli("review").node, branch ? "10-deliver" : "08-regression");
}

async function round(index, start, end) {
  // 用第二轮的无参数续接验证持续采集。模拟审查标记必须优先于采集开关。
  const initial = cli("init", "--rehearsal", ...(index === 1 ? ["--agents", "--track"] : ["--new-run"]));
  assert.equal(initial.rehearsal, true);
  assert.equal(initial.node, "02-plan");
  assert.equal(initial.tracking, true);
  assert.equal(initial.experiment, true);
  const modes = [];
  for (let n = start; n < end; n += 2) {
    const current = cli("next").current;
    assert.deepEqual(current.tasks.map(t => t.id), [id(n), id(n + 1)]);
    assert.ok(current.trial);
    modes.push(current.mode);
    cli("workers", "--apply", "--", "node", "runner.mjs");
    const recorded = state();
    assert.equal(recorded.node, "03-implement");
    const { execution } = recorded.current;
    assert.equal(execution.applied, true);
    assert.equal(execution.baseline, current.trial.tree);
    assert.equal(execution.workers.length, 2);
    assert.equal(git("diff", "--cached", "--name-only"), "");
    const samples = await Promise.all([n, n + 1].map(async i => {
      const { sample, region } = await import(pathToFileURL(join(root, file(i))).href);
      assert.equal(region, i);
      assert.equal(sample.batch, current.batch);
      assert.ok(sample.ended > sample.started && sample.count > 300000 && sample.cents > 0);
      const receipt = execution.workers.find(worker => worker.task === id(i));
      assert.equal(receipt.pid, sample.pid);
      assert.equal(receipt.exit, 0);
      assert.ok(receipt.startMs <= sample.started && sample.ended <= receipt.endMs);
      return sample;
    }));
    const [a, b] = samples;
    assert.notEqual(a.pid, b.pid);
    const overlapMs = Math.max(0, Math.min(a.ended, b.ended) - Math.max(a.started, b.started));
    assert.equal(overlapMs > 0, current.mode === "parallel", "成员实际计算区间与派发模式不符");
    assert.equal(cli("next").node, "06-batch-qa");
    const tested = cli("verify", ...check);
    assert.equal(tested.node, "07-consolidate");
    assert.equal(tested.current.qa.tree, execution.expectedTree);
    assert.equal(cli("next").node, n + 1 === end ? "04-review" : "02-plan");
    batches.push({ round: index, batch: current.batch, mode: current.mode, overlapMs, durationMs: execution.durationMs });
  }
  assert.equal(modes.filter(mode => mode === "parallel").length, modes.length / 2);
  simulatedReview("point");
  assert.equal(cli("verify", ...check).node, "09-commit");
  git("add", "--", "specs", "orders-*.mjs");
  assert.equal(cli("precommit").ready, true);
  git("commit", "-m", "isolated trial round " + index);
  assert.equal(cli("next").node, "02-plan");
  assert.equal(cli("next").node, "10-deliver");
  cli("verify", ...check);
  simulatedReview("branch");
  cli("verify", "--kind", "audit", "--", "node", "audit.mjs");
  assert.equal(cli("next", "--note", "隔离实验，执行真实工作进程和验证，使用模拟审查报告，仅覆盖样例。").status, "done");
  assert.equal(git("status", "--porcelain"), "");
  const assessment = cli("score");
  assert.equal(assessment.points, 0);
  assert.equal(assessment.features[0].status, "simulated");
  assert.equal(assessment.features[0].actualPairs, 0);
  assert.deepEqual(assessment.features, state().assessment.features);
  assert.match(readFileSync(join(root, ".workflow/delivery.md"), "utf8"), /本项 0 \/ 4 分/);
  const readStatus = cli("doctor").checks.find(item => item.id === "reads");
  assert.equal(readStatus.level, "warn");
  assert.match(readStatus.message, /模拟审查不计入独立读仓/);
}

mkdirSync(join(root, "specs/features/orders"), { recursive: true });
write(".gitignore", ".workflow/\n");
write("runner.mjs", worker);
write("check.mjs", checks);
write("audit.mjs", `import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
const files = readdirSync(".").filter(name => name.startsWith("orders-"));
assert.ok(files.length);
for (const file of files) assert.doesNotMatch(readFileSync(file, "utf8"), /\\b(import|eval|require|process)\\b/);
console.log("sample audit passed");
`);
appendTasks(1, 12);
git("init", "-b", "trial-lab");
git("config", "user.name", "YD Flow Trial");
git("config", "user.email", "trial@example.invalid");
git("config", "core.autocrlf", "false");
git("add", ".");
git("commit", "-m", "isolated trial baseline");
await round(1, 1, 12);
appendTasks(13, 20);
await round(2, 13, 20);
const { trial } = cli("learn").policies[0].throughput;
assert.equal(trial.paired, 5);
assert.equal(trial.runs, 2);
assert.equal(trial.overlap, 5);
assert.equal(trial.comparable, true);
assert.equal(trial.serial, 5);
assert.equal(trial.parallel, 5);
assert.equal(trial.actualPairs, 5);
assert.equal(trial.simulated, true);
assert.equal(trial.actualRuns, 2);
assert.equal(trial.unconfirmed, 0);
assert.equal(trial.fallback, 0);
assert.equal(trial.excluded, 0);
assert.ok(trial.serialMs > 0 && trial.parallelMs > 0 && Number.isFinite(trial.reductionPct));
const result = { root, simulated: true, scope: "隔离样例，模拟审查，非长期业务收益", batches, trial };
atomicWrite(join(scratch, "trial-result.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
