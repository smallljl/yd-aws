// node scripts/benchmark.mjs --baseline .scratch/before-evolution-1229 --rounds 3
// 只计量真实 CLI 的墙钟耗时。建仓、写示例代码与准备模拟审查报告不计时。
import assert from "node:assert/strict";
import { readProbe } from "./review-access.mjs";
import { spawnSync } from "node:child_process";
import {
  cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { baseline: { type: "string" }, rounds: { type: "string", default: "3" } },
});
const rounds = Number(values.rounds);
assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds <= 100, "--rounds 应为 1 到 100 的整数");
const source = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const versions = new Map();
if (values.baseline) versions.set("baseline", realpathSync(resolve(values.baseline, "workflow.mjs")));
versions.set("current", join(source, "workflow.mjs"));
const scratch = join(source, ".scratch");
mkdirSync(scratch, { recursive: true });
assert.equal(realpathSync(scratch), scratch, "基准目录不能指向工作区外");
const fileCount = 150;

// 忽略调用者环境中的 Git 根目录、索引、签名与钩子配置。固定时间以生成相同的基线提交。
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
Object.assign(env, {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_AUTHOR_NAME: "Workflow Benchmark",
  GIT_AUTHOR_EMAIL: "benchmark@example.invalid",
  GIT_AUTHOR_DATE: "2025-01-01T00:00:00Z",
  GIT_COMMITTER_NAME: "Workflow Benchmark",
  GIT_COMMITTER_EMAIL: "benchmark@example.invalid",
  GIT_COMMITTER_DATE: "2025-01-01T00:00:00Z",
});

function execute(cwd, program, args, extra = {}) {
  const options = { cwd, env: { ...env, ...extra }, encoding: "utf8", windowsHide: true, timeout: 60_000 };
  const start = performance.now();
  const result = spawnSync(program, args, options);
  const ms = performance.now() - start;
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return { stdout: result.stdout.trim(), ms };
}

const check = [
  'import assert from "node:assert/strict";',
  'import { lookup } from "./apps/api/faq.js";',
  'import { render } from "./apps/web/chat.js";',
  'assert.equal(render(lookup("refund")), "3 days (policy)");',
  'assert.equal(render(lookup("unknown")), "no answer");',
  'assert.equal(render({answer: "ok"}), "ok");',
  'console.log("AC-FAQ-01 and AC-FAQ-02 passed");',
].join("\n");

function runFixture(folder, entry) {
  const root = join(folder, "repo");
  const git = (args, options) => execute(root, "git", args, options).stdout;
  const write = (path, body) => writeFileSync(join(root, path), body + "\n");
  const state = () => JSON.parse(readFileSync(join(root, ".workflow/state.json"), "utf8"));
  for (const path of ["apps/api", "apps/web", "test", "src"]) mkdirSync(join(root, path), { recursive: true });
  cpSync(join(source, "examples/support/specs"), join(root, "specs"), { recursive: true });
  write(".gitignore", ".workflow/");
  write("package.json", '{"type":"module","private":true}');
  for (let i = 0; i < fileCount; i++) write("src/file-" + i + ".js", "export const id = " + i + ";");
  git(["init", "-b", "benchmark"]);
  git(["add", "."]);
  git(["commit", "-m", "workflow benchmark baseline"]);

  const steps = [];
  function cli(group, step, target, command, ...args) {
    const trace = join(folder, step + ".log");
    const { stdout, ms } = execute(root, process.execPath, [entry, command, "--project", root, ...args], {
      GIT_TRACE: trace,
    });
    const response = JSON.parse(stdout);
    assert.equal(response.status, "running");
    assert.equal(response.node, target, step);
    // 只数该步骤的 Git 内置命令，避免 TRACE2 在 Windows 上采集进程祖先产生额外开销。
    const gitCalls = readFileSync(trace, "utf8").match(/trace: built-in: git /g)?.length ?? 0;
    steps.push({ group, step, ms, gitCalls });
    return response;
  }

  cli("control", "init", "02-plan", "init", "--agents",
    ...(entry === versions.get("current") ? ["--rehearsal"] : []));
  const first = cli("control", "plan1", "03-implement", "next");
  assert.equal(first.current.mode, "parallel");
  assert.deepEqual(first.current.tasks.map(task => task.id), ["T-FAQ-01", "T-FAQ-02"]);
  write("apps/api/faq.js", [
    "export function lookup(question) {",
    '  return question === "refund" ? {answer: "3 days", sources: ["policy"]} : {answer: null, sources: []};',
    "}",
  ].join("\n"));
  write("apps/web/chat.js", [
    "export function render({ answer, sources = [] }) {",
    '  return (answer ?? "no answer") + (sources.length ? " (" + sources.join(", ") + ")" : "");',
    "}",
  ].join("\n"));
  cli("control", "implemented1", "06-batch-qa", "next");
  cli("batchTest", "batch1", "07-consolidate", "verify", "--", process.execPath, "--input-type=module", "-e", check);
  cli("consolidate", "consolidate1", "02-plan", "next");
  const second = cli("control", "plan2", "03-implement", "next");
  assert.deepEqual(second.current.tasks.map(task => task.id), ["T-FAQ-03"]);
  write("test/faq.test.js", check.replaceAll('from "./apps/', 'from "../apps/'));
  cli("control", "implemented2", "06-batch-qa", "next");
  cli("batchTest", "batch2", "07-consolidate", "verify", "--", process.execPath, "test/faq.test.js");
  cli("consolidate", "consolidate2", "04-review", "next");

  // 独立用 Git 生成期望树。复用落盘报告恢复路径，完全不计外部模型的推理耗时。
  const pending = state();
  assert.equal(pending.pending.length, 2);
  assert.equal(pending.point, 1);
  const index = { GIT_INDEX_FILE: join(folder, "expected-index") };
  git(["add", "-A"], index);
  const tree = git(["write-tree"], index);
  const reviews = join(root, ".workflow/reviews", pending.run);
  mkdirSync(reviews, { recursive: true });
  writeFileSync(join(reviews, "cp-1.json"), JSON.stringify({
    tree, base: pending.base, head: pending.head, access: readProbe(root, pending.head, tree).proof,
    simulated: true,
    report: { summary: "Simulated report for local CLI benchmark only", findings: [] },
  }));
  cli("simulatedReview", "review", "08-regression", "review");
  cli("regression", "regression", "09-commit", "verify", "--", process.execPath, "test/faq.test.js");

  const final = state();
  assert.equal(final.review.tree, tree);
  assert.equal(final.regression.tree, tree);
  assert.equal(git(["diff", "--cached", "--name-only"]), "");
  const verified = final.history.filter(event => event.evidence);
  assert.deepEqual(verified.map(event => event.evidence.check), ["batch", "batch", "regression"]);
  for (const { evidence } of verified) {
    assert.equal(evidence.exit, 0);
    assert.match(readFileSync(join(root, evidence.log), "utf8"), /AC-FAQ-01 and AC-FAQ-02 passed/);
  }
  return { steps, tree, head: final.head };
}

function measure(entry) {
  const folder = mkdtempSync(join(scratch, "bench-"));
  try {
    return runFixture(folder, entry);
  } finally {
    const target = realpathSync(folder);
    assert.equal(dirname(target), scratch);
    assert.ok(basename(target).startsWith("bench-"));
    rmSync(target, { recursive: true, maxRetries: 3 });
  }
}

const rounded = value => Math.round(value * 10) / 10;
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const runs = [];
let expected;
for (let round = 1; round <= rounds; round++) {
  const entries = [...versions];
  if (round % 2 === 0) entries.reverse();
  for (const [version, entry] of entries) {
    const { steps, tree, head } = measure(entry);
    expected ??= { tree, head };
    assert.deepEqual({ tree, head }, expected, "各轮的基线与验证后的内容快照必须一致");
    runs.push({ round, version, steps });
  }
}

// 先逐轮求和，再取中位数。各阶段的中位数相加通常不等于整轮中位数。
function summarize(matches) {
  const stats = {};
  for (const version of versions.keys()) {
    const samples = runs.filter(run => run.version === version).map(run => run.steps.filter(matches));
    const totals = key => samples.map(steps => steps.reduce((sum, item) => sum + item[key], 0));
    stats[version] = { medianMs: rounded(median(totals("ms"))), medianGitCalls: median(totals("gitCalls")) };
  }
  if (stats.baseline) stats.reductionPct = rounded(100 * (1 - stats.current.medianMs / stats.baseline.medianMs));
  return stats;
}

function by(key) {
  const names = new Set(runs[0].steps.map(item => item[key]));
  return Object.fromEntries([...names].map(name => [name, summarize(item => item[key] === name)]));
}

console.log(JSON.stringify({
  rounds, node: process.version, git: execute(source, "git", ["--version"]).stdout, fileCount,
  scope: "双批次至回归通过的 11 次 CLI 调用。真实 Git 与本地断言，模拟同快照审查报告，不含建仓、写示例代码、准备报告、模型推理、提交与交付。",
  verified: expected, total: summarize(() => true), groups: by("group"), steps: by("step"),
  samples: runs.map(({ round, version, steps }) => ({
    round, version, totalMs: rounded(steps.reduce((sum, item) => sum + item.ms, 0)),
    gitCalls: steps.reduce((sum, item) => sum + item.gitCalls, 0),
  })),
}, null, 2));
