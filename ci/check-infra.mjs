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
for (const keyword of [
  'yd-public-a', 'yd-app-a', 'yd-app-b', 'yd-db-a', 'yd-db-b', 'NAT Gateway', 'Aurora',
  'go-service', 'ECS Fargate', 'ALB', 'CloudMap', 'WAF', 'SAM', 'CDK', 'CodeBuild', 'Canary',
]) {
  check(architecture.includes(keyword), `架构说明缺少关键内容: ${keyword}`);
}
// 部署手册必须包含 Lambda 入口与环境变量配置说明，防止回归
check(runbook.includes('处理程序（Handler）改为 `handler.handler`'), '部署手册未明确 Lambda Handler');
check(runbook.includes('yd-sg-db') && runbook.includes('禁止把'), '部署手册缺少数据库安全组最小权限约束');
check(runbook.includes('控制浏览器打开 AWS 管理页面'), '部署手册未说明控制浏览器可视化操作方式');
check(!runbook.includes('控制台 →'), '部署手册不应要求通过控制台操作，应改为浏览器可视化页面操作');
check(
  runbook.includes('yd-app-view-rewrite') && runbook.includes('/security/'),
  '部署手册缺少 CloudFront 子路径重写函数与 /security/ 验证说明',
);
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
  'go-service': ['node scripts/check.mjs'],
  server: appCommands,
  'app-view': appCommands,
  cdk: [
    'npm ci --prefix apps/server',
    'npm ci --prefix apps/app-view',
    'npm --prefix apps/app-view run build',
    'npm ci --prefix infra/cdk',
    'node infra/cdk/scripts/check.mjs',
  ],
  docker: ['docker build -t yd-go-service:ci apps/go-service'],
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
  if (!['workflow', 'cdk', 'docker'].includes(name)) {
    check(lines.includes('working-directory: apps/' + name), 'ci.yml 工作目录不匹配 ' + name);
  }
  for (const command of commands) {
    check(lines.includes('- run: ' + command), 'ci.yml ' + name + ' 缺少命令 ' + command);
  }
}
for (const action of [
  'actions/checkout@v4',
  'actions/setup-node@v4',
  'actions/setup-go@v5',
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
  "secrets.API_BASE_URL || '/api'",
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
  'apps/go-service/go.mod',
  'apps/go-service/Dockerfile',
  'apps/go-service/scripts/check.mjs',
  'infra/cdk/package-lock.json',
  'infra/cdk/scripts/check.mjs',
  'infra/cdk/buildspec/pr-env.yml',
  'infra/sam/template.yaml',
  'infra/sam/samconfig.toml',
]) {
  check(statExists(relPath), `工作流引用文件不存在: ${relPath}`);
}

// 平台化新增：PR 环境工作流、SAM 生产灰度、CDK 与 Go 服务关键约束
const prEnvText = read('.github/workflows/pr-env.yml');
const samDeployText = read('.github/workflows/deploy-prod-sam.yml');
const samTemplate = read('infra/sam/template.yaml');
const samConfig = read('infra/sam/samconfig.toml');
const cdkShared = read('infra/cdk/lib/shared-stack.ts');
const cdkPr = read('infra/cdk/lib/pr-environment-stack.ts');
const prBuildspec = read('infra/cdk/buildspec/pr-env.yml');
const goDockerfile = read('apps/go-service/Dockerfile');

for (const [name, text] of [
  ['pr-env.yml', prEnvText],
  ['deploy-prod-sam.yml', samDeployText],
]) {
  check(text.length > 0, `${name} 为空`);
  check(!/\t/.test(text), `${name} 不能使用 Tab 缩进`);
  check(!/^diff --git /m.test(text), `${name} 内容异常`);
}

for (const fragment of [
  'pull_request:',
  'opened, synchronize, reopened, closed',
  'aws codebuild start-build',
  '--project-name yd-profiles-pr-env',
  'name=PR_NUMBER',
  'name=ACTION',
  'name=IMAGE_TAG',
  'batch-get-builds',
  'SUCCEEDED',
  'secrets.AWS_ROLE_TO_ASSUME',
]) {
  check(prEnvText.includes(fragment), `pr-env.yml 缺少关键片段: ${fragment}`);
}

for (const fragment of [
  'workflow_dispatch:',
  'branches:',
  'sam deploy',
  '--template-file infra/sam/template.yaml',
  '--config-file samconfig.toml',
  '--no-confirm-changeset',
  '--no-fail-on-empty-changeset',
  'secrets.AWS_ROLE_TO_ASSUME',
  'DB_PASSWORD: ${{ secrets.PROD_DB_PASSWORD }}',
  'ADMIN_API_KEY: ${{ secrets.PROD_ADMIN_API_KEY }}',
  'aws-actions/setup-sam@v2',
  'PROD_CANARY_ALLOW_TOKEN',
  'CANARY_WEBSITE_URL',
  'ALERT_EMAIL',
  'CanaryAllowToken=${CANARY_ALLOW_TOKEN}',
  'CanaryWebsiteUrl=${CANARY_WEBSITE_URL}',
  'AlertEmail=${ALERT_EMAIL}',
]) {
  check(samDeployText.includes(fragment), `deploy-prod-sam.yml 缺少关键片段: ${fragment}`);
}

for (const fragment of [
  'AWS::Serverless::Function',
  'AutoPublishAlias: live',
  'Canary10Percent5Minutes',
  'AWS::Serverless::Api',
  'Type: Api',
  'AWS::WAFv2::WebACL',
  'AWS::WAFv2::WebACLAssociation',
  '/restapis/${ApiId}/stages/${Stage}',
  'ProfilesRestApi.Stage',
  'NoEcho: true',
  'nodejs22.x',
  'GO_SERVICE_URL',
  // 安全边界：OWASP 10 托管规则、Canary 巡检加白、EventBridge 业务黑名单
  'AWSManagedRulesKnownBadInputsRuleSet',
  'AWSManagedRulesSQLiRuleSet',
  'AWSManagedRulesLinuxRuleSet',
  'AWSManagedRulesAdminProtectionRuleSet',
  'AWSManagedRulesAmazonIpReputationList',
  'AWSManagedRulesAnonymousIpList',
  'AllowCanary',
  'CanaryAllowToken',
  'x-yd-canary-token',
  'AWS::Synthetics::Canary',
  'syn-nodejs-puppeteer-9.1',
  'CanaryFailureAlarm',
  'CloudWatchSynthetics',
  'SuccessPercent',
  'notBreaching',
  'BusinessBlacklist',
  'BusinessBlacklistIpSet',
  '192.0.2.1/32',
  'OrStatement',
  'IPSetForwardedIPConfig',
  'X-Forwarded-For',
  'Position: LAST',
  'SecurityEventBus',
  'yd-profiles-security-bus',
  'BusinessBlacklistRule',
  'BusinessBlacklistUpdated',
  'yd.profiles.security',
  'DeadLetterConfig',
  'BusinessBlacklistDlq',
  'AWS::Lambda::EventInvokeConfig',
  'OnFailure',
  'lambda.amazonaws.com',
  'blacklist-handler.handler',
  'AWS::DynamoDB::Table',
  'BLACKLIST_STATE_TABLE',
  'dynamodb:UpdateItem',
  'rate(1 minute)',
  'EnvironmentVariables',
  'Period: 60',
  'EvaluationPeriods: 1',
  'SECURITY_EVENT_BUS_NAME',
  'BUSINESS_BLACKLIST_IP_SET_NAME',
  'SECURITY_METRICS_MODE',
  'WAF_WEB_ACL_NAME',
  'WAF_METRICS_PREFIX: ydGithubProfilesProdWaf',
  'CANARY_NAME',
  'events:PutEvents',
  'wafv2:GetIPSet',
  'wafv2:UpdateIPSet',
  'cloudwatch:GetMetricStatistics',
]) {
  check(samTemplate.includes(fragment), `SAM 模板缺少关键配置: ${fragment}`);
}
check(
  !/Handler: index\.handler\n\s+RuntimeVersion/.test(samTemplate),
  'SAM Canary 不应在顶层声明 Handler（应由 Code.Handler 声明）',
);
const samRunSection = samDeployText.split('run: |').at(-1) ?? '';
check(!samRunSection.includes('secrets.'), 'deploy-prod-sam.yml 不应在 shell 脚本中直接引用 Secrets');
check(/stack_name\s*=\s*"yd-github-profiles-prod"/.test(samConfig), 'samconfig 未固定栈名');
check(/region\s*=\s*"ap-southeast-2"/.test(samConfig), 'samconfig 未固定 ap-southeast-2');
check(/capabilities\s*=/.test(samConfig), 'samconfig 缺少 capabilities');

for (const fragment of [
  'AWS::ECR::Repository',
  'ecs.Cluster',
  'PrivateDnsNamespace',
  'codebuild.Project',
  'yd-profiles-pr-env',
  'privileged: true',
  'infra/cdk/buildspec/pr-env.yml',
]) {
  // shared-stack 使用 CDK 构造而非 Cfn 资源名，兼容两种写法
  const cdkSharedCompat = fragment === 'AWS::ECR::Repository' ? 'new ecr.Repository' : fragment;
  check(cdkShared.includes(cdkSharedCompat), `shared-stack 缺少关键配置: ${fragment}`);
}

for (const fragment of [
  // Free Plan 账号使用 Aurora Express：自定义资源调用 RDS API 创建集群，子网组覆盖全部可用区。
  'Custom::AuroraCluster',
  'rds.CfnDBSubnetGroup',
  'rds:CreateDBCluster',
  'ecs.FargateService',
  'cloudMapOptions',
  'elbv2.ApplicationLoadBalancer',
  'elbv2.ApplicationTargetGroup',
  'nodejs.NodejsFunction',
  'GO_SERVICE_URL',
  'wafv2.CfnWebACL',
  'AWSManagedRulesCommonRuleSet',
  'wafv2.CfnWebACLAssociation',
  'cloudfront.Distribution',
  'S3BucketOrigin.withOriginAccessControl',
  "'/api/*'",
  'BucketDeployment',
  'AWSManagedRulesKnownBadInputsRuleSet',
  'AllowCanary',
  'x-yd-canary-token',
  'synthetics.Canary',
  'synthetics.Code.fromInline',
  'synthetics.Runtime.SYNTHETICS_NODEJS_PUPPETEER_9_1',
  'CanaryTokenSecret',
  'CanaryFailureAlarm',
  'orStatement',
  'ipSetForwardedIpConfig',
  'X-Forwarded-For',
  'BusinessBlacklistUpdated',
  'yd.profiles.security',
  'securityEventBus',
  'configureAsyncInvoke',
  'SqsDestination',
  'deadLetterQueue',
  'blacklist-handler.ts',
  'BusinessBlacklistStateTable',
  'dynamodb.Table',
  'EndpointType.REGIONAL',
  'blacklistStateTable.grant',
  'wafv2.CfnIPSet',
  '192.0.2.1/32',
  'SECURITY_EVENT_BUS_NAME',
  'BUSINESS_BLACKLIST_IP_SET_NAME',
  'SECURITY_METRICS_MODE',
  'WAF_WEB_ACL_NAME',
  'WAF_METRICS_PREFIX',
  'CANARY_NAME',
  'cloudfront.Function',
  'FunctionRuntime.JS_2_0',
  'functionAssociations',
  'web-rewrite',
  'cloudwatch:GetMetricStatistics',
]) {
  check(cdkPr.includes(fragment), `pr-environment-stack 缺少关键配置: ${fragment}`);
}

const securityRunbook = read('infra/security-runbook.md');
const apiContract = read('specs/contracts/api.md');
for (const fragment of [
  'AllowCanary',
  'BusinessBlacklist',
  'OWASP',
  'Shield Standard',
  'Shield Advanced',
  '一年最低订阅承诺期',
  'Synthetics Canary',
  'CanaryAllowToken',
  'PROD_CANARY_ALLOW_TOKEN',
  'EventBridge',
  'yd-profiles-security-bus',
  'BusinessBlacklistUpdated',
  'X-Admin-Key',
  'X-Forwarded-For',
  '投递失败',
  '消费失败',
  'EventInvokeConfig',
  'DLQ',
  '浏览器',
]) {
  check(securityRunbook.includes(fragment), `安全配置手册缺少关键内容: ${fragment}`);
}
for (const fragment of [
  'infra/security-runbook.md',
  'EventBridge',
  'Synthetics Canary',
  'OWASP 10',
  'Shield Advanced',
  'BusinessBlacklist',
]) {
  check(architecture.includes(fragment), `架构说明缺少安全架构内容: ${fragment}`);
}
for (const fragment of [
  '/security/blacklist',
  '/security/overview',
  'X-Admin-Key',
  'BusinessBlacklistUpdated',
  'yd-profiles-security-bus',
  'SECURITY_EVENT_FAILED',
  'WAF_UNAVAILABLE',
  'METRICS_UNAVAILABLE',
  'topBlockedRules',
  'successPercent',
  'windowHours',
  'WAF_METRICS_PREFIX',
]) {
  check(apiContract.includes(fragment), `共享契约缺少安全接口内容: ${fragment}`);
}

const securityMetricsSource = read('apps/server/src/security/metrics.ts');
for (const fragment of [
  'AwsSecurityMetricsProvider',
  'DemoSecurityMetricsProvider',
  'GetMetricStatistics',
  'AWS/WAFV2',
  'CloudWatchSynthetics',
  'METRICS_UNAVAILABLE',
  'WAF_RULE_METRIC_SUFFIXES',
  'metricsPrefix',
]) {
  check(securityMetricsSource.includes(fragment), `安全指标提供者缺少关键实现: ${fragment}`);
}
const securityDashboardSource = read('apps/app-view/src/components/security-dashboard.tsx');
for (const fragment of [
  'SecurityDashboard',
  '演示数据',
  '等待 WAF 生效',
  'waitForBlacklistSettled',
  'updateBlacklist',
  'topBlockedRules',
  'successPercent',
]) {
  check(securityDashboardSource.includes(fragment), `安全运营看板缺少关键实现: ${fragment}`);
}
check(
  read('apps/app-view/src/app/security/page.tsx').includes('SecurityDashboard'),
  '安全看板路由页未挂载 SecurityDashboard',
);
const appViewCheckSource = read('apps/app-view/scripts/check.mjs');
for (const fragment of ['security', 'index.html', '安全运营看板']) {
  check(appViewCheckSource.includes(fragment), `app-view 检查脚本缺少安全看板产物校验: ${fragment}`);
}
for (const fragment of [
  '/security',
  'SecurityDashboard',
  'GetMetricStatistics',
  'CloudWatch',
  'WAF_METRICS_PREFIX',
  '演示数据',
  'METRICS_UNAVAILABLE',
  'CloudFront Function',
]) {
  check(architecture.includes(fragment), `架构说明缺少安全可视化内容: ${fragment}`);
}

for (const fragment of [
  'nodejs: 22',
  'golang: 1.23',
  'node apps/go-service/scripts/check.mjs',
  'node apps/server/scripts/check.mjs',
  'node apps/app-view/scripts/check.mjs',
  'node ci/check-infra.mjs',
  'aws ecr get-login-password',
  'docker build',
  'docker push',
  'NEXT_PUBLIC_API_BASE_URL=/api',
  'cdk deploy YdProfilesShared',
  'cdk deploy "YdProfilesPr${PR_NUMBER}"',
  'cdk destroy "YdProfilesPr${PR_NUMBER}"',
]) {
  check(prBuildspec.includes(fragment), `pr-env buildspec 缺少关键步骤: ${fragment}`);
}

for (const fragment of [
  'FROM golang:',
  'AS builder',
  'gcr.io/distroless/static-debian12:nonroot',
  '/etc/ssl/certs/ca-certificates.crt',
  'truststore.pki.rds.amazonaws.com',
  'EXPOSE 8080',
  'USER nonroot:nonroot',
]) {
  check(goDockerfile.includes(fragment), `Go Dockerfile 缺少关键配置: ${fragment}`);
}

check(!/(?:aws_access_key_id|aws_secret_access_key)\s*[:=]\s*[A-Za-z0-9/+=]{16,}/i.test(prEnvText), 'pr-env.yml 疑似包含明文凭据');
check(!/(?:aws_access_key_id|aws_secret_access_key)\s*[:=]\s*[A-Za-z0-9/+=]{16,}/i.test(samDeployText), 'deploy-prod-sam.yml 疑似包含明文凭据');

// 安全压测与 WAF/Shield 演练工具（自有/授权站点）关键约束
const loadTestScript = read('infra/load-test/load-test.mjs');
const securityProbeScript = read('infra/security-lab/probe.mjs');
const securityLabRunbook = read('infra/security-lab/runbook.md');
for (const fragment of ['runLoadTest', '--concurrency', '--duration', '--json', 'qps', 'p95', 'keepAlive']) {
  check(loadTestScript.includes(fragment), `压测脚本缺少关键能力: ${fragment}`);
}
for (const fragment of [
  'runProbe',
  'x-yd-canary-token',
  'sqli',
  'xss',
  'traversal',
  '--burst',
  'canaryAllowlisted',
]) {
  check(securityProbeScript.includes(fragment), `演练探针缺少关键能力: ${fragment}`);
}
for (const fragment of [
  'EC2',
  'QPS',
  'Kali',
  'Shield',
  'Shield Advanced',
  'OWASP',
  'Canary',
  'x-yd-canary-token',
  '终止实例',
  '未授权',
  '浏览器',
]) {
  check(securityLabRunbook.includes(fragment), `安全演练手册缺少关键内容: ${fragment}`);
}
for (const fragment of ['infra/load-test/load-test.mjs', 'infra/security-lab/probe.mjs', 'infra/security-lab/runbook.md']) {
  check(architecture.includes(fragment), `架构说明缺少安全演练工具引用: ${fragment}`);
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
