import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useState } from "react";
import {
  BrainCircuit, ChartNoAxesColumn, ChevronDown, Folder, GitBranch, House, Layers, Network,
  Pause, Play, RotateCcw, Settings, Terminal,
} from "lucide-react";
import "./style.css";
import ExecutionPath from "./ExecutionPath.jsx";
import EventBar from "./EventBar.jsx";
import Details from "./Details.jsx";
import Timeline from "./Timeline.jsx";
import Panels from "./Panels.jsx";
import { useProject, useReplay } from "./replay.mjs";
import { stageFor } from "./live.mjs";
import "./polish.css";

function Logo() {
  return (
    <svg viewBox="0 0 42 38" fill="currentColor" aria-hidden="true">
      <defs>
        <linearGradient id="mark" x1="0" y1="0" x2=".95" y2="1">
          <stop stopColor="#006bff" />
          <stop offset="1" stopColor="#003dea" />
        </linearGradient>
      </defs>
      <path fill="url(#mark)" d="M2 2h8q2 0 3 1.6l8 12L29 3q1-1 3-1h7q3 0 1.5 3l-7 11H30L19 35q-.7 1.3-2.5 1.3H10q-3 0-1.8-3L14 23l-4.5-7H7L1 5Q-.7 2 2 2" />
      <path d="m21 15.6-7 8L9.5 16h2l2.7 3.4L19 12Z" fill="#043dd2" />
    </svg>
  );
}

function Portrait() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <clipPath id="avatar"><circle cx="24" cy="24" r="24" /></clipPath>
      <g clipPath="url(#avatar)">
        <rect width="48" height="48" fill="#c9d3e1" />
        <path fill="#111a30" d="M1 51q2-15 22-15t24 15" />
        <path fill="#ecb396" d="M19 29h10l1 10q-6 9-12 0Z" />
        <path fill="#f7cbac" d="M15 21q-5-2-2 5l3 1q3 7 8 7t8-7l3-1q3-7-2-5V11H15Z" />
        <path fill="#161b27" d="M14 24Q8 11 16 9q2-6 11-4 10 1 9 13l-3 6-1-7-5-4q-4 5-11 5Z" />
        <path fill="none" stroke="#43271c" strokeWidth="1.15" d="M17 21q2-1 5 0m4 0q3-1 5 .1M19 23h2m6 0h2" />
        <path fill="none" stroke="#a76050" d="M21 29q3 1.6 6-.2" />
      </g>
    </svg>
  );
}

function Sidebar({ open, close, panel }) {
  const entries = [
    ["overview", House, "运行概览"], ["path", Network, "执行路径"],
    ["reviews", Layers, "审查记录"], ["logs", Terminal, "执行日志"],
    ["metrics", ChartNoAxesColumn, "性能分析"], ["learning", BrainCircuit, "自进化"],
  ];
  return (
    <nav className="sidebar" aria-label="工作流导航">
      <button className="logo" onClick={() => open("projects")} aria-label="选择工作流"><Logo /></button>
      {entries.map(([key, Icon, name]) => (
        <button key={key} title={name} aria-label={name} className={(panel ?? "path") === key ? "current" : ""}
          aria-current={(panel ?? "path") === key ? "page" : undefined}
          onClick={() => key === "path" ? close() : open(key)}>
          <Icon />
          <span className="nav-label">{name}</span>
        </button>
      ))}
      <button className="avatar" aria-label="本地连接" onClick={() => open("connection")}><Portrait /></button>
    </nav>
  );
}

function Header({ snapshot, demo, open, replay }) {
  const run = String(snapshot.run || "").slice(0, 8);
  return (
    <header className="topbar">
      <strong className="wordmark">YD Flow</strong>
      <span className="sep" />
      <button id="project" onClick={() => open("projects")} title="切换项目">
        <Folder /><span>{snapshot.name}</span>
      </button>
      <span className="crumb">/</span>
      <button className="run-id" onClick={() => open("overview")}>{run ? "运行 #" + run : "运行概览"}</button>
      <button className="branch" onClick={() => open("branch")} title="分支与提交">
        <GitBranch /><span>{snapshot.branch || "无分支"}</span><ChevronDown />
      </button>
      <span className="sep" />
      <button className="mode" data-mode={demo ? "demo" : replay.replaying ? "replay" : "live"}
        onClick={() => open("projects")} title="查看数据来源或切换项目">
        <i aria-hidden="true" />
        {demo ? "示例回放" : replay.replaying ? "历史回放" : "实时只读"}
      </button>
      <span className="sep" />
      <button aria-label="设置" className="settings" onClick={() => open("settings")}><Settings /></button>
    </header>
  );
}

function Dashboard({ source }) {
  const { snapshot, project, error } = source;
  const demo = project === "demo";
  const replay = useReplay(snapshot, demo);
  const [panel, setPanel] = useState(() =>
    ["learning", "doctor", "reviews"].find(name => new URLSearchParams(location.search).get("panel") === name) ?? null);
  useEffect(() => {
    if (location.protocol === "file:") return;
    const url = new URL(location.href);
    if (panel === "learning" || panel === "doctor" || panel === "reviews") url.searchParams.set("panel", panel);
    else url.searchParams.delete("panel");
    if (url.href !== location.href) history.replaceState(null, "", url);
  }, [panel]);
  const [eventFilter, setEventFilter] = useState({});
  const [logPath, setLogPath] = useState("");
  const [motion, setMotion] = useState(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  const { view, playing, selected, eventIndex, pause } = replay;
  const PlayIcon = playing ? Pause : replay.playLabel === "重新回放" ? RotateCcw : Play;
  const open = useCallback((name, filter = {}) => {
    if (name !== "settings") pause();
    if (name === "logs") setEventFilter(filter);
    setPanel(name);
  }, [pause]);
  const showFeedback = useCallback(() => {
    if (demo) {
      replay.inspect(2);
      open("compare");
    } else {
      open("logs", { index: eventIndex });
    }
  }, [demo, replay.inspect, open, eventIndex]);

  useEffect(() => {
    function shortcut(event) {
      if (panel || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target.closest("input,select,textarea,dialog,[contenteditable]")) return;
      if (event.key === " " && replay.canPlay && !event.target.closest("button,[role=button]")) {
        event.preventDefault();
        if (!event.repeat) replay.toggle();
      }
      if (demo || !snapshot.history.length) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        replay.seek(eventIndex + (event.key === "ArrowLeft" ? -1 : 1));
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [panel, demo, snapshot, eventIndex, replay]);

  function showLog(path) {
    setLogPath(path);
    open("evidence");
  }

  function close() {
    setPanel(null);
    if (!panel) {
      replay.inspect(null);
      window.scrollTo({ top: 0, behavior: motion ? "smooth" : "instant" });
    }
  }

  return (
    <div className={"app" + (motion ? "" : " no-motion")}>
      <Sidebar open={open} close={close} panel={panel} />
      <Header snapshot={snapshot} demo={demo} replay={replay} open={open} />
      <main>
        {error && <p className="error" role="alert">读取失败，正在重试 · {error}</p>}
        <div className="title-row">
          <div className="title-copy">
            <div className="title-heading">
              <h1>{replay.replaying ? "工作流回放" : "工作流追踪"}</h1>
              <span className={"badge " + (view.statusCode || "")}><i />{view.status}</span>
            </div>
            <p className="page-subtitle">
              {demo ? "示例数据 · 体验完整执行路径与审查回放" :
                replay.replaying ? "历史记录 · 沿时间线回看执行过程与验证结果" :
                "从任务规划到分支交付，每一步都有迹可循"}
            </p>
          </div>
          <div className="actions">
            {!demo && replay.replaying &&
              <button onClick={() => replay.seek(null)}>返回实时</button>}
            <button onClick={() => open("logs")}><Terminal />查看日志</button>
            <button className="primary" disabled={!replay.canPlay} onClick={replay.toggle}>
              <PlayIcon fill={PlayIcon === RotateCcw ? "none" : "currentColor"} />{replay.playLabel}
            </button>
          </div>
        </div>
        <div className="visualization">
          <ExecutionPath states={view.states} playing={playing} round={view.round} selected={selected}
            node={view.node} status={view.statusCode}
            onInspectNode={id => demo ? replay.inspect(stageFor(id)) : open("logs", { node: id })}
            onSelect={replay.inspect} onFeedback={showFeedback} transition={view.transition} history={view.history}>
            {!demo && snapshot.history.length > 0 && (
              <EventBar events={snapshot.history} index={eventIndex} playing={playing}
                seek={replay.seek} toggle={replay.toggle} reveal={showFeedback} />
            )}
          </ExecutionPath>
          <Details demo={demo} replay={replay} snapshot={snapshot} open={open} />
        </div>
        <Timeline demo={demo} replay={replay} open={open} showLog={showLog} />
        <footer className="workspace-footer">
          <span><i />{demo ? "当前为示例数据" : "本地工作流 · 只读查看"}</span>
          {replay.canPlay && <span>{demo ? "空格 播放 / 暂停" : "← → 逐条浏览事件"}</span>}
        </footer>
      </main>
      {panel && <Panels {...{ panel, open, close, source, demo, replay, logPath, showLog, motion, setMotion, eventFilter }} />}
    </div>
  );
}

function App() {
  const source = useProject();
  if (!source.snapshot) return (
    <div className="loading">
      <Logo />
      {source.error
        ? <>
          <p role="alert">{source.error}</p>
          <button onClick={source.retry}>重新连接</button>
          <button className="primary" onClick={() => source.select("demo")}>打开示例回放</button>
        </>
        : "正在读取工作流…"}
    </div>
  );
  return <Dashboard key={source.project + "-" + source.snapshot.run} source={source} />;
}

createRoot(document.getElementById("root")).render(<App />);
