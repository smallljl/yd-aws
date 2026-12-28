import { useEffect, useState } from "react";
import { CircleCheck, CircleAlert, Info, RefreshCw, ShieldCheck } from "lucide-react";
import { readApi } from "./replay.mjs";
import "./doctor.css";

const labels = {
  node: "运行环境", git: "仓库分支", workspace: "工作流目录", changes: "本地改动",
  checkpoint: "项目断点", head: "提交核对", resume: "恢复提示", evidence: "验收证据",
  reads: "独立读仓", policy: "检查命令", legacy: "历史兼容", staging: "暂存区", specs: "任务规格", paths: "任务范围", codex: "独立审查",
};
const levels = { error: "需处理", warn: "提醒", pass: "通过", info: "提示" };

function TrialForecast({ forecast }) {
  const { pending, eligible, features, reason, truncated } = forecast;
  return (
    <section className="trial-forecast" aria-label="串并行预演">
      <h3>串并行预演</h3>
      <p>{pending} 项待办中，{eligible} 项代码任务已声明路径和验收编号。</p>
      <small>{forecast.scope}</small>
      {features.map(item => (
        <details key={item.feature}>
          <summary>{item.feature} · {item.pending} 项 · {item.pairs.length} 对候选</summary>
          {item.pairs.map(([a, b]) => (
            <p key={a.batch}>{a.tasks.join("、")} 与 {b.tasks.join("、")} 可配对</p>
          ))}
          {item.unmatched.map(batch => (
            <p key={batch.batch}>{batch.tasks.join("、")} 暂无同规模配对</p>
          ))}
          {item.missingAC.length > 0 && <p>缺少验收编号 · {item.missingAC.join("、")}</p>}
          {item.missingPaths.length > 0 && <p>缺少写入路径 · {item.missingPaths.join("、")}</p>}
          {item.invalidPaths.length > 0 && <p>路径不能交给并行成员 · {item.invalidPaths.join("、")}</p>}
          {item.unspecified.length > 0 && <p>未标为可并行代码任务 · {item.unspecified.join("、")}</p>}
          {item.serial.map(batch => <p key={batch.batch}>{batch.tasks.join("、")} · {batch.reason}</p>)}
        </details>
      ))}
      {reason && <p>{reason}</p>}
      {truncated && <p>仅预演前 {forecast.batches} 批。</p>}
    </section>
  );
}

export default function Doctor({ project }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setReport(null);
    setError("");
    readApi("doctor?project=" + encodeURIComponent(project), controller.signal)
      .then(result => { if (!controller.signal.aborted) setReport(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [project, attempt]);

  if (!report && !error) return <p role="status">正在核对 Git、任务规格和验收证据…</p>;
  const ordered = [...(report?.checks ?? [])].sort((a, b) =>
    Object.keys(levels).indexOf(a.level) - Object.keys(levels).indexOf(b.level));
  return (
    <section aria-label="项目检查结果" className="doctor">
      <div className="doctor-summary">
        <div>
          <h3><ShieldCheck />{error ? "未能读取" : !report.ok ? "发现需要处理的问题" :
            report.warnings ? "有事项待核对" : "项目检查通过"}</h3>
          {report && <small>{report.errors} 个问题 · {report.warnings} 条提醒</small>}
        </div>
        <button className="text-button" onClick={() => setAttempt(prev => prev + 1)}><RefreshCw />重新检查</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {ordered.map(({ id, level, message }) => {
        const Icon = level === "pass" ? CircleCheck : level === "info" ? Info : CircleAlert;
        return (
          <div className="doctor-row" data-level={level} key={id}>
            <Icon aria-label={levels[level]} />
            <strong>{labels[id] || id}</strong>
            <span>{message}</span>
          </div>
        );
      })}
      {report?.forecast && <TrialForecast forecast={report.forecast} />}
      <p className="help">检查的是项目当前状态。修复后可重新检查。这里只读核对，不执行项目脚本，也不调用审查模型。</p>
    </section>
  );
}
