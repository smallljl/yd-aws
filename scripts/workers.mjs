import { execFile, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import {
  appendFileSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { digest } from "./assurance.mjs";
import { requireThat } from "./engine.mjs";
import { normalizePath, overlaps } from "./planner.mjs";
import { assertSameCheckout, atomicWrite, git, snapshotReader } from "./repository.mjs";

const execFileAsync = promisify(execFile);
const windows = process.platform === "win32";

function workerTimeout(value = process.env.YD_WORKER_TIMEOUT_MS ?? 30 * 60_000) {
  requireThat(/^(0|[1-9]\d*)$/.test(String(value)) && Number(value) <= 2_147_483_647,
    "成员超时 YD_WORKER_TIMEOUT_MS 必须是 0 至 2147483647 的整数毫秒数，0 表示不限时");
  return Number(value);
}

// 各仓只操作自己的索引。等所有操作都结束才报错，防止项目锁提前释放。
async function completed(operations) {
  const results = await Promise.allSettled(operations);
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  return results.map(result => result.value);
}

function validate(state, command, apply) {
  const batch = state.current;
  requireThat(state.node === "03-implement" && state.status === "running" && batch?.trial,
    "只能在进行中的 03-implement 实验批次运行工作进程");
  requireThat(!batch.execution, "本批已有成功执行记录，请核对补丁并继续验收");
  requireThat(Array.isArray(command) && command.length && command.every(arg =>
    typeof arg === "string" && !arg.includes("\0")) && command[0].trim(), "请显式提供工作进程命令和参数");
  requireThat(typeof apply === "boolean", "apply 只能为布尔值");
  requireThat(["parallel", "serial"].includes(batch.mode) && Array.isArray(batch.tasks) &&
    batch.tasks.length >= 2, "实验需要至少两个代码任务和确定的执行模式");

  const ids = new Set();
  const used = [];
  for (const task of batch.tasks) {
    requireThat(typeof task?.id === "string" && task.id.trim() && !ids.has(task.id) &&
      task.kind === "code" && !task.done && Array.isArray(task.paths) && task.paths.length,
    "需要编号唯一、尚未完成并声明写入路径的代码任务");
    ids.add(task.id);
    const paths = task.paths.map(normalizePath);
    requireThat(paths.every((path, index) => path && !path.split("/").includes(".git") &&
      !overlaps(path, ".workflow") && path === task.paths[index].replaceAll("\\", "/")
        .normalize("NFC").toLowerCase()), "任务路径不合法或指向工作流内部目录");
    requireThat(!paths.some(path => used.some(other => overlaps(path, other))), "实验任务写入范围重叠");
    used.push(...paths);
  }
}

function outputDir(root) {
  let path = root;
  for (const part of [".workflow", "workers"]) {
    path = join(path, part);
    mkdirSync(path, { recursive: true });
    requireThat(realpathSync(path) === path, "工作进程目录不能是符号链接");
  }
  return mkdtempSync(join(path, "run-"));
}

// 不共享主仓的分支、索引或远端。用备用对象库只读访问基线，避免复制全部 Git 历史。
// 进程有普通用户的文件权限，因此必须由用户显式指定可信命令，这里不提供安全沙箱。
function prepare(root, state, dir, baseline, workers) {
  const objects = resolve(root, git(root, ["rev-parse", "--git-path", "objects"])).replaceAll("\\", "/");
  const format = baseline.length === 64 ? "sha256" : "sha1";
  // 检出和生成补丁时沿用项目的行尾设置，避免把整文件换行差异误计为工作量。
  const config = git(root, ["config", "--null", "--get-regexp", "^core\\."]).split("\0")
    .filter(line => /^core\.(autocrlf|eol|safecrlf|filemode|longpaths|ignorecase)\n[\w-]+$/i.test(line))
    .map(line => line.slice(5).replace("\n", " = ")).join("\n");
  const overrides = {};
  for (const name of Object.keys(process.env)) {
    if (/^GIT_/i.test(name)) overrides[name] = undefined;
  }
  overrides.GIT_CEILING_DIRECTORIES = dir;
  return completed(state.current.tasks.map(async (task, index) => {
    const record = { task: task.id, pid: null, startMs: null, endMs: null, exit: null, files: [] };
    workers.push(record);
    const path = join(dir, "task-" + (index + 1));
    mkdirSync(path);
    const env = { ...process.env, ...overrides };
    const run = async (args, extra) => {
      const { stdout } = await execFileAsync("git", args, {
        cwd: path, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
        env: { ...env, GIT_OPTIONAL_LOCKS: "0", ...extra },
      });
      return stdout;
    };
    await run(["init", "-q", "--template=", "--object-format=" + format]);
    const repo = join(path, ".git");
    writeFileSync(join(repo, "objects/info/alternates"), objects + "\n");
    writeFileSync(join(repo, "HEAD"), state.head + "\n");
    appendFileSync(join(repo, "config"), "\n[core]\nsymlinks = false\n" + config + "\n");
    await run(["read-tree", "--reset", "-u", baseline]);
    return { task, path, record, run, env };
  }));
}

// 程序可能再启动编译器等子进程。先终止整个进程树，不能在父进程退出后再按 PID 寻找后代。
async function stopWorker(child, record) {
  try {
    if (windows) {
      const taskkill = join(process.env.SystemRoot, "System32", "taskkill.exe");
      await execFileAsync(taskkill, ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true, timeout: 5000,
      });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    // 没有结束整个进程树的权限时，至少回收直属成员，留下需要人工核对的提示。
    if (child.exitCode === null && child.signalCode === null) {
      record.stopWarning = "无法确认子进程是否全部退出，请核对成员日志和 PID " + child.pid;
      child.kill("SIGKILL");
    }
  }
}

async function execute(job, batch, command, preamble, timeoutMs, signal) {
  signal.throwIfAborted();
  const { task, record, path, env } = job;
  const input = preamble + JSON.stringify({ task, feature: batch.feature, batch: batch.batch }) + "\n";
  const log = openSync(path + ".log", "wx");
  try {
    const child = spawn(command[0], command.slice(1), {
      cwd: path, env, stdio: ["pipe", log, log], windowsHide: true, shell: false, detached: !windows,
    });
    record.startMs = Date.now();
    record.pid = child.pid ?? null;
    let failure;
    let stopping;
    const stop = () => {
      if (stopping || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
      record.timedOut = !signal.aborted;
      failure = signal.reason ?? new Error("超时，已达到 " + timeoutMs + " 毫秒");
      stopping = stopWorker(child, record);
    };
    const timer = timeoutMs ? setTimeout(stop, timeoutMs) : undefined;
    signal.addEventListener("abort", stop, { once: true });
    // 写入管道时进程可能已退出。等 close 再报告，避免并行兄弟还在运行时释放锁。
    await new Promise(resolveExit => {
      child.on("error", error => { failure ??= error; });
      child.stdin.on("error", error => { failure ??= error; });
      child.once("close", (code, exitSignal) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        record.exit = code;
        if (exitSignal) record.signal = exitSignal;
        record.endMs = Date.now();
        resolveExit();
      });
      child.stdin.end(input);
    });
    await stopping;
    requireThat(record.exit === 0 && !failure,
      task.id + " 进程失败，" + (record.signal || "退出码 " + record.exit) +
      (failure ? "，" + failure.message : "") + (record.stopWarning ? "，" + record.stopWarning : ""));
  } finally {
    closeSync(log);
  }
}

async function collect({ task, path, record, run }, baseline) {
  requireThat(realpathSync(path) === path && lstatSync(join(path, ".git")).isDirectory(),
    "工作进程改变了隔离仓库目录");
  // 独立复建索引，进程内自行暂存、忽略标记或同大小同时间的改动都不能隐藏真实差异。
  const env = { GIT_INDEX_FILE: join(path, ".git", "index-result") };
  await run(["read-tree", baseline], env);
  await run(["add", "-A", "--", "."], env);
  const diff = ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-renames"];
  const [raw, others] = await completed([
    run([...diff, "--raw", "-z", baseline, "--"], env),
    run(["ls-files", "--others", "-z"], env),
  ]);
  const rows = raw.split("\0");
  const ignored = others.split("\0").filter(Boolean);
  for (let i = 0; i < rows.length - 1; i += 2) record.files.push(rows[i + 1]);
  record.files.push(...ignored);
  requireThat(record.files.length, task.id + " 未产生文件变更");
  for (const file of record.files) {
    const allowed = task.paths.some(scope => {
      const name = scope.replaceAll("\\", "/");
      return file === name || file.startsWith(name + "/");
    });
    requireThat(allowed && normalizePath(file) && !file.includes("\\"), task.id + " 越界写入 " + file);
  }
  requireThat(!ignored.length, task.id + " 产生了 Git 忽略的文件 " + ignored[0]);
  for (let i = 0; i < rows.length - 1; i += 2) {
    requireThat(/^:(?:100(?:644|755)|000000) (?:100(?:644|755)|000000) /.test(rows[i]),
      "只允许普通文件变更 " + rows[i + 1]);
  }
  const patch = path + ".patch";
  await run([...diff, "--binary", "--full-index", "--no-color", "--src-prefix=a/", "--dst-prefix=b/",
    "--output=" + patch, baseline, "--"], env);
  return readFileSync(patch);
}

// 两个独立补丁即使路径不重叠，合并后的忽略或转换规则仍可能改变另一项的快照。
// 仅在规则变化时检出候选树，按主仓的 HEAD 重新收集文件，提前发现被隐藏的新增文件。
function checkMergedRules(root, dir, state, report, index) {
  const files = report.workers.flatMap(worker => worker.files);
  const ignoreChanged = files.some(file => /(?:^|\/)\.gitignore$/i.test(file));
  if (!ignoreChanged && !files.some(file => /(?:^|\/)\.gitattributes$/i.test(file))) return;
  const path = join(dir, "candidate");
  mkdirSync(path);
  const env = {
    GIT_DIR: git(root, ["rev-parse", "--absolute-git-dir"]),
    GIT_WORK_TREE: path,
    GIT_INDEX_FILE: index,
  };
  git(path, ["checkout-index", "--all"], env);
  git(path, ["read-tree", state.head], env);
  git(path, ["add", "-A", "--", "."], env);
  requireThat(git(path, ["write-tree"], env) === report.expectedTree,
    "合并后的 Git 规则使快照与补丁不一致，请核对 .gitignore 和 .gitattributes");
  if (ignoreChanged) {
    // 历史忽略文件只在主仓存在。仅用路径逐一复查，避免把本地配置内容写进对象库。
    const ignored = git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z",
      "--", ".", ":(top,exclude,glob)[.]workflow/**"], { GIT_INDEX_FILE: index });
    if (ignored) {
      const result = spawnSync("git", ["check-ignore", "--no-index", "--stdin", "-z"], {
        cwd: path, env: { ...process.env, ...env, GIT_OPTIONAL_LOCKS: "0" },
        windowsHide: true, input: ignored, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
      });
      requireThat(result.status === 0 && result.stdout === ignored,
        "无法确认本地忽略文件仍被排除，已停止合入，请核对 .gitignore");
    }
  }
  return path;
}

function cleanJobs(jobs, dir, candidate) {
  const paths = jobs.map(job => job.path);
  if (candidate) paths.push(candidate);
  for (const path of paths) {
    requireThat(realpathSync(dir) === dir && dirname(path) === dir && realpathSync(path) === path,
      "临时工作区路径异常，已停止清理");
    rmSync(path, { recursive: true, maxRetries: 3 });
    if (path !== candidate) rmSync(path + ".patch", { force: true });
  }
}

// 调用方持有项目锁，只有所有成员通过、主仓未漂移时才允许合并。
export async function runWorkers(root, state, command, { apply = false, preamble = "", timeoutMs } = {}) {
  validate(state, command, apply);
  const limit = workerTimeout(timeoutMs);
  root = realpathSync(root);
  assertSameCheckout(root, state);
  const staged = () => digest(git(root, ["ls-files", "--stage", "-z"]));
  const originalIndex = staged();
  const capture = snapshotReader(root, state);
  const baseline = capture();
  const batch = state.current;
  requireThat(batch.trial.tree === baseline,
    "实验派发后的工作区与基线不一致");
  const dir = outputDir(root);
  const patch = join(dir, "merged.patch");
  const report = {
    baseline, expectedTree: null, patch: relative(root, patch).replaceAll("\\", "/"), applied: false,
    commandDigest: digest(JSON.stringify(preamble ? [command, preamble] : command)), timeoutMs: limit, workers: [],
  };
  const save = extra => atomicWrite(join(dir, "execution.json"), JSON.stringify({ ...report, ...extra }, null, 2));
  try {
    const start = performance.now();
    const jobs = await prepare(root, state, dir, baseline, report.workers);
    const prepared = performance.now();
    const controller = new AbortController();
    const interrupt = () => controller.abort(new Error("收到中断信号，已停止本批成员"));
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", interrupt);
    try {
      const run = job => execute(job, batch, command, preamble, limit, controller.signal);
      if (batch.mode === "parallel") await completed(jobs.map(run));
      else for (const job of jobs) await run(job);
      controller.signal.throwIfAborted();
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    }

    const executed = performance.now();
    const patches = await completed(jobs.map(job => collect(job, baseline)));
    const combined = Buffer.concat(patches);
    report.patchDigest = digest(combined);
    writeFileSync(patch, combined, { flag: "wx" });
    const collected = performance.now();
    // 先用私有索引做完整合并，按 Git 树校验结果。真实暂存区全程不参与合并。
    const env = { GIT_INDEX_FILE: join(dir, "index") };
    const args = ["apply", "--whitespace=nowarn"];
    git(root, ["read-tree", baseline], env);
    git(root, [...args, "--cached", patch], env);
    report.expectedTree = git(root, ["write-tree"], env);
    const candidate = checkMergedRules(root, dir, state, report, env.GIT_INDEX_FILE);
    git(root, ["read-tree", baseline], env);
    assertSameCheckout(root, state);
    requireThat(staged() === originalIndex && capture() === baseline,
      "进程运行期间主工作区或暂存区有变化，已停止合并");
    // read-tree 只载入对象和模式，--index 还需要与工作树匹配的文件时间及大小。
    git(root, ["update-index", "--refresh"], env);
    git(root, [...args, "--index", "--check", patch], env);
    if (apply) {
      git(root, [...args, "--index", patch], env);
      report.applied = true;
      requireThat(capture() === report.expectedTree && staged() === originalIndex,
        "合并后工作区或暂存区与预期不一致，请核对主仓和补丁");
    }
    report.durationMs = {
      prepare: Math.round(prepared - start), execute: Math.round(executed - prepared),
      collect: Math.round(collected - executed), mergeCheck: Math.round(performance.now() - collected),
    };
    save();
    // 合入后基线已经变化。清理失败不能覆盖成功证据，否则原批次无法继续，也无法重试。
    try {
      rmSync(env.GIT_INDEX_FILE, { force: true });
      cleanJobs(jobs, dir, candidate);
    } catch (error) {
      console.warn("成员结果已保存，请核对并清理临时工作区 " +
        relative(root, dir).replaceAll("\\", "/") + "，保留补丁、日志和执行记录。" + error.message);
    }
    return report;
  } catch (error) {
    save({ error: error.message });
    throw new Error(error.message + "。工作记录保留在 " + relative(root, dir).replaceAll("\\", "/"), { cause: error });
  }
}
