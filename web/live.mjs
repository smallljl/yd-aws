import { nodes } from "../workflow.config.mjs";

export const stages = ["任务规划", "代码实现", "Codex CR", "回归验证", "发布交付"];

// 批次测试、沉淀都在进入 CR 之前。提交点回归对应单独的第四阶段。
const stageNodes = [
  ["01-init", "02-plan"],
  ["03-implement", "05-fix", "06-batch-qa", "07-consolidate"],
  ["04-review"],
  ["08-regression"],
  ["09-commit", "10-deliver", "done"],
];

const statuses = {
  running: "运行中", blocked: "已暂停", done: "已交付", uninitialized: "未初始化",
};
const actions = {
  init: "初始化", plan: "调度任务", implemented: "完成开发", fallback: "转为串行",
  verified: "验证通过", consolidated: "完成沉淀", reviewed: "完成审查",
  workers: "成员执行完成", "workers-failed": "成员执行失败",
  fixed: "完成修复", committed: "已提交", full: "全量测试通过", audit: "安全审计通过",
  delivered: "已交付", retest: "重新验证", fail: "失败", block: "暂停",
  resume: "恢复", pass: "通过", next: "继续", blocked: "暂停", reset: "重置",
};
// 仅展示执行器实际记录的回跳。批测与修复都属于代码实现，可能在同一阶段内循环。
const returnPaths = {
  "07-consolidate/02-plan": "继续取批",
  "09-commit/02-plan": "返回规划",
  "04-review/05-fix": "审查转修复",
  "06-batch-qa/05-fix": "批测转修复",
  "08-regression/05-fix": "回归转修复",
  "09-commit/05-fix": "提交转修复",
  "10-deliver/05-fix": "终审转修复",
  "05-fix/06-batch-qa": "修复后批测",
  "05-fix/08-regression": "修复后回归",
  "05-fix/09-commit": "修复后重提",
  "07-consolidate/06-batch-qa": "重新批测",
  "09-commit/08-regression": "重新回归",
  "10-deliver/02-plan": "重新规划",
  "done/06-batch-qa": "重新批测",
};
const routeTitles = {
  "01-init/02-plan": "开始规划",
  "02-plan/03-implement": "开始开发",
  "02-plan/10-deliver": "进入交付",
  "03-implement/06-batch-qa": "开始批次测试",
  "06-batch-qa/07-consolidate": "批次测试通过",
  "07-consolidate/04-review": "开始审查",
  "07-consolidate/02-plan": "返回规划",
  "04-review/08-regression": "审查通过",
  "08-regression/09-commit": "回归验证通过",
  "09-commit/02-plan": "已提交",
  "10-deliver/done": "已交付",
};
const checks = {
  batch: "批次测试", regression: "回归验证", full: "全量测试", audit: "安全审计",
};
const timestamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour12: false, dateStyle: "short", timeStyle: "medium",
});

export function stageFor(nodeId) {
  return stageNodes.findIndex(group => group.includes(nodeId));
}

export function nodeLabel(nodeId) {
  if (nodeId === "blocked" || nodeId === "done") return statuses[nodeId];
  if (!nodeId) return "尚未初始化";
  return nodes[nodeId]?.label?.split(" · ").at(-1) || nodeId;
}

export function eventTitle({ from, to, event, result, status, evidence }) {
  const type = event || result;
  if (evidence && Number.isInteger(evidence.exit) && evidence.exit !== 0) return "验证失败";
  if (type === "fail" && (from === "06-batch-qa" || from === "08-regression")) return "验证失败";
  if (type === "fail" && from === "09-commit") return "提交失败";
  if (to === "blocked" || status === "blocked") return "已暂停";
  if (type === "reviewed" && from === "10-deliver" && to === from) return "分支审查通过";
  // v2 把“无新批次”和“未到提交点”也记作 fail，优先读取实际去向。
  const route = from + "/" + to;
  return routeTitles[route] || returnPaths[route] ||
    (Object.hasOwn(actions, type) ? actions[type] : type || "执行记录");
}

function lastTransition(event) {
  if (!event) return null;
  const label = returnPaths[event.from + "/" + event.to];
  return label ? { from: stageFor(event.from), to: stageFor(event.to), label } : null;
}

// context 在状态转移前保存。取新批时它可能仍然是上一批，不能直接拿来展示。
// 0 代表已观察到初始化，null 代表历史不完整，无法从头推导批次号。
function nextBatch(previous, { from, to, event, result, context }) {
  if (from === "01-init") return 0;
  if ((event || result) === "reset" || from === "10-deliver" || to === "10-deliver" ||
      context?.feature === "(branch)") return null;
  const recorded = context?.batch;
  const batch = Number.isSafeInteger(recorded) && recorded > 0 ? recorded : previous;
  if (from === "02-plan" && to === "03-implement") return batch === null ? null : batch + 1;
  return batch;
}

export function eventBatch(history, index = history.length - 1) {
  if (!Number.isInteger(index) || index < 0 || index >= history.length) return null;
  let batch = null;
  for (let i = 0; i <= index; i++) batch = nextBatch(batch, history[i]);
  return batch || null;
}

export function formatEvent(event) {
  const date = Date.parse(event.at);
  const path = event.to && event.to !== event.from
    ? nodeLabel(event.from) + " → " + nodeLabel(event.to)
    : nodeLabel(event.from);
  return [
    Number.isFinite(date) && timestamp.format(date),
    path, eventTitle(event), event.note,
  ].filter(Boolean).join(" · ");
}

// v2 用 to=blocked / done 表达状态，实际断点仍在 from。
function eventState(event) {
  const terminal = event.to === "blocked" || event.to === "done";
  return {
    status: event.status || (terminal ? event.to : "running"),
    node: terminal ? event.from : event.to || event.from,
    reason: event.note,
  };
}

function stageStates(history, active, status) {
  const states = stages.map(() => "pending");
  let fixingReview = false;
  for (const { from, to, event, result } of history) {
    const type = event || result;
    // v2 历史可能跨轮保留。新批次不能继承上一批的审查与回归结果。
    const startsBatch = from === "02-plan" && to === "03-implement";
    if (type === "reset" || from === "01-init" || startsBatch) {
      states.fill("pending");
      fixingReview = false;
      if (type === "reset") continue;
    }
    const source = stageFor(from);
    const target = stageFor(to);
    if (source < 0 || target < 0 || from === to) continue;
    if (to === "05-fix") {
      fixingReview = from === "04-review";
      states[source] = "pending";
      // 提交失败或分支终审发现阻塞项后，必须用修复后的代码重新回归。
      if (from === "09-commit" || from === "10-deliver") states[3] = "pending";
    } else if (source !== target && from !== "09-commit") {
      states[source] = "done";
      // 处理完 CR 阻塞项直接回归，执行器不会重复送审。
      if (fixingReview && from === "05-fix" && to === "08-regression") {
        states[2] = "done";
        fixingReview = false;
      }
    }
    states[target] = "pending";
  }
  if (active !== -1) {
    if (status === "done") states[active] = "done";
    if (status === "running") states[active] = "active";
    if (status === "blocked") states[active] = "blocked";
  }
  return states;
}

function checksFor(history) {
  let batch = null;
  const batchChecks = [];
  const visibleChecks = [];
  history.forEach((item, eventIndex) => {
    batch = nextBatch(batch, item);
    const { evidence, from, event, result } = item;
    if (event === "reviewed" && Number.isFinite(item.review?.durationMs) && item.review.durationMs >= 0) {
      const { scope, file, durationMs, blockers, point } = item.review;
      visibleChecks.push({
        node: from, event, eventIndex, durationMs, log: file,
        label: scope === "branch" ? "分支终审" : "提交点审查 " + point,
        reviewResult: blockers.length ? "需修复" : "通过",
      });
    }
    if (!evidence) return;
    const { check } = evidence;
    const entry = {
      ...evidence, node: from, event: event || result, eventIndex,
      label: Object.hasOwn(checks, check) ? checks[check] : check || nodeLabel(from),
    };
    if (!Number.isFinite(entry.durationMs) || entry.durationMs < 0) delete entry.durationMs;
    visibleChecks.push(entry);
    if (check === "batch") batchChecks.push({ entry, batch });
  });
  if (batchChecks.length > 1) {
    const attempts = new Map();
    batchChecks.forEach(({ entry, batch }, index) => {
      const attempt = (attempts.get(batch) || 0) + 1;
      attempts.set(batch, attempt);
      entry.label = batch ? "第 " + batch + " 批测试" : "批次测试 " + (index + 1);
      if (batch && attempt > 1) entry.label += " · " + attempt;
    });
  }
  return visibleChecks;
}

export function liveView(snapshot, index = null) {
  const events = snapshot.history || [];
  const replay = Number.isInteger(index) && events.length > 0;
  const history = replay ? events.slice(0, Math.max(0, index) + 1) : events;
  const last = history.at(-1);
  const { node, status, reason } = replay ? eventState(last) : snapshot;
  const active = stageFor(node);

  // 仅根据回放位置及以前的记录绘制状态、回跳与检查结果。
  return {
    active, node, history,
    transition: last?.to === node ? lastTransition(last) : null,
    states: stageStates(history, active, status),
    status: Object.hasOwn(statuses, status) ? statuses[status] : "状态未知",
    statusCode: status,
    reason: reason || "",
    checks: checksFor(history),
  };
}
