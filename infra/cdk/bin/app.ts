import * as cdk from 'aws-cdk-lib';
import { PrEnvironmentStack } from '../lib/pr-environment-stack.js';
import { SharedStack } from '../lib/shared-stack.js';

const app = new cdk.App();
const env: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? 'ap-southeast-2',
};

new SharedStack(app, 'YdProfilesShared', {
  env,
  description: 'GitHub 人员管理系统共享基础设施：VPC、ECR、ECS 集群、CloudMap、CodeBuild',
});

const prNumber = app.node.tryGetContext('prNumber');
if (prNumber !== undefined && prNumber !== null && String(prNumber).trim() !== '') {
  const normalized = String(prNumber).trim();
  if (!/^\d+$/.test(normalized)) {
    throw new Error('prNumber 必须是数字');
  }
  const imageTag = String(app.node.tryGetContext('imageTag') ?? 'latest');
  const webAssetPath = app.node.tryGetContext('webAssetPath');
  new PrEnvironmentStack(app, `YdProfilesPr${normalized}`, {
    env,
    prNumber: normalized,
    imageTag,
    webAssetPath: typeof webAssetPath === 'string' && webAssetPath ? webAssetPath : undefined,
    description: `GitHub 人员管理系统单 PR 环境（PR #${normalized}）`,
  });
}
