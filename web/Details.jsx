import {
  ArrowRight, ClipboardList, CodeXml, FileText, FlaskConical, FolderOpen,
  Play, Rocket, SquarePen, Undo2, X,
} from "lucide-react";
import { eventBatch, eventTitle, nodeLabel, stageFor, stages } from "./live.mjs";
import { clock, duration, sample } from "./replay.mjs";

const icons = [ClipboardList, SquarePen, CodeXml, FlaskConical, Rocket];
const statusNames = { done: "已完成", active: "执行中", pending: "待执行", blocked: "已暂停" };
const sampleDescriptions = [
  ["任务规划", "拆分开发任务，确认检查范围和交付顺序。"],
  ["代码实现", "本次提交已准备好，进入提交点审查。"],
  ["首次审查", "按提交点的完整 diff 检查代码变更，并记录阻塞问题。"],
  ["回归验证", "复查提交点的全部改动。进度文档变更触发了补审。"],
  ["发布交付", "等待审查与回归验证通过，再进入交付阶段。"],
];

function Facts({ rows }) {
  return (
    <dl className="facts">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function SampleDetail({ stage, step }) {
  const feedback = step === 2 && stage === 2;
  if (feedback) return (
    <>
      <div className="reason">
        <h3><Undo2 />为什么又审了一轮？</h3>
        <div className="file-change">
          <FileText /><span>SESSION.md</span><b>+10</b><b>−10</b>
        </div>
        <p>仅更新了进度文档<br />文件名命中敏感规则</p>
      </div>
      <Facts rows={[["审查范围", "提交点完整 diff"], ["推理强度", "High"], ["阻塞问题", "0 项"]]} />
    </>
  );
  const [title, summary] = sampleDescriptions[stage];
  return (
    <>
      <div className="reason">
        <h3>{title}</h3>
        <p>{stage === 3 && step < 2 ? "在交付前重新验证整个提交点的改动。" : summary}</p>
      </div>
      <Facts rows={[
        ["项目", sample.name], ["分支", sample.branch], ["提交", sample.head],
      ]} />
    </>
  );
}

function eventDescription(item) {
  if (!item) return "该阶段还没有执行记录。";
  if (item.note) return item.note;
  if (item.from === "07-consolidate" && item.to === "02-plan") {
    return "本批已完成，还没到提交点，回到任务规划继续取批。";
  }
  if (item.from === "09-commit" && item.to === "02-plan") {
    return "本地提交已完成，回到任务规划，检查是否还有待办任务。";
  }
  if (item.to === "05-fix") {
    return nodeLabel(item.from) + "未通过，修复后需要重新验证。";
  }
  const tasks = item.context?.tasks?.map(task => task.id).filter(Boolean);
  const path = item.from === item.to ? nodeLabel(item.from) : nodeLabel(item.from) + " → " + nodeLabel(item.to);
  return [eventTitle(item), path, tasks?.join("、")].filter(Boolean).join(" · ");
}

function LiveDetail({ view, snapshot, stage, replaying, count }) {
  const current = stage === view.active;
  const lastIndex = current ? view.history.length - 1 : view.history.findLastIndex(event => stageFor(event.from) === stage);
  const last = view.history[lastIndex];
  const message = current && view.reason || eventDescription(last);
  const batch = eventBatch(view.history, lastIndex) ?? (current && !replaying && view.node !== "10-deliver" ? snapshot.batch : null);
  const node = current ? view.node : last?.from;
  const checks = view.checks.filter(check => stageFor(check.node) === stage);
  const failures = checks.filter(check => Number.isInteger(check.exit) && check.exit !== 0).length;
  const done = view.statusCode === "done";
  const commits = view.history.filter(event => event.from === "09-commit" && event.to === "02-plan").length;
  const progress = replaying
    ? ["回放进度", view.history.length + " / " + snapshot.history.length]
    : done ? ["已提交", snapshot.legacy ? commits + " 次" : snapshot.commits.length + " 次"]
    : ["提交点", snapshot.point ?? "未记录"];
  return (
    <>
      <div className="reason">
        <h3 data-testid={current ? "live-node" : undefined} data-node={node}>{node ? nodeLabel(node) : "阶段记录"}</h3>
        <p className="live-reason" title={message}>{message}</p>
      </div>
      <Facts rows={[
        batch ? ["最近批次", "第 " + batch + " 批"] : ["阶段事件", count + " 条"],
        checks.length ? ["执行检查", checks.length + " 次" + (failures ? " · " + failures + " 次失败" : "")]
          : [batch ? "阶段事件" : "最后事件", batch ? count + " 条" : last ? "#" + (lastIndex + 1) : "—"],
        progress,
      ]} />
    </>
  );
}

export default function Details({ demo, replay, snapshot, open }) {
  const { view, selected, replaying } = replay;
  const stage = selected ?? view.active;
  const state = view.states[stage];
  const Icon = icons[stage] || FolderOpen;
  const review = stage === 2;
  const feedback = demo && review && view.round === 2;
  const check = demo && view.checks.slice(0, view.step + 1).findLast(item => item.stage === stage);
  const measurements = demo ? [] : view.checks.filter(item => stageFor(item.node) === stage && Number.isFinite(item.durationMs));
  const measured = measurements.reduce((sum, item) => sum + item.durationMs, 0);
  const count = demo ? 0 : view.history.filter(item => stageFor(item.from) === stage).length;
  const start = demo ? -1 : view.history.findIndex(item => stageFor(item.to) === stage || stageFor(item.from) === stage);
  const showReport = review && (demo || snapshot.reviews.length > 0);
  const action = feedback ? "compare" : showReport ? "reviews" : "logs";
  const actionLabels = { compare: "对比两轮差异", reviews: "查看审查记录", logs: demo || !count ? "查看执行日志" : "查看阶段记录" };

  if (stage < 0) return (
    <aside className="details card empty">
      <FolderOpen />
      <h2>{view.status}</h2>
      <p>{view.statusCode === "uninitialized" ? "此项目尚无工作流记录。在终端初始化后，此处会自动更新。" : "未识别当前节点，请查看事件记录。"}</p>
      <button className="text-button" onClick={() => open("projects")}>切换项目 <ArrowRight /></button>
    </aside>
  );
  return (
    <aside className={"details card" + (demo ? "" : " live-details")} aria-label="阶段详情">
      <p className="detail-eyebrow">{selected !== null ? "已选阶段" : "当前阶段"}<span>阶段详情</span></p>
      <div className="detail-header">
        <h2><span className={"tile " + state}><Icon /></span>{stages[stage]}
          {selected !== null && <button className="unpin" title="返回当前阶段" aria-label="返回当前阶段" onClick={() => replay.inspect(null)}><X /></button>}
        </h2>
        <div className="stage-state">
          <span className={state}><i />{feedback ? "正在补审" : statusNames[state]}</span>
          <time title={demo ? "本段录制时长" : "该阶段已记录的检查命令总用时"}>
            {check ? clock(check.durationMs / 1000) : measurements.length ? "已测 " + duration(measured) : "—"}
          </time>
        </div>
      </div>
      {demo ? <SampleDetail stage={stage} step={view.step} />
        : <LiveDetail view={view} snapshot={snapshot} stage={stage} replaying={replaying} count={count} />}
      <div className="detail-actions">
        <button className="text-button" onClick={() => open(action, count ? { stage } : {})}>
          {actionLabels[action]} <ArrowRight />
        </button>
        {start >= 0 && replay.canPlay && start < snapshot.history.length - 1 &&
          <button className="from-stage" title="从该阶段首次出现时开始回放" onClick={() => replay.playFrom(start)}>
            <Play />从此回放
          </button>}
      </div>
    </aside>
  );
}
