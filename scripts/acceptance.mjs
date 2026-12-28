// 一次复核项目原有的 25 项本地验收标准。默认不调用模型或执行接入项目的命令。
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { assessProject } from "./assessment.mjs";
import { checkEvidence } from "./assurance.mjs";
import { doctor } from "./doctor.mjs";
import { atomicWrite, git, readState } from "./repository.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = join(root, ".scratch");
const { values } = parseArgs({ options: { project: { type: "string" }, live: { type: "boolean" } } });
const read = path => JSON.parse(readFileSync(path, "utf8"));
const steps = [];

function run(name, args, env = {}) {
  console.log("正在检查 · " + name);
  const start = performance.now();
  const result = spawnSync(process.execPath, args, {
    cwd: root, env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true,
    timeout: name === "独立审查" ? 1_200_000 : 360_000, maxBuffer: 16 * 1024 * 1024,
  });
  const log = ".scratch/acceptance-" + steps.length + ".log";
  atomicWrite(join(root, log), [result.stdout, result.stderr].filter(Boolean).join("\n"));
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(name + " 失败，请查看 " + log);
  steps.push({ name, log, durationMs: Math.round(performance.now() - start) });
  return result.stdout;
}

// 使用临时端口，避免连到上一轮预览或关闭用户已打开的服务。
async function trialUI() {
  if (!existsSync(join(scratch, "trial-result.json"))) run("隔离演练", ["scripts/trial-lab.mjs"]);
  const server = spawn(process.execPath, ["scripts/preview.mjs"], {
    cwd: root, env: { ...process.env, PORT: "0" }, windowsHide: true, stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const port = await new Promise((resolvePort, reject) => {
      const timer = setTimeout(() => reject(new Error("预览服务启动超时")), 30_000);
      const fail = err => { clearTimeout(timer); reject(err); };
      let output = "";
      server.once("error", fail);
      server.once("exit", () => fail(new Error("预览提前退出")));
      server.stdout.setEncoding("utf8").on("data", chunk => {
        output += chunk;
        const match = output.match(/127\.0\.0\.1:(\d+)\s/);
        if (match) {
          clearTimeout(timer);
          resolvePort(match[1]);
        }
      });
    });
    run("对照数据与三种屏宽", ["scripts/check-trial.mjs"], { PORT: port });
  } finally {
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
  }
}

function liveProof() {
  const path = join(scratch, "verified-result.json");
  if (!existsSync(path)) return null;
  const manifest = read(path);
  const project = realpathSync(manifest.root);
  assert.ok(dirname(project) === realpathSync(scratch) && basename(project).startsWith("live-"));
  const state = readState(project);
  assert.ok(manifest.passed && state.status === "done" && manifest.head === state.head);
  assert.equal(git(project, ["rev-parse", "HEAD"]), state.head);
  assert.equal(state.commits.length, 1);
  const [commit] = state.commits;
  const tree = git(project, ["rev-parse", "HEAD^{tree}"]);
  assert.equal(commit.head, state.head);
  assert.equal(git(project, ["rev-parse", "HEAD^"]), state.base);
  for (const check of [commit.regression, state.delivery.full, state.delivery.audit]) {
    assert.ok(check.exit === 0 && check.tree === tree);
  }
  const evidence = checkEvidence(project, state, { all: true });
  assert.deepEqual(evidence, { verified: 7, legacy: 0 });
  const reports = [commit.review, state.delivery.review];
  assert.deepEqual(reports.map(item => item.scope), ["point", "branch"]);
  for (const report of reports) {
    const raw = read(join(project, report.file));
    assert.ok(raw.source === "codex-read-trace-v1" && !raw.simulated && !report.simulated);
    assert.ok(report.tree === tree && raw.tree === tree && raw.base === state.base);
    assert.deepEqual(report.access, raw.access);
    assert.equal(report.access.base, state.base);
  }
  const result = doctor(project);
  assert.ok(result.ok && result.checks.some(check => check.id === "reads" && check.level === "pass"));
  return { at: manifest.at, head: state.head, verified: evidence.verified,
    reviews: reports.map(item => ({ scope: item.scope, blob: item.access.blob, durationMs: item.durationMs })) };
}

function businessProof() {
  if (!values.project) return { points: 0, conclusion: "未指定真实业务项目，长期收益不计分。" };
  const project = realpathSync(resolve(values.project));
  const state = readState(project, { allowLegacy: true });
  if (!state || state.version === 2) return { points: 0, conclusion: "尚无新版业务对照，旧记录无法计分。" };
  return assessProject(project, state);
}

const output = join(scratch, "acceptance.json");
const startedAt = new Date().toISOString();
function save(status, data = {}) {
  atomicWrite(output, JSON.stringify({ status, startedAt, node: process.version, platform: process.platform,
    steps, ...data }, null, 2) + "\n");
}

try {
  save("running");
  run("工作流配置", ["workflow.mjs", "check"]);
  run("界面构建", ["scripts/build-web.mjs"]);
  const files = readdirSync(join(root, "test")).filter(file => file.endsWith(".test.mjs")).sort();
  const tap = run("完整测试", ["--test", "--test-reporter=tap", ...files.map(name => "test/" + name)]);
  const count = Number(tap.match(/^# pass (\d+)/m)?.[1]);
  assert.ok(count > 0 && /^# fail 0$/m.test(tap) && /^# skipped 0$/m.test(tap) &&
    /^# cancelled 0$/m.test(tap) && /^# todo 0$/m.test(tap), "测试未完整通过");
  const passed = [...tap.matchAll(/^ok \d+ - (.+)$/gm)].map(match => match[1]);
  const test = prefix => {
    const name = passed.find(title => title.startsWith(prefix));
    assert.ok(name, "验收用例缺失或更名，请核对 " + prefix);
    return name;
  };
  run("离线回放", ["scripts/check-flow.mjs"]);
  run("实时绑定与项目体检", ["scripts/check-binding.mjs"]);
  await trialUI();
  if (values.live) run("独立审查", ["scripts/smoke-live.mjs", "--verified"]);
  const live = liveProof();
  const business = businessProof();
  // 每项保留证据出处。未调用真实审查时只能复核之前落盘的独立审查记录。
  const groups = {
    项目接入: [
      ["Git 身份", test("一次读取项目身份")],
      ["冲突与忽略规则", [test("合并冲突时"), test("项目体检为只读")]],
      ["规格校验", test("元数据必须可校验")],
      ["旧状态保护", test("旧版只读预演")],
      ["命令约束", test("固定四类检查入口")],
    ],
    调度与学习: [
      ["依赖与路径互斥", [test("先满足功能依赖"), test("目录前缀")]],
      ["局部隔离", test("真实 Git 与 CLI 驱动")],
      ["降级恢复", test("首次降级收缩")],
      ["跨轮继承与关闭学习", [test("跨轮经验作基线"), test("真实取批使用历史经验")]],
      ["长期并行收益", business.points === 4 ? business.conclusion : null],
    ],
    交付门禁: [
      ["任务勾选", test("新轮次只承认")],
      ["回归快照", test("审查后或修复后")],
      ["暂存预检", test("precommit 能定位")],
      ["提交父节点与内容", test("合并读取父提交")],
      ["交付证据完整性", [test("关键证据缺失"), test("评分拒绝互换")]],
    ],
    恢复与审查: [
      ["失败回跳", test("W5 阻塞项")],
      ["连续失败暂停恢复", test("批测连续失败")],
      ["勾选中断恢复", test("W7a 可更新")],
      ["真实提交点与分支审查", live?.head ?? null],
      ["独立读仓复核", live?.reviews ?? null],
    ],
    可观测性: [
      ["真实状态同步", "实时绑定与项目体检"],
      ["日志追溯", test("实际命令与审查报告")],
      ["历史回放隔离", test("取第二批的事件")],
      ["经验对照", [test("四个就绪任务"), "对照数据与三种屏宽"]],
      ["桌面与手机项目体检", "实时绑定与项目体检"],
    ],
  };
  const items = Object.entries(groups).flatMap(([group, list]) =>
    list.map(([name, evidence]) => ({ group, name, points: evidence ? 4 : 0, evidence })));
  assert.equal(items.length, 25);
  const points = items.reduce((sum, item) => sum + item.points, 0);
  save("completed", { finishedAt: new Date().toISOString(), tests: count, items, live,
    reviewMode: values.live ? "fresh" : live ? "rechecked" : "missing", business, points, maxPoints: 100 });
  console.log(count + " 项测试通过，本地验收 " + points + "/100。详见 .scratch/acceptance.json");
  for (const item of items.filter(item => !item.points)) console.log("待验证 · " + item.name);
  if (!live) console.log("没有可复核的审查记录。加 --live 可在隔离项目调用两轮 Codex。");
  if (!business.points) console.log(business.conclusion);
} catch (error) {
  save("failed", { error: error.message });
  throw error;
}
