import { readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkEvidence, digest } from "./assurance.mjs";
import { benefitFor, summarizeBenefits } from "./benefit.mjs";
import { workflow } from "../workflow.config.mjs";
import { validateReport } from "./codex-review.mjs";
import { deriveExperience } from "./experience.mjs";
import { git } from "./repository.mjs";
import { readProbe } from "./review-access.mjs";
import { recordThroughput } from "./throughput.mjs";
import { assignTrial } from "./trial.mjs";

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// 只有这里的固定提示可以进入交付报告。文件系统、Git 和解析异常可能带有路径或源码。
class EvidenceIssue extends Error {}

function requireThat(condition, message) {
  if (!condition) throw new EvidenceIssue(message);
}

function inspect(message, read) {
  try {
    return read();
  } catch (error) {
    if (error instanceof EvidenceIssue) throw error;
    throw new EvidenceIssue(message, { cause: error });
  }
}

// 只沿本项目的交付链读取归档。不要遍历 runs 目录，备份、测试副本都不能补足样本。
export function inheritAssessments(state, previous, archive, text) {
  const needed = new Set(Object.values(state.experienceBase.features).flatMap(stats =>
    (stats.timings || []).filter(row => row.trial && !row.trial.simulated).map(row => row.run)));
  const sources = (previous.assessmentSources || []).filter(item => needed.has(item.run));
  if (needed.has(previous.run)) sources.push({ run: previous.run, archive, digest: digest(text) });
  if (sources.length) state.assessmentSources = sources;
  if (previous.assessment) state.assessment = previous.assessment;
}

function readLocal(root, path) {
  const folder = join(realpathSync(root), ".workflow");
  const file = realpathSync(join(folder, path));
  requireThat(file.startsWith(folder + sep), "对照证据路径异常");
  return readFileSync(file);
}

function readRun(root, state, run) {
  if (state.run === run) return state;
  const refs = state.assessmentSources?.filter(item => item.run === run) || [];
  const [ref] = refs;
  requireThat(refs.length === 1 && uuid.test(ref.archive), "交付归档缺失或重复");
  const bytes = readLocal(root, join("runs", ref.archive + ".json"));
  requireThat(digest(bytes) === ref.digest, "交付归档内容有变化");
  const saved = JSON.parse(bytes);
  requireThat(saved.run === run && saved.version === state.version, "交付归档与当前项目不符");
  return saved;
}

// 记录各阶段最后一次通过的原始事件。重复测试不能把较早的结果重新挂回交付记录。
function indexEvents(state) {
  const checks = new Map();
  const reviews = new Map();
  let point = 1;
  for (const [index, event] of state.history.entries()) {
    if (event.event === "committed") point++;
    if (event.event === "reviewed") {
      const { point: recorded, ...review } = event.review;
      requireThat(recorded === point && !reviews.has(point), "审查轮次与提交点不一致");
      reviews.set(point, review);
    }
    if (event.event === "fixed" && event.to === "08-regression") {
      const review = reviews.get(point);
      requireThat(review && oid.test(event.fixedTree), "缺少审查修复快照");
      if (review.blockers.length) review.resolution ??= event.note;
      review.fixedTree = event.fixedTree;
    }
    const phase = event.event === "verified" ? (event.from === "06-batch-qa" ? "batch" : "regression") :
      ["full", "audit"].includes(event.event) ? event.event : null;
    if (!phase) continue;
    const key = phase === "batch" ? event.context?.batch : point;
    const log = ".workflow/checks/" + state.run + "/" + (index + 1) + "-" + phase + ".log";
    checks.set(phase + "/" + key, { evidence: event.evidence, log });
  }
  requireThat(point === state.commits.length + 1, "交付历史与提交点数量不一致");
  function check(phase, evidence, key = point) {
    const original = checks.get(phase + "/" + key);
    requireThat(original && evidence?.check === phase && evidence.exit === 0 && oid.test(evidence.tree) &&
      evidence.log === original.log && isDeepStrictEqual(original.evidence, evidence) &&
      (!state.checkPolicy || isDeepStrictEqual(state.checkPolicy[phase], evidence.command)),
    "检查阶段、命令或日志与原始事件不一致");
  }
  return { check, reviews };
}

function confirmReview(root, state, review, original, head, point) {
  const scope = point ? "point" : "branch";
  const name = point ? "cp-" + point : "delivery";
  const base = point ? head : state.base;
  requireThat(review?.scope === scope && !review.simulated && review.access?.tree === review.tree &&
    review.access?.method === "git-object-v1" && review.access.base === base && oid.test(review.tree) &&
    review.file === ".workflow/reviews/" + state.run + "/" + name + ".json" &&
    isDeepStrictEqual(review, original), "审查记录与本轮快照或修复历史不一致");
  const bytes = readLocal(root, review.file.slice(".workflow/".length));
  const raw = JSON.parse(bytes);
  const report = validateReport(raw.report);
  requireThat(raw.source === "codex-read-trace-v1" && !raw.simulated && raw.tree === review.tree &&
    raw.base === state.base && raw.head === head && !report.summary.startsWith("模拟报告") &&
    isDeepStrictEqual(raw.access, review.access) &&
    digest(bytes) === review.digest, "缺少可追溯的审查来源");
  const blockers = report.findings.flatMap((item, i) => workflow.blockingPriorities.includes(item.priority) ? [i + 1] : []);
  requireThat(isDeepStrictEqual(review.blockers, blockers) && (!blockers.length ||
    (review.fixedTree && blockers.every(i => new RegExp("#" + i + "(?![0-9])").test(review.resolution)))),
  "审查阻塞项与修复处置不一致");
  // 终审针对实际提交，可从 Git 重取抽样对象。提交点修复前的临时树可能已被 Git 清理。
  if (!point) {
    const probe = inspect("无法读取终审 Git 对象", () => readProbe(root, base, review.tree));
    requireThat(isDeepStrictEqual(probe.proof, review.access), "终审抽样与 Git 对象不一致");
  }
}

function confirmWorkers(root, batch) {
  if (!batch.execution) return; // 人工收口由 trialObservation 标为未确认
  const execution = batch.execution;
  const match = /^\.workflow\/workers\/(run-[a-zA-Z0-9_-]+)\/merged\.patch$/.exec(execution.patch);
  requireThat(match, "补丁路径异常");
  const dir = join("workers", match[1]);
  const report = JSON.parse(readLocal(root, join(dir, "execution.json")));
  requireThat(isDeepStrictEqual(report, execution) &&
    digest(readLocal(root, join(dir, "merged.patch"))) === execution.patchDigest, "成员记录或补丁有变化");
}

// 同一轮按组读取 Git 对象，避免每个提交点都启动一次进程。禁用本地替换引用。
function commitChain(root, state) {
  const heads = state.commits.map(commit => commit.head);
  requireThat(oid.test(state.base) && heads.length && heads.every(head => oid.test(head)), "提交编号无效");
  const records = new Map();
  for (let i = 0; i < heads.length; i += 200) {
    const data = git(root, ["--no-replace-objects", "show", "-s", "--no-notes", "--no-show-signature",
      "--format=%H%x00%P%x00%T", ...heads.slice(i, i + 200), "--"]);
    for (const line of data.split(/\r?\n/)) {
      const [head, parent, tree] = line.split("\0");
      requireThat(oid.test(parent) && oid.test(tree), "提交链中存在合并或缺少父提交");
      records.set(head, { parent, tree });
    }
  }
  const first = records.get(heads[0]);
  requireThat(records.size === heads.length && first, "提交链存在重复或缺少记录");
  if (state.base !== first.parent) {
    git(root, ["--no-replace-objects", "merge-base", "--is-ancestor", state.base, first.parent]);
  }
  return records;
}

// 终审、真实 Git 提交、验证日志和成员原始记录须来自同一轮。
// 只在交付和显式复核时读取。正常取批与浏览器轮询不会扫描历史仓库。
export function confirmDelivery(root, state, now = Date.now()) {
  const last = state.history.at(-1);
  const delivered = Date.parse(last?.at);
  requireThat(state.status === "done" && state.experiment && uuid.test(state.run) && last?.event === "delivered" &&
    Number.isFinite(delivered) && delivered <= now, "没有完成真实交付");
  const { verified, legacy } = inspect("验收日志或审查报告缺失或内容变化",
    () => checkEvidence(root, state, { all: true }));
  const { full, audit, review } = state.delivery;
  // 分支终审有阻塞项时，修复补交没有新批次，复用同一份分支报告，只新增一次回归。
  const correction = state.commits.at(-1)?.review?.scope === "branch";
  const count = state.commits.reduce((n, commit) => n + commit.batches.length + 2, correction ? 2 : 3);
  requireThat(!legacy && verified === count, "交付证据不完整或重复");
  const events = indexEvents(state);
  const chain = inspect("Git 提交或初始基线无法核实", () => commitChain(root, state));
  let tree;
  let head;
  const planned = { experiment: true, agents: true, commits: [], pending: [], run: state.run };
  for (const [index, commit] of state.commits.entries()) {
    const { parent, tree: committed } = chain.get(commit.head);
    const point = index + 1;
    events.check("regression", commit.regression, point);
    requireThat(commit.point === point && (!head || head === parent) && commit.regression.tree === committed &&
      (commit.review.fixedTree || commit.review.tree) === committed, "提交链与审查、修复或回归快照不一致");
    if (correction && point === state.commits.length) {
      requireThat(!commit.batches.length && review.blockers.length && review.tree === tree &&
        (!review.fixedTree || review.fixedTree === committed) &&
        isDeepStrictEqual({ ...review, fixedTree: committed }, commit.review), "补交与原分支审查不一致");
      confirmReview(root, state, commit.review, events.reviews.get(point), parent);
    } else {
      requireThat(commit.batches.length, "提交点缺少验收批次");
      confirmReview(root, state, commit.review, events.reviews.get(point), parent, point);
    }
    head = commit.head;
    tree = committed;
    for (const batch of commit.batches) {
      events.check("batch", batch.qa, batch.batch);
      if (batch.trial) {
        // 从原任务顺序复算分组，避免按完成时间重排配对或修改原派发组。
        const plan = { mode: "parallel", feature: batch.feature, tasks: batch.tasks };
        assignTrial(plan, planned);
        requireThat(plan.trial.pair === batch.trial.pair && plan.trial.stratum === batch.trial.stratum &&
          plan.trial.mode === batch.trial.mode, "对照分组与原任务不符");
        planned.pending.push(batch);
        inspect("成员执行记录或补丁缺失或格式异常", () => confirmWorkers(root, batch));
      }
    }
  }
  events.check("full", full);
  events.check("audit", audit);
  requireThat(head === state.head && full.tree === tree && audit.tree === tree, "终态与全测或审计不一致");
  if (!correction) {
    requireThat(review.tree === tree && !review.blockers.length, "终审与最终提交不一致");
    confirmReview(root, state, review, events.reviews.get(state.commits.length + 1), head);
  }
}

function collectRun(root, state, run, buckets, requests) {
  const original = inspect("交付归档缺失或格式异常", () => readRun(root, state, run));
  confirmDelivery(root, original);
  const wanted = [...new Set(requests.map(request => request.feature))];
  const profile = { features: Object.fromEntries(wanted.map(feature => [feature, {}])) };
  recordThroughput(profile, original);
  const delivered = Date.parse(original.history.at(-1).at);
  const verified = requests.map(({ feature, batch }) => {
    const row = profile.features[feature].timings?.find(item => item.batch === batch);
    requireThat(row?.trial && !row.trial.simulated &&
      (Number.isFinite(row.endedAt) ? row.endedAt <= delivered : !row.trial.confirmed),
    "缺少原始对照记录或时间超出交付范围");
    return { feature, row };
  });
  for (const { feature, row } of verified) buckets.get(feature).rows.push(row);
}

export function assessProject(root, state) {
  const result = { checkedAt: new Date().toISOString(), tracking: !!state.tracking };
  const profile = deriveExperience(state);
  const buckets = new Map();
  const runs = new Map();
  for (const [feature, stats] of Object.entries(profile.features)) {
    const bucket = { rows: [], simulated: 0, issues: [] };
    buckets.set(feature, bucket);
    // 经验汇总只用作索引。每条耗时、派发组和进程重叠都从原始轮次重算。
    for (const row of stats.timings || []) {
      if (!row.trial || (row.run === state.run && state.status !== "done")) continue;
      if (row.trial.simulated) {
        bucket.simulated++;
        continue;
      }
      if (!runs.has(row.run)) runs.set(row.run, []);
      runs.get(row.run).push({ feature, batch: row.batch });
    }
  }
  for (const [run, requests] of runs) {
    try {
      collectRun(root, state, run, buckets, requests);
    } catch (error) {
      // 证据异常不能被悄悄丢弃后继续加分，也不能使无关业务交付失败。
      const reason = error instanceof EvidenceIssue ? error.message : "本轮对照记录缺失或格式异常";
      const issue = { run: uuid.test(run) ? run : "unknown", reason };
      for (const feature of new Set(requests.map(item => item.feature))) buckets.get(feature).issues.push(issue);
    }
  }
  const features = [...buckets].map(([feature, { rows, simulated, issues }]) => {
    const item = benefitFor(feature, rows, { simulated, invalid: issues.length });
    if (issues.length) item.issues = issues;
    return item;
  });
  return { ...result, ...summarizeBenefits(features) };
}
