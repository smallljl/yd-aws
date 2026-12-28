// 以同一 Git 提交的三个独立工作区执行真实检查。仅比较本地验证的吞吐量。
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const { values } = parseArgs({ options: { rounds: { type: "string", default: "3" } } });
const rounds = Number(values.rounds);
assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 20);
const source = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const scratch = join(source, ".scratch");
mkdirSync(scratch, { recursive: true });
assert.equal(realpathSync(scratch), scratch);
const folder = mkdtempSync(join(scratch, "parallel-"));
const repo = join(folder, "base");
const groups = [
  { name: "learning", args: ["test/evolution.test.mjs"] },
  { name: "delivery", args: ["--test-name-pattern=^固定四类", "test/integration.test.mjs"] },
  { name: "repository", args: ["test/repository-performance.test.mjs"] },
];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
Object.assign(env, {
  GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_AUTHOR_NAME: "YD Flow", GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "YD Flow", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
});
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, windowsHide: true, encoding: "utf8" }).trim();
const run = promisify(execFile);
const rounded = ms => Math.round(ms);
async function check(group) {
  const start = performance.now();
  const { stdout } = await run(process.execPath, ["--test", "--test-reporter=tap", ...group.args],
    { cwd: group.dir, env, windowsHide: true, timeout: 180_000 });
  const passed = Number(stdout.match(/^# pass (\d+)$/m)?.[1]);
  assert.ok(passed > 0 && /^# fail 0$/m.test(stdout), "测试组没有完整通过 " + group.name);
  return { name: group.name, passed, ms: rounded(performance.now() - start) };
}

function median(list) {
  list.sort((a, b) => a - b);
  return (list[Math.floor(list.length / 2)] + list[Math.floor((list.length - 1) / 2)]) / 2;
}

try {
  mkdirSync(repo);
  for (const item of ["scripts", "test", "schemas", "web", "examples", ".claude", "workflow.config.mjs", "workflow.mjs", ".gitignore"]) {
    cpSync(join(source, item), join(repo, item), { recursive: true });
  }
  git(repo, "init", "-b", "baseline");
  git(repo, "add", ".");
  git(repo, "commit", "-m", "isolated validation baseline");
  const tree = git(repo, "rev-parse", "HEAD^{tree}");
  for (const group of groups) {
    group.dir = join(folder, group.name);
    git(repo, "worktree", "add", "--quiet", "--detach", group.dir, "HEAD");
  }
  const samples = [];
  let expected;
  for (let round = 1; round <= rounds; round++) {
    for (const mode of round % 2 ? ["serial", "parallel"] : ["parallel", "serial"]) {
      const jobs = [];
      const start = performance.now();
      if (mode === "serial") {
        for (const group of groups) jobs.push(await check(group));
      } else {
        const results = await Promise.allSettled(groups.map(check));
        for (const result of results) {
          if (result.status === "rejected") throw result.reason;
          jobs.push(result.value);
        }
      }
      const totalMs = rounded(performance.now() - start);
      const counts = jobs.map(item => item.passed);
      expected ??= counts;
      assert.deepEqual(counts, expected);
      for (const group of groups) {
        assert.equal(git(group.dir, "rev-parse", "HEAD^{tree}"), tree);
        assert.equal(git(group.dir, "status", "--porcelain"), "");
      }
      samples.push({ round, mode, totalMs, jobs });
    }
  }
  const center = mode => median(samples.filter(row => row.mode === mode).map(row => row.totalMs));
  const serialMs = center("serial");
  const parallelMs = center("parallel");
  console.log(JSON.stringify({
    scope: "三个隔离工作区的本地检查，含真实 Git 操作及模拟审查。排除建仓、模型推理与业务编码。",
    node: process.version, tree, rounds, serialMs, parallelMs,
    reductionPct: Math.round(1000 * (1 - parallelMs / serialMs)) / 10, samples,
  }, null, 2));
} finally {
  const target = realpathSync(folder);
  assert.equal(dirname(target), scratch);
  assert.ok(basename(target).startsWith("parallel-"));
  rmSync(target, { recursive: true, maxRetries: 3 });
}
