// 本地 synth 校验：构造共享栈与 PR 栈并调用 app.synth()，不依赖 aws-cdk CLI。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { PrEnvironmentStack } from '../lib/pr-environment-stack.js';
import { SharedStack } from '../lib/shared-stack.js';

const assetDir = process.argv[2];
if (!assetDir) throw new Error('需要传入前端静态资产目录');

const outdir = mkdtempSync(join(tmpdir(), 'yd-cdk-out-'));
try {
  const env = { account: '123456789012', region: 'ap-southeast-2' };
  const app = new App({ outdir, context: { githubOwner: 'yd-org', githubRepo: 'yd-aws' } });
  new SharedStack(app, 'YdProfilesShared', { env });
  new PrEnvironmentStack(app, 'YdProfilesPr1', {
    env,
    prNumber: '1',
    imageTag: 'pr-1-test',
    webAssetPath: assetDir,
  });
  app.synth();
  console.log(`[cdk] synth 通过，输出目录 ${outdir}`);
} finally {
  rmSync(outdir, { recursive: true, force: true });
}
