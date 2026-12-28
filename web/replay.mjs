import { useCallback, useEffect, useMemo, useState } from "react";
import { liveView } from "./live.mjs";

export const sample = {
  name: "yd-github-02", branch: "main", run: "024", head: "b83975b",
  events: [
    ["00:00", "任务规划和代码实现完成，开始首次审查。"],
    ["00:54", "首次审查完成，进入回归验证。"],
    ["02:47", "回归验证期间更新了 SESSION.md，新增 10 行，删除 10 行。"],
    ["02:47", "文件名命中敏感规则，触发第二轮完整审查。"],
    ["03:35", "补审已进行 48 秒，暂无阻塞问题。回放记录到此结束。"],
  ],
  checks: [
    { label: "首次审查", durationMs: 54000, start: 0, stage: 2 },
    { label: "回归验证", durationMs: 113000, start: 54, stage: 3 },
    { label: "本次补审", durationMs: 48000, start: 167, stage: 2 },
  ],
};

const offline = location.protocol === "file:";
const query = new URLSearchParams(location.search);
const requested = query.get("demo") === "1" ? "demo" : query.get("project");

export async function readApi(path, signal) {
  const response = await fetch("/api/" + path, { signal, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "读取失败");
  return payload;
}

export function useProject() {
  const [projects, setProjects] = useState([]);
  const [id, setId] = useState(offline ? "demo" : requested);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    let previousState;
    async function connect() {
      const config = await readApi("projects", signal);
      setProjects(config.projects);
      if (id === "demo") return;
      const project = id || config.defaultId;
      const poll = async () => {
        try {
          const next = await readApi("state?project=" + encodeURIComponent(project), signal);
          if (signal.aborted) return;
          // Only an implicit, uninitialized workspace falls back to the sample.
          // An explicitly selected empty project should keep polling for init.
          if (!id && !config.explicit && next.status === "uninitialized") {
            setId("demo");
            return;
          }
          setError("");
          // 文件可能恰好在服务端读取正文与时间戳之间被替换。按实际内容
          // 去重，避免相同修改时间让界面一直停在上一个节点。
          const content = JSON.stringify(next);
          if (content !== previousState) {
            previousState = content;
            setData({ project, snapshot: next });
          }
        } catch (err) {
          if (!signal.aborted) setError(err.message);
        }
        if (!signal.aborted) timer = setTimeout(poll, 1000);
      };
      await poll();
    }
    connect().catch(err => { if (!signal.aborted) setError(err.message); });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, retry]);

  function select(next) {
    setError("");
    if (next !== id) setData(null);
    setId(next);
    if (!offline) history.replaceState(null, "", next === "demo" ? "?demo=1" : "?project=" + encodeURIComponent(next));
  }

  return {
    projects, select, error, offline, retry: () => setRetry(n => n + 1),
    project: id ?? data?.project,
    snapshot: id === "demo" ? sample : data?.snapshot,
  };
}

function demoView(step) {
  return {
    step,
    active: sample.checks[step].stage,
    round: [1, null, 2][step],
    status: ["审查中", "验证中", "补审中"][step],
    states: step === 1
      ? ["done", "done", "done", "active", "pending"]
      : ["done", "done", "active", "pending", "pending"],
    checks: sample.checks,
  };
}

export function useReplay(snapshot, demo) {
  // 演示以秒定位。真实记录按事件播放，每秒一条，不推算两条事件之间的耗时。
  const limit = demo ? 215 : snapshot.history.length;
  const [position, setPosition] = useState(() => {
    if (demo) return 167;
    const event = Number(new URLSearchParams(location.search).get("event"));
    return Number.isInteger(event) && event > 0 && event <= limit ? event - 1 : null;
  });
  const [running, setRunning] = useState(demo);
  const [speed, setSpeed] = useState(1);
  const [selected, setSelected] = useState(null);
  const ended = position !== null && position >= (demo ? limit : limit - 1);
  const playing = running && !ended;
  const replaying = position !== null;
  const index = demo
    ? sample.checks.findLastIndex(check => position >= check.start)
    : replaying ? Math.min(limit - 1, Math.floor(position)) : null;
  const view = useMemo(() => demo ? demoView(index) : liveView(snapshot, index), [demo, snapshot, index]);

  // 只在停下时保存定位，避免播放时频繁改写地址。返回实时后去掉事件号。
  useEffect(() => {
    if (demo || playing) return;
    const url = new URL(location.href);
    if (index === null) url.searchParams.delete("event");
    else url.searchParams.set("event", String(index + 1));
    if (url.href !== location.href) window.history.replaceState(null, "", url);
  }, [demo, playing, index]);

  useEffect(() => {
    if (ended) setRunning(false);
    if (!playing) return;
    let previous = performance.now();
    const timer = setInterval(() => {
      const current = performance.now();
      const delta = (current - previous) / 1000 * speed;
      previous = current;
      setPosition(time => Math.min(time + delta, limit));
    }, 200);
    return () => clearInterval(timer);
  }, [playing, speed, limit, ended]);

  const seek = useCallback(time => {
    setSelected(null);
    setPosition(time === null ? null : Math.max(0, Math.min(time, demo ? limit : limit - 1)));
    setRunning(false);
  }, [demo, limit]);

  const pause = useCallback(() => setRunning(false), []);

  function playFrom(index) {
    setSelected(null);
    setPosition(index);
    setRunning(true);
  }

  function toggle() {
    if (!replaying || ended) setPosition(0);
    setSelected(null);
    setRunning(!playing);
  }

  const inspect = useCallback(stage => {
    if (stage !== null) setRunning(false);
    setSelected(previous => stage === previous || stage === view.active ? null : stage);
  }, [view.active]);

  // 只有一个事件时仍可查看详情，无需播放一段静止的回放。
  const canPlay = demo || limit > 1;
  return {
    view, playing, replaying, selected, speed, setSpeed, position, seek, toggle, inspect, pause, playFrom,
    canPlay, eventIndex: !demo && replaying ? index : limit - 1,
    playLabel: playing ? "暂停回放" : ended ? "重新回放" : replaying ? "继续回放" : "历史回放",
  };
}

export function clock(seconds) {
  const pad = value => String(Math.floor(value)).padStart(2, "0");
  return pad(seconds / 60) + ":" + pad(seconds % 60);
}

export function duration(ms) {
  if (!Number.isFinite(ms)) return "未记录";
  if (ms < 1000) return ms + " ms";
  return Number((ms / 1000).toFixed(2)) + " 秒";
}
