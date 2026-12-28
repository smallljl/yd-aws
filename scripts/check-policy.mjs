import { lstatSync, readFileSync } from "node:fs";
import { join, win32 } from "node:path";
import { requireThat } from "./engine.mjs";

const phases = ["batch", "regression", "full", "audit"];

// 批测和回归可由宿主按本批 AC 选命令。配置了策略的项目必须固定两项交付检查。
function hostSelected(phase, args) {
  return (phase === "batch" || phase === "regression") && args === "host";
}

// 可选约束。配置只负责比对，不能触发执行。verify 的命令仍须由宿主显式传入。
export function readCheckPolicy(root) {
  const path = join(root, "workflow.checks.json");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file) return null;
  requireThat(file.isFile() && file.size <= 64 * 1024, "workflow.checks.json 必须为不超过 64 KB 的普通文件");
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("workflow.checks.json 不是有效 JSON，请核对项目检查命令");
  }
  requireThat(data && typeof data === "object" && !Array.isArray(data) &&
    Object.keys(data).every(key => phases.includes(key)), "检查配置仅支持 batch、regression、full 和 audit");
  const policy = {};
  for (const phase of phases) {
    const args = data[phase];
    if (hostSelected(phase, args)) {
      policy[phase] = args;
      continue;
    }
    requireThat(Array.isArray(args) && args.length && args.every(arg =>
      typeof arg === "string" && arg.trim() && !arg.includes("\0")),
    "workflow.checks.json 的 " + phase + " 需要非空命令参数数组");
    policy[phase] = args;
  }
  return policy;
}

export function matchesPolicy(state, phase, command) {
  if (!Array.isArray(command) || !command.length || command.some(arg =>
    typeof arg !== "string" || arg.includes("\0")) || !command[0].trim()) return false;
  const expected = state.checkPolicy?.[phase];
  return !state.checkPolicy || hostSelected(phase, expected) ||
    (Array.isArray(expected) && JSON.stringify(expected) === JSON.stringify(command));
}

export function checkCommand(state, phase, command) {
  requireThat(matchesPolicy(state, phase, command),
    "命令与本轮固定的 " + phase + " 检查不一致，运行 dispatch 查看要求。本次未执行");
  // Git Bash 可能将 /d /s /c 改写为盘符，cmd 随后仅打印提示符就以 0 退出。
  // 只在执行前拦截，历史记录仍按当时实际收到的参数复核。
  if (/^cmd(?:\.exe)?$/i.test(win32.basename(command[0]))) {
    const control = command.findIndex(arg => /^\/[ck]/i.test(arg));
    requireThat(control > 0 && /^\/c/i.test(command[control]) &&
      (command[control].slice(2).trim() || command.slice(control + 1).some(arg => arg.trim())),
    "cmd 缺少有效的 /c 执行参数，可能被终端改写为盘符。请直接调用 node 检查脚本，本次未执行");
  }
}

export function requiredCheck(state) {
  if (!state.checkPolicy || state.status !== "running") return;
  let phase;
  if (state.node === "06-batch-qa") phase = "batch";
  if (state.node === "08-regression") phase = "regression";
  if (state.node === "10-deliver") {
    if (!state.delivery.full) phase = "full";
    else if (state.delivery.review && !state.delivery.audit) phase = "audit";
  }
  if (phase && !hostSelected(phase, state.checkPolicy[phase])) {
    return { phase, command: state.checkPolicy[phase] };
  }
}
