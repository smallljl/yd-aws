// 真实外部链路验收，仅在新建的隔离 Git 项目内写文件和提交。
// 每次执行调用 Codex 两次，使用本机已登录的 CLI。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const parent = join(source, ".scratch");
mkdirSync(parent, { recursive: true });
const root = mkdtempSync(join(parent, "live-"));
const steps = [];
function execute(program, args) {
  const result = spawnSync(program, args, {
    cwd: root, encoding: "utf8", windowsHide: true, timeout: 10 * 60_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr + result.stdout);
  return result.stdout.trim();
}
const git = (...args) => execute("git", args);
function cli(command, ...args) {
  const response = JSON.parse(execute(process.execPath,
    [join(source, "workflow.mjs"), command, "--project", root, ...args]));
  steps.push({ command, node: response.node, status: response.status });
  console.log(command + " → " + (response.node || response.scope || (response.ok || response.ready ? "通过" : "未通过")) + " " + (response.status || ""));
  return response;
}
try {
  mkdirSync(join(root, "specs", "features", "faq"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), ".workflow/\n");
  writeFileSync(join(root, "specs", "features", "faq", "tasks.md"), [
    "# FAQ 验收", "",
    "- [ ] T-01 实现 FAQ 查询，对未命中返回空引用 (AC-01)",
    '  <!-- yd {"kind":"code","paths":["faq.mjs"],"dependsOn":[]} -->',
    "- [ ] T-02 添加正常查询与未命中查询的可执行测试 (AC-01)",
    '  <!-- yd {"kind":"test","paths":["check.mjs"],"dependsOn":["T-01"]} -->', "",
  ].join("\n"));
  writeFileSync(join(root, "specs", "features", "faq", "requirements.md"),
    "# 验收要求\n\nAC-01 查询“退款”返回既定回答和一个来源，未知问题返回 null 回答和空 sources，每次查询返回独立的数据对象。\n");
  writeFileSync(join(root, "faq.mjs"), "export function lookup() { return null; }\n");
  git("init", "-b", "workflow-smoke");
  git("config", "user.name", "Workflow Smoke");
  git("config", "user.email", "workflow-smoke@example.invalid");
  git("config", "core.autocrlf", "false");
  git("add", ".");
  git("commit", "-m", "smoke baseline");
  cli("init", "--commit", "feature");
  assert.equal(cli("next").node, "03-implement");
  writeFileSync(join(root, "faq.mjs"), [
    'const answer = "退款将在三个工作日内处理。";',
    "export function lookup(question) {",
    '  return question === "退款"',
    '    ? { answer, sources: ["refund-policy"] }',
    "    : { answer: null, sources: [] };",
    "}", "",
  ].join("\n"));
  cli("next");
  cli("verify", "--", process.execPath, "--input-type=module", "-e",
    'import assert from "node:assert/strict"; import {lookup} from "./faq.mjs"; assert.equal(lookup("退款").sources[0], "refund-policy"); assert.deepEqual(lookup("未知"), {answer:null,sources:[]});');
  assert.equal(cli("next").node, "02-plan");
  cli("next");
  writeFileSync(join(root, "check.mjs"), [
    'import assert from "node:assert/strict";',
    'import { lookup } from "./faq.mjs";',
    'assert.deepEqual(lookup("退款"), { answer: "退款将在三个工作日内处理。", sources: ["refund-policy"] });',
    'assert.deepEqual(lookup("未知"), { answer: null, sources: [] });',
    'const first = lookup("退款");',
    "first.sources.push('changed');",
    'assert.deepEqual(lookup("退款").sources, ["refund-policy"]);',
    'console.log("AC-01 passed");', "",
  ].join("\n"));
  cli("next");
  cli("verify", "--", process.execPath, "check.mjs");
  assert.equal(cli("next").node, "04-review");
  cli("review", "--dry-run");
  assert.equal(cli("review").node, "08-regression");
  cli("verify", "--", process.execPath, "check.mjs");
  git("add", ".");
  const staged = cli("precommit");
  assert.equal(staged.ready, true);
  assert.equal(staged.evidence.verified, 4);
  git("commit", "-m", "implement and verify smoke FAQ");
  cli("next");
  assert.equal(cli("next").node, "10-deliver");
  cli("verify", "--", process.execPath, "check.mjs");
  assert.equal(cli("review").node, "10-deliver");
  cli("verify", "--kind", "audit", "--", process.execPath, "--input-type=module", "-e",
    'import assert from "node:assert/strict"; import {readFileSync} from "node:fs"; const text=readFileSync("faq.mjs","utf8"); assert.ok(!text.includes("eval(")); assert.ok(!text.includes("child_process")); console.log("无第三方依赖，示例敏感操作检查通过");');
  assert.equal(cli("next", "--note", "AC-01 真实命令通过，两轮真实 Codex 审查通过。无第三方依赖，安全检查仅覆盖此隔离样例。").status, "done");
  const state = JSON.parse(readFileSync(join(root, ".workflow", "state.json")));
  for (const review of [state.commits[0].review, state.delivery.review]) {
    assert.equal(review.access.method, "git-object-v1");
    assert.equal(review.access.tree, review.tree);
    assert.equal(review.access.path, "faq.mjs");
    assert.equal(review.access.blob, git("rev-parse", review.tree + ":faq.mjs"));
  }
  const inspection = cli("doctor");
  assert.ok(inspection.ok);
  assert.equal(inspection.warnings, 0);
  const result = { passed: true, root, head: state.head, steps, inspection, at: new Date().toISOString() };
  const manifest = process.argv.includes("--verified") ? "verified-result.json" : process.argv.includes("--ready") ? "ready-result.json" : process.argv.includes("--evolution") ? "evolution-live-result.json" : "live-result.json";
  writeFileSync(join(source, ".scratch", manifest), JSON.stringify(result, null, 2) + "\n");
  console.log("LIVE PASS " + root);
} catch (error) {
  console.error("LIVE FAIL " + root + "\n" + error.message);
  process.exitCode = 1;
}

