import { useState } from "react";
import { ArrowUpRight, BrainCircuit, ChartNoAxesColumn, ChevronDown, Files, History, Terminal } from "lucide-react";
import { eventTitle } from "./live.mjs";
import { duration } from "./replay.mjs";
import "./learning.css";

function SimulationNote({ snapshot }) {
  if (snapshot.simulated !== true) return null;
  return <small className="simulation-note">隔离演练 · 模拟审查，耗时仅供本机参考</small>;
}

function EmptyLearning({ demo, snapshot, open }) {
  const message = demo
    ? "示例只用来演示回放。选择有实际记录的项目查看调度经验。"
    : snapshot.legacy
      ? "旧版记录缺少可用于调度的经验数据。可在执行日志里查看原始事件。"
      : "还没有可用的学习记录。执行器会在真实批测、代理降级和修复后记录经验。";
  return (
    <div className="learning-empty">
      <SimulationNote snapshot={snapshot} />
      <BrainCircuit />
      <h3>暂无项目经验</h3>
      <p>{message}</p>
      <button className="text-button" onClick={() => open(snapshot.legacy ? "logs" : "projects")}>
        {snapshot.legacy ? "查看执行日志" : "切换项目"} <ArrowUpRight />
      </button>
    </div>
  );
}

function Comparison({ learning, feature }) {
  if (learning?.warning) return <p>暂时无法取批，{learning.warning}</p>;
  const diff = learning?.comparison;
  if (!diff || ![diff.selected.feature, diff.baseline.feature].includes(feature)) return null;
  const label = batch => (batch.feature === feature ? "" : batch.feature + " / ") +
    (batch.mode === "parallel" ? "并行 " : "串行 ") + batch.tasks.join(" · ");
  return (
    <section className="batch-diff" aria-label="取批对照">
      <h3>下一批对照 <small>{diff.experiment ? "串并行实验" : diff.changed ? "已调整" : "未改变"}</small></h3>
      <div><span>默认调度</span><strong>{label(diff.baseline)}</strong></div>
      <div><span>{diff.experiment ? "实验派发" : "当前策略"}</span><strong>{label(diff.selected)}</strong></div>
    </section>
  );
}

function measuredTime(ms) {
  return Number.isFinite(ms) ? duration(Math.round(ms)) : "—";
}

function RawThroughput({ serial, parallel }) {
  return (
    <details className="raw-throughput">
      <summary>原始派发观察</summary>
      <table aria-label="原始派发观察">
        <thead><tr><th>派发</th><th>轮次</th><th>批次</th><th>每项中位数</th><th>返工</th></tr></thead>
        <tbody>
          {[serial, parallel].map((row, i) => (
            <tr key={i}>
              <td>{i ? "并行" : "串行"}</td><td>{row.runs}</td><td>{row.batches}</td>
              <td>{measuredTime(row.medianMs)}</td><td>{row.rework}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>统计最近 100 个已提交代码批次，从派发到批测收口，扣除明确暂停。并行派发含 {parallel.fallbacks} 次降级。仅凭派发记录无法确认任务是否同时执行。</small>
    </details>
  );
}

function TrialProgress({ label, count, target, unit }) {
  return (
    <div>
      <span>{label} <strong>{count} / {target}{unit && " " + unit}</strong></span>
      <progress aria-label={label} value={Math.min(count, target)} max={target} />
    </div>
  );
}

function LongTermAssessment({ assessment, project }) {
  const { status, maxPoints = 4, reasons, wins, paired, reductionPct } = assessment;
  const simulated = status === "simulated";
  const states = { passed: "已通过", pending: "待达标", simulated: "演练不计分", review: "待复核" };
  const targets = [
    ["有效对照", assessment.actualPairs, assessment.target ?? 5, "对"],
    ["并行交付", assessment.actualRuns, assessment.runTarget ?? 2, "轮"],
    ["并行跨度", assessment.days, assessment.dayTarget ?? 14, "天"],
  ].map(([label, value, target, unit]) => ({ label, count: simulated ? 0 : value, target, unit }));
  const measured = targets.every(item => Number.isFinite(item.count) && item.target > 0);
  const points = simulated ? 0 : assessment.points;
  return (
    <section className="trial-assessment" data-status={status} aria-label="长期并行收益">
      <div className="assessment-headline">
        <h4>长期并行收益</h4>
        <strong>{states[status] ?? "待核验"}{Number.isFinite(points) && ` · ${points} / ${maxPoints} 分`}</strong>
      </div>
      <small>本功能的本地工程自评 · 最近一次交付快照</small>
      {measured && (
        <div className="trial-progress">
          {targets.map(item => <TrialProgress key={item.label} {...item} />)}
        </div>
      )}
      {!simulated && Number.isFinite(reductionPct) && paired > 0 && Number.isFinite(wins) && (
        <small>并行更快 {wins} / {paired} 对，每项耗时中位数{reductionPct === 0
          ? "持平" : (reductionPct > 0 ? "减少 " : "增加 ") + Math.abs(reductionPct) + "%"}。</small>
      )}
      {simulated ? <small>请在真实项目中完成对照，跨轮记录首次并行时间。</small>
        : reasons?.map((reason, index) => <small key={index}>{reason}</small>)}
      {!simulated && assessment.issues?.map(issue => (
        <small key={issue.run} title={issue.run}>轮次 {issue.run.slice(0, 8)} · {issue.reason}</small>
      ))}
      {status === "passed" && project?.points === 0 && <small>项目核验 · {project.conclusion}</small>}
    </section>
  );
}

function TrialPairs({ pairs }) {
  if (!pairs?.length) return null;
  return (
    <details className="trial-pairs">
      <summary>配对明细 · {pairs.length} 对</summary>
      <table aria-label="配对明细">
        <thead><tr><th>轮次</th><th>串行 · 每项</th><th>并行 · 每项</th></tr></thead>
        <tbody>
          {pairs.map(pair => (
            <tr key={[pair.run, pair.serialBatch, pair.parallelBatch].join("/")}>
              <th scope="row" title={pair.run}>{pair.run.slice(0, 8)}</th>
              <td>
                <small>第 {pair.serialBatch} 批{pair.serialRework && " · 返工"}</small>
                {measuredTime(pair.serialMs)}
              </td>
              <td>
                <small>第 {pair.parallelBatch} 批{pair.fallback && " · 降级"}{pair.parallelRework && " · 返工"}</small>
                {measuredTime(pair.parallelMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function TrialThroughput({ trial, assessment }) {
  const { paired, target, runs, runTarget, reductionPct, pairs = [] } = trial;
  const actualPairs = trial.actualPairs ?? pairs.filter(pair => pair.overlap).length;
  const actualRuns = trial.actualRuns ?? new Set(pairs.filter(pair => pair.overlap).map(pair => pair.run)).size;
  const ready = trial.comparable && Number.isFinite(reductionPct);
  const sameProgress = assessment && !trial.simulated && actualPairs === assessment.actualPairs &&
    actualRuns === assessment.actualRuns && target === assessment.target && runTarget === assessment.runTarget;
  const result = reductionPct === 0 ? "两组每项耗时相同" :
    "并行组每项耗时" + (reductionPct > 0 ? "减少 " : "增加 ") + Math.abs(reductionPct) + "%";
  const reason = trial.reason?.replace(/^样本不足[，。]?\s*/, "");
  return (
    <>
      <div className="trial-result">
        <div className="trial-headline">
          <strong>{trial.simulated ? "隔离演练 · " : assessment ? "当前对照 · " : ""}{ready ? result : "样本不足，暂不比较耗时"}</strong>
          {Number.isFinite(trial.days) && (trial.serial + trial.parallel > 0) &&
            <small>样本跨度 {trial.days === 0 ? "不足 1 天" : trial.days + " 天"}</small>}
        </div>
        {ready ? (
          <table aria-label="配对结果">
            <thead><tr><th>配对组</th><th>每项中位数</th><th>返工批次</th></tr></thead>
            <tbody>
              <tr><td>串行</td><td>{measuredTime(trial.serialMs)}</td><td>{trial.serialRework}</td></tr>
              <tr><td>并行</td><td>{measuredTime(trial.parallelMs)}</td><td>{trial.parallelRework}</td></tr>
            </tbody>
          </table>
        ) : !sameProgress && (
          <div className="trial-progress">
            <TrialProgress label="实际重叠" count={actualPairs} target={target} />
            <TrialProgress label="重叠轮次" count={actualRuns} target={runTarget} />
          </div>
        )}
        {ready && <small>共 {paired} 对，覆盖 {runs} 轮。其中 {actualPairs} 对有执行重叠，分布在 {actualRuns} 轮。任务难度仍会影响结果。</small>}
        {reason && (ready || !sameProgress) && <small>{reason}</small>}
        {trial.recommendation && <small>{trial.recommendation}</small>}
        {!trial.enrolled && <small>新一轮可用 <code>init --new-run --agents --experiment</code> 开启对照。</small>}
      </div>
      <TrialPairs pairs={pairs} />
      <details className="trial-sources">
        <summary>配对依据与执行记录</summary>
        <p>对照组记录了串行 {trial.serial} 批、并行 {trial.parallel} 批。确认并行重叠 {trial.overlap} 批，降级 {trial.fallback} 批，未确认 {trial.unconfirmed} 批。</p>
        <small>同一功能、同一轮内，按任务数、验收条件数、路径数和检查命令一一配对。未纳入对照 {trial.excluded} 批。</small>
      </details>
    </>
  );
}

function Throughput({ data, project, feature }) {
  const assessment = project?.features?.find(item => item.feature === feature);
  if (!data && !assessment) return null;
  const { serial, parallel, trial } = data ?? {};
  return (
    <section className="learning-group throughput" aria-label="并行效果">
      <h3><ChartNoAxesColumn />并行效果</h3>
      {assessment && <LongTermAssessment assessment={assessment} project={project} />}
      {trial ? <TrialThroughput trial={trial} assessment={assessment} /> : !data ? null : data.comparable ? (
        <p>历史记录仅有派发观察，缺少同轮配对依据。</p>
      ) : (
        <p>样本不足。请先收集同一轮内可配对的执行记录。</p>
      )}
      {serial && parallel && <RawThroughput serial={serial} parallel={parallel} />}
    </section>
  );
}

function Strategy({ learning, policy }) {
  const offline = learning?.enabled === false;
  const singleAgent = learning?.agents === false;
  let title = "等待调度建议";
  if (offline) title = "本轮只记录经验";
  else if (singleAgent) title = "本轮串行开发";
  else if (policy?.serial) title = "优先串行开发";
  else if (policy?.maxParallel) title = "最多并行 " + policy.maxParallel + " 项";
  const planned = learning?.comparison?.selected;
  const experiment = learning?.comparison?.experiment && planned?.feature === policy?.feature;
  if (!offline && planned?.feature === policy?.feature) {
    title = planned.mode === "parallel" ? "下一批并行 " + planned.tasks.length + " 项" : "下一批串行执行";
  }
  const reason = experiment ? "本批按实验分组安排执行顺序，任务范围与批测要求保持不变。" :
    offline ? "本轮已关闭经验调度，按任务依赖和文件范围取批。" : policy?.reason;
  return (
    <div className="learning-strategy">
      <div>
        <small>{experiment ? "下一批实验安排" : "下次取批策略"}</small>
        <h3>{title}</h3>
        {reason && <p>{reason}</p>}
      </div>
      <BrainCircuit aria-hidden="true" />
      <small>{singleAgent ? "本轮未开启并行代理。" + (policy?.maxParallel && !offline ? "学习策略的并行上限为 " + policy.maxParallel + " 项。" : "")
        : "并行还需代理可用、任务依赖已满足且写入范围互不重叠。"}</small>
    </div>
  );
}

function CheckSuggestion({ item }) {
  const [tool, ...args] = item.command;
  const name = tool.split(/[\\/]/).at(-1);
  const summary = args.includes("-e") || args.includes("--eval")
    ? name + " · 内联脚本"
    : [name, ...args].join(" ");
  return (
    <details className="learning-check">
      <summary>
        <ChevronDown />
        <span>
          <code>{summary}</code>
          <small>通过 {item.passes} 次 · 失败 {item.failures} 次</small>
        </span>
        <span>平均 {duration(item.averageMs)}</span>
      </summary>
      <pre>{JSON.stringify(item.command, null, 2)}</pre>
    </details>
  );
}

// 来源编号从 1 开始。历史轮次与本轮可能有相同的事件编号，不能混用。
function Source({ source, snapshot, open }) {
  if (!source?.event) return null;
  const index = source.event - 1;
  const current = source.run === (snapshot.run || "initial") && snapshot.history[index];
  return current
    ? <button className="learning-link" onClick={() => open("logs", { index })}>
        #{source.event} {eventTitle(current)} <ArrowUpRight />
      </button>
    : <small title={source.run}>运行 {source.run?.slice(0, 8)} · 事件 #{source.event}</small>;
}

export default function Learning({ snapshot, demo, open }) {
  const { experience, learning, history } = snapshot;
  const [selection, setSelection] = useState("");
  const features = Object.keys(experience?.features ?? {});
  if (!features.length) return <EmptyLearning {...{ demo, snapshot, open }} />;

  const feature = [selection, learning?.comparison?.selected.feature, snapshot.current?.feature, snapshot.pending?.[0]?.feature]
    .find(id => features.includes(id)) ?? features[0];
  const stats = experience.features[feature];
  const policy = learning?.policies?.find(item => item.feature === feature);
  const hotspots = stats.hotspots ?? [];
  const lessons = (experience.lessons ?? []).filter(item => item.feature === feature);
  const suggestions = policy?.suggestedChecks ?? [];
  const samples = history.filter(item => item.context?.feature === feature &&
    (item.from === "06-batch-qa" || item.event === "fallback" || item.event === "fixed" || item.event === "reviewed"));

  return (
    <section className="learning" aria-label="项目经验">
      <SimulationNote snapshot={snapshot} />
      <div className="learning-selection">
        <label>功能
          <select aria-label="选择功能" value={feature} onChange={e => setSelection(e.target.value)}>
            {features.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <small>全项目累计观察 {experience.observed} 条事件</small>
      </div>
      <Strategy learning={learning} policy={policy} />
      <Comparison learning={learning} feature={feature} />
      <dl className="learning-totals">
        <div><dt>批测通过</dt><dd>{stats.batchPasses} 批</dd></div>
        <div><dt>批测失败</dt><dd>{stats.batchFailures} 次</dd></div>
        <div><dt>代理降级</dt><dd>{stats.fallbacks} 次</dd></div>
        <div><dt>修复记录</dt><dd>{lessons.length} 条</dd></div>
      </dl>
      {!!stats.fallbacks && <small>{stats.pressure > 0
        ? "代理降级后，当前恢复计数为 " + stats.recoveryPasses + " 批。"
        : "先前的代理降级已恢复，不再限制并行数。"}</small>}
      <Throughput key={"throughput-" + feature} data={policy?.throughput} project={snapshot.assessment} feature={feature} />
      <div key={feature} className="learning-history">
        {!!samples.length && (
          <div className="learning-group">
            <h3><History />本轮学习依据</h3>
            <div className="learning-links">
              {samples.slice(-5).map(item => (
                <Source key={item.index} source={{ run: snapshot.run || "initial", event: item.index + 1 }} {...{ snapshot, open }} />
              ))}
              {samples.length > 5 && <button className="learning-link" onClick={() => open("logs")}>全部日志 <ArrowUpRight /></button>}
            </div>
          </div>
        )}
        {!!hotspots.length && (
          <div className="learning-group">
            <h3><Files />需要关注的改动范围</h3>
            {hotspots.map(item => (
              <div className="learning-note" key={item.kind + ":" + item.path}>
                <code>{item.path}</code>
                <small>{item.kind === "review" ? "提交点审查" : "批测"} · {item.active
                  ? learning.enabled ? "已隔离" : "策略已关闭"
                  : item.failures ? "观察中" : "已恢复"} · 近期失败 {item.failures} 次 · 恢复进度 {item.cleanPasses}/2</small>
                <div className="learning-links">
                  {item.sources?.map(source => <Source key={source.run + "-" + source.event} {...{ source, snapshot, open }} />)}
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="learning-group">
          <h3><Terminal />推荐检查</h3>
          {suggestions.length > 0 ? <>
            <small>仅供核对。取批后仍需确认检查覆盖本次验收条件。</small>
            {suggestions.map((item, i) => <CheckSuggestion key={i} item={item} />)}
          </> : <small>当前没有可推荐的批测命令。</small>}
        </div>
        <div className="learning-group">
          <h3><BrainCircuit />修复经验</h3>
          {!lessons.length && <small>该功能暂无修复记录。</small>}
          {lessons.slice().reverse().map((lesson, i) => (
            <div className="learning-note" key={i}>
              <strong>{lesson.tasks?.join("、")}</strong>
              <p>{lesson.note}</p>
              <small>{lesson.verified ? "修复后验证通过" : "缺少后续通过记录"}</small>
              <div className="learning-links">
                <Source source={lesson.source} {...{ snapshot, open }} />
                <Source source={lesson.verified} {...{ snapshot, open }} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <small>展示项目最新经验。历史回放不会改变取批策略或当前任务。</small>
    </section>
  );
}
