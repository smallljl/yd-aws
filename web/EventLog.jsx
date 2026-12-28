import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ChevronRight, FileText, Search, X } from "lucide-react";
import { eventTitle, formatEvent, nodeLabel, stageFor, stages } from "./live.mjs";
import { eventTime } from "./EventBar.jsx";
import { duration } from "./replay.mjs";

function indexEvent(item, index) {
  const stage = stageFor(item.from);
  const title = eventTitle(item);
  // v2 的 fail 也可能表示条件分支没命中，异常以去向与实际结果为准。
  const issue = item.to === "05-fix" || item.status === "blocked" ||
    item.to === "blocked" || /失败|暂停/.test(title);
  const search = [
    "#" + (index + 1), formatEvent(item), stages[stage], item.event, item.from, item.to,
    item.event === "implemented" && "完成开发", item.context?.feature,
    item.context?.tasks?.map(task => task.id).join(" "), item.evidence?.log,
  ].filter(Boolean).join(" ").toLowerCase();
  return { item, index, title, stage, issue, search };
}

export default function EventLog({ snapshot, replay, eventFilter, showLog, close }) {
  const [stage, setStage] = useState(eventFilter.stage ?? -1);
  const [query, setQuery] = useState("");
  const [node, setNode] = useState(eventFilter.node ?? null);
  const [focus, setFocus] = useState(eventFilter.index);
  const [issues, setIssues] = useState(false);
  const [evidence, setEvidence] = useState(false);
  const current = useRef(null);
  const records = useMemo(() => snapshot.history.map(indexEvent), [snapshot.history]);
  const words = query.trim().toLowerCase().split(/\s+/);
  const filtered = records.filter(record =>
    (focus == null || record.index === focus) &&
    (!node || (record.item.from === node && record.index < replay.view.history.length)) &&
    (stage < 0 || (stage === record.stage && record.index < replay.view.history.length)) &&
    (!issues || record.issue) && (!evidence || record.item.evidence?.log) &&
    words.every(word => record.search.includes(word))
  );
  const hasFilters = stage >= 0 || issues || evidence || query || focus != null || node;

  function clear() {
    setQuery("");
    setFocus(null);
    setIssues(false);
    setEvidence(false);
    setStage(-1);
    setNode(null);
  }

  useEffect(() => {
    if (!hasFilters) current.current?.scrollIntoView({ block: "center" });
  }, [hasFilters]);

  if (!records.length) return <p>暂时没有事件记录。</p>;
  return (
    <div className="event-log">
      <div className="log-filters">
        <label className="log-search">
          <Search />
          <input aria-label="搜索事件" type="search" placeholder="搜索节点、任务、备注或 #编号" value={query}
            onChange={e => { setFocus(null); setQuery(e.target.value); }} />
        </label>
        <div className="log-options">
          {node && <button className="filter" aria-pressed="true" onClick={clear}>{nodeLabel(node)}<X /></button>}
          {focus != null
            ? <button className="filter" aria-pressed="true" onClick={clear}>事件 #{focus + 1}<X /></button>
            : <>
              <select aria-label="筛选阶段" value={stage} onChange={e => setStage(Number(e.target.value))}>
                <option value="-1">全部阶段</option>
                {stages.map((name, i) => <option key={i} value={i}>{name}</option>)}
              </select>
              <button className="filter" aria-pressed={issues} onClick={() => setIssues(!issues)}>
                <AlertCircle />异常
              </button>
              <button className="filter" aria-pressed={evidence} onClick={() => setEvidence(!evidence)}>
                <FileText />有日志
              </button>
            </>}
          <span>{filtered.length} 条</span>
        </div>
        {stage >= 0 && replay.replaying && <small>仅显示截至事件 #{replay.eventIndex + 1} 的阶段记录</small>}
      </div>
      {!filtered.length && <div className="no-events">没有匹配的事件 <button className="text-button" onClick={clear}>清除筛选</button></div>}
      <ol className="event-results">
        {filtered.map(({ item, index, title, issue }) => {
          const selected = replay.eventIndex === index;
          const data = item.evidence;
          return (
            <li key={index} ref={selected ? current : null} className={issue ? "issue" : ""}>
              <button data-event-index={index} aria-current={selected ? "step" : undefined}
                onClick={() => { replay.seek(index); close(); }} title="定位到此事件">
                <span className="log-index">#{index + 1}</span>
                <span className="log-entry">
                  <strong>{title}<time>{eventTime(item)}</time></strong>
                  <span>{nodeLabel(item.from)}{item.to && item.to !== item.from && " → " + nodeLabel(item.to)}</span>
                  {item.note && <small>{item.note}</small>}
                </span>
                <ChevronRight />
              </button>
              {data?.log && (
                <button className="log-source" onClick={() => showLog(data.log)}>
                  <FileText />原始日志 · {duration(data.durationMs)} · 退出码 {data.exit ?? "未记录"}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {focus != null && <button className="text-button" onClick={clear}>查看全部事件 <ChevronRight /></button>}
    </div>
  );
}
