import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkEvidence, checkProgress } from "./assurance.mjs";
import { readCheckPolicy } from "./check-policy.mjs";
import { readProbe, verifyCachedAccess } from "./review-access.mjs";
import { resolveCodex } from "./codex-review.mjs";
import { requireThat } from "./engine.mjs";
import { planBatch } from "./planner.mjs";
import { git, identity, readState } from "./repository.mjs";
import { readSpecs } from "./specs.mjs";
import { forecastTrials } from "./trial-planning.mjs";

// 仅在主动体检时读取 Git 和原始凭证，不在每秒轮询时运行，也不执行项目脚本。
export function doctor(root) {
  const checks = [];
  const add = (id, level, message) => { checks.push({ id, level, message }); };
  const inspect = (id, action, severity = "error") => {
    try {
      const message = action();
      if (message) add(id, "pass", message);
    } catch (error) {
      add(id, severity, error.message);
    }
  };
  const probe = (file, args) => spawnSync(file, args,
    { cwd: root, windowsHide: true, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  add("node", Number(process.versions.node.split(".")[0]) >= 20 ? "pass" : "error", process.version + "，要求 Node.js 20+");
  let repo;
  inspect("git", () => {
    repo = identity(root);
    return repo.branch + " · " + repo.head.slice(0, 10);
  });
  if (repo) {
    inspect("workspace", () => {
      requireThat(!git(root, ["ls-files", "--unmerged"]), "请先解决 Git 合并冲突");
      requireThat(!git(root, ["ls-files", "--", ".workflow"]), ".workflow/ 已被跟踪，请核对后移出 Git 索引");
      const ignored = probe("git", ["check-ignore", "--quiet", "--", ".workflow/state.json"]);
      requireThat(ignored.status === 0, "请将 .workflow/ 加入项目 .gitignore，避免提交运行日志");
      return "无合并冲突，工作流记录已排除";
    });
    inspect("changes", () => {
      const files = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--no-renames"])
        .split("\0").filter(Boolean);
      if (files.length) return add("changes", "warn", "有 " + files.length + " 项本地变更，请核对归属");
      return "工作区干净";
    });
  }
  let state;
  inspect("checkpoint", () => {
    const dir = join(root, ".workflow");
    requireThat(!lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink(), ".workflow 不能是符号链接");
    state = readState(root);
    if (!state) return add("checkpoint", "info", "尚未初始化，核对体检结果后执行 init");
    requireThat(!repo || state.branch === repo.branch || state.status === "done", "断点在分支 " + state.branch);
    if (repo && state.head !== repo.head && state.status !== "done") {
      requireThat(state.node === "09-commit", "HEAD 偏离断点，请核对提交归属");
      add("head", "warn", "检测到待核验的提交，运行 next 校验父提交和回归快照");
    }
    if (state.status === "blocked") add("resume", "warn", state.reason + "。解决后运行 resume --note");
    return state.node + " · " + state.status;
  });
  if (state) {
    let evidenceOk = false;
    inspect("evidence", () => {
      const { verified, legacy } = checkEvidence(root, state, { all: true });
      evidenceOk = true;
      if (legacy) add("legacy", "warn", legacy + " 份历史证据没有摘要，只能确认文件存在");
      return "核验通过 " + verified + " 份日志与审查报告";
    });
    const reviews = [...state.commits.map(item => item.review), state.review, state.delivery.review].filter(Boolean);
    if (reviews.length && evidenceOk) {
      const unique = [...new Map(reviews.map(r => [r.file, r])).values()];
      inspect("reads", () => {
        let verified = 0;
        const simulated = [];
        const unknown = [];
        for (const review of unique) {
          const raw = JSON.parse(readFileSync(join(root, review.file), "utf8"));
          const name = review.scope === "branch" ? "分支终审" : review.file.split("/").at(-1);
          if (review.simulated || raw.simulated || raw.report?.summary?.startsWith("模拟报告")) {
            simulated.push(name);
            continue;
          }
          if (!review.access || raw.source !== "codex-read-trace-v1") {
            unknown.push(name);
            continue;
          }
          requireThat(isDeepStrictEqual(raw.access, review.access) && raw.tree === review.tree,
            name + " 的独立读仓记录与原报告不一致");
          const base = review.scope === "branch" ? state.base : review.access.base;
          verifyCachedAccess(review.access, readProbe(root, base, review.tree));
          verified++;
        }
        const messages = [verified + " / " + unique.length + " 份报告含独立读仓记录"];
        if (simulated.length) messages.push("模拟审查不计入独立读仓（" + simulated.join("、") + "）");
        if (unknown.length) messages.push("缺少可核验的审查来源（" + unknown.join("、") + "）");
        if (messages.length > 1) return add("reads", "warn", messages.join("，"));
        return messages[0] + "，已复核 Git 对象";
      });
    }
    if (repo && state.node === "09-commit" && state.head === repo.head) {
      inspect("staging", () => {
        const changes = git(root, ["diff", "--cached", "--name-only", "-z", state.regression.tree, "--"]);
        if (changes) return add("staging", "warn", "暂存区与回归快照不一致，请按文件暂存并执行 precommit");
        return "暂存区与回归快照一致，提交前请执行 precommit 核对工作区";
      });
    }
  }
  let forecast;
  inspect("specs", () => {
    const features = readSpecs(root, state);
    if (state?.status === "running" && state.node !== "07-consolidate") checkProgress(state, features);
    const plan = planBatch(features, { agents: !!state?.agents });
    requireThat(plan.status !== "blocked", plan.reason);
    if (!features.length) return add("specs", "warn", "请在 specs/features/<功能>/tasks.md 拆分任务并注明 AC");
    const pending = features.flatMap(f => f.tasks.filter(task => !task.done));
    if (pending.length) forecast = forecastTrials(features, state ?? {});
    const missing = pending.filter(task => !task.ac.length);
    requireThat(!missing.length, "缺少验收编号 " + missing.map(task => task.id).join("、"));
    if (pending.some(task => task.kind === "code" && !task.paths.length)) {
      add("paths", "warn", "部分代码任务未声明写入范围，只能串行");
    }
    return features.length + " 个功能，" + pending.length + " 项待办，依赖校验通过";
  });
  inspect("policy", () => {
    const policy = readCheckPolicy(root);
    if (state && state.status !== "done" && JSON.stringify(state.checkPolicy ?? null) !== JSON.stringify(policy)) {
      return add("policy", "warn", "项目检查配置已变化，本轮继续使用初始化时的命令，下一轮重新加载");
    }
    if (!policy) return add("policy", "info", "未指定 workflow.checks.json，由宿主选择并核对测试命令");
    if (state?.status === "done") {
      const changed = ["full", "audit"].filter(phase =>
        !isDeepStrictEqual(state.delivery[phase]?.command, policy[phase]));
      if (changed.length) {
        add("previous-policy", "warn",
          "上轮 " + changed.join("、") + " 命令与当前配置不同。新配置从下一轮生效，历史结果保留原覆盖范围");
      }
    }
    const host = ["batch", "regression"].filter(phase => policy[phase] === "host");
    if (host.length) return "已固定全测和审计命令，" + host.join("、") + " 由宿主按验收条件选择";
    return "已配置批测、回归、全测和审计命令";
  });
  inspect("codex", () => {
    const cli = resolveCodex();
    if (process.platform !== "win32") {
      const found = (process.env.PATH || "").split(":").some(dir => dir && existsSync(join(dir, "codex")));
      requireThat(found, "未找到 Codex CLI，请在独立审查前安装并登录");
    }
    if (cli.bundled === false) return add("codex", "warn", "仅找到单独的 Codex 主程序，请核对独立读仓工具是否可用");
    return "已发现 " + cli.file + "，未调用模型或验证登录";
  }, "warn");
  const errors = checks.filter(item => item.level === "error").length;
  const warnings = checks.filter(item => item.level === "warn").length;
  return { ok: errors === 0, errors, warnings, checks, ...(forecast ? { forecast } : {}) };
}
