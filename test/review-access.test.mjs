import test from "node:test";
import assert from "node:assert/strict";
import { join, resolve, dirname } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { git, snapshot } from "../scripts/repository.mjs";
import { readProbe, verifyCachedAccess, verifyReadTrace } from "../scripts/review-access.mjs";
import { resolveCodex, reviewFailure, verifyReviewProcess } from "../scripts/codex-review.mjs";

function fixture(t) {
  const parent = resolve(".scratch");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "read-proof-"));
  t.after(() => {
    assert.equal(dirname(root), parent);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  git(root, ["init", "-b", "proof"]);
  const file = join(root, "文件 with spaces.js");
  writeFileSync(file, "export const total = 1;\n");
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Proof", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-m", "fixture"]);
  const base = git(root, ["rev-parse", "HEAD"]);
  writeFileSync(file, "export const total = 42;\n");
  const tree = snapshot(root);
  return { root, file, base, tree };
}
function event(command, output, extra = {}) {
  return JSON.stringify({ type: "item.completed", item: {
    type: "command_execution", status: "completed", exit_code: 0,
    command, aggregated_output: output, ...extra,
  } });
}

test("Windows 优先选工具宿主完整的 CLI，保留单文件版本回退和非 Windows 解析", () => {
  const first = resolve("partial");
  const second = resolve("bundled");
  const file = join(second, "codex.exe");
  const exists = name => dirname(name) === second || name === join(first, "codex.exe");
  assert.equal(resolveCodex("win32", first, file, exists).file, file);
  assert.equal(resolveCodex("win32", first + ';"' + second + '"', "", exists).file, file);
  assert.equal(resolveCodex("win32", first, "", exists).bundled, false);
  assert.throws(() => resolveCodex("win32", "", "", () => false), /未找到/);
  assert.equal(resolveCodex("linux").file, "codex");
});

test("独立审查必须有成功变更清单和与 Git 快照匹配的对象内容，拒绝伪造文本", t => {
  const { root, file, base, tree } = fixture(t);
  const probe = readProbe(root, base, tree);
  const [diff, read] = probe.commands;
  const list = event('pwsh -NoProfile -Command ' + "'" + diff + "'", git(root, diff.split(" ").slice(1)));
  const blob = event(read, git(root, read.split(" ").slice(1)));
  const trace = (...items) => verifyReadTrace(items.join("\n"), probe);
  assert.equal(probe.proof.path, "文件 with spaces.js");
  assert.equal(trace(list, blob).blob, git(root, ["rev-parse", tree + ":" + probe.proof.path]));
  assert.throws(() => trace(blob), /差异/);
  assert.throws(() => trace(list, event(read, probe.text, { type: "agent_message" })), /文件对象/);
  assert.throws(() => trace(list, event(read, probe.text, { exit_code: 1 })), /文件对象/);
  assert.throws(() => trace(list, event("echo " + read, probe.text)), /文件对象/);
  assert.throws(() => trace(list, event(read, probe.text + "wrong")), /文件对象/);
  assert.throws(() => trace(list, "审查完全通过"), /文件对象/);
  writeFileSync(file, "modified after snapshot");
  assert.deepEqual(readProbe(root, base, tree).proof, probe.proof);
  assert.throws(() => verifyCachedAccess(null, probe), /缓存/);
  assert.throws(() => verifyCachedAccess({ ...probe.proof, tree: base }, probe), /缓存/);
  assert.deepEqual(verifyCachedAccess(probe.proof, probe), probe.proof);
});

test("删除文件的审查读取旧对象，拒绝未解析引用", t => {
  const { root, file, base } = fixture(t);
  rmSync(file);
  const probe = readProbe(root, base, snapshot(root));
  assert.equal(probe.proof.blob, git(root, ["rev-parse", base + ":" + probe.proof.path]));
  assert.throws(() => readProbe(root, "HEAD", probe.proof.tree), /基线/);
});

test("读仓只接受原命令和受支持的 shell 包装，拒绝其他程序和追加命令", t => {
  const { root, base, tree } = fixture(t);
  const probe = readProbe(root, base, tree);
  const [diff, read] = probe.commands;
  const list = event(diff, git(root, diff.split(" ").slice(1)));
  const trace = command => verifyReadTrace(list + "\n" + event(command, probe.text), probe);
  for (const command of [
    read,
    '"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command ' + "'" + read + "'",
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -Command "' + read + '"',
    '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "' + read + '"',
    "C:\\Program Files\\PowerShell\\7\\pwsh.exe -noprofile -command '" + read + "'",
    "powershell.exe -NoProfile -Command " + read,
    "/bin/sh -c '" + read + "'",
    "/usr/bin/bash -lc '" + read + "'",
    'zsh -lc "' + read + '"',
  ]) assert.deepEqual(trace(command), probe.proof, command);
  for (const command of [
    "echo -c " + read,
    "anything -Command " + read,
    "echo pwsh -Command " + read,
    "/usr/bin/echo /bin/bash -lc " + read,
    "C:\\Windows\\System32\\cmd.exe /c /bin/bash -c " + read,
    "cmd.exe /c powershell.exe -Command " + read,
    "pwsh -Command '" + read + "; echo extra'",
    "bash -lc '" + read + "' && true",
    "bash -Command " + read,
    "fake-bash -c " + read,
  ]) assert.throws(() => trace(command), /文件对象/, command);
});

test("成功退出仍需读仓证据，宿主启动错误只在核验失败时给出脱敏提示", t => {
  const { root, base, tree } = fixture(t);
  const probe = readProbe(root, base, tree);
  const [diff, read] = probe.commands;
  const list = event(diff, git(root, diff.split(" ").slice(1)));
  const blob = event(read, probe.text);
  const failure = JSON.stringify({
    type: "item.completed",
    item: { type: "error", message: "failed to spawn code-mode host private-data" },
  });
  const verify = (...events) => verifyReviewProcess({ status: 0, stdout: events.join("\n") }, probe);
  assert.throws(() => verify(failure), error => {
    assert.match(error.message, /codex-code-mode-host/);
    assert.doesNotMatch(error.message, /private-data/);
    return true;
  });
  assert.throws(() => verify(list), /文件对象/);
  assert.throws(() => verify(blob), /差异/);
  assert.deepEqual(verify(failure, list, blob), probe.proof);
  assert.throws(() => verifyReviewProcess({ status: 1, stdout: failure }, probe),
    /codex-code-mode-host/);
});

test("审查异常仅暴露诊断分类，不复制工具原始输出", () => {
  const error = reviewFailure({ stdout: JSON.stringify({ type: "error", message: "usage limit private-data" }) });
  assert.match(error, /用量/);
  assert.doesNotMatch(error, /private-data/);
  assert.match(reviewFailure({ error: { code: "ETIMEDOUT" } }), /超时/);
});
