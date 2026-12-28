import { memo, useCallback, useRef, useState } from "react";
import { Database, Layers3, LayoutGrid, Maximize, Minimize, Minus, Plus, Route } from "lucide-react";
import { nodeLabel, stageFor, stages } from "./live.mjs";
import { Atmosphere, centers, Links, Plinth, portraitRows, portraitX, SceneDefs } from "./PathScene.jsx";
import { Illustration, pigments } from "./StageArt.jsx";
import "./path.css";
import FullPath from "./FullPath.jsx";
import { detailedStates, mainPath } from "./full-path.mjs";

const stateNames = { done: "已完成", active: "执行中", pending: "待执行", blocked: "已暂停" };
const overviewArt = ["Plan", "Editor", "Review", "Verification", "Delivery"];
const feedback = { from: 3, to: 2, label: "触发补审" };
const layouts = {
  wide: { viewBox: "0 0 1058 385", headingSize: 26, captionSize: 19 },
  compact: { viewBox: "0 0 1058 462", headingSize: 38, captionSize: 32 },
  portrait: { viewBox: "0 0 600 1260", headingSize: 39, captionSize: 29 },
};

function activateWithKey(event) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.currentTarget.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }
}

// A retry can return to the same stage. In portrait the same route bends
// to the left of the illustrations, with the Chinese caption kept upright.
function ReturnPath({ transition, compact, portrait, onClick }) {
  const { from, to, label } = transition;
  const local = from === to;
  const direction = from <= to ? 1 : -1;
  const positions = portrait ? portraitRows : centers;
  const start = positions[from] - (local ? 79 : 0);
  const end = positions[to] + (local ? 79 : 0);
  const mid = (start + end) / 2;
  const y = portrait ? 93 : local ? -77 : -124;
  const top = portrait ? 37 : compact ? -176 : -146;
  const bend = 19 * direction;
  const curve = `M${start} ${y} V${top + 19} q0 -19 ${bend} -19 H${end - bend}
    q${bend} 0 ${bend} 19 V${y} m-7 -8 7 8 7 -8`;
  const size = compact || portrait ? 1.55 : 1;
  const width = 33 + label.length * 18;
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round" data-transition={label}>
      <g transform={portrait ? "matrix(0 1 1 0 0 0)" : undefined}>
        <path d={curve} stroke="#ff9200" strokeWidth="7" opacity=".6" filter="url(#bloom4)" />
        <path d={curve} stroke="#ffbd5c" strokeWidth="2.6" />
        <circle cx={start} cy={y} r="3.5" fill="#ffe295" />
      </g>
      <g className="scene-button return-action" tabIndex="0" role="button"
        aria-label={transition === feedback ? label : label + "，查看事件"} onClick={onClick}
        onKeyDown={activateWithKey} transform={`translate(${portrait ? top : mid} ${portrait ? mid : top}) scale(${size})`}>
        <rect x={-width / 2} y="-17" width={width} height="34" rx="17" transform={portrait ? "rotate(90)" : undefined}
          stroke="#ffbd59" strokeWidth="1.5" fill="url(#return-fill)" />
        <text y={portrait ? 0 : 6} writingMode={portrait ? "vertical-rl" : undefined}
          textAnchor="middle" fill="#ffdc88" fontSize="18" fontWeight="600">{label}</text>
      </g>
    </g>
  );
}

function StatusBadge({ state }) {
  return (
    <g className={"stage-badge " + state} strokeLinecap="round" strokeLinejoin="round">
      <circle r="19" fill="#041127" stroke="#0c203e" strokeWidth="2" />
      {state === "done" && <>
        <circle r="16" fill="url(#success)" stroke="#a9fff1" strokeWidth="1.3" />
        <path d="M-7.3 0L-2 5.3 7.6-5.5" fill="none" stroke="#003332" strokeWidth="4.2" />
      </>}
      {state === "active" && <>
        <circle r="15" fill="#0f53db" stroke="#5b95ff" strokeWidth="2" />
        <circle className="spinner" r="14.7" fill="none" stroke="#bcfaff" strokeDasharray="29 18" strokeWidth="3" />
        <path d="M-4-6L6 0-4 6Z" fill="white" stroke="white" strokeWidth="1.6" />
      </>}
      {state === "blocked" && <>
        <circle r="16" fill="#ffbd57" stroke="#fff0c5" strokeWidth="1.3" />
        <path d="M-4-5V5 M4-5V5" stroke="#512705" strokeWidth="4.8" />
      </>}
      {state === "pending" && <>
        <circle r="15" fill="#1b2d4b" stroke="#8298bb" strokeWidth="2" />
        <path d="M-6 0h.1M0 0h.1M6 0h.1" stroke="#bed2ee" strokeWidth="3.5" />
      </>}
    </g>
  );
}

const Stage = memo(function Stage({ index, state, selected, onSelect, layout, subtitle, returning }) {
  const { headingSize, captionSize } = layouts[layout];
  const portrait = layout === "portrait";
  const compact = layout === "compact";
  const active = state === "active";
  const size = active && !returning && !portrait ? 1.08 : 1;
  const labelY = portrait ? -29 : compact ? 148 : returning ? 120 : 129;
  const captionY = labelY + (portrait || compact ? 46 : 35);
  const position = portrait ? `translate(${portraitX} ${portraitRows[index]})` : `translate(${centers[index]} 0)`;
  const badge = portrait ? "translate(62 36) scale(1.16)" : `translate(0 ${active ? 70 : 66}) scale(${compact ? 1.27 : 1})`;
  return (
    <g transform={position} role="button" tabIndex="0"
      className="scene-button stage" data-stage={index} data-state={state} aria-pressed={selected}
      aria-label={stages[index] + " · " + stateNames[state]} onClick={() => onSelect(index)} onKeyDown={activateWithKey}>
      <rect x="-95" y="-130" width={portrait ? 474 : 190} height={portrait ? 224 : captionY + 150} fill="transparent" />
      <g className="stage-visual" aria-hidden="true" transform={`scale(${size})`}>
        <g className="stage-station">
          {active && (
            <g transform="translate(0 27)" fill="none" stroke="#53cbff">
              <ellipse rx="90" ry="46" strokeWidth="6" opacity=".65" filter="url(#bloom4)" />
              <ellipse className="pulse" rx="90" ry="46" strokeWidth="2" />
            </g>
          )}
          <Plinth index={index} />
          <g className="stage-lift">
            <g transform="translate(0 -63) scale(.95)">
              <Illustration name={overviewArt[index]} />
            </g>
            <g className="motes" fill={pigments[index][0]}>
              <circle cx="-55" cy="-50" r="1.8" />
              <circle cx="56" cy="-31" r="1.5" />
              <circle cx="-36" cy="-118" r="1.4" />
              <circle cx="50" cy="-94" r="2" />
              <use href="#glint" transform={`translate(${index % 2 ? 62 : -58} -74) scale(.52)`} />
            </g>
          </g>
        </g>
      </g>
      <g transform={badge} aria-hidden="true">
        <StatusBadge key={state} state={state} />
      </g>
      <g textAnchor={portrait ? "start" : "middle"} transform={portrait ? "translate(132 0)" : undefined}>
        <text className="stage-label" y={labelY} fontSize={headingSize} fontWeight="700">{stages[index]}</text>
        <text className="stage-caption" y={captionY} fontSize={captionSize}>
          {subtitle || stateNames[state]}
        </text>
        {selected && <rect x={portrait ? 0 : -21} y={captionY + 12} width="42" height="3" rx="1.5" fill="#7de8ff" />}
      </g>
    </g>
  );
});

function ExecutionPath({ states, round, selected, onSelect, onFeedback, onInspectNode, node, status, playing, history, transition, children }) {
  const [full, setFull] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [expanded, setExpanded] = useState(false);
  const [layout, setLayout] = useState("wide");
  const [sceneRatio, setSceneRatio] = useState(0);
  const compact = layout === "compact";
  const portrait = layout === "portrait";
  const drag = useRef(null);
  const board = useRef(null);
  const observer = useRef(null);

  const measure = useCallback(element => {
    observer.current?.disconnect();
    board.current = element;
    if (!element) return;
    observer.current = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (entry.target === element) {
          setLayout(height > width * 1.16 ? "portrait" : width <= 520 ? "compact" : "wide");
        } else if (height) {
          setSceneRatio(width / height);
        }
      }
    });
    observer.current.observe(element);
    observer.current.observe(element.querySelector(".scene-frame"));
  }, []);

  function resize(next) {
    setZoom(next);
    setOffset({ x: 0, y: 0 });
  }

  function pan(event) {
    const start = drag.current;
    if (!start || event.pointerId !== start.id) return;
    const x = event.clientX - start.left;
    const y = event.clientY - start.top;
    if (!start.moved && Math.hypot(x - start.x, y - start.y) < 5) return;
    start.moved = true;
    event.currentTarget.setPointerCapture(start.id);
    const limit = dimension => dimension * (zoom - 100) / 200;
    const clamp = (value, max) => Math.max(-max, Math.min(value, max));
    const frame = event.currentTarget;
    setOffset({ x: clamp(x, limit(frame.clientWidth)), y: clamp(y, limit(frame.clientHeight)) });
  }

  const toggleExpanded = useCallback(() => {
    setExpanded(previous => !previous);
    resize(100);
    board.current.focus();
  }, []);

  function describeStage(index, state) {
    if (!history?.length) return null;
    const last = history.at(-1);
    if (state === "active" || state === "blocked") {
      const node = stageFor(last.to) === index ? last.to : last.from;
      return nodeLabel(node);
    }
    const count = history.filter(item => stageFor(item.from) === index).length;
    return count ? count + " 条事件" : null;
  }

  const route = round === 2 ? feedback : transition;
  const centerY = compact ? (route ? 221 : 201) : (route ? 192 : 174);
  // 全屏时只拉开列距，让图标保持原比例。
  const narrow = compact || portrait;
  const sceneHeight = narrow ? 1916 : 788;
  const baseWidth = narrow ? 620 : 1140;
  const sceneWidth = expanded
    ? Math.max(baseWidth, Math.min(narrow ? 900 : 1640, Math.round(sceneRatio * sceneHeight)))
    : baseWidth;
  const nodeStates = full && history ? detailedStates(history, node, status) : null;
  const completed = nodeStates && mainPath.filter(item => nodeStates[item.id] === "done").length;

  const inspect = useCallback(index => {
    if (expanded) toggleExpanded();
    onSelect(index);
  }, [expanded, toggleExpanded, onSelect]);

  return (
    <section ref={measure} className={`path-board${full ? " full-path" : ""}${expanded ? " expanded" : ""}${playing ? " playing" : ""}${children ? " has-events" : ""}`}
      data-layout={layout} aria-label="执行路径" tabIndex={-1}
      onKeyDown={e => { if (expanded && e.key === "Escape") toggleExpanded(); }}>
      <Atmosphere />
      <div className="board-heading">
        <h2><Layers3 />执行路径</h2>
        <div className="legend">
          {["done", "active", "pending", ...(states.includes("blocked") ? ["blocked"] : [])].map(state =>
            <span key={state}><i className={"dot " + state} />{stateNames[state]}</span>
          )}
        </div>
      </div>
      <div className="path-mode" role="group" aria-label="路径视图">
        <div className="path-switch">
          <button aria-pressed={full} onClick={() => { setFull(true); resize(100); }}><Route />W1–W8 完整路径</button>
          <button aria-pressed={!full} onClick={() => { setFull(false); resize(100); }}><LayoutGrid />五阶段概览</button>
        </div>
        {full && <span className="path-summary">
          {nodeStates ? <>
            <span className="path-source"><Database />真实记录</span>
            <span>主线完成 <b>{completed}</b> / {mainPath.length}</span>
          </> : "示例回放"}
        </span>}
      </div>
      <div className="scene-frame" data-zoomed={zoom > 100}
        onPointerDown={e => {
          if (zoom > 100 && e.button === 0) {
            drag.current = { ...offset, id: e.pointerId, left: e.clientX - offset.x, top: e.clientY - offset.y };
          }
        }}
        onPointerMove={pan}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}>
        <svg className="scene" viewBox={full ? `0 0 ${sceneWidth} ${sceneHeight}` : layouts[layout].viewBox} aria-label="工作流阶段"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom / 100})` }}>
          <SceneDefs />
          {full ? <FullPath history={history} nodeStates={nodeStates} states={states} round={round}
            transition={transition} narrow={narrow} width={sceneWidth} Badge={StatusBadge}
            onFeedback={onFeedback} onInspect={id => {
              if (expanded) toggleExpanded();
              if (onInspectNode) onInspectNode(id);
              else onSelect(stageFor(id));
            }} /> : <g transform={portrait ? undefined : `translate(0 ${centerY})`}>
            <Links states={states} portrait={portrait} />
            {states.map((state, i) => (
              <Stage key={i} index={i} state={state} layout={layout} returning={!!route}
                selected={selected === i} subtitle={i === 2 && round ? `第 ${round} 轮` : describeStage(i, state)}
                onSelect={inspect} />
            ))}
            {route && <ReturnPath transition={route} compact={compact} portrait={portrait} onClick={onFeedback} />}
          </g>}
        </svg>
      </div>
      <div className="board-tools">
        {children}
        <div className="zoom-controls">
          <button aria-label="缩小" onClick={() => resize(zoom - 10)} disabled={zoom <= 60}><Minus /></button>
          <button aria-label="重置缩放" onClick={() => resize(100)}>{zoom}%</button>
          <button aria-label="放大" onClick={() => resize(zoom + 10)} disabled={zoom >= 200}><Plus /></button>
        </div>
        <button className="expand" aria-label={expanded ? "退出全屏" : "全屏查看"} onClick={toggleExpanded}>
          {expanded ? <Minimize /> : <Maximize />}
        </button>
      </div>
    </section>
  );
}

export default memo(ExecutionPath);
