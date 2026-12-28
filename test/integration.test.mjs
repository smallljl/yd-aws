import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { snapshot, changedLines, withLock } from "../scripts/repository.mjs";
import { readProbe } from "../scripts/review-access.mjs";
import { checkSensitive } from "../scripts/codex-review.mjs";
import { markDone } from "../scripts/specs.mjs";
import { schedule } from "../scripts/actions.mjs";

const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function fixture(t) {
  const parent = join(source, ".scratch");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "integration-"));
  t.after(() => {
    assert.ok(resolve(root).startsWith(parent + sep));
    rmSync(root, { force: true, recursive: true });
  });
  const execute = (file, args) => spawnSync(file, args, { cwd: root, encoding: "utf8", windowsHide: true });
  const git = (...args) => {
    const result = execute("git", args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  cpSync(join(source, "examples", "support", "specs"), join(root, "specs"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), ".workflow/\n");
  git("init", "-b", "test");
  git("config", "user.name", "Workflow Test");
  git("config", "user.email", "workflow@example.invalid");
  git("config", "core.autocrlf", "false");
  git("add", ".");
  git("commit", "-m", "test baseline");
  const cli = (action, ...args) => execute(process.execPath, [join(source, "workflow.mjs"), action, "--project", root, ...args]);
  const ok = (...args) => {
    const result = cli(...args);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  const state = () => JSON.parse(readFileSync(join(root, ".workflow", "state.json")));
  const verify = (...args) => {
    const result = cli("verify", ...args, "--", process.execPath, "-e", "console.log('fixture verification')");
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  // 仅集成测试模拟审查进程已落盘的报告，生产审查仍使用真实 CLI。
  const cacheReview = (delivery = false, metadata = { simulated: true }) => {
    const current = state();
    const dir = join(root, ".workflow", "reviews", current.run || "");
    mkdirSync(dir, { recursive: true });
    const name = delivery ? "delivery" : "cp-" + current.point;
    const tree = snapshot(root);
    const access = readProbe(root, delivery ? current.base : current.head, tree).proof;
    writeFileSync(join(dir, name + ".json"), JSON.stringify({
      head: current.head, base: current.base, tree, access, ...metadata,
      report: { summary: "integration fixture only", findings: [] },
    }));
  };
  const review = (...args) => {
    cacheReview(...args);
    return ok("review");
  };
  return { root, cli, ok, state, verify, review, cacheReview, git };
}

test("真实轮次拒绝模拟或无来源缓存，暂停恢复不能切换为演练", t => {
  const f = fixture(t);
  f.ok("init", "--commit", "task");
  f.ok("next");
  writeFileSync(join(f.root, "answer.js"), "export const answer = 42;\n");
  f.ok("next");
  f.verify();
  f.ok("next");
  for (const metadata of [{ simulated: true, source: "codex-read-trace-v1" }, {}]) {
    f.cacheReview(false, metadata);
    assert.equal(f.cli("review").status, 2);
    assert.match(f.state().reason, /模拟审查或缺少独立读仓来源/);
    assert.equal(f.state().review, null);
    assert.match(f.cli("init", "--rehearsal").stderr, /不能将已有轮次改为隔离演练/);
    f.ok("resume", "--note", "测试仓已核对缓存");
  }
  assert.equal(f.review(false, { source: "codex-read-trace-v1" }).node, "08-regression");
});

test("真实 Git 和命令行走完两批、一次提交、分支交付，审查进程用明确的测试报告代替", t => {
  const f = fixture(t);
  f.ok("init", "--agents", "--rehearsal");
  assert.equal(f.ok("next").current.mode, "parallel");
  writeFileSync(join(f.root, "answer.js"), "export const answer = 42;\n");
  f.ok("next");
  f.verify();
  assert.equal(f.ok("next").node, "02-plan");
  f.ok("next");
  assert.equal(f.state().current.tasks[0].id, "T-FAQ-03");
  f.ok("next");
  f.verify();
  assert.equal(f.ok("next").node, "04-review");
  assert.equal(f.review().node, "08-regression");
  f.verify();
  const beforeIndex = f.git("diff", "--cached");
  snapshot(f.root);
  assert.equal(f.git("diff", "--cached"), beforeIndex);
  f.git("add", ".");
  f.git("commit", "-m", "complete FAQ fixture");
  assert.equal(f.ok("next").node, "02-plan");
  assert.equal(f.ok("next").node, "10-deliver");
  f.verify();
  f.review(true);
  f.verify("--kind", "audit");
  const audit = join(f.root, f.state().delivery.audit.log);
  const saved = readFileSync(audit);
  writeFileSync(audit, "changed");
  assert.match(f.cli("next", "--note", "不可交付").stderr, /证据内容变化/);
  assert.equal(f.state().status, "running");
  writeFileSync(audit, saved);
  assert.equal(f.ok("doctor").checks.find(check => check.id === "evidence").message, "核验通过 7 份日志与审查报告");
  const reads = f.ok("doctor").checks.find(check => check.id === "reads");
  assert.equal(reads.level, "warn");
  assert.match(reads.message, /0 \/ 2.*模拟审查.*cp-1.json.*分支终审/);
  assert.equal(f.ok("next", "--note", "模拟检查入口与审查报告，仅验证调度链路").status, "done");
  assert.match(readFileSync(join(f.root, ".workflow", "delivery.md"), "utf8"), /模拟审查，未独立读仓/);
  assert.match(readFileSync(join(f.root, ".workflow", "delivery.md"), "utf8"), /T-FAQ-03/);
  assert.match(readFileSync(join(f.root, ".workflow", "test-report.md"), "utf8"), /AC-FAQ-01/);
  assert.match(readFileSync(join(f.root, ".workflow", "regression.md"), "utf8"), /fixture verification/);
  assert.match(readFileSync(join(f.root, ".workflow", "review-log.md"), "utf8"), /cp-1.json/);
  const previous = f.state();
  const inherited = f.ok("learn").profile;
  const fresh = f.ok("init", "--new-run", "--serial");
  assert.ok(!fresh.rehearsal);
  assert.equal(f.state().agents, false);
  assert.equal(f.state().experiment, false);
  assert.notEqual(f.state().run, previous.run);
  assert.equal(fresh.node, "02-plan");
  assert.deepEqual(f.ok("learn").profile, inherited);
  assert.ok(readFileSync(join(f.root, previous.commits[0].review.file), "utf8").includes("integration fixture only"));
  assert.notEqual(f.cli("init", "--new-run").status, 0);
});

test("实验必须显式开启且不改变默认模式，缺少工作命令不污染断点", t => {
  const f = fixture(t);
  assert.match(f.cli("init", "--experiment").stderr, /显式/);
  assert.match(f.cli("init", "--agents", "--serial").stderr, /不能同时/);
  assert.equal(existsSync(join(f.root, ".workflow/state.json")), false);
  f.ok("init", "--agents", "--experiment");
  const preview = f.ok("plan", "--compare");
  assert.equal(preview.comparison.experiment, true);
  assert.equal(f.ok("plan", "--serial").trial, undefined);
  assert.equal(f.ok("next").current.trial.pair, preview.trial.pair);
  const frozen = f.state();
  assert.match(f.cli("workers").stderr, /显式/);
  assert.match(f.cli("workers", "--codex", "--", "node").stderr, /不能同时/);
  assert.deepEqual(f.state(), frozen);
  assert.equal(f.ok("next").node, "06-batch-qa");
  assert.match(f.cli("workers", "--", "node", "--version").stderr, /未执行的对照/);
});

test("持续对照仅显式开启，拒绝中途切换或与单轮模式混用", t => {
  const f = fixture(t);
  assert.match(f.cli("init", "--track").stderr, /显式/);
  assert.match(f.cli("init", "--agents", "--track", "--experiment").stderr, /不能同时/);
  assert.match(f.cli("init", "--agents", "--track", "--no-track").stderr, /不能同时/);
  const start = f.ok("init", "--agents", "--track");
  assert.ok(start.experiment && start.tracking);
  assert.match(f.cli("init", "--no-track").stderr, /保持不变/);
  assert.equal(f.ok("score").points, 0);
  assert.equal(f.state().tracking, true);
});

test("只读复核从原始证据重算，跨轮核对归档、执行文件和审查来源，损坏时不加分", t => {
  const f = fixture(t);
  f.ok("init", "--agents", "--track");
  f.ok("next");
  const code = [
    'const fs = require("node:fs");',
    'const {task} = JSON.parse(fs.readFileSync(0, "utf8"));',
    'fs.mkdirSync(require("node:path").dirname(task.paths[0]), {recursive: true});',
    'fs.writeFileSync(task.paths[0], "// " + task.id);',
    'setTimeout(() => {}, 160);',
  ].join("\n");
  const batch = f.ok("workers", "--apply", "--", process.execPath, "-e", code).current;
  f.ok("next");
  f.verify();
  f.ok("next");
  f.ok("next");
  f.ok("next");
  f.verify();
  f.ok("next");
  // 只在临时测试仓模拟收据格式，验证核验代码的各条分支，无模型调用，不发布该数据。
  const fixtureReceipt = { source: "codex-read-trace-v1" };
  f.review(false, fixtureReceipt);
  f.verify();
  f.git("add", ".");
  f.ok("precommit");
  f.git("commit", "-m", "test evidence binding");
  f.ok("next");
  f.ok("next");
  f.verify();
  f.review(true, fixtureReceipt);
  f.verify("--kind", "audit");
  const done = f.ok("next", "--note", "隔离测试，仅检验对照证据完整性");
  const atDelivery = done.assessment.features[0];
  assert.equal(atDelivery.points, 0);
  assert.equal(atDelivery.status, "pending");
  assert.equal(atDelivery.invalid, 0);
  assert.equal(atDelivery.unconfirmed, 0);
  assert.match(readFileSync(join(f.root, ".workflow/delivery.md"), "utf8"), /长期并行收益/);

  const next = f.ok("init", "--new-run", "--no-track");
  assert.equal(next.tracking, false);
  assert.equal(next.experiment, false);
  const state = f.state();
  assert.equal(state.assessmentSources.length, 1);
  const archive = join(f.root, ".workflow/runs", state.assessmentSources[0].archive + ".json");
  const previous = JSON.parse(readFileSync(archive, "utf8"));
  const score = () => f.ok("score").features[0];
  assert.deepEqual(score(), atDelivery);
  const patch = join(f.root, batch.execution.patch);
  for (const path of [archive, patch, join(dirname(patch), "execution.json"),
    join(f.root, previous.delivery.audit.log), join(f.root, previous.delivery.review.file)]) {
    const saved = readFileSync(path);
    writeFileSync(path, "changed");
    const checked = score();
    assert.equal(checked.status, "review", path);
    assert.equal(checked.invalid, 1);
    assert.equal(checked.points, 0);
    writeFileSync(path, saved);
  }
  assert.deepEqual(score(), atDelivery);
  assert.deepEqual(f.state(), state);
});

test("成员运行时保留调度锁，异步异常后其他进程可正常恢复", async t => {
  const f = fixture(t);
  const pending = withLock(f.root, async () => {
    await Promise.resolve();
    assert.throws(() => withLock(f.root, () => {}), /另一个调度器/);
    throw new Error("模拟成员异常");
  });
  await assert.rejects(pending, /模拟成员异常/);
  assert.equal(await withLock(f.root, async () => "ok"), "ok");
  assert.equal(existsSync(join(f.root, ".workflow/dynamic.lock")), false);
});

test("批测之后改代码使证据失效，retest 后可继续，验证失败后保留可恢复断点", t => {
  const f = fixture(t);
  f.ok("init", "--agents");
  f.ok("next");
  f.ok("next");
  f.verify();
  writeFileSync(join(f.root, "late.js"), "changed after verification\n");
  assert.notEqual(f.cli("next").status, 0);
  assert.equal(f.state().node, "07-consolidate");
  assert.equal(f.ok("retest").node, "06-batch-qa");
  const result = f.cli("verify", "--", process.execPath, "-e", "process.exit(1)");
  assert.equal(result.status, 2);
  assert.equal(f.state().node, "05-fix");
  f.ok("next", "--note", "修复测试入口");
  f.verify();
  assert.equal(f.ok("next").node, "02-plan");
});

test("真实取批使用历史经验选择串行，禁用经验后恢复按依赖和路径并行", t => {
  const f = fixture(t);
  const history = Array.from({ length: 2 }, (_, index) => ({
    from: "03-implement", event: "fallback", at: String(index),
    context: { feature: "faq", tasks: [{ id: "T-FAQ-01" }] },
  }));
  const learned = schedule(f.root, { history, agents: true });
  assert.equal(learned.mode, "serial");
  assert.equal(learned.tasks.length, 1);
  assert.equal(learned.learning.evidence.fallbacks, 2);
  assert.match(learned.reason, /多次发生代理降级/);
  const original = schedule(f.root, { history, agents: true, experienceEnabled: false });
  assert.equal(original.mode, "parallel");
  assert.equal(original.tasks.length, 2);
});

test("提交校验、未知参数和敏感内容检查", t => {
  const f = fixture(t);
  f.ok("init", "--agents", "--commit", "task", "--rehearsal");
  f.ok("next");
  writeFileSync(join(f.root, "a.js"), "1\n");
  f.ok("next");
  f.verify();
  f.ok("next");
  f.review();
  f.verify();
  assert.notEqual(f.cli("next").status, 0);
  writeFileSync(join(f.root, "late.js"), "late\n");
  f.git("add", ".");
  f.git("commit", "-m", "different from regression");
  assert.notEqual(f.cli("next").status, 0);
  assert.equal(f.state().node, "09-commit");
  assert.notEqual(f.cli("next", "--force").status, 0);
  const tree = f.git("rev-parse", "HEAD^{tree}");
  assert.equal(changedLines(f.root, "HEAD", tree), 0);
  assert.throws(() => checkSensitive("-----BEGIN PRIVATE KEY-----"), /敏感/);
});

test("W7a 可更新 INDEX 和 AGENTS，批测后仅勾选的中断可以恢复", t => {
  const f = fixture(t);
  f.ok("init", "--agents");
  f.ok("next");
  f.ok("next");
  f.verify();
  writeFileSync(join(f.root, "AGENTS.md"), "# 项目经验\n接口字段为 answer、sources。\n");
  writeFileSync(join(f.root, "specs", "INDEX.md"), "# 功能索引\nFAQ 进入验证。\n");
  // 模拟勾选后、状态写入前进程中断。
  markDone(f.root, "faq", ["T-FAQ-01", "T-FAQ-02"]);
  assert.equal(f.ok("next").node, "02-plan");
  assert.equal(f.state().pending.length, 1);
  assert.equal(f.ok("next").current.tasks[0].id, "T-FAQ-03");
});

test("并行成员失败转串行后保留本批，活跃锁不被删除，暂停后不能推进", t => {
  const f = fixture(t);
  f.ok("init", "--agents");
  f.ok("next");
  const frozen = f.state().current.tasks;
  assert.equal(f.ok("fallback", "--note", "成员无法完成，由主会话接手").current.mode, "serial");
  assert.deepEqual(f.state().current.tasks, frozen);
  withLock(f.root, () => {
    const result = f.cli("next");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /另一个调度器/);
    assert.equal(readFileSync(join(f.root, ".workflow", "dynamic.lock"), "utf8"), String(process.pid));
  });
  assert.equal(f.cli("block", "--reason", "缺少数据库连接").status, 2);
  const before = f.state();
  assert.notEqual(f.cli("next").status, 0);
  assert.deepEqual(f.state(), before);
  assert.equal(f.ok("resume", "--note", "连接已补齐").node, "03-implement");
  f.ok("next");
  f.verify();
  assert.equal(f.ok("next").node, "02-plan");
});

test("项目体检为只读，能区分未初始化、未忽略状态目录、分支偏移和异常依赖", t => {
  const f = fixture(t);
  const report = f.ok("doctor");
  assert.equal(report.ok, true);
  assert.equal(new Set(report.checks.map(c => c.id)).size, report.checks.length);
  assert.equal(existsSync(join(f.root, ".workflow")), false);
  writeFileSync(join(f.root, ".gitignore"), "");
  const bad = f.cli("doctor");
  assert.equal(bad.status, 2);
  assert.match(bad.stdout, /gitignore/);
  writeFileSync(join(f.root, ".gitignore"), ".workflow/\n");
  f.ok("init");
  const state = f.state();
  f.git("switch", "-c", "another");
  const tasks = join(f.root, "specs/features/faq/tasks.md");
  writeFileSync(tasks, readFileSync(tasks, "utf8").replace('"dependsOn":[]', '"dependsOn":["T-99"]'));
  const result = JSON.parse(f.cli("doctor").stdout);
  assert.equal(result.errors, 2);
  assert.match(JSON.stringify(result), /未知依赖/);
  assert.deepEqual(f.state(), state);
});

test("新轮次只承认初始化前已完成任务和执行器验收过的勾选", t => {
  const f = fixture(t);
  markDone(f.root, "faq", ["T-FAQ-01"]);
  f.ok("init");
  const tasks = join(f.root, "specs/features/faq/tasks.md");
  const original = readFileSync(tasks);
  markDone(f.root, "faq", ["T-FAQ-02"]);
  assert.match(f.cli("next").stderr, /未经批测/);
  assert.equal(f.state().batch, 0);
  writeFileSync(tasks, original);
  assert.equal(f.ok("next").current.tasks[0].id, "T-FAQ-02");
  f.ok("next");
  f.verify();
  f.ok("next");
  const accepted = readFileSync(tasks, "utf8");
  writeFileSync(tasks, accepted.replace("AC-FAQ-02", "AC-FAQ-11"));
  assert.match(f.cli("next").stderr, /已验收任务的内容有变化/);
  writeFileSync(tasks, accepted.replace("apps/web/chat.js", "other.js"));
  assert.match(f.cli("plan").stderr, /已验收任务的内容有变化/);
  writeFileSync(tasks, original);
  assert.match(f.cli("next").stderr, /已验收任务缺失/);
});

function reviewedFixture(t) {
  const f = fixture(t);
  f.ok("init", "--commit", "task", "--rehearsal");
  f.ok("next");
  writeFileSync(join(f.root, "answer.js"), "export const answer = 42;\n");
  f.ok("next");
  f.verify();
  f.ok("next");
  f.review();
  return f;
}

test("审查后或修复后夹带新改动不能直接回归，记录修复后可恢复", t => {
  const f = reviewedFixture(t);
  const file = join(f.root, "answer.js");
  writeFileSync(file, "export const answer = 43;\n");
  const verify = () => f.cli("verify", "--", process.execPath, "-e", "process.exit(0)");
  assert.match(verify().stderr, /快照不一致/);
  assert.equal(f.cli("next", "--result", "fail", "--note", "发现返回值遗漏").status, 2);
  f.ok("next", "--note", "修正返回值为 43");
  assert.equal(f.state().review.fixedTree, snapshot(f.root));
  writeFileSync(file, "export const answer = 44;\n");
  assert.match(verify().stderr, /快照不一致/);
  writeFileSync(file, "export const answer = 43;\n");
  assert.equal(f.verify().node, "09-commit");
});

test("precommit 能定位漏暂存与多暂存，校验通过不改索引或工作流断点", t => {
  const f = reviewedFixture(t);
  assert.match(f.cli("precommit").stderr, /回归/);
  f.verify();
  f.git("add", "answer.js");
  assert.match(f.cli("precommit").stderr, /tasks.md/);
  f.git("add", "specs");
  const extra = join(f.root, "extra.js");
  writeFileSync(extra, "unexpected\n");
  f.git("add", "extra.js");
  assert.match(f.cli("precommit").stderr, /工作区/);
  rmSync(extra);
  assert.match(f.cli("precommit").stderr, /extra.js/);
  f.git("restore", "--staged", "extra.js");
  const state = f.state();
  const index = f.git("diff", "--cached");
  const gate = f.ok("precommit");
  assert.equal(gate.evidence.verified, 3);
  assert.deepEqual(gate.files, ["answer.js", "specs/features/faq/tasks.md"]);
  assert.equal(f.git("diff", "--cached"), index);
  assert.deepEqual(f.state(), state);
  f.git("commit", "-m", "fixture");
  assert.equal(f.ok("next").node, "02-plan");
});

test("关键证据缺失、被覆盖或摘要不符时阻止验收且可恢复", t => {
  const f = reviewedFixture(t);
  const state = f.state();
  const report = join(f.root, state.review.file);
  const saved = readFileSync(report);
  rmSync(report);
  assert.match(f.cli("verify", "--", process.execPath, "-v").stderr, /证据缺失/);
  writeFileSync(report, saved);
  f.verify();
  f.git("add", ".");
  const log = join(f.root, state.pending[0].qa.log);
  const original = readFileSync(log);
  writeFileSync(log, "altered");
  assert.match(f.cli("precommit").stderr, /证据内容变化/);
  assert.equal(f.cli("doctor").status, 2);
  writeFileSync(log, original);
  assert.equal(f.ok("precommit").ready, true);
});

test("固定四类检查入口，拒绝无关成功命令和中途改配置，交付后下一轮重新加载", t => {
  const f = fixture(t);
  const phases = ["batch", "regression", "full", "audit"];
  const policy = Object.fromEntries(phases.map(phase => [phase, [process.execPath, "check.cjs", phase]]));
  const file = join(f.root, "workflow.checks.json");
  writeFileSync(file, JSON.stringify(policy));
  writeFileSync(join(f.root, "check.cjs"), "require('node:assert/strict').ok(process.argv[2]);\n");
  f.ok("init", "--agents", "--rehearsal");
  function verify(phase) {
    const args = phase === "audit" ? ["--kind", "audit"] : [];
    assert.deepEqual(f.ok("dispatch").requiredCheck, { phase, command: policy[phase] });
    const before = f.state();
    const rejected = f.cli("verify", ...args, "--", process.execPath, "-e",
      "require('node:fs').writeFileSync('unexpected','ran')");
    assert.match(rejected.stderr, /本次未执行/);
    assert.equal(existsSync(join(f.root, "unexpected")), false);
    assert.deepEqual(f.state(), before);
    f.ok("verify", ...args, "--", ...policy[phase]);
  }
  const changed = { ...policy, batch: [process.execPath, "-v"] };
  writeFileSync(file, JSON.stringify(changed));
  assert.ok(f.ok("doctor").checks.some(item => item.id === "policy" && item.level === "warn"));
  for (let i = 0; i < 2; i++) {
    f.ok("next");
    f.ok("next");
    verify("batch");
    f.ok("next");
  }
  f.review();
  verify("regression");
  f.git("add", ".");
  f.ok("precommit");
  f.git("commit", "-m", "configured gates");
  f.ok("next");
  f.ok("next");
  verify("full");
  f.review(true);
  verify("audit");
  assert.equal(f.ok("next", "--note", "仅验证检查入口约束").status, "done");
  f.ok("init", "--new-run");
  assert.deepEqual(f.state().checkPolicy, changed);
});

test("错误的项目检查配置在初始化前被识别，不创建有效断点", t => {
  const f = fixture(t);
  const path = join(f.root, "workflow.checks.json");
  const policy = { batch: "host", regression: "host", full: ["node", "all"], audit: ["node", "audit"] };
  for (const body of [
    "{", "null", '{"batch":"node --test"}', '{"batch":["node"],"unknown":[]}',
    JSON.stringify({ ...policy, full: "host" }), JSON.stringify({ ...policy, audit: "host" }),
  ]) {
    writeFileSync(path, body);
    assert.equal(f.cli("doctor").status, 2);
    assert.equal(f.cli("init").status, 1);
    assert.equal(existsSync(join(f.root, ".workflow/state.json")), false);
  }
});

test("验证命令中途切到同内容分支仍然拒绝证据", t => {
  const f = fixture(t);
  f.ok("init");
  f.ok("next");
  f.ok("next");
  const before = f.state();
  assert.equal(before.workflowFreeHead, before.head);
  const result = f.cli("verify", "--", "git", "switch", "-c", "unexpected");
  assert.match(result.stderr, /分支或 HEAD 发生变化/);
  assert.deepEqual(f.state(), before);
  f.git("switch", "test");
  assert.equal(f.verify().node, "07-consolidate");
});
