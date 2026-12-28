// 只读本地 Git 对象。转译按日期分组的真实变更，不检出、不导入、不执行项目代码。
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { transform, version } from "esbuild";
import { workflow } from "../workflow.config.mjs";

const maxBytes = 64 * 1024 * 1024;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const rounds = 4;
const parallelism = workflow.maxParallel;
const target = "es2022"; // 支持历史 TypeScript 模块的顶层 await。
const roundMs = value => Math.round(value * 100) / 100;

function gitReader(project) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, {
    GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "",
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  });
  return (args, input) => execFileSync("git", ["--no-replace-objects", ...args], {
    cwd: project, env, input, windowsHide: true, maxBuffer: maxBytes, timeout: 30000,
    stdio: ["pipe", "pipe", "ignore"],
  });
}

export function readHistory(project, revision = "HEAD") {
  if (!project || (revision !== "HEAD" && !oid.test(revision))) throw Error("需要本地项目与合法提交号");
  const git = gitReader(project);
  const head = git(["rev-parse", "--verify", revision + "^{commit}"]).toString().trim();
  if (!oid.test(head)) throw Error("无法定位本地提交");
  const rows = git([
    "log", "--first-parent", "--diff-merges=first-parent", "--reverse", "--raw", "--root",
    "--no-renames", "--no-ext-diff", "--no-textconv", "--no-abbrev", "-z", "--format=%x00day:%cs%x00",
    head, "--", ":(glob)apps/*/src/**", ":(glob)packages/*/src/**",
  ]).toString().split("\0");
  const sources = [];
  const seen = new Set();
  let day;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].trim();
    if (/^day:\d{4}-\d{2}-\d{2}$/.test(row)) day = row.slice(4);
    if (!row.startsWith(":")) continue;
    const path = rows[++i];
    const [, mode, , blob, change] = row.split(" ");
    if (!day || !mode.startsWith("100") || !oid.test(blob) || !["A", "M"].includes(change)) continue;
    if (/(^|\/)(?:__tests__|tests?|generated|vendor|node_modules)\/|\.(?:min|test|spec|generated|d)\.[^.]+$/i.test(path)) continue;
    const loader = path.match(/\.([jt]sx?|[mc][jt]s)$/i)?.[1].toLowerCase().replace(/^[mc]/, "");
    if (!loader || seen.has(blob + loader)) continue;
    seen.add(blob + loader);
    sources.push({ day, blob, loader });
  }
  if (sources.length === 0) throw Error("没有可回放的已提交源码");

  // 按 Git 给出的字节数分割，文件名、内容、警告和转译产物均不写入报告。
  const bytes = git(["cat-file", "--batch"], sources.map(row => row.blob + "\n").join(""));
  const days = new Map();
  let offset = 0;
  for (const { day, blob, loader } of sources) {
    const end = bytes.indexOf(10, offset);
    const [id, kind, size] = bytes.toString("ascii", offset, end).split(" ");
    if (end < offset || id !== blob || kind !== "blob" || !/^\d+$/.test(size)) throw Error("历史对象不可读");
    const content = bytes.subarray(end + 1, end + 1 + Number(size));
    offset = end + 2 + Number(size);
    if (content.length !== Number(size) || bytes[offset - 1] !== 10) throw Error("历史对象不完整");
    if (!days.has(day)) days.set(day, []);
    days.get(day).push({ loader, content });
  }
  if (offset !== bytes.length) throw Error("历史对象数量异常");
  return { head, days };
}

async function compile({ loader, content }) {
  const result = await transform(content, { loader, target, format: "esm", logLevel: "silent" });
  return result.code;
}

async function pass(files, width, convert) {
  const output = new Array(files.length);
  let next = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < files.length) {
      const index = next++;
      try { output[index] = await convert(files[index]); }
      catch { output[index] = null; }
    }
  }));
  return { ms: performance.now() - start, output };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

export async function replay({ head, days }, convert = compile) {
  const startedAt = new Date().toISOString();
  const warmup = { loader: "ts", content: Buffer.from("export const warmup: number = 1;") };
  await Promise.all(Array.from({ length: parallelism }, () => convert(warmup)));
  const samples = [];
  const totals = { serial: 0, parallel: 0 };
  let excludedFiles = 0;
  for (const [day, files] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    if (files.length < 2) {
      excludedFiles += files.length;
      continue;
    }
    const serial = [];
    const parallel = [];
    let failed = 0;
    let mismatch = 0;
    for (let i = 0; i < rounds; i++) {
      const serialFirst = i % 2 === 0;
      const first = await pass(files, serialFirst ? 1 : parallelism, convert);
      const second = await pass(files, serialFirst ? parallelism : 1, convert);
      serial.push(serialFirst ? first.ms : second.ms);
      parallel.push(serialFirst ? second.ms : first.ms);
      for (let j = 0; j < files.length; j++) {
        if (first.output[j] === null || second.output[j] === null) failed++;
        else if (first.output[j] !== second.output[j]) mismatch++;
      }
    }
    const serialMs = median(serial);
    const parallelMs = median(parallel);
    totals.serial += serialMs;
    totals.parallel += parallelMs;
    samples.push({
      day, files: files.length, bytes: files.reduce((sum, file) => sum + file.content.length, 0),
      failed, mismatch, serialMs: roundMs(serialMs), parallelMs: roundMs(parallelMs),
      serial: serial.map(roundMs), parallel: parallel.map(roundMs),
    });
  }
  const valid = samples.length > 0 && samples.every(row => !row.failed && !row.mismatch);
  return {
    kind: "replay", countsForScore: false, startedAt, head, node: process.version, esbuild: version, target,
    scope: "本机一次历史源码转译回放。日期是提交日期，不能代表长期开发耗时或并行开发收益。",
    selection: "沿第一父链读取 apps/*/src 与 packages/*/src 的 JS/TS 变更。按对象和加载器去重，不足两项的日期跳过。",
    method: "预热后同输入交替先串后并、先并后串。逐文件比较转译代码，比较各日耗时中位数之和。排除 Git 读取、预热和比对时间。",
    rounds, parallelism, files: samples.reduce((sum, row) => sum + row.files, 0), excludedFiles,
    valid, serialMs: roundMs(totals.serial), parallelMs: roundMs(totals.parallel),
    reductionPct: valid ? Math.round(1000 * (1 - totals.parallel / totals.serial)) / 10 : null,
    samples,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { project: { type: "string" }, revision: { type: "string" } } });
    const report = await replay(readHistory(values.project, values.revision));
    console.log(JSON.stringify(report, null, 2));
    if (!report.valid) process.exitCode = 2;
  } catch {
    console.error("回放未完成。请核对 --project、本地提交、源码目录及 64 MiB 读取上限。");
    process.exitCode = 1;
  }
}
