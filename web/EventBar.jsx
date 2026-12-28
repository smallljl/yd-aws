import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Clock3, Pause, Play, RotateCcw } from "lucide-react";
import { eventTitle, formatEvent } from "./live.mjs";
import "./event-bar.css";

const timeFormat = new Intl.DateTimeFormat("zh-CN", {
  hour12: false, timeStyle: "medium", timeZone: "Asia/Shanghai",
});

export function eventTime(event) {
  const date = Date.parse(event.at);
  return Number.isFinite(date) ? timeFormat.format(date) : "";
}

function markerTone(event) {
  // 旧记录也用 fail 表示正常分支，按实际去向解释后的标题标记。
  const title = eventTitle(event);
  if (title.endsWith("失败")) return "failure";
  if (title.endsWith("暂停") || title.endsWith("转修复")) return "attention";
}

// Real events are equally spaced. The measured command times live in the
// separate duration chart, so a long manual pause won't bury a short test.
export default function EventBar({ events, index, playing, seek, toggle, reveal }) {
  const [hover, setHover] = useState(null);
  const [keyboard, setKeyboard] = useState(false);
  const last = events.length - 1;
  const ticks = useMemo(() => last > 0 && events.map((item, i) => {
    const tone = markerTone(item);
    if (!tone && last > 40) return null;
    return <i key={i} data-tone={tone} style={{ left: i / last * 100 + "%" }} />;
  }), [events, last]);
  if (last < 0) return null;
  const event = events[index];
  const target = hover ?? (keyboard ? index : null);
  const previewEvent = events[target];
  const timestamp = eventTime(event);
  const percent = last === 0 ? 100 : index * 100 / last;
  const Icon = playing ? Pause : index === last ? RotateCcw : Play;

  function preview(event) {
    if (last < 1 || event.pointerType === "touch" || event.buttons) return;
    // 输入框两端额外留了拖动手柄的空间，预览按可见轨道定位。
    const bounds = event.currentTarget.parentElement.getBoundingClientRect();
    const fraction = (event.clientX - bounds.left) / bounds.width;
    setHover(Math.min(last, Math.max(0, Math.round(fraction * last))));
  }

  return (
    <div className="event-bar" role="group" aria-label="事件回放">
      <button aria-label="上一事件" title="上一事件（←）" disabled={index === 0} onClick={() => seek(index - 1)}>
        <ChevronLeft />
      </button>
      <button className="inline-play" aria-label={playing ? "暂停事件回放" : "播放事件"}
        title={playing ? "暂停" : index === last ? "从头播放" : "继续播放"} onClick={toggle} disabled={last === 0}>
        <Icon fill={Icon === RotateCcw ? "none" : "currentColor"} />
      </button>
      <button aria-label="下一事件" title="下一事件（→）" disabled={index === last} onClick={() => seek(index + 1)}>
        <ChevronRight />
      </button>
      <div className="event-rail">
        <button className="event-caption" onClick={reveal} title={formatEvent(event)}>
          <b>{index + 1} <span>/ {events.length}</span></b>
          <strong>{eventTitle(event)}</strong>
          {timestamp && <time><Clock3 />{timestamp}</time>}
        </button>
        <div className="event-range" style={{ "--progress": percent + "%" }}>
          <div className="event-track" aria-hidden="true">{ticks}</div>
          <input type="range" aria-label="事件进度" min="1" max={events.length} value={index + 1}
            aria-valuetext={`第 ${index + 1} 条，共 ${events.length} 条，${eventTitle(event)}，${timestamp || "时间未记录"}`}
            onChange={e => seek(Number(e.target.value) - 1)} disabled={last === 0}
            onFocus={e => setKeyboard(e.currentTarget.matches(":focus-visible"))} onBlur={() => setKeyboard(false)}
            onKeyDown={e => { setHover(null); setKeyboard(e.key !== "Escape"); }}
            onPointerMove={preview} onPointerLeave={() => setHover(null)}
            onPointerDown={() => { setHover(null); setKeyboard(false); }} />
          {last > 0 && previewEvent && (
            <span className="event-preview" data-tone={markerTone(previewEvent)} aria-hidden="true"
              style={{ "--position": target * 100 / last + "%" }}>
              <b>#{target + 1}</b>
              <time>{eventTime(previewEvent) || "时间未记录"}</time>
              <strong>{eventTitle(previewEvent)}</strong>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
