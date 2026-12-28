import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
  unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { changedLines, git, identity, snapshot, snapshotReader, validateCommit } from "../scripts/repository.mjs";

// 只在测试创建的独立仓库内修改 HEAD、暂存区和文件时间。
function fixture(t) {
  const scratch = fileURLToPath(new URL("../.scratch", import.meta.url));
  mkdirSync(scratch, { recursive: true });
  const parent = realpathSync(scratch);
  const dir = mkdtempSync(join(parent, "snapshot-test-"));
  t.after(() => {
    assert.equal(dirname(realpathSync(dir)), parent);
    assert.ok(dir.startsWith(join(parent, "snapshot-test-")));
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, "项目 root");
  mkdirSync(root);
  const run = (...args) => git(root, args);
  const write = (name, content) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  run("init", "-b", "feature/验收");
  run("config", "user.name", "Workflow Test");
  run("config", "user.email", "workflow@example.invalid");
  run("config", "core.autocrlf", "false");
  run("config", "commit.gpgsign", "false");
  write("src/main.js", "one\n");
  write("remove.js", "old\n");
  write(".gitignore", "*.tmp\n.workflow/\n");
  run("add", ".");
  run("commit", "-m", "baseline");
  return { root, dir, run, write, head: run("rev-parse", "HEAD"), tree: run("rev-parse", "HEAD^{tree}") };
}

test("一次读取项目身份，分支与标签同名、分离 HEAD、子目录和链接工作树", t => {
  const { root, dir, run, head, tree } = fixture(t);
  run("tag", "feature/验收");
  assert.deepEqual(identity(root), { branch: "feature/验收", head });
  assert.throws(() => identity(join(root, "src")), /根目录/);
  const linked = join(dir, "linked");
  run("worktree", "add", "-b", "linked", linked, head);
  assert.deepEqual(identity(linked), { branch: "linked", head });
  assert.equal(snapshot(linked), tree);
  run("checkout", "--detach", head);
  assert.throws(() => identity(root), /开发分支/);
});

test("私有索引能发现同大小同时间的变更，保留真实暂存区和忽略标记", t => {
  const { root, run, write, head, tree } = fixture(t);
  const path = join(root, "src/main.js");
  const time = new Date("2026-01-01T00:00:00Z");
  utimesSync(path, time, time);
  write(".workflow/state.json", "ignored");
  write("local.tmp", "ignored");
  assert.equal(snapshot(root), tree);
  for (const [flag, text] of [["assume-unchanged", "two\n"], ["skip-worktree", "six\n"]]) {
    run("update-index", "--" + flag, "src/main.js");
    const previous = readFileSync(join(root, ".git/index"));
    write("src/main.js", text);
    utimesSync(path, time, time);
    const next = snapshot(root);
  assert.equal(snapshot(root, { head, workflowFreeHead: head }), next);
    assert.equal(run("show", next + ":src/main.js"), text.trim());
    assert.deepEqual(readFileSync(join(root, ".git/index")), previous);
    run("update-index", "--no-" + flag, "src/main.js");
  }
  run("add", "src/main.js");
  write("src/main.js", "ten\n");
  write("new.js", "new\n");
  unlinkSync(join(root, "remove.js"));
  const previous = readFileSync(join(root, ".git/index"));
  const next = snapshot(root);
  assert.equal(run("show", next + ":src/main.js"), "ten");
  assert.equal(run("show", ":src/main.js"), "six");
  assert.equal(changedLines(root, head, next), 4);
  assert.deepEqual(readFileSync(join(root, ".git/index")), previous);
  assert.deepEqual(readdirSync(join(root, ".git")).filter(name => name.startsWith("index-dynamic-")), []);
  write("binary", Buffer.from([0, 1, 2]));
  assert.throws(() => changedLines(root, head, snapshot(root)), /二进制/);
});

test("复用基线时仍逐次识别同大小同时间覆盖、增删和忽略文件，不碰暂存区", t => {
  const { root, write, run, head } = fixture(t);
  const capture = snapshotReader(root, { head, workflowFreeHead: head });
  const original = readFileSync(join(root, ".git/index"));
  const time = new Date("2020-02-02T02:02:02Z");
  const trees = new Set();
  for (const content of ["two", "six", "ten"]) {
    write("src/main.js", content);
    utimesSync(join(root, "src/main.js"), time, time);
    write(".workflow/ignored.txt", content);
    if (content === "six") write("more.txt", "added");
    if (content === "ten") unlinkSync(join(root, "more.txt"));
    const tree = capture();
    assert.equal(tree, snapshot(root));
    assert.equal(run("show", tree + ":src/main.js"), content);
    trees.add(tree);
  }
  assert.equal(trees.size, 3);
  assert.deepEqual(readFileSync(join(root, ".git/index")), original);
});

test("未忽略的状态日志不进入对象库，排除范围仅限根 .workflow，兼容 HEAD 的历史跟踪", t => {
  const { root, run, write } = fixture(t);
  write(".gitignore", "*.tmp\n");
  write("src/.workflow/normal.txt", "normal");
  run("add", ".");
  run("commit", "-m", "remove workflow ignore rule");
  const clean = run("rev-parse", "HEAD^{tree}");
  write(".workflow/checks/output.log", "temporary log output\n");
  const log = run("hash-object", ".workflow/checks/output.log");
  assert.equal(snapshot(root), clean);
  assert.throws(() => run("cat-file", "-e", log));
  run("add", ".workflow/checks/output.log");
  run("commit", "-m", "legacy tracked workflow");
  write(".workflow/checks/output.log", "new output");
  assert.equal(snapshot(root), clean);
  assert.equal(snapshot(root, { head: run("rev-parse", "HEAD"), workflowFreeHead: "old" }), clean);
});

test("合并冲突时立即停止，不改变用户索引", t => {
  const { root, run, write } = fixture(t);
  run("checkout", "-b", "disagree");
  write("src/main.js", "left\n");
  run("commit", "-am", "left");
  run("checkout", "feature/验收");
  write("src/main.js", "right\n");
  run("commit", "-am", "right");
  assert.throws(() => run("merge", "disagree"));
  const previous = readFileSync(join(root, ".git/index"));
  assert.throws(() => snapshot(root), /合并冲突/);
  assert.deepEqual(readFileSync(join(root, ".git/index")), previous);
});

test("合并读取父提交和树仍拦截跨提交、快照不符和仅暂存区有变更", t => {
  const { root, run, write, head, tree } = fixture(t);
  write("src/main.js", "after\n");
  const expected = snapshot(root);
  run("commit", "-am", "one");
  const first = run("rev-parse", "HEAD");
  const state = { head, regression: { tree: expected } };
  assert.deepEqual(validateCommit(root, state, first), { type: "committed", head: first, tree: expected });
  assert.throws(() => validateCommit(root, { head, regression: { tree } }, first), /回归快照/);
  write("src/main.js", "other\n");
  run("add", "src/main.js");
  write("src/main.js", "after\n");
  assert.throws(() => validateCommit(root, state, first), /暂存区/);
  run("commit", "-m", "two");
  const second = run("rev-parse", "HEAD");
  assert.throws(() => validateCommit(root, state, second), /跨提交/);
});
