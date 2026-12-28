import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { readHistory, replay } from "../scripts/replay-history.mjs";

function fixture(t) {
  const scratch = resolve(".scratch");
  mkdirSync(scratch, { recursive: true });
  assert.equal(realpathSync(scratch), scratch);
  const root = mkdtempSync(join(scratch, "replay-"));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), scratch);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : "/dev/null";
  const git = (...args) => execFileSync("git", [
    "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args,
  ], { cwd: root, env, encoding: "utf8", windowsHide: true }).trim();
  const commit = date => {
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = date + "T09:00:00Z";
    git("add", ".");
    git("commit", "-m", "source");
  };
  const src = join(root, "apps/example/src");
  git("init", "-b", "test");
  mkdirSync(src, { recursive: true });
  const module = "export const name: string = await Promise.resolve('private-marker');\n";
  writeFileSync(join(src, "模块.ts"), module);
  writeFileSync(join(src, "page.tsx"), "export const Page = () => <div/>;\n");
  writeFileSync(join(src, "page.spec.ts"), "malformed =");
  commit("2025-01-01");
  const previous = git("rev-parse", "HEAD");
  writeFileSync(join(src, "copy.ts"), module);
  writeFileSync(join(src, "extra.js"), "throw new Error('never execute');");
  commit("2025-01-20");
  writeFileSync(join(src, "extra.js"), "export const invalid = ;");
  return { root, previous, git };
}

test("历史回放只转译指定提交，保留未提交工作区，去重并避免输出源码", async t => {
  const { root, previous, git } = fixture(t);
  const before = git("status", "--porcelain");
  assert.equal(readHistory(root, previous).days.size, 1);
  assert.throws(() => readHistory(root, "--all"));
  const report = await replay(readHistory(root));
  assert.equal(report.kind, "replay");
  assert.equal(report.countsForScore, false);
  assert.equal(report.valid, true);
  assert.equal(report.files, 2);
  assert.equal(report.excludedFiles, 1);
  assert.equal(report.samples[0].day, "2025-01-01");
  assert.doesNotMatch(JSON.stringify(report), /private-marker|page\.tsx|模块\.ts/);
  assert.equal(git("status", "--porcelain"), before);
});

const history = () => ({
  days: new Map([["2025-02-01", Array.from({ length: 3 }, (_, i) => ({ content: Buffer.from(String(i)) }))]]),
});

test("同一批输入交替先串后并、先并后串，启动预热不计入样本", async () => {
  let active = 0;
  const counters = [];
  const report = await replay(history(), async ({ content }) => {
    if (content.length > 1) return "warmup";
    counters.push(++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return content.toString();
  });
  const serial = [1, 1, 1];
  const parallel = [1, 2, 3];
  const cycle = [...serial, ...parallel, ...parallel, ...serial];
  assert.deepEqual(counters, [...cycle, ...cycle]);
  assert.equal(report.samples[0].serial.length, report.rounds);
  assert.equal(report.samples[0].parallel.length, report.rounds);
  assert.ok(Number.isFinite(report.reductionPct));
});

test("转译失败或两组产物不一致均保留计数并停止发布收益比", async () => {
  let count = 0;
  const report = await replay(history(), async ({ content }) => {
    if (content.toString() === "0") throw Error("private-marker");
    if (content.toString() === "1") return String(++count);
    return "constant";
  });
  assert.equal(report.samples[0].failed, report.rounds);
  assert.equal(report.samples[0].mismatch, report.rounds);
  assert.equal(report.reductionPct, null);
  assert.equal(report.valid, false);
  assert.doesNotMatch(JSON.stringify(report), /private-marker/);
});
