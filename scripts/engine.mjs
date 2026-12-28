import { isDeepStrictEqual } from "node:util";
import { nodes, workflow } from "../workflow.config.mjs";
import { commitDecision } from "./planner.mjs";

export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export function initialState({ head, branch, base = head, mode = workflow.commit, agents = false }) {
  requireThat(["task", "feature"].includes(mode), "--commit 只能是 feature 或 task");
  return {
    version: "dynamic-js/1", specFormat: 2, status: "running", node: workflow.entry,
    head, base, branch, mode, agents, batch: 0, point: 1,
    current: null, pending: [], commits: [], failures: {}, history: [],
    delivery: {}, review: null, regression: null,
  };
}

// 同一个失败来源连续计数。批次失败回批测，CR 和提交失败都必须经过完整回归。
function fail(state, event) {
  const source = state.node;
  requireThat(["06-batch-qa", "08-regression", "09-commit"].includes(source), "当前节点不接受测试或提交失败");
  state.failures[source] = (state.failures[source] ?? 0) + 1;
  state.regression = null;
  state.fixReturn = source === "06-batch-qa" ? source : "08-regression";
  state.node = "05-fix";
  if (state.failures[source] >= workflow.maxFixRounds) {
    state.status = "blocked";
    state.reason = source + " 连续失败 " + state.failures[source] + " 次，" + event.note;
  }
}

function applyReview(state, review) {
  const delivery = state.node === "10-deliver";
  const target = delivery ? state.delivery : state;
  requireThat(!target.review, "同一提交点只允许一轮审查");
  if (delivery) {
    requireThat(target.full, "先通过全量测试");
    requireThat(!review.tree || review.tree === target.full.tree, "分支终审与全量测试的快照不一致");
  }
  target.review = review;
  if (review.blockers.length) {
    // 分支终审发现问题时，修复作为独立补交记录，随后重跑全量测试。
    if (delivery) {
      state.review = review;
      state.delivery.full = null;
      state.delivery.audit = null;
    }
    state.fixReturn = "08-regression";
    state.node = "05-fix";
  } else if (!delivery) {
    state.node = "08-regression";
  }
}

// 补交只允许复用原终审的处置记录。断点可能来自旧版，审计和交付时都要核对最后一笔提交。
export function checkDeliveryReview(state, tree = state.delivery.full.tree) {
  const { review } = state.delivery;
  if (!review.blockers.length) {
    requireThat(!review.tree || review.tree === tree, "分支终审与全量测试的快照不一致");
    return;
  }
  const last = state.commits.at(-1);
  requireThat(
    review.scope === "branch" && review.resolution && last?.head === state.head &&
      !last.batches.length && last.regression.tree === tree &&
      (!review.fixedTree || review.fixedTree === tree) &&
      isDeepStrictEqual(last.review, { ...review, fixedTree: tree }),
    "终审补交与最后一次提交或全量测试不一致，请核对修复和回归记录",
  );
}

function route(state, event) {
  if (event.type === "resume") {
    requireThat(state.status === "blocked" && event.note?.trim(), "恢复要求处于暂停状态，并提供 --note");
    state.status = "running";
    state.failures = {};
    delete state.reason;
    return;
  }
  requireThat(state.status === "running", "当前工作流已暂停或结束");
  if (event.type === "block") {
    requireThat(event.note?.trim(), "请说明阻塞原因");
    // 重新跑交付检查失败后，即使恢复断点，也不能沿用之前的成功记录。
    if (state.node === "10-deliver" && event.evidence) {
      state.delivery.audit = null;
      if (event.evidence.check === "full") state.delivery.full = null;
    }
    state.status = "blocked";
    state.reason = event.note;
    return;
  }
  if (event.type === "fail") return fail(state, event);

  switch (state.node) {
    case "01-init":
      requireThat(event.type === "init", "请先初始化项目");
      state.node = "02-plan";
      break;
    case "02-plan": {
      requireThat(event.type === "plan", "请先调度任务");
      const plan = event.plan;
      requireThat(!state.delivery.review || plan.status === "done",
        "终审补交后只能继续交付，请恢复原规格，新增任务留到下一轮");
      if (plan.status === "blocked") {
        state.status = "blocked";
        state.reason = plan.reason;
      } else if (plan.status === "done") {
        requireThat(!state.pending.length, "尚有批次未审查、回归和提交");
        state.node = "10-deliver";
      } else {
        requireThat(plan.status === "ready" && plan.tasks.length, plan.reason || "尚无有效规格");
        requireThat(!state.pending.length || state.pending[0].feature === plan.feature, "上一个功能仍有未提交批次");
        state.current = { ...plan, batch: ++state.batch };
        state.node = "03-implement";
      }
      break;
    }
    case "03-implement":
      if (event.type === "workers") {
        requireThat(state.current.trial && !state.current.execution && event.execution, "当前批次不能重复记录成员结果");
        state.current.execution = event.execution;
      } else if (event.type === "workers-failed") {
        requireThat(state.current.trial && !state.current.execution, "当前批次未开启进程对照");
        state.current.workerFailures = (state.current.workerFailures || 0) + 1;
      } else if (event.type === "fallback") {
        requireThat(state.current.mode === "parallel", "当前批次已串行");
        requireThat(!state.current.execution, "成员已完成，请核对结果后运行 next");
        state.current.mode = "serial";
        state.current.reason = event.note || "成员未能完成，主会话串行收口本批。";
      } else {
        requireThat(event.type === "implemented", "本批尚未开发完成");
        state.node = "06-batch-qa";
      }
      break;
    case "06-batch-qa":
      requireThat(event.type === "verified" && event.evidence?.tree, "需运行本批测试");
      state.current.qa = event.evidence;
      state.node = "07-consolidate";
      break;
    case "07-consolidate": {
      if (event.type === "retest") {
        delete state.current.qa;
        state.node = "06-batch-qa";
        break;
      }
      requireThat(event.type === "consolidated" && state.current.qa, "缺少批次测试记录");
      const decision = commitDecision({
        mode: state.mode, lines: event.lines, pending: event.pending, limit: workflow.lineLimit,
      });
      state.pending.push(state.current);
      state.current = null;
      state.decision = decision;
      state.node = decision.due ? "04-review" : "02-plan";
      break;
    }
    case "04-review":
      requireThat(event.type === "reviewed" && state.pending.length, "需要本提交点的独立审查");
      applyReview(state, event.review);
      break;
    case "05-fix":
      requireThat(event.type === "fixed" && event.note?.trim(), "需用 --note 说明根因、处置和验证");
      if (state.review?.blockers.length && !state.review.resolution) {
        for (const index of state.review.blockers) {
          requireThat(new RegExp("#" + index + "(?![0-9])").test(event.note), "请在 --note 中逐条处置 #" + index);
        }
        state.review.resolution = event.note;
        if (state.review.scope === "branch") state.delivery.review.resolution = event.note;
      }
      if (state.fixReturn === "08-regression" && event.fixedTree) state.review.fixedTree = event.fixedTree;
      state.node = state.fixReturn;
      delete state.fixReturn;
      break;
    case "08-regression":
      requireThat(event.type === "verified" && event.evidence?.tree, "需运行提交点回归");
      requireThat(state.review && (!state.review.blockers.length || state.review.resolution), "尚有阻塞项未处置");
      state.regression = event.evidence;
      state.node = "09-commit";
      break;
    case "09-commit":
      if (event.type === "retest") {
        state.regression = null;
        state.node = "08-regression";
        break;
      }
      requireThat(event.type === "committed" && event.head?.trim() && event.head !== state.head, "未产生新提交");
      requireThat(state.regression?.tree === event.tree && state.review, "提交内容与已验证内容不一致");
      state.commits.push({
        point: state.point++, head: event.head, batches: state.pending,
        review: state.review, regression: state.regression,
      });
      state.head = event.head;
      // validateCommit 已核对新提交与排除运行目录后的完整快照相同。
      state.workflowFreeHead = event.head;
      state.review = state.regression = null;
      state.pending = [];
      state.node = "02-plan";
      break;
    case "10-deliver": {
      const delivery = state.delivery;
      if (event.type === "full") {
        requireThat(event.evidence?.tree, "缺少全量测试快照");
        delivery.full = event.evidence;
        delivery.audit = null;
      } else if (event.type === "reviewed") {
        applyReview(state, event.review);
      } else if (event.type === "audit") {
        requireThat(delivery.full && delivery.review, "先完成全量测试与分支审查");
        checkDeliveryReview(state);
        requireThat(event.evidence?.tree && event.evidence.tree === delivery.full.tree, "审计与全量测试的快照不一致");
        delivery.audit = event.evidence;
      } else {
        requireThat(event.type === "delivered" && delivery.full && delivery.review && delivery.audit, "交付证据不齐");
        checkDeliveryReview(state);
        requireThat(delivery.audit.tree === delivery.full.tree, "审计与全量测试的快照不一致");
        requireThat(event.note?.trim(), "请用 --note 说明文档核对结果与已知限制");
        delivery.note = event.note;
        state.status = "done";
      }
      break;
    }
    default:
      throw new Error("无法识别断点 " + state.node);
  }
}

// 状态转移不读磁盘，不运行命令。拒绝的事件不会污染原断点。
export function transition(previous, event) {
  const state = structuredClone(previous);
  route(state, event);
  if (state.status === "running" && !["fail", "block", "retest"].includes(event.type)) {
    delete state.failures[previous.node];
  }
  // 旧版 context 指向转移前的批次，保留供回放兼容。dispatch 明确指向刚冻结的新批次。
  const dispatched = event.type === "plan" && state.node === "03-implement" ? state.current : null;
  const batch = previous.current || previous.pending.at(-1);
  const pointCheck = ["04-review", "08-regression", "09-commit"].includes(previous.node) ||
    (previous.node === "05-fix" && previous.fixReturn === "08-regression");
  const observedTasks = pointCheck && previous.pending.length
    ? previous.pending.flatMap(pending => pending.tasks) : batch?.tasks;
  const context = batch ? {
    feature: batch.feature, batch: batch.batch, mode: batch.mode,
    tasks: observedTasks.map(({ id, paths }) => ({ id, paths })),
  } : previous.review?.scope === "branch" ? {
    feature: "(branch)", tasks: previous.commits.flatMap(item => item.batches.flatMap(batch => batch.tasks)),
  } : null;
  state.history.push({
    from: previous.node, to: state.node, event: event.type, status: state.status,
    note: event.note || event.plan?.reason || "", at: new Date().toISOString(),
    ...(event.evidence ? { evidence: event.evidence } : {}),
    ...(event.fixedTree ? { fixedTree: event.fixedTree } : {}),
    ...(event.integratedTree ? { integratedTree: event.integratedTree } : {}),
    ...(dispatched ? { dispatch: { feature: dispatched.feature, batch: dispatched.batch,
      mode: dispatched.mode, tasks: dispatched.tasks.map(task => task.id) } } : {}),
    ...(event.type === "reviewed" ? { review: { ...event.review, point: previous.point } } : {}),
    ...(context ? { context } : {}),
  });
  return state;
}

export function describe(state) {
  const node = nodes[state.node];
  const batch = state.current;
  const parallel = state.node === "03-implement" && batch.mode === "parallel";
  return {
    status: state.status, node: state.node, label: node.label,
    position: state.status === "done" ? "done" : node.position,
    role: parallel ? "yd-queen" : node.role,
    commit: state.mode, point: state.point, batch: state.batch, experiment: !!state.experiment,
    tracking: !!state.tracking,
    ...(state.rehearsal ? { rehearsal: true } : {}),
    ...(state.assessment ? { assessment: state.assessment } : {}),
    pending: state.pending.map(item => item.batch),
    current: batch, reason: state.reason, fixReturn: state.fixReturn,
    review: state.review, delivery: state.node === "10-deliver" ? state.delivery : undefined,
    instruction: state.status === "done" ? "交付报告已生成。" :
      state.status === "blocked" ? "处理阻塞后执行 resume --note，回到当前断点。" :
      state.node === "03-implement" && batch.trial && !batch.execution
        ? "本批已分配为" + (parallel ? "并行" : "串行") +
          "对照。用 workers -- <可信程序> 执行任务，或明确使用 workers --codex 调用模型（会消耗额度）。核对并应用补丁后 next。手工开发不计为已确认对照。"
        : state.node === "03-implement" && batch.execution
          ? (batch.execution.applied ? "已合入工作区，核对结果后运行 next。" :
            "请核对并应用 " + batch.execution.patch + "，再运行 next。")
          : node.instruction,
  };
}
