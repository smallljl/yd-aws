import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ShieldCheck, BrainCircuit, Check, FileText, Folder, GitBranch, X } from "lucide-react";
import { nodeLabel } from "./live.mjs";
import EventLog from "./EventLog.jsx";
import { clock, duration, readApi, sample } from "./replay.mjs";
import { Speed } from "./Timeline.jsx";
import "./panels.css";
import Learning from "./Learning.jsx";
import Doctor from "./Doctor.jsx";

const titles = {
  overview: "运行概览", projects: "切换项目", branch: "分支与提交", logs: "执行日志",
  reviews: "审查记录", compare: "对比两轮差异", metrics: "耗时分析", settings: "回放设置",
  doctor: "项目体检", connection: "本地连接", evidence: "检查日志", learning: "自进化",
};

function Projects({ source, close }) {
  const items = [{ id: "demo", name: sample.name }, ...source.projects];
  return (
    <>
      {items.map(item => (
        <button key={item.id} data-project={item.id} className="option-row" onClick={() => { source.select(item.id); close(); }}>
          <Folder />
          <span>{item.name}<small>{item.id === "demo" ? "示例回放 · 运行 #024" : "本机项目 · 实时只读"}</small></span>
          {source.project === item.id && <Check />}
        </button>
      ))}
      {source.offline && <p className="help">当前为离线版。在工作流目录运行 npm run dev 后，可在浏览器里切换到真实项目。</p>}
    </>
  );
}

function Evidence({ project, path, checks }) {
  const check = checks.find(item => item.log === path);
  const [text, setText] = useState("正在读取日志…");
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ project, path });
    readApi("evidence?" + query, controller.signal)
      .then(data => setText(data.text.trim() ? data.text : "这条命令没有输出文本。"))
      .catch(err => { if (!controller.signal.aborted) setText("日志不可用 · " + err.message); });
    return () => controller.abort();
  }, [project, path]);
  return (
    <>
      {check && <h3>{check.label || nodeLabel(check.node)} · {duration(check.durationMs)} · {check.reviewResult || "退出码 " + (check.exit ?? "未记录")}</h3>}
      <p className="help">{path}</p>
      <pre className="check-output">{text}</pre>
    </>
  );
}

function Reviews({ demo, snapshot, compare }) {
  if (demo) return (
    <>
      <p>示例回放 · 运行 #024</p>
      <table>
        <thead><tr><th>轮次</th><th>审查范围</th><th>耗时</th></tr></thead>
        <tbody>
          <tr><td>首次审查</td><td>提交点完整 diff</td><td>54 秒</td></tr>
          <tr><td>第二轮补审</td><td>提交点完整 diff</td><td>48 秒</td></tr>
        </tbody>
      </table>
      <div className="diff-summary">
        <h3><FileText /> SESSION.md <b>+10</b> <b>−10</b></h3>
        <p>回归验证期间只更新了进度文档。文件名命中敏感规则，第二轮又检查了一遍整个提交点。</p>
      </div>
      {compare && <p className="help">示例仅记录变更摘要，未包含原始 diff。</p>}
    </>
  );
  if (!snapshot.reviews.length) return <p>此项目还没有审查报告。</p>;
  return snapshot.reviews.map((review, index) => (
    <article key={review.file}>
      <h3>报告 {index + 1} · {review.scope === "point" ? "提交点审查" : review.scope === "branch" ? "分支终审" : "历史审查"}</h3>
      <small>{review.file}</small>
      {review.simulated ? <p className="help">隔离演练 · 模拟审查，未调用模型</p> : review.access?.method === "git-object-v1" && review.access.tree === review.tree && !review.error ? (
        <div className="read-proof">
          <strong><ShieldCheck />独立读仓已核验</strong>
          <span>{review.access.path} · Git 对象 {review.access.blob.slice(0, 10)}</span>
          <small>已核对变更清单与文件前 {review.access.chars} 个字符，快照 {review.tree.slice(0, 10)}</small>
        </div>
      ) : <p className="help">无可核验的独立读仓记录</p>}
      <p>{review.error || review.report?.summary}</p>
      {review.report && <details><summary>查看完整报告</summary><pre>{JSON.stringify(review.report, null, 2)}</pre></details>}
    </article>
  ));
}

function SampleLogs({ replay, close }) {
  return (
    <ol className="event-list">
      {sample.events.map(([time, message]) => (
        <li key={message}><button onClick={() => {
          const [minutes, seconds] = time.split(":").map(Number);
          replay.seek(minutes * 60 + seconds);
          close();
        }}><time>{time}</time>{message}</button></li>
      ))}
    </ol>
  );
}

function Metrics({ demo, replay, showLog }) {
  const { checks } = replay.view;
  if (!checks.length) return <p>还没有记录验证命令的实测耗时。</p>;
  const total = checks.reduce((sum, item) => sum + (item.durationMs || 0), 0);
  return (
    <>
      <table>
        <thead><tr><th>阶段</th><th>用时</th><th>占比</th>{!demo && <th>结果</th>}</tr></thead>
        <tbody>
          {checks.map((check, i) => <tr key={i}>
            <td>{check.log ? <button className="text-button" onClick={() => showLog(check.log)}>{check.label}</button> : check.label}</td>
            <td>{duration(check.durationMs)}</td>
            <td>{total && Number.isFinite(check.durationMs) ? (check.durationMs / total * 100).toFixed(1) + "%" : "—"}</td>
            {!demo && <td>{check.reviewResult ?? check.exit ?? "—"}</td>}
          </tr>)}
        </tbody>
      </table>
      <p className="help">{demo ? "总计 " + clock(total / 1000) : "统计已记录的验证命令和审查用时，按执行顺序排列。数字为命令退出码。"}</p>
    </>
  );
}

function PanelContent(props) {
  const { panel, demo, source, replay, logPath, motion, setMotion } = props;
  const { snapshot } = source;
  switch (panel) {
    case "projects": return <Projects {...props} />;
    case "evidence": return <Evidence project={source.project} path={logPath} checks={replay.view.checks} />;
    case "compare":
    case "reviews": return <Reviews demo={demo} snapshot={snapshot} compare={panel === "compare"} />;
    case "logs": return <SampleLogs {...props} />;
    case "metrics": return <Metrics {...props} />;
    case "doctor": return demo ? <Projects {...props} /> : <Doctor project={source.project} />;
    case "learning": return <Learning {...props} snapshot={snapshot} />;
    case "settings": return (
      <>
        <div className="option-row">播放速度 <Speed replay={replay} /></div>
        <label className="option-row">路径动画<input type="checkbox" checked={motion} onChange={e => setMotion(e.target.checked)} /></label>
        <p className="help">{demo ? "示例按记录用时播放。拖动时间尺或点击耗时条可跳到指定位置。" : "拖动路径底部的进度条，或按左右方向键逐条查看事件。空格键可暂停或继续回放。1× 时每秒推进一条，回放不会修改工作流。"}</p>
      </>
    );
    case "branch": return (
      <>
        <h3><GitBranch />{snapshot.branch || "无分支记录"}</h3>
        <p>当前提交　{snapshot.head || "未记录"}</p>
        {snapshot.commits?.map((commit, i) => <pre key={i}>{JSON.stringify(commit, null, 2)}</pre>)}
        <p className="help">仅展示当前记录的分支和提交，切换项目可查看其他运行。</p>
      </>
    );
    case "connection": return (
      <>
        <h3>{source.offline ? "离线演示" : "本地预览"}</h3>
        <p>{demo ? "当前查看示例回放，展示的数据仅供演示。" : snapshot.root}</p>
        <p className="help">界面只读，回放不会执行命令、提交代码或修改项目。</p>
      </>
    );
    default: return (
      <>
        <h3><Folder />{snapshot.name}</h3>
        <p>{demo ? "示例回放" : "本机项目"} · {snapshot.branch} · {replay.view.status}</p>
        <p>运行编号　{snapshot.run || "未记录"}</p>
        {demo ? <p>本次回放包含首次审查、回归验证和第二轮补审，共 3 分 35 秒。</p> : (
          <>
            <p>当前节点　{nodeLabel(replay.view.node)}</p>
            <p>事件记录　{replay.view.history.length} 条</p>
            {snapshot.legacy && <p>兼容模式 · v2 工作流记录</p>}
            <button className="option-row" onClick={() => props.open("doctor")}>
              <ShieldCheck />项目体检
            </button>
            {snapshot.experience && (
              <button className="option-row" onClick={() => props.open("learning")}>
                <BrainCircuit />查看自进化策略
              </button>
            )}
          </>
        )}
        <button className="text-button" onClick={() => props.open("projects")}>切换项目</button>
      </>
    );
  }
}

export default function Panels(props) {
  const ref = useRef(null);
  const { panel, close } = props;
  const [path, setPath] = useState(null);
  const reading = panel === "logs" && path;
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} aria-labelledby="panel-title" className={panel === "learning" ? "learning-dialog" : undefined} onCancel={close}
      onClick={e => { if (e.target === ref.current) close(); }}>
      <div className="panel">
        <header>
          {reading && <button aria-label="返回事件列表" onClick={() => setPath(null)}><ArrowLeft /></button>}
          <h2 id="panel-title">{reading ? titles.evidence : titles[panel]}</h2>
          <button aria-label="关闭" onClick={close}><X /></button>
        </header>
        <div key={panel} className="panel-body" hidden={!!reading}>
          {panel === "logs" && !props.demo
            ? <EventLog {...props} snapshot={props.source.snapshot} showLog={setPath} />
            : <PanelContent {...props} />}
        </div>
        {reading && <div className="panel-body"><Evidence project={props.source.project} path={path} checks={props.source.snapshot.checks} /></div>}
      </div>
    </dialog>
  );
}
