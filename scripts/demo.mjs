import { initialState, transition } from "./engine.mjs";
import { planBatch } from "./planner.mjs";
import { readSpecs } from "./specs.mjs";
import { fileURLToPath } from "node:url";

// 示例只推进内存状态，所有外部结果都明确标记为演示。
export function demo({ commit = "feature", serial = false, failure = false } = {}) {
  const features = readSpecs(fileURLToPath(new URL("../examples/support/", import.meta.url)));
  let state = initialState({ head: "demo-start", branch: "demo", agents: !serial, mode: commit });
  let failed = false;
  const steps = [];
  const evidence = { tree: "demo", simulated: true };
  while (state.status === "running") {
    let event;
    const { current, node, delivery } = state;
    const review = { scope: "point", blockers: [], simulated: true };
    switch (node) {
      case "01-init": event = { type: "init" }; break;
      case "02-plan":
        event = { type: "plan", plan: planBatch(features, { agents: state.agents }) };
        break;
      case "03-implement": event = { type: "implemented" }; break;
      case "06-batch-qa":
      case "08-regression":
        if (node === "08-regression" && failure && !failed) {
          failed = true;
          event = { type: "fail", note: "模拟空引用回归失败" };
        } else event = { type: "verified", evidence };
        break;
      case "05-fix": event = { type: "fixed", note: "模拟修复后重新回归" }; break;
      case "07-consolidate": {
        const feature = features.find(item => item.id === current.feature);
        for (const task of current.tasks) feature.tasks.find(item => item.id === task.id).done = true;
        event = { type: "consolidated", lines: 120, pending: feature.tasks.filter(task => !task.done).length };
        break;
      }
      case "04-review": event = { type: "reviewed", review }; break;
      case "09-commit": event = { type: "committed", head: "demo-" + state.point, tree: evidence.tree }; break;
      case "10-deliver":
        if (!delivery.full) event = { type: "full", evidence };
        else if (!delivery.review) event = { type: "reviewed", review: { ...review, scope: "branch" } };
        else if (!delivery.audit) event = { type: "audit", evidence };
        else event = { type: "delivered", note: "示例结束" };
        break;
      default: throw new Error("未知演示节点");
    }
    const tag = node === "03-implement" ?
      (current.mode === "parallel" ? "并行 " : "串行 ") + current.tasks.map(task => task.id).join(" + ") : "";
    state = transition(state, event);
    steps.push([node, event.type, tag || event.note || (node === "07-consolidate" ? state.decision.reason : "")].join("  ").trim());
  }
  return { steps, batches: state.batch, points: state.commits.length, status: state.status, simulated: true };
}
