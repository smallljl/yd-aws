// 基础设施校验入口：核对部署手册、架构说明、GitHub Actions 工作流与敏感文件。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const failures = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

function read(relPath) {
  try {
    return readFileSync(join(root, relPath), 'utf8');
  } catch {
    failures.push(`缺少文件: ${relPath}`);
    return '';
  }
}

const runbook = read('infra/aws-console-runbook.md');
const architecture = read('infra/architecture.md');

for (const keyword of [
  'yd-github-vpc',
  '10.0.0.0/16',
  'yd-public-a',
  '10.0.1.0/24',
  'yd-app-a',
  '10.0.11.0/24',
  'yd-app-b',
  '10.0.12.0/24',
  'yd-db-a',
  '10.0.21.0/24',
  'yd-db-b',
  '10.0.22.0/24',
  'yd-igw',
  'yd-nat',
  'yd-public-rt',
  'yd-app-rt',
  'yd-db-rt',
  'yd-sg-lambda',
  'yd-sg-db',
  'yd-sg-bastion',
  'NAT 网关',
  '0.0.0.0/0',
  'Aurora',
  '无服务器 v2',
  '跳板机',
  'schema.sql',
  'Lambda',
  'API Gateway',
  'CloudFront',
  'OAC',
  '5432',
]) {
  check(runbook.includes(keyword), `部署手册缺少关键内容: ${keyword}`);
}
for (const keyword of ['yd-public-a', 'yd-app-a', 'yd-app-b', 'yd-db-a', 'yd-db-b', 'NAT Gateway', 'Aurora']) {
  check(architecture.includes(keyword), `架构说明缺少关键内容: ${keyword}`);
}
// 部署手册必须包含 Lambda 入口与环境变量配置说明，防止回归
check(runbook.includes('处理程序（Handler）改为 `handler.handler`'), '部署手册未明确 Lambda Handler');
check(runbook.includes('yd-sg-db') && runbook.includes('禁止把'), '部署手册缺少数据库安全组最小权限约束');
check(runbook.includes('控制浏览器打开 AWS 管理页面'), '部署手册未说明控制浏览器可视化操作方式');
check(!runbook.includes('控制台 →'), '部署手册不应要求通过控制台操作，应改为浏览器可视化页面操作');
for (const keyword of ['handler.handler', 'ADMIN_API_KEY', 'X-Admin-Key', '始终签署请求', '写入密钥']) {
  check(runbook.includes(keyword), `部署手册缺少关键配置说明: ${keyword}`);
}
check(!runbook.includes('不启用签名请求），'), '部署手册 OAC 签名行为存在矛盾描述');
check(
  runbook.includes('轮换主密码后') && runbook.includes('更新该值'),
  '部署手册缺少数据库密码轮换后的同步更新说明',
);

const ciText = read('.github/workflows/ci.yml');
const deployText = read('.github/workflows/deploy-aws.yml');

for (const [name, text] of [
  ['ci.yml', ciText],
  ['deploy-aws.yml', deployText],
]) {
  check(text.length > 0, `${name} 为空`);
  check(!/\t/.test(text), `${name} 不能使用 Tab 缩进`);
  check(!/^diff --git /m.test(text), `${name} 内容异常`);
}

// CI 工作流关键字段与命令
check(/^name:\s*CI\s*$/m.test(ciText), 'ci.yml 缺少 name: CI');
check(/pull_request:/.test(ciText), 'ci.yml 缺少 pull_request 触发');
check(/branches:\s*\[main\]/.test(ciText), 'ci.yml 缺少 main 分支触发');
// 按 job 分别核对，防止其他模块的同名命令掩盖漏测。
const appCommands = ['npm ci', 'npm run typecheck', 'npm test', 'npm run build'];
const requiredJobs = {
  workflow: ['npm ci', 'npm run check', 'npm test', 'node ci/check-infra.mjs', 'node ci/check-audit.mjs'],
  server: appCommands,
  'app-view': appCommands,
  android: ['gradle testDebugUnitTest assembleDebug --console=plain --no-daemon'],
};
const jobs = ciText.split(/^jobs:\s*$/m)[1]?.split(/\r?\n/) ?? [];
for (const [name, commands] of Object.entries(requiredJobs)) {
  const start = jobs.findIndex(line => line.trimEnd() === '  ' + name + ':');
  check(start !== -1, 'ci.yml 缺少 job ' + name);
  if (start === -1) continue;
  const lines = [];
  for (const line of jobs.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break;
    lines.push(line.trim());
  }
  if (name !== 'workflow') {
    check(lines.includes('working-directory: apps/' + name), 'ci.yml 工作目录不匹配 ' + name);
  }
  for (const command of commands) {
    check(lines.includes('- run: ' + command), 'ci.yml ' + name + ' 缺少命令 ' + command);
  }
}
for (const action of [
  'actions/checkout@v4',
  'actions/setup-node@v4',
  'actions/setup-java@v4',
  'android-actions/setup-android@v3',
  'gradle/actions/setup-gradle@v4',
  'actions/upload-artifact@v4',
]) {
  check(ciText.includes(action), `ci.yml 缺少 action: ${action}`);
}
check(ciText.includes("gradle-version: '8.9'"), 'ci.yml 未固定 Gradle 8.9');
check(ciText.includes('concurrency:'), 'ci.yml 缺少 concurrency 配置');

// 部署工作流关键字段与命令
check(/^name:\s*Deploy AWS\s*$/m.test(deployText), 'deploy-aws.yml 缺少 name: Deploy AWS');
check(deployText.includes('workflow_dispatch:'), 'deploy-aws.yml 缺少 workflow_dispatch');
check(/branches:\s*\[main\]/.test(deployText), 'deploy-aws.yml 缺少 main 分支触发');
check(deployText.includes('aws-actions/configure-aws-credentials@v4'), 'deploy-aws.yml 缺少 AWS 凭据配置');
for (const secret of [
  'secrets.AWS_ACCESS_KEY_ID',
  'secrets.AWS_SECRET_ACCESS_KEY',
  'secrets.AWS_REGION',
  'secrets.WEB_BUCKET',
  'secrets.CLOUDFRONT_DISTRIBUTION_ID',
  'secrets.LAMBDA_FUNCTION_NAME',
  'secrets.API_BASE_URL',
]) {
  check(deployText.includes(secret), `deploy-aws.yml 未引用 ${secret}`);
}
for (const fragment of [
  'aws s3 sync out/',
  '--delete',
  'aws cloudfront create-invalidation',
  '--distribution-id',
  '--paths "/*"',
  'aws lambda update-function-code',
  '--function-name',
  '--zip-file fileb://',
  'aws lambda wait function-updated',
  'zip -j lambda.zip handler.mjs',
  'NEXT_PUBLIC_API_BASE_URL',
]) {
  check(deployText.includes(fragment), `deploy-aws.yml 缺少关键命令片段: ${fragment}`);
}
check(!/(?:aws_access_key_id|aws_secret_access_key)\s*[:=]\s*[A-Za-z0-9/+=]{16,}/i.test(deployText), 'deploy-aws.yml 疑似包含明文凭据');
check(!/(?:aws_access_key_id|aws_secret_access_key)\s*[:=]\s*[A-Za-z0-9/+=]{16,}/i.test(ciText), 'ci.yml 疑似包含明文凭据');

// 被工作流引用的文件必须存在
for (const relPath of [
  'apps/server/package-lock.json',
  'apps/app-view/package-lock.json',
  'apps/server/scripts/build.mjs',
  'apps/server/db/schema.sql',
  'apps/app-view/next.config.mjs',
]) {
  check(statExists(relPath), `工作流引用文件不存在: ${relPath}`);
}

function statExists(relPath) {
  try {
    return statSync(join(root, relPath)).isFile();
  } catch {
    return false;
  }
}

// 扫描敏感文件（.env、私钥、密钥库等）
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
const keyIdPattern = new RegExp(['\\b(?:AK', 'IA|AS', 'IA)[A-Z0-9]{16}\\b'].join(''));
const privateKeyPattern = new RegExp(['-----BEGIN ', '(?:\\w+ )?PRIVATE KEY-----'].join(''));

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

function walk(dir, onFile) {
  for (const entry of readdirSync(dir)) {
    if (ignoredDirs.has(entry)) continue;
    if (dir === root && ignoredRootEntries.has(entry)) continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full, onFile);
    } else {
      onFile(full);
    }
  }
}

walk(root, (full) => {
  const relPath = relative(root, full).replace(/\\/g, '/');
  const fileName = relPath.split('/').pop() ?? '';
  if (sensitiveFilePattern.test(fileName)) {
    failures.push(`发现敏感文件不应入库: ${relPath}`);
    return;
  }
  if (statSync(full).size > 1024 * 1024) return;
  const buffer = readFileSync(full);
  if (buffer.includes(0)) return;
  const text = buffer.toString('utf8');
  if (keyIdPattern.test(text)) failures.push(`疑似 AWS 访问密钥: ${relPath}`);
  if (privateKeyPattern.test(text)) failures.push(`疑似私钥内容: ${relPath}`);
});

if (failures.length > 0) {
  console.error('[check-infra] 校验失败:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('[check-infra] 部署手册、架构说明与 GitHub Actions 工作流校验通过');
