import { ChevronDown, Clock3, Play } from "lucide-react";
import { clock, duration } from "./replay.mjs";
import { stageFor } from "./live.mjs";

export function Speed({ replay }) {
  return (
    <label className="speed">
      <Play fill="currentColor" />
      <span>{replay.speed}×</span><ChevronDown />
      <select value={replay.speed} aria-label="播放速度" onChange={e => replay.setSpeed(Number(e.target.value))}>
        {[.5, 1, 1.5, 2, 4, 8].map(value => <option key={value} value={value}>{value}×</option>)}
      </select>
    </label>
  );
}

function TickMarks({ demo, total }) {
  const intervals = Math.min(5, total);
  const ticks = demo ? Array.from({ length: 8 }, (_, i) => i * 30000)
    : Array.from({ length: intervals + 1 }, (_, i) => Math.round(total * i / intervals));
  return <div className="ticks" aria-hidden="true">
    {ticks.map((time, i) => (
      <span key={i} style={{ left: time / total * 100 + "%" }}>
        {demo ? clock(time / 1000) : duration(time)}
      </span>
    ))}
  </div>;
}

export default function Timeline({ demo, replay, open, showLog }) {
  const { view, seek, position } = replay;
  const total = view.checks.reduce((sum, check) => sum + (check.durationMs ?? 0), 0);
  let cursor = 0;

  return (
    <section className={"timeline card" + (demo ? "" : " live-chart")} aria-label="耗时分布">
      <div className="timeline-heading">
        <h2>耗时分布</h2>
        <button className="total" onClick={() => open("metrics")}>
          <Clock3 /> {demo ? "总计" : "已记录"} <span>{demo ? clock(total / 1000) : view.checks.some(c => Number.isFinite(c.durationMs)) ? duration(total) : "—"}</span>
        </button>
        {!demo && view.checks.length > 0 && <small>点击检查名称定位事件，点击色条查看日志</small>}
        <Speed replay={replay} />
      </div>
      {!view.checks.length ? (
        <div className="no-checks">
          <Clock3 />
          <span>暂无实测耗时</span>
          <button className="text-button" onClick={() => open("logs")}>查看事件记录</button>
        </div>
      ) : (
        <div className="chart-scroll">
          <div className="chart">
            {total > 0 && <TickMarks demo={demo} total={total} />}
            <div className="ruler">
              {demo && <div className="scrubber">
                <input type="range" min="0" max={total / 1000} step=".1" value={position}
                  aria-label="回放时间" aria-valuetext={clock(position)}
                  onChange={event => seek(Number(event.target.value))} />
                <span style={{ left: position * 100000 / total + "%" }}>{clock(position)}</span>
              </div>}
            </div>
            {view.checks.map((check, i) => {
              const start = cursor;
              cursor += check.durationMs || 0;
              const measured = check.durationMs > 0;
              const fraction = demo ? (position * 1000 - start) / check.durationMs : 0;
              const failed = check.reviewResult === "需修复" || (Number.isInteger(check.exit) && check.exit !== 0);
              const active = !demo && (replay.selected !== null
                ? stageFor(check.node) === replay.selected : replay.replaying && replay.eventIndex === check.eventIndex);
              return (
                <div className={`duration-row${active ? " highlight" : ""}${failed ? " failed" : ""}`} key={i}>
                  {demo ? <span>{check.label}</span> :
                    <button className="check-jump" title={`${check.label} · 定位到事件 #${check.eventIndex + 1}`}
                      aria-label={"定位到" + check.label} onClick={() => seek(check.eventIndex)}>
                      <span>{check.label}</span>
                    </button>}
                  <div className="track">
                    <button
                      className={`time-bar color-${i % 3}${measured ? "" : " missing"}${!demo && measured ? " measured" : ""}`}
                      data-side={start + (check.durationMs || 0) < total * .75 ? "right" : "left"}
                      data-log={check.log}
                      title={[check.label, duration(check.durationMs), check.reviewResult || (failed && "失败 · 退出码 " + check.exit)].filter(Boolean).join(" · ")}
                      aria-label={demo ? "跳到" + check.label : check.label + (check.log ? "日志" : "详情")}
                      style={measured ? { left: "min(" + start / total * 100 + "%, 100% - .52rem)", width: check.durationMs / total * 100 + "%" } : {}}
                      onClick={() => demo ? seek(check.start) : check.log ? showLog(check.log) : open("metrics")}>
                      <span>{failed ? "失败 · " : ""}{duration(check.durationMs)}</span>
                      {demo && fraction > 0 && fraction < 1 && <i style={{ left: fraction * 100 + "%" }} />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
