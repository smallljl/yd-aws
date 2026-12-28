import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { requireThat } from "./engine.mjs";

const phases = ["batch", "regression", "full", "audit"];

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
    requireThat(Array.isArray(args) && args.length && args.every(arg =>
      typeof arg === "string" && arg.trim() && !arg.includes("\0")),
    "workflow.checks.json 的 " + phase + " 需要非空命令参数数组");
    policy[phase] = args;
  }
  return policy;
}

export function checkCommand(state, phase, command) {
  if (!state.checkPolicy) return;
  requireThat(JSON.stringify(command) === JSON.stringify(state.checkPolicy[phase]),
    "命令与本轮固定的 " + phase + " 检查不一致，运行 dispatch 查看要求。本次未执行");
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
  if (phase) return { phase, command: state.checkPolicy[phase] };
}
