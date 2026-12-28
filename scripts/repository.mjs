import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { nodes } from "../workflow.config.mjs";
import { requireThat } from "./engine.mjs";

export function git(root, args, extra = {}) {
  const result = spawnSync("git", args, {
    cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", ...extra },
  });
  requireThat(result.status === 0, result.error?.message || result.stderr?.trim() || "Git 操作失败");
  return result.stdout.trimEnd();
}

export function identity(root) {
  // 先取提交，再打开符号引用输出，完整分支名可区分同名标签与分离 HEAD。
  const lines = git(root, ["rev-parse", "--show-toplevel", "HEAD^{commit}", "--symbolic-full-name", "HEAD"])
    .split(/\r?\n/);
  const ref = lines.pop();
  const head = lines.pop();
  const top = lines.join("\n");
  requireThat(top && head, "请核对项目根目录和 HEAD");
  requireThat(realpathSync(top) === realpathSync(root), "--project 应传入 Git 根目录");
  requireThat(ref.startsWith("refs/heads/"), "请先切到项目的开发分支");
  return { head, branch: ref.slice("refs/heads/".length) };
}

export function assertSameCheckout(root, state) {
  const current = identity(root);
  requireThat(current.head === state.head && current.branch === state.branch,
    "执行过程中分支或 HEAD 发生变化，请核对原断点后重试");
}

export function compareBase(root, base) {
  const commit = git(root, ["rev-parse", "--verify", "--end-of-options", base + "^{commit}"]);
  return git(root, ["merge-base", "HEAD", commit]);
}

// 临时索引从 HEAD 重建。暂存、未暂存和未跟踪文件共同形成一棵树，不改用户的暂存区。
// 与直接对文件内容求摘要相比，Git tree 可以和最终提交做精确比较（含文件模式与删除）。
export function snapshot(root, state) {
  return captureTree(root, state);
}

// 同一次校验前后都要重新扫工作区。只复用 read-tree 刚生成的空白基线索引，
// 不保留 git add 后的文件时间、大小或内容，不读取项目提供的缓存。
export function snapshotReader(root, state) {
  const baseline = {};
  return () => captureTree(root, state, baseline);
}

function captureTree(root, state, baseline) {
  // 仅对已核实无运行目录的不可变提交省掉 git rm。旧状态和独立调用保留兼容路径。
  const pinned = state?.workflowFreeHead === state?.head && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(state?.head);
  // 普通仓库可直接定位临时索引。链接工作树和显式 Git 目录交给 Git 自行解析。
  const directory = resolve(root, ".git");
  const name = "index-dynamic-" + randomUUID();
  const index = !process.env.GIT_DIR && lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()
    ? join(directory, name)
    : resolve(root, git(root, ["rev-parse", "--git-path", name]));
  const env = { GIT_INDEX_FILE: index };
  try {
    requireThat(!git(root, ["ls-files", "--unmerged"]), "请先解决 Git 合并冲突");
    if (pinned && baseline?.head === state.head) {
      writeFileSync(index, baseline.bytes, { flag: "wx" });
    } else {
      git(root, ["read-tree", pinned ? state.head : "HEAD"], env);
      if (pinned && baseline && lstatSync(index).size <= 16 * 1024 * 1024) {
        baseline.bytes = readFileSync(index);
        baseline.head = state.head;
      }
    }
    // 避免把运行日志和历史报告写入对象库。HEAD 曾经跟踪过该目录时仍要清理索引。
    git(root, ["add", "-A", "--", ".", ":(top,exclude,glob)[.]workflow/**"], env);
    if (!pinned) git(root, ["rm", "-r", "--cached", "--ignore-unmatch", "--", ".workflow"], env);
    return git(root, ["write-tree"], env);
  } finally {
    rmSync(index, { force: true });
    rmSync(index + ".lock", { force: true });
  }
}

export function changedLines(root, head, tree) {
  const stats = git(root, ["diff", "--numstat", "--no-renames", "-z", head, tree, "--"]);
  return stats.split("\0").filter(Boolean).reduce((total, row) => {
    const [added, removed] = row.split("\t");
    requireThat(added !== "-", "发现二进制改动，需人工核对审查范围");
    return total + Number(added) + Number(removed);
  }, 0);
}

export function validateCommit(root, state, head) {
  requireThat(head !== state.head, "还没有产生提交，请核对 git status 并完成本次本地提交");
  const [parents, tree] = git(root, ["show", "-s", "--no-notes", "--no-show-signature", "--format=%P%x00%T", head])
    .split("\0");
  requireThat(parents === state.head, "本次提交应直接接在审查基线之后，不能跨提交或合并");
  requireThat(tree === state.regression?.tree, "新提交的内容与回归快照不一致，暂停核对");
  requireThat(snapshot(root) === tree && !git(root, ["diff", "--cached", "--name-only", head]),
    "工作区或暂存区还有变化，请先核对");
  return { type: "committed", head, tree };
}

export function atomicWrite(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, text, { encoding: "utf8", flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function readState(root, { allowLegacy = false } = {}) {
  const path = join(root, ".workflow", "state.json");
  if (!existsSync(path)) return null;
  const state = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  if (allowLegacy && state.version === 2) return state;
  requireThat(state.version === "dynamic-js/1" && Object.hasOwn(nodes, state.node),
    "检测到其他版本或未知断点，已保留原状态。请在独立工作区初始化，plan 仍可只读预览。");
  requireThat(state.run === undefined || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(state.run),
    "运行编号无效，已保留状态供核对");
  return state;
}

export function withLock(root, action) {
  const dir = join(root, ".workflow");
  mkdirSync(dir, { recursive: true });
  requireThat(realpathSync(dir) === join(realpathSync(root), ".workflow"), "运行目录不能是符号链接");
  const lock = join(dir, "dynamic.lock");
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const pid = Number(readFileSync(lock, "utf8"));
    requireThat(Number.isSafeInteger(pid) && pid > 0, "锁文件异常，请核对 " + lock);
    try {
      process.kill(pid, 0);
    } catch (probe) {
      if (probe.code !== "ESRCH") throw probe;
      // 异常退出留下的旧锁。不跨进程删除其他持有者的锁。
      const stale = lock + "." + pid + ".stale";
      renameSync(lock, stale);
      rmSync(stale);
      return withLock(root, action);
    }
    throw new Error("另一个调度器正在写入，进程号 " + pid);
  }
  // 成员进程异步结束前也必须保留主仓锁，避免 next/fallback 读到半成品。
  const release = () => rmSync(lock, { force: true });
  let result;
  try {
    result = action();
  } catch (error) {
    release();
    throw error;
  }
  if (result && typeof result.then === "function") return Promise.resolve(result).finally(release);
  release();
  return result;
}
