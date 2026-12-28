import { Illustration, pigments } from "./StageArt.jsx";
import { Plinth } from "./PathScene.jsx";
import { stageFor } from "./live.mjs";
import { detailedRoute, mainPath, pathNodes } from "./full-path.mjs";

const names = { done: "已完成", active: "执行中", pending: "待执行", blocked: "已暂停" };

const rowHeight = 376;

function positions(narrow, width) {
  const columns = narrow ? 2 : 5;
  const margin = narrow ? width * .268 : width * 140 / 1140;
  const spacing = (width - margin * 2) / (columns - 1);
  return pathNodes.map((_, i) => {
    const row = Math.floor(i / columns);
    const col = i % columns;
    const x = margin + spacing * (row % 2 ? columns - 1 - col : col);
    return [x, 186 + row * rowHeight];
  });
}

function Connection({ from: [x, y], to: [tx, ty], lit, width }) {
  const turns = y !== ty;
  const direction = turns ? (x > width / 2 ? 1 : -1) : Math.sign(tx - x);
  const side = x + direction * 111;
  const bend = side - direction * 24;
  const d = turns
    ? `M${x} ${y + 10}H${bend}Q${side} ${y + 10} ${side} ${y + 34}V${ty - 14}Q${side} ${ty + 10} ${bend} ${ty + 10}H${tx}`
    : `M${x} ${y + 10}H${tx}`;
  const arrow = turns
    ? `translate(${side} ${(y + ty) / 2 + 10}) rotate(90)`
    : `translate(${(x + tx) / 2} ${y + 10}) scale(${direction} 1)`;
  return (
    <g className={lit ? "link-lit" : "link-idle"}>
      <path d={d} stroke="currentColor" strokeWidth="9" opacity=".11" />
      <path d={d} stroke="currentColor" strokeWidth="2.2" opacity=".58" />
      {lit && <path className="link-ray" d={d} stroke="#96f5ff" strokeWidth="2.5" strokeDasharray="22 37" />}
      <g transform={arrow} stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-10-8L-2 0-10 8" opacity=".52" />
        <path d="M1-8L9 0 1 8" />
      </g>
    </g>
  );
}

// 回跳只走行间留白。手机跨过多排时，沿两列之间的空隙绕行。
function routePath([x, y], [tx, ty], width) {
  const step = ty >= y ? 1 : -1;
  const start = y + step * 165;
  const end = ty + (y === ty ? 165 : -step * 165);
  const lane = y + step * rowHeight / 2;
  const exit = y === ty ? lane : ty - step * rowHeight / 2;
  const mid = x === tx ? width / 2 : (x + tx) / 2;
  if (lane === exit && x === tx) {
    return { d: `M${x} ${start}V${end}`, x: mid, y: lane };
  }
  const turn = Math.sign(mid - x) * 12;
  const finalTurn = Math.sign(tx - mid) * 12;
  const segments = [
    `M${x} ${start}V${lane - step * 12}`,
    `Q${x} ${lane} ${x + turn} ${lane}`,
  ];
  if (lane !== exit) {
    segments.push(
      `H${mid - turn}Q${mid} ${lane} ${mid} ${lane + step * 12}`,
      `V${exit - step * 12}Q${mid} ${exit} ${mid + finalTurn} ${exit}`,
    );
  }
  segments.push(
    `H${tx - finalTurn}Q${tx} ${exit} ${tx} ${exit + Math.sign(end - exit) * 12}`,
    `V${end}`,
  );
  return { d: segments.join(" "), x: mid, y: lane };
}

function RepairGuide({ narrow, coords, width }) {
  const [x, y] = coords.at(-1);
  const center = width / 2;
  const lane = y + rowHeight / 2;
  return (
    <g aria-hidden="true">
      <g fill="none" stroke="#fdb964" strokeWidth="2" strokeDasharray="5 7" opacity=".65">
        {narrow ? <path d={`M54 ${lane}H${center - 185} M${center + 185} ${lane}H${width - 54}`} /> :
          <path d={`M${coords[5][0]} ${y + 166}V${lane - 12}q0 12-12 12H${center + 175}
            M${center - 175} ${lane}H${x + 12}q-12 0-12-12v-10`} />}
      </g>
      <text x={center} y={lane + 7} textAnchor="middle" fill="#f6c383" fontSize={narrow ? 23 : 21}>
        失败转修复 · 修复后重新验证
      </text>
    </g>
  );
}

export default function FullPath({ history, nodeStates, states, round, transition, narrow, width,
  onInspect, onFeedback, Badge }) {
  const coords = positions(narrow, width);
  const actual = nodeStates ?? Object.fromEntries(
    pathNodes.map(item => [item.id, item.id === "05-fix" ? "pending" : states[stageFor(item.id)]])
  );
  const route = detailedRoute(history, transition, round);
  const routeFrom = pathNodes.findIndex(item => item.id === route?.from);
  const routeTo = pathNodes.findIndex(item => item.id === route?.to);
  const curve = routeFrom >= 0 && routeTo >= 0 ? routePath(coords[routeFrom], coords[routeTo], width) : null;
  return (
    <>
      <defs>
        <marker id="full-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M1 1L9 5 1 9" fill="none" stroke="#ffca74" strokeWidth="1.8" />
        </marker>
      </defs>
      <g aria-hidden="true" fill="none">
        {mainPath.slice(1).map((item, i) => (
          <Connection key={item.id} from={coords[i]} to={coords[i + 1]} width={width}
            lit={actual[mainPath[i].id] === "done" && actual[item.id] !== "pending"} />
        ))}
      </g>
      {pathNodes.map((item, index) => {
        const state = actual[item.id];
        const [x, y] = coords[index];
        const count = history?.filter(event => event.from === item.id).length;
        const unused = item.id === "05-fix" && state === "pending" && !count;
        const stateName = unused ? "未触发" : names[state];
        let caption = stateName;
        if (count) caption = state === "done" ? count + " 条事件" : count + " 条 · " + stateName;
        return (
          <g key={item.id} transform={`translate(${x} ${y})`} className="scene-button stage full-stage"
            role="button" tabIndex="0" data-node-id={item.id} data-state={state}
            aria-label={item.code + " " + item.title + " · " + stateName}
            aria-description={count ? count + " 条事件" : undefined}
            onClick={() => onInspect(item.id)}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onInspect(item.id); } }}>
            <rect className="node-focus" x="-98" y="-166" width="196" height="330" rx="22" fill="transparent" />
            <g className="stage-visual" aria-hidden="true">
              <g className="stage-station">
                <Plinth index={item.palette} />
                <g className="stage-lift">
                  <g transform="translate(0 -63) scale(.86)"><Illustration name={item.art} /></g>
                </g>
              </g>
            </g>
            <g transform="translate(0 66)" aria-hidden="true"><Badge state={state} /></g>
            <g textAnchor="middle">
              <text y="-138" className="full-code" fill={pigments[item.palette][0]} fontSize={narrow ? 26 : 23} fontWeight="650">{item.code}</text>
              <text y="118" className="stage-label" fontSize={narrow ? 30 : 26} fontWeight="700">{item.title}</text>
              <text y="151" className="stage-caption" fontSize={narrow ? 24 : 22}>
                {caption}
              </text>
            </g>
          </g>
        );
      })}
      {!curve && <RepairGuide narrow={narrow} coords={coords} width={width} />}
      {curve && (
        <g data-transition={route.label} fill="none">
          <path d={curve.d} stroke="#ffbb5a" strokeWidth="8" opacity=".35" filter="url(#bloom4)" />
          <path d={curve.d} stroke="#ffca74" strokeWidth="2.5" markerEnd="url(#full-arrow)" />
          <g transform={`translate(${curve.x} ${curve.y})`} role="button" tabIndex="0" className="scene-button return-action"
            aria-label={round === 2 ? route.label : route.label + "，查看事件"} onClick={onFeedback}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onFeedback(); } }}>
            <rect x="-84" y="-20" width="168" height="40" rx="20" fill="url(#return-fill)" stroke="#ffc36b" strokeWidth="1.6" />
            <text y="7" textAnchor="middle" fontSize={narrow ? 23 : 21} fill="#ffde98">{route.label} ›</text>
          </g>
        </g>
      )}
    </>
  );
}
