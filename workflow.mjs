#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { nodes } from "./workflow.config.mjs";
import { assessProject, inheritAssessments } from "./scripts/assessment.mjs";
import { describe, initialState, requireThat, transition } from "./scripts/engine.mjs";
import { demo } from "./scripts/demo.mjs";
import { ensureBatch, nextEvent, schedule, verify, assertCleanDelivery, renderDelivery, renderArtifacts } from "./scripts/actions.mjs";
import { assertSameCheckout, atomicWrite, compareBase, git, identity, readState, snapshotReader, withLock } from "./scripts/repository.mjs";
import { completedTasks, precommit, checkProgress } from "./scripts/assurance.mjs";
import { readSpecs } from "./scripts/specs.mjs";
import { readCheckPolicy, requiredCheck } from "./scripts/check-policy.mjs";
import { doctor } from "./scripts/doctor.mjs";
import { forecastTrials } from "./scripts/trial-planning.mjs";
import { runReview } from "./scripts/codex-review.mjs";
import { deriveExperience, learningSummary, renderExperience } from "./scripts/experience.mjs";

const source = dirname(fileURLToPath(import.meta.url));
const booleanOptions = new Set([
  "full", "agents", "serial", "failure", "dry-run", "new-run", "ignore-experience",
  "compare", "experiment", "apply", "codex", "track", "no-track", "rehearsal",
]);
function parse(argv) {
  const options = {};
  let command = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--") { command = argv.slice(index + 1); break; }
    requireThat(arg.startsWith("--"), "无法识别参数 " + arg);
    const equal = arg.indexOf("=");
    const key = arg.slice(2, equal < 0 ? undefined : equal);
    if (booleanOptions.has(key)) {
      requireThat(equal < 0, "布尔选项无需附值 " + key);
      options[key] = true;
    } else {
      const value = equal < 0 ? argv[++index] : arg.slice(equal + 1);
      requireThat(value && !value.startsWith("--"), "缺少参数值 --" + key);
      options[key] = value;
    }
  }
  return { options, command };
}

const help = `yd dynamic workflow · Node.js 20+

node workflow.mjs check
node workflow.mjs doctor --project <项目>
node workflow.mjs forecast --project <项目>
node workflow.mjs precommit --project <项目>
node workflow.mjs demo [--serial] [--failure] [--commit task|feature]
node workflow.mjs plan --project <项目> [--agents|--serial] [--compare] [--ignore-experience]
node workflow.mjs init --project <项目> [--commit feature|task] [--base main] [--agents|--serial] [--experiment|--track|--no-track] [--new-run] [--ignore-experience]
node workflow.mjs workers --project <项目> [--apply] -- <可信程序> <参数...>
node workflow.mjs workers --project <项目> [--apply] --codex
node workflow.mjs learn --project <项目>
node workflow.mjs score --project <项目>
node workflow.mjs status --project <项目>
node workflow.mjs dispatch --project <项目> [--full]
node workflow.mjs next --project <项目> [--result pass|fail|blocked] [--note "..."]
node workflow.mjs verify --project <项目> [--kind audit] -- <程序> <参数...>
node workflow.mjs review --project <项目> [--dry-run]
node workflow.mjs fallback --project <项目> --note "成员失败，主会话接续"
node workflow.mjs retest --project <项目>
node workflow.mjs block --project <项目> --reason "..."
node workflow.mjs resume --project <项目> --note "..."

省略 --project 时使用当前目录。plan 是只读预览。
forecast 只读预演剩余任务在新一轮的串并行配对，兼容旧版项目，不计入实测。
--agents --track 持续采集已交付的业务对照，下一轮可用 --no-track 关闭。score 只读复核长期并行收益。
init --rehearsal 仅用于隔离演练，本轮只接收模拟审查且不计入真实收益。新轮次不会继承此选项。
dispatch 输出指令供 AI 宿主执行。git commit 由宿主执行，next 校验结果。
workers 在独立工作区执行显式命令，默认仅生成补丁。--apply 会合入工作区，不暂存或提交。
--codex 显式调用本机 Codex，每个任务一次，会使用模型额度。
verify 直接调用程序，不经过 shell。Windows 可用 node 或 powershell.exe 运行组合检查脚本。
`;

function output(value) { console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2)); }
function persist(root, state) {
  for (const [file, content] of Object.entries({ ...renderArtifacts(state), ...renderExperience(state) })) {
    atomicWrite(join(root, ".workflow", file), content);
  }
  if (state.status === "done") {
    if (state.experiment || state.assessment || state.assessmentSources?.length) {
      state.assessment = assessProject(root, state);
    }
    atomicWrite(join(root, ".workflow", "delivery.md"), renderDelivery(state));
  }
  atomicWrite(join(root, ".workflow", "state.json"), JSON.stringify(state, null, 2) + "\n");
}

async function main() {
  const [command = "help", ...argv] = process.argv.slice(2);
  if (command === "help" || command === "--help") return output(help);
  const { options, command: executable } = parse(argv);
  const root = resolve(options.project || ".");
  const allowed = {
    doctor: ["project"], precommit: ["project"], forecast: ["project"],
    check: [], demo: ["serial", "failure", "commit"], plan: ["project", "agents", "serial", "compare", "ignore-experience"],
    workers: ["project", "apply", "codex"],
    init: ["project", "agents", "serial", "experiment", "track", "no-track", "commit", "base",
      "new-run", "ignore-experience", "rehearsal"],
    status: ["project"], learn: ["project"], score: ["project"],
    dispatch: ["project", "full"], next: ["project", "result", "note"],
    verify: ["project", "kind"], review: ["project", "dry-run"],
    fallback: ["project", "note"], retest: ["project"], block: ["project", "reason"],
    resume: ["project", "note"],
  };
  requireThat(Object.hasOwn(allowed, command), "未知命令 " + command);
  for (const key of Object.keys(options)) requireThat(allowed[command].includes(key), "本命令不支持 --" + key);
  requireThat(["verify", "workers"].includes(command) || !executable.length, "只有 verify 和 workers 可执行外部程序");
  requireThat(!(options.serial && options.agents), "--serial 与 --agents 不能同时使用");
  requireThat(!options.experiment || options.agents, "对照只适用于具备隔离执行能力的宿主，请显式使用 --agents --experiment");
  requireThat([options.track, options["no-track"], options.experiment].filter(Boolean).length <= 1,
    "--experiment、--track 与 --no-track 不能同时使用");
  requireThat(!options.track || options.agents, "首次开启持续对照请显式使用 --agents --track");
  if (command === "forecast") {
    const state = readState(root, { allowLegacy: true });
    const legacy = state?.version === 2;
    const preview = forecastTrials(readSpecs(root), legacy ? {} : state ?? {});
    return output({ ...preview, legacy, tracking: !legacy && !!state?.tracking });
  }
  if (command === "score") {
    const state = readState(root);
    requireThat(state, "尚未初始化，没有可复核的已交付对照");
    return output(assessProject(root, state));
  }
  if (command === "doctor") {
    const report = doctor(root);
    if (!report.ok) process.exitCode = 2;
    return output(report);
  }
  if (command === "precommit") return output(precommit(root, readState(root), identity(root)));
  if (command === "check") {
    for (const id of Object.keys(nodes)) {
      requireThat(existsSync(join(source, ".claude", "agents", nodes[id].role + ".md")), "缺少角色 " + id);
    }
    // 命令行检查只使用 Node.js，React 构建由 npm run check 另行验证。
    const sample = demo({ failure: true });
    requireThat(sample.status === "done", "示例工作流未能完成交付");
    return output("工作流配置、角色和示例执行检查通过");
  }
  if (command === "demo") return output(demo(options));
  if (command === "plan") {
    // 允许在原 Better Stack 的旧版断点旁只读预览。
    const saved = readState(root, { allowLegacy: true });
    const state = saved?.version === 2 ? null : saved;
    return output(schedule(root, {
      ...state, agents: options.serial ? false : options.agents || state?.agents || false,
      experienceEnabled: options["ignore-experience"] ? false : state?.experienceEnabled,
    }, { compare: options.compare }));
  }
  if (command === "status" || command === "dispatch" || command === "learn") {
    const state = readState(root);
    requireThat(state, "尚未初始化，请运行 init");
    if (command === "learn") {
      const profile = deriveExperience(state);
      return output({
        ...learningSummary(state, profile), profile, assessment: state.assessment, tracking: !!state.tracking,
        note: "经验仅用于后续取批，检查入口需按当前任务核对后执行。",
      });
    }
    const info = { ...describe(state), requiredCheck: requiredCheck(state) };
    if (command === "dispatch" && state.node === "02-plan" && state.status === "running") {
      info.preview = schedule(root, state, { compare: true });
    }
    if (options.full) info.roleInstructions = readFileSync(join(source, ".claude", "agents", info.role + ".md"), "utf8");
    return output(info);
  }
  return withLock(root, async () => {
    const repo = identity(root);
    let state = readState(root);
    if (command === "init") {
      if (state && !options["new-run"]) {
        requireThat(!options.rehearsal || state.rehearsal, "不能将已有轮次改为隔离演练");
        requireThat(!(options.track && !state.tracking) && !(options["no-track"] && state.tracking),
          "进行中的对照设置保持不变，请在交付后用 init --new-run 切换");
        requireThat(!options.experiment || state.experiment, "已有轮次不能中途开启对照，请交付后用 init --new-run --agents --experiment");
        return output(describe(state));
      }
      requireThat(!options["new-run"] || state?.status === "done", "只有已交付的工作流可用 --new-run 开启下一轮，进行中的断点会保留");
      requireThat(!git(root, ["ls-files", "--", ".workflow"]), "请先将运行状态 .workflow/ 从 Git 跟踪中移除");
      const previous = state;
      state = initialState({
        ...repo, mode: options.commit || previous?.mode, agents: !options.serial && Boolean(options.agents || previous?.agents),
        base: options.base ? compareBase(root, options.base) : repo.head,
      });
      state.run = randomUUID();
      if (options.rehearsal) state.rehearsal = true;
      state.tracking = !!(options.track || (previous?.tracking && !options.serial && !options["no-track"] && !options.experiment));
      state.experiment = Boolean(options.experiment || state.tracking);
      if (!git(root, ["ls-tree", "--name-only", repo.head, "--", ".workflow"])) {
        state.workflowFreeHead = repo.head;
      }
      state.initialDone = completedTasks(readSpecs(root));
      state.checkPolicy = readCheckPolicy(root);
      state.experienceEnabled = !options["ignore-experience"];
      if (previous) {
        state.experienceBase = deriveExperience(previous);
        const archive = randomUUID();
        const text = JSON.stringify(previous, null, 2) + "\n";
        atomicWrite(join(root, ".workflow", "runs", archive + ".json"), text);
        inheritAssessments(state, previous, archive, text);
      }
      state = transition(state, { type: "init" });
      persist(root, state);
      return output(describe(state));
    }
    requireThat(state, "尚未初始化，请运行 init");
    requireThat(command === "resume" || state.status === "running", "当前已暂停或结束，请先查看 status");
    requireThat(repo.branch === state.branch, "工作分支已变化，请回到 " + state.branch);
    const acceptingCommit = state.node === "09-commit" && command === "next" && (!options.result || options.result === "pass");
    requireThat(repo.head === state.head || acceptingCommit, "HEAD 与断点基线不同，请核对提交归属");
    let event;
    if (command === "next") event = nextEvent(root, state, repo.head, options);
    else if (command === "workers") {
      requireThat(state.node === "03-implement" && state.current?.trial && !state.current.execution,
        "仅支持未执行的对照批次。请在初始化时使用 --agents --experiment");
      requireThat(!options.codex || !executable.length, "--codex 与自定义命令不能同时使用");
      requireThat(options.codex || executable.length, "请用 -- 显式指定可信成员程序和参数，或使用 --codex");
      ensureBatch(root, state);
      const { runWorkers } = await import("./scripts/workers.mjs");
      const worker = options.codex
        ? (await import("./scripts/codex-worker.mjs")).codexWorker(state.current)
        : { command: executable };
      try {
        const execution = await runWorkers(root, state, worker.command, {
          apply: !!options.apply, preamble: worker.preamble,
        });
        assertSameCheckout(root, state);
        event = { type: "workers", execution, note: execution.applied ? "成员结果已合入，待核对" : "已生成待核对补丁 " + execution.patch };
      } catch (error) {
        persist(root, transition(state, { type: "workers-failed", note: "成员执行未完成，请核对工作区和本机日志" }));
        throw error;
      }
    } else if (command === "verify") {
      requireThat(state.status === "running", "当前已暂停或结束");
      event = verify(root, state, executable, options.kind);
    } else if (command === "review") {
      requireThat(state.status === "running" && ["04-review", "10-deliver"].includes(state.node), "当前不在审查节点");
      requireThat(!(state.node === "10-deliver" ? state.delivery.review : state.review), "当前提交点已有审查结果");
      checkProgress(state, readSpecs(root, state));
      const capture = snapshotReader(root, state);
      const tree = capture();
      if (state.node === "10-deliver") {
        assertCleanDelivery(root, state, tree);
        requireThat(state.delivery.full?.tree === tree, "先通过当前快照的全量测试");
      }
      try {
        const review = runReview(root, state, tree, { dryRun: options["dry-run"] });
        if (options["dry-run"]) return output(review);
        assertSameCheckout(root, state);
        requireThat(capture() === tree, "审查过程中工作区有变更，请核对报告范围");
        event = { type: "reviewed", review };
      } catch (error) {
        if (options["dry-run"]) throw error;
        event = { type: "block", note: error.message };
      }
    } else {
      event = {
        type: { fallback: "fallback", retest: "retest", block: "block", resume: "resume" }[command],
        note: options.reason || options.note,
      };
    }
    state = transition(state, event);
    persist(root, state);
    output(describe(state));
    if (event.type === "fail" || event.type === "block" || state.status === "blocked") process.exitCode = 2;
  });
}

try { await main(); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
