import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { digest } from "../scripts/assurance.mjs";
import { codexWorker } from "../scripts/codex-worker.mjs";
import { git, identity, snapshot } from "../scripts/repository.mjs";
import { runWorkers } from "../scripts/workers.mjs";

function fixture(t, mode = "parallel") {
  const scratch = fileURLToPath(new URL("../.scratch", import.meta.url));
  mkdirSync(scratch, { recursive: true });
  const parent = realpathSync(scratch);
  const root = mkdtempSync(join(parent, "workers-项目 "));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), parent);
    assert.ok(root.startsWith(join(parent, "workers-项目 ")));
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const run = (...args) => git(root, args);
  const write = (name, content) => writeFileSync(join(root, name), content);
  run("init", "-b", "feature");
  run("config", "user.name", "Workflow Test");
  run("config", "user.email", "workflow@example.invalid");
  run("config", "core.autocrlf", "false");
  run("config", "commit.gpgsign", "false");
  mkdirSync(join(root, "src"));
  write(".gitignore", "*.tmp\n.workflow/\n");
  write("src/a.js", "before\n");
  write("src/b.js", "before\n");
  run("add", ".");
  run("commit", "-m", "baseline");
  write("src/a.js", "staged\n");
  run("add", "src/a.js");
  write("src/a.js", "unstaged\n");
  write("前批.md", "previous batch\n");
  const index = readFileSync(join(root, ".git/index"));
  const state = {
    ...identity(root), status: "running", node: "03-implement",
    current: {
      mode, batch: 4, feature: "功能", trial: { tree: snapshot(root) },
      tasks: [
        { id: "T1", kind: "code", paths: ["src/a.js"] },
        { id: "T2", kind: "code", paths: ["src/b.js"] },
      ],
    },
  };
  state.workflowFreeHead = state.head;
  const checkIndex = () => {
    assert.deepEqual(readFileSync(join(root, ".git/index")), index);
    assert.deepEqual(identity(root), { head: state.head, branch: state.branch });
  };
  return { root, run, state, checkIndex };
}

function command(program) {
  return [process.execPath, "-e", [
    'const fs = require("node:fs");',
    'const { task, feature, batch } = JSON.parse(fs.readFileSync(0, "utf8"));',
    'console.log(task.id, process.cwd());',
    'fs.appendFileSync(task.paths[0], task.id + "\\n");',
    program,
  ].join("\n")];
}

for (const mode of ["serial", "parallel"]) {
  test(mode + " 实际进程隔离，继承上批、未暂存和未跟踪改动，按需应用补丁", async t => {
    const { root, state, run, checkIndex } = fixture(t, mode);
    const argv = command([
      'if (feature !== "功能" || batch !== 4 || fs.readFileSync("前批.md", "utf8").trim() !== "previous batch") process.exit(2);',
      'const data = fs.readFileSync(task.id === "T1" ? "src/b.js" : "src/a.js", "utf8");',
      'if (data.trim() !== (task.id === "T1" ? "before" : "unstaged")) process.exit(3);',
      'setTimeout(() => {}, 250);',
    ].join("\n"));
    const apply = mode === "parallel";
    const result = await runWorkers(root, state, argv, apply ? { apply } : undefined);
    assert.equal(result.applied, apply);
    assert.equal(result.baseline, state.current.trial.tree);
    assert.equal(result.commandDigest, digest(JSON.stringify(argv)));
    assert.match(result.patch, /^\.workflow\/workers\/run-[^/]+\/merged\.patch$/);
    const dir = dirname(join(root, result.patch));
    const [a, b] = result.workers;
    assert.equal(a.task, "T1");
    assert.equal(b.task, "T2");
    assert.ok(a.pid > 0 && b.pid > 0);
    assert.ok(a.startMs < a.endMs && b.startMs < b.endMs);
    assert.equal(a.exit, 0);
    assert.equal(b.exit, 0);
    assert.equal(Math.max(a.startMs, b.startMs) < Math.min(a.endMs, b.endMs), mode === "parallel");
    assert.deepEqual(a.files, ["src/a.js"]);
    assert.deepEqual(b.files, ["src/b.js"]);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "execution.json"), "utf8")), result);
    for (const n of [1, 2]) {
      assert.equal(existsSync(join(dir, "task-" + n)), false);
      assert.ok(readFileSync(join(dir, "task-" + n + ".log"), "utf8").includes("T" + n));
    }
    if (!apply) {
      assert.equal(snapshot(root), result.baseline);
      run("apply", result.patch);
    }
    assert.equal(snapshot(root), result.expectedTree);
    assert.equal(run("show", result.expectedTree + ":src/a.js"), "unstaged\nT1");
    assert.equal(run("show", result.expectedTree + ":src/b.js"), "before\nT2");
    checkIndex();
  });
}

test("任务、试验状态、命令或派发基线无效时不启动进程", async t => {
  const { root, state } = fixture(t);
  const argv = command("");
  const reject = (overrides, error) => assert.rejects(
    runWorkers(root, { ...state, current: { ...state.current, ...overrides } }, argv), error,
  );
  const [a, b] = state.current.tasks;
  await assert.rejects(runWorkers(root, state, []), /显式/);
  for (const timeoutMs of [-1, 0.5, 2147483648, "oops"]) {
    await assert.rejects(runWorkers(root, state, argv, { timeoutMs }), /超时/);
  }
  await assert.rejects(runWorkers(root, { ...state, node: "06-batch-qa" }, argv), /03-implement/);
  await reject({ trial: null }, /实验/);
  await reject({ trial: { tree: "old" } }, /基线/);
  await reject({ execution: { applied: false } }, /已有/);
  await reject({ tasks: [a] }, /至少两个/);
  await reject({ tasks: [a, { ...b, kind: "test" }] }, /代码任务/);
  await reject({ tasks: [a, { ...b, paths: ["Src"] }] }, /重叠/);
  for (const path of ["../escape", "/src/", ".workflow/lock", ".git/index", "a//b", "foo/*"]) {
    await reject({ tasks: [a, { ...b, paths: [path] }] }, /路径/);
  }
  assert.equal(existsSync(join(root, ".workflow/workers")), false);
});

test("内置成员对 Windows 分隔符的凭据路径也在解析命令前整批拦截", () => {
  const batch = { trial: {}, tasks: [{ paths: ["src/a.js"] }, { paths: ["config\\.env.local"] }] };
  assert.throws(() => codexWorker(batch, () => assert.fail("不应调用 CLI")), /凭据/);
});

test("合入成功后清理遇到占用，保留成功记录并提示人工清理", async t => {
  const { root, state, checkIndex } = fixture(t);
  const remove = fs.rmSync;
  const warnings = [];
  t.mock.method(console, "warn", message => warnings.push(message));
  const mock = t.mock.method(fs, "rmSync", (path, options) => {
    if (path.endsWith("task-1")) throw new Error("EBUSY");
    return remove(path, options);
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await runWorkers(root, state, command(""), { apply: true });
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.match(warnings.join("\n"), /清理.*\.workflow\/workers/);
  const dir = dirname(join(root, result.patch));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "execution.json"), "utf8")), result);
  assert.equal(result.applied, true);
  assert.equal(snapshot(root), result.expectedTree);
  checkIndex();
});

test("并行成员失败，等待其余进程退出，保留日志及隔离目录并拒绝应用", async t => {
  const { root, state, checkIndex } = fixture(t);
  const argv = command('if (task.id === "T1") process.exit(9); setTimeout(() => {}, 250);');
  await assert.rejects(runWorkers(root, state, argv, { apply: true }), /退出码 9.*\.workflow\/workers/);
  const base = join(root, ".workflow/workers");
  const dir = join(base, readdirSync(base)[0]);
  const report = JSON.parse(readFileSync(join(dir, "execution.json"), "utf8"));
  assert.deepEqual(report.workers.map(item => item.exit), [9, 0]);
  assert.ok(existsSync(join(dir, "task-1/src/a.js")));
  assert.match(readFileSync(join(dir, "task-2.log"), "utf8"), /T2/);
  assert.equal(snapshot(root), state.current.trial.tree);
  checkIndex();
});

test("成员超时终止子进程并保留记录，原批次可重试", async t => {
  const { root, state, checkIndex } = fixture(t, "serial");
  const argv = command([
    'const child = require("node:child_process").spawn(process.execPath, ["-e",',
    '  "setTimeout(() => require(\\"node:fs\\").writeFileSync(\\"late.txt\\", \\"late\\"), 2200);"],',
    '  { stdio: "ignore", windowsHide: true });',
    'console.log("child", child.pid);',
    'setTimeout(() => {}, 3500);',
  ].join("\n"));
  await assert.rejects(runWorkers(root, state, argv, { apply: true, timeoutMs: 1300 }), /T1.*超时/);
  const base = join(root, ".workflow/workers");
  const dir = join(base, readdirSync(base)[0]);
  const report = JSON.parse(readFileSync(join(dir, "execution.json"), "utf8"));
  assert.equal(report.workers[0].timedOut, true);
  assert.equal(report.workers[1].pid, null);
  assert.equal(report.applied, false);
  assert.equal(snapshot(root), state.current.trial.tree);
  assert.match(readFileSync(join(dir, "task-1.log"), "utf8"), /child \d+/);
  const retry = await runWorkers(root, state, command(""), { timeoutMs: 0 });
  assert.equal(retry.workers[1].exit, 0);
  const elapsed = Date.now() - report.workers[0].endMs;
  if (elapsed < 2400) await new Promise(resolve => setTimeout(resolve, 2400 - elapsed));
  assert.equal(existsSync(join(dir, "task-1/late.txt")), false);
  checkIndex();
});

test("越界写入、隐藏文件、空改动均不允许合并", async t => {
  const { root, state, checkIndex } = fixture(t);
  for (const [program, error] of [
    ['fs.writeFileSync("src/a.jsx", "unexpected");', /越界/],
    ['fs.writeFileSync("secret.tmp", "unexpected");', /越界/],
    ['fs.writeFileSync(task.paths[0], task.id === "T1" ? "unstaged\\n" : "before\\n");', /未产生/],
  ]) {
    await assert.rejects(runWorkers(root, state, command(program), { apply: true }), error);
    assert.equal(snapshot(root), state.current.trial.tree);
    checkIndex();
  }
});

test("执行期间有人改动主仓时保留双方工作并拒绝套用补丁", async t => {
  const { root, state, checkIndex } = fixture(t);
  const other = join(root, "前批.md");
  const argv = command('if (task.id === "T1") fs.writeFileSync(' + JSON.stringify(other) + ', "human edit");');
  await assert.rejects(runWorkers(root, state, argv, { apply: true }), /主工作区/);
  assert.equal(readFileSync(other, "utf8"), "human edit");
  assert.equal(readFileSync(join(root, "src/a.js"), "utf8"), "unstaged\n");
  checkIndex();
});

test("一项的忽略规则会隐藏另一项新增文件时，在写主仓前拒绝整批", async t => {
  const { root, state, checkIndex } = fixture(t);
  state.current.tasks[0].paths = [".gitignore"];
  state.current.tasks[1].paths = ["src/new.js"];
  const argv = command('if (task.id === "T1") fs.appendFileSync(".gitignore", "src/new.js\\n");');
  await assert.rejects(runWorkers(root, state, argv, { apply: true }), /快照|不一致/);
  assert.equal(existsSync(join(root, "src/new.js")), false);
  assert.equal(snapshot(root), state.current.trial.tree);
  assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), "*.tmp\n.workflow/\n");
  checkIndex();
  // 反向变化也危险，原本仅存在于主仓的忽略文件不应突然进入快照或被写进 Git 对象库。
  writeFileSync(join(root, "local.tmp"), "local data");
  const removeRule = command('if (task.id === "T1") fs.writeFileSync(".gitignore", ".workflow/\\n");');
  await assert.rejects(runWorkers(root, state, removeRule, { apply: true }), /忽略/);
  assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), "*.tmp\n.workflow/\n");
  assert.equal(snapshot(root), state.current.trial.tree);
  checkIndex();
  // 同一批重试，忽略其他文件时仍应允许正常合入。
  const result = await runWorkers(root, state, command(""), { apply: true });
  assert.equal(snapshot(root), result.expectedTree);
  checkIndex();
});
