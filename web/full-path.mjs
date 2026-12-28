// W numbers name workflow responsibilities. Execution order follows the CLI,
// so batch QA and consolidation appear before review, and W6/W7 appear twice.
export const pathNodes = [
  { id: "01-init", code: "W1", title: "准备恢复", art: "Restore", palette: 0 },
  { id: "02-plan", code: "W2 / W3", title: "规格与取批", art: "Plan", palette: 0 },
  { id: "03-implement", code: "W4", title: "代码实现", art: "Editor", palette: 1 },
  { id: "06-batch-qa", code: "W6", title: "批次测试", art: "Verification", palette: 3 },
  { id: "07-consolidate", code: "W7a", title: "打包沉淀", art: "Package", palette: 0 },
  { id: "04-review", code: "W5", title: "独立审查", art: "Review", palette: 2 },
  { id: "08-regression", code: "W6", title: "提交点回归", art: "Regression", palette: 3 },
  { id: "09-commit", code: "W7b", title: "硬门提交", art: "Commit", palette: 1 },
  { id: "10-deliver", code: "W8", title: "分支交付", art: "Delivery", palette: 4 },
  { id: "05-fix", code: "FIX", title: "就地修复", art: "Repair", palette: 1 },
];

// 修复是按需触发的旁路，未触发时不影响主线进度。
export const mainPath = pathNodes.filter(item => item.id !== "05-fix");

export function detailedStates(history = [], node, status) {
  const states = Object.fromEntries(pathNodes.map(item => [item.id, "pending"]));
  let fixingReview = false;
  for (const item of history) {
    const type = item.event || item.result;
    if (type === "reset" || item.from === "01-init") {
      Object.keys(states).forEach(id => { states[id] = "pending"; });
      fixingReview = false;
    }
    if (item.from === "02-plan" && item.to === "03-implement") {
      // Earlier batches do not prove this batch has passed the gates.
      pathNodes.slice(2).forEach(({ id }) => { states[id] = "pending"; });
      fixingReview = false;
    }
    if (item.from !== item.to && item.to !== "blocked") {
      if (Object.hasOwn(states, item.from)) states[item.from] = item.to === "05-fix" ? "pending" : "done";
      if (item.to === "05-fix") fixingReview = item.from === "04-review";
      if (fixingReview && item.from === "05-fix" && item.to === "08-regression") {
        states["04-review"] = "done";
        fixingReview = false;
      }
      if (item.to === "05-fix" && ["09-commit", "10-deliver"].includes(item.from)) {
        states["08-regression"] = "pending";
      }
    }
  }
  if (Object.hasOwn(states, node)) {
    states[node] = status === "done" ? "done" : status === "blocked" ? "blocked" : "active";
  }
  return states;
}

export function detailedRoute(history, transition, demoRound) {
  if (demoRound === 2) return { from: "08-regression", to: "04-review", label: "触发补审" };
  const last = history?.at(-1);
  return transition && last ? { from: last.from, to: last.to, label: transition.label } : null;
}
