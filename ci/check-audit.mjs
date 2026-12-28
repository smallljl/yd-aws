// 安全审计入口：依赖漏洞审计（生产依赖，high 及以上失败）+ 仓库敏感信息扫描。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const failures = [];

// 部分镜像源（如 npmmirror）未实现 audit 端点，显式指定官方 registry；仅允许 http(s) URL。
function parseAuditRegistry(rawValue) {
  const candidate = rawValue?.trim() || 'https://registry.npmjs.org';
  let url;
  try {
    url = new URL(candidate);
  } catch {
    console.error('[check-audit] NPM_AUDIT_REGISTRY 不是合法 URL');
    process.exit(1);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    console.error('[check-audit] NPM_AUDIT_REGISTRY 只支持 http/https 协议');
    process.exit(1);
  }
  return url.toString().replace(/\/$/, '');
}

const auditRegistry = parseAuditRegistry(process.env.NPM_AUDIT_REGISTRY);

// 优先用当前 Node 直接执行 npm-cli.js，避免 shell 与 Windows 下 spawn npm.cmd 的 EINVAL。
function resolveNpmCli() {
  const candidates = [
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    process.env.APPDATA
      ? join(process.env.APPDATA, 'npm', 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : '',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate));
}

function runAudit(label, cwd) {
  console.log(`\n[check-audit] ${label}`);
  const auditArgs = ['audit', '--omit=dev', '--audit-level=high', `--registry=${auditRegistry}`];
  const npmCli = resolveNpmCli();
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...auditArgs], {
        cwd,
        stdio: 'inherit',
        windowsHide: true,
        shell: false,
      })
    : spawnSync('npm', auditArgs, {
        cwd,
        stdio: 'inherit',
        windowsHide: true,
        shell: false,
      });
  if (result.error) {
    failures.push(`${label} 审计无法执行: ${result.error.message}`);
    return;
  }
  if (result.status !== 0) {
    failures.push(`${label} 存在 high/critical 级别依赖漏洞（退出码 ${result.status}）`);
  }
}

runAudit('YD Flow 生产依赖审计', root);
runAudit('server 生产依赖审计', join(root, 'apps', 'server'));
runAudit('app-view 生产依赖审计', join(root, 'apps', 'app-view'));

// 敏感信息扫描：拆分关键字，避免脚本自身误报
const ignoredDirs = new Set([
  'node_modules',
  '.git',
  '.workflow',
  '.scratch',
  'dist',
  'out',
  '.next',
  '.gradle',
  '.kotlin',
  'build',
  '.idea',
]);
const sensitiveFilePattern = /^(?:\.env(?:\.(?!example$)[^/]+)?|.+\.(?:key|p12|pem))$/i;
const patterns = [
  new RegExp(['\\b(?:AK', 'IA|AS', 'IA)[A-Z0-9]{16}\\b'].join('')),
  new RegExp(['\\b(?:gh[pousr]_|github_', 'pat_)[A-Za-z0-9_]{20,}'].join('')),
  new RegExp(['-----BEGIN ', '(?:\\w+ )?PRIVATE KEY-----'].join('')),
  // 仅匹配带引号的字面量凭据（排除 <占位符>），避免把代码引用与文档占位符误报为凭据
  new RegExp(
    [
      '(?:pass',
      'word|api[_-]?key|secret|access[_-]?token)',
      '\\s*["\']?\\s*[:=]\\s*',
      '["\'][^"\'<>]{12,}["\']',
    ].join(''),
    'i',
  ),
];

// 根目录的 workflow.mjs、scripts/、web/、docs/、test/ 等属于 yd-workflow 工作流引擎，不在业务审计范围
const ignoredRootEntries = new Set([
  'test',
  'scripts',
  'web',
  'docs',
  'schemas',
  'workflow.mjs',
  'workflow.config.mjs',
]);

let scanned = 0;
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (ignoredDirs.has(entry)) continue;
    if (dir === root && ignoredRootEntries.has(entry)) continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full);
      continue;
    }
    const relPath = relative(root, full).replace(/\\/g, '/');
    const fileName = relPath.split('/').pop() ?? '';
    if (sensitiveFilePattern.test(fileName)) {
      failures.push(`发现敏感文件不应入库: ${relPath}`);
      continue;
    }
    if (stats.size > 1024 * 1024) continue;
    const buffer = readFileSync(full);
    if (buffer.includes(0)) continue;
    const text = buffer.toString('utf8');
    scanned += 1;
    if (patterns[0].test(text)) failures.push(`疑似 AWS 访问密钥: ${relPath}`);
    if (patterns[1].test(text)) failures.push(`疑似 GitHub Token: ${relPath}`);
    if (patterns[2].test(text)) failures.push(`疑似私钥内容: ${relPath}`);
    if (patterns[3].test(text)) failures.push(`疑似明文凭据赋值: ${relPath}`);
  }
}

walk(root);
console.log(`\n[check-audit] 已扫描 ${scanned} 个文本文件`);

if (failures.length > 0) {
  console.error('[check-audit] 审计失败:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('[check-audit] 依赖审计与敏感信息扫描通过');
