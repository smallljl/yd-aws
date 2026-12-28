import { git } from "./repository.mjs";
import { requireThat } from "./engine.mjs";
import { digest } from "./assurance.mjs";

const normalize = text => text.replaceAll("\r\n", "\n").trimEnd();

// 从两棵固定 Git 树选一个实际变动的文本对象。命令只拼入已校验的对象号，
// 文件名即使含有引号或 shell 元字符也不会成为命令参数。
export function readProbe(root, base, tree) {
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  requireThat(oid.test(base) && oid.test(tree), "审查基线或目标快照无效");
  const args = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--raw", "--no-abbrev"];
  const rows = git(root, [...args, "-z", base, tree, "--"]).split("\0");
  const files = [];
  const changedFiles = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const [oldMode, newMode, before, after] = rows[i].slice(1).split(" ");
    const path = rows[i + 1];
    const deleted = newMode === "000000";
    const blob = deleted ? before : after;
    if (!(deleted ? oldMode : newMode).startsWith("100") || !oid.test(blob)) continue;
    // 删除也需要审查旧对象，但不能把删除当作该文件已修好并复核通过。
    if (!deleted) changedFiles.push(path);
    const priority = /(^|\/)(specs|docs|test|tests)\//i.test(path) || /\.md$/i.test(path) ? 2 :
      /(^|[./_-])(test|check|spec)([./_-]|$)/i.test(path) ? 1 : 0;
    files.push({ path, blob, priority: priority + (deleted ? 3 : 0) });
  }
  const selected = files.sort((a, b) => a.priority - b.priority)[0];
  requireThat(selected, "没有可供独立读仓核验的普通文件，请人工核对变更类型");
  const { path, blob } = selected;
  const text = normalize(git(root, ["cat-file", "blob", blob]));
  requireThat(!text.includes("\0"), "独立读仓核验不接受二进制对象");
  const prefix = text.slice(0, 512);
  return {
    text, prefix, changedFiles,
    commands: ["git " + [...args, base, tree, "--"].join(" "), "git cat-file blob " + blob],
    proof: { method: "git-object-v1", base, tree, path, blob, chars: prefix.length, excerptDigest: digest(prefix) },
  };
}

// Codex 可能显示完整的 shell 启动命令。只接受已知程序和参数，不能仅剥掉 -c 前缀。
const shellPath =
  /^(?:(?:[a-z]:[\\/]|\/)(?:[\p{L}\p{N}_.() -]+[\\/])*)?(powershell|pwsh|sh|bash|zsh)(?:\.exe)?$/iu;

function matchesCommand(raw, expected) {
  const text = raw.trim();
  if (text === expected) return true;
  const wrapper = /^(.+?)[ \t]+((?:-NoProfile[ \t]+)?-(?:Command|c)|-lc)[ \t]+(.+)$/i.exec(text);
  if (!wrapper) return false;
  const [, executable, flags, command] = wrapper;
  // 部分 Windows CLI 在解析 JSON 后，仍会把启动程序路径的分隔符显示为双反斜杠。
  const path = executable.replace(/^(["'])(.+)\1$/, "$2").replaceAll("\\\\", "\\");
  // Windows 有时会省略 Program Files 路径外的引号，其他程序及其参数不能当成路径。
  if (path === executable && path.includes(" ") &&
      (!/^[a-z]:[\\/]/i.test(path) || /\.exe | [-\\/]/i.test(path))) return false;
  const shell = shellPath.exec(path)?.[1];
  if (!shell) return false;
  if (/^(?:powershell|pwsh)$/i.test(shell)) {
    if (/^-lc$/i.test(flags)) return false;
  } else if (!/^-l?c$/.test(flags)) return false;
  return command === expected || command === "'" + expected + "'" || command === '"' + expected + '"';
}

// 只看 Codex 子进程发出的已完成工具事件，不信任模型在自然语言中声明的读取结果。
// 不把子进程的命令输出、源码或模型会话写进工作流状态。
export function verifyReadTrace(stdout, probe) {
  const commands = [];
  for (const line of stdout.split("\n")) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const item = entry.item;
    if (entry.type === "item.completed" && item?.type === "command_execution" &&
        item.exit_code === 0 && item.status === "completed" && typeof item.command === "string" &&
        typeof item.aggregated_output === "string") commands.push(item);
  }
  const [diff, read] = probe.commands;
  const listed = commands.some(item => matchesCommand(item.command, diff) &&
    item.aggregated_output.split(/\r?\n/).some(row => row.startsWith(":") && row.split(" ").slice(2, 4).includes(probe.proof.blob)));
  requireThat(listed, "独立审查未能核对基线与目标树的 Git 差异，请检查 Codex 运行环境");
  const opened = commands.some(item => matchesCommand(item.command, read) &&
    (probe.text.length > 512 ? normalize(item.aggregated_output).startsWith(probe.prefix) :
      normalize(item.aggregated_output) === probe.text));
  requireThat(opened, "独立审查未能读取匹配的 Git 文件对象，请检查 Codex 读仓能力");
  return probe.proof;
}

export function verifyCachedAccess(access, probe) {
  requireThat(access && Object.entries(probe.proof).every(([key, value]) => access[key] === value),
    "缓存报告缺少匹配的独立读仓记录，请保留旧报告并核对快照后重新审查");
  return probe.proof;
}
