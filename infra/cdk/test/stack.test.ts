import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { PrEnvironmentStack } from '../lib/pr-environment-stack.js';
import { SharedStack } from '../lib/shared-stack.js';

const env = { account: '123456789012', region: 'ap-southeast-2' };
let assetDir = '';
let shared: Template;
let pr: Template;

before(() => {
  assetDir = mkdtempSync(join(tmpdir(), 'yd-cdk-test-'));
  writeFileSync(join(assetDir, 'index.html'), '<!doctype html><title>app-view</title>');
  const app = new App({ context: { githubOwner: 'test-owner', githubRepo: 'test-repo' } });
  const sharedStack = new SharedStack(app, 'YdProfilesShared', { env });
  const prStack = new PrEnvironmentStack(app, 'YdProfilesPr7', {
    env,
    prNumber: '7',
    imageTag: 'pr-7-abc123',
    webAssetPath: assetDir,
  });
  shared = Template.fromStack(sharedStack);
  pr = Template.fromStack(prStack);
});

after(() => {
  rmSync(assetDir, { recursive: true, force: true });
});

describe('共享栈 YdProfilesShared', () => {
  test('包含共享 VPC、ECR、ECS 集群与 CloudMap 私有命名空间', () => {
    shared.resourceCountIs('AWS::EC2::VPC', 1);
    shared.resourceCountIs('AWS::ECR::Repository', 1);
    shared.resourceCountIs('AWS::ECS::Cluster', 1);
    shared.resourceCountIs('AWS::ServiceDiscovery::PrivateDnsNamespace', 1);
    shared.hasResourceProperties('AWS::ECR::Repository', {
      RepositoryName: 'yd-go-service',
      LifecyclePolicy: Match.objectLike({ LifecyclePolicyText: Match.anyValue() }),
    });
    const namespaces = shared.findResources('AWS::ServiceDiscovery::PrivateDnsNamespace');
    assert.match(JSON.stringify(namespaces), /yd-go\.internal/);
  });

  test('CodeBuild 项目开启 Docker 特权并指向 pr-env buildspec', () => {
    shared.hasResourceProperties('AWS::CodeBuild::Project', {
      Name: 'yd-profiles-pr-env',
      Source: Match.objectLike({
        Type: 'GITHUB',
        Location: 'https://github.com/test-owner/test-repo.git',
        BuildSpec: 'infra/cdk/buildspec/pr-env.yml',
      }),
      Environment: Match.objectLike({ PrivilegedMode: true }),
    });
    const policies = JSON.stringify(shared.findResources('AWS::IAM::Policy'));
    assert.match(policies, /ecr:PutImage/);
    assert.match(policies, /sts:AssumeRole/);
    assert.match(policies, /cloudformation:ExecuteChangeSet/);
    assert.match(policies, /cdk-hnb659fds-/);
    const outputs = shared.toJSON().Outputs as Record<string, { Export?: { Name?: string } }>;
    const exports = Object.values(outputs).map((item) => item.Export?.Name);
    for (const name of [
      'YdProfilesShared:VpcId',
      'YdProfilesShared:PrivateSubnet1',
      'YdProfilesShared:PrivateSubnet2',
      'YdProfilesShared:IsolatedSubnet1',
      'YdProfilesShared:IsolatedSubnet2',
      'YdProfilesShared:GoRepositoryName',
      'YdProfilesShared:GoClusterName',
      'YdProfilesShared:GoNamespaceId',
      'YdProfilesShared:GoNamespaceArn',
      'YdProfilesShared:GoNamespaceName',
    ]) {
      assert.ok(exports.includes(name), `缺少共享栈导出 ${name}`);
    }
  });
});

describe('单 PR 栈 YdProfilesPr7', () => {
  test('Aurora Express 自定义资源与 Go Fargate 服务位于私有子网', () => {
    pr.hasResource('Custom::AuroraCluster', {});
    const subnetGroups = pr.findResources('AWS::RDS::DBSubnetGroup');
    const subnetGroupJson = JSON.stringify(subnetGroups);
    assert.match(subnetGroupJson, /IsolatedSubnet1/);
    assert.match(subnetGroupJson, /IsolatedSubnet2/);
    assert.match(subnetGroupJson, /IsolatedSubnet3/);
    pr.hasResourceProperties('AWS::ECS::TaskDefinition', {
      RequiresCompatibilities: ['FARGATE'],
      Cpu: '256',
      Memory: '512',
    });
    const taskDefinitions = pr.findResources('AWS::ECS::TaskDefinition');
    const taskJson = JSON.stringify(taskDefinitions);
    assert.match(taskJson, /YdProfilesShared:GoRepositoryName/);
    assert.match(taskJson, /pr-7-abc123/);
    assert.match(taskJson, /DB_HOST/);
    assert.match(taskJson, /DB_PASSWORD/);
    assert.match(taskJson, /AUTO_MIGRATE/);
    assert.match(taskJson, /8080/);

    pr.hasResourceProperties('AWS::ECS::Service', {
      LaunchType: 'FARGATE',
      DesiredCount: 1,
      NetworkConfiguration: Match.objectLike({
        AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: 'DISABLED' }),
      }),
    });
    const services = pr.findResources('AWS::ECS::Service');
    assert.match(JSON.stringify(services), /"ServiceRegistries"/);
    assert.match(JSON.stringify(services), /"LoadBalancers"/);
    pr.hasResourceProperties('AWS::ServiceDiscovery::Service', {
      Name: 'go-service-pr-7',
    });
  });

  test('内部 ALB 仅允许 Lambda 安全组访问并检查 /healthz', () => {
    pr.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
      Scheme: 'internal',
      Type: 'application',
    });
    pr.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
      TargetType: 'ip',
      Port: 8080,
      HealthCheckPath: '/healthz',
    });
    pr.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 80,
      Protocol: 'HTTP',
    });
    const ingresses = pr.findResources('AWS::EC2::SecurityGroupIngress');
    const ingressJson = JSON.stringify(ingresses);
    assert.match(ingressJson, /"FromPort":80/);
    assert.match(ingressJson, /"FromPort":8080/);
    assert.match(ingressJson, /"FromPort":5432/);
    const groups = pr.findResources('AWS::EC2::SecurityGroup');
    assert.match(JSON.stringify(groups), /PR 7 Aurora allows Go service port 5432 only/);
  });

  test('Lambda 注入 GO_SERVICE_URL 与 ADMIN_API_KEY 并位于私有子网', () => {
    pr.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'index.handler',
      Environment: Match.objectLike({
        Variables: Match.objectLike({
          GO_SERVICE_URL: Match.anyValue(),
          CORS_ORIGIN: '*',
        }),
      }),
      VpcConfig: Match.objectLike({
        SubnetIds: Match.anyValue(),
        SecurityGroupIds: Match.anyValue(),
      }),
    });
    const functions = pr.findResources('AWS::Lambda::Function');
    const json = JSON.stringify(functions);
    assert.match(json, /"http:\/\/"/);
    assert.match(json, /GoServiceAlb.*DNSName/);
    assert.match(json, /"ADMIN_API_KEY"/);
    assert.match(json, /resolve:secretsmanager/);
  });

  test('API Gateway REST API 关联 WAF CommonRuleSet 与限流规则', () => {
    pr.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Name: 'yd-profiles-pr-7-api',
    });
    pr.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'prod',
    });
    const webAcls = pr.findResources('AWS::WAFv2::WebACL');
    assert.equal(Object.keys(webAcls).length, 1);
    const wafJson = JSON.stringify(webAcls);
    for (const rule of [
      'AWSManagedRulesCommonRuleSet',
      'AWSManagedRulesKnownBadInputsRuleSet',
      'AWSManagedRulesSQLiRuleSet',
      'AWSManagedRulesLinuxRuleSet',
      'AWSManagedRulesAdminProtectionRuleSet',
      'AWSManagedRulesAmazonIpReputationList',
      'AWSManagedRulesAnonymousIpList',
      'AllowCanary',
      'BusinessBlacklist',
    ]) {
      assert.match(wafJson, new RegExp(rule));
    }
    assert.match(wafJson, /RateLimitPerIp/);
    assert.match(wafJson, /"Limit":2000/);
    assert.match(wafJson, /"Scope":"REGIONAL"/);
    assert.match(wafJson, /"ByteMatchStatement"|"byteMatchStatement"/i);
    assert.match(wafJson, /x-yd-canary-token/);
    assert.match(wafJson, /"IPSetReferenceStatement"|"ipSetReferenceStatement"/i);
    assert.match(wafJson, /OrStatement/i);
    assert.match(wafJson, /IPSetForwardedIPConfig/i);
    assert.match(wafJson, /X-Forwarded-For/);
    const associations = pr.findResources('AWS::WAFv2::WebACLAssociation');
    assert.equal(Object.keys(associations).length, 1);
    const associationJson = JSON.stringify(associations);
    assert.match(associationJson, /\/restapis\//);
    assert.match(associationJson, /ProfilesRestApiDeploymentStageprod/);
  });

  test('Synthetics Canary 巡检、告警与 WAF 加白密钥', () => {
    pr.hasResourceProperties('AWS::Synthetics::Canary', {
      Name: 'yd-profiles-pr-7-canary',
      RuntimeVersion: 'syn-nodejs-puppeteer-9.1',
      Schedule: Match.objectLike({ Expression: 'rate(1 minute)' }),
      StartCanaryAfterCreation: true,
      Code: Match.objectLike({ Handler: 'index.handler' }),
    });
    const canaryJson = JSON.stringify(pr.findResources('AWS::Synthetics::Canary'));
    assert.match(canaryJson, /x-yd-canary-token/);
    assert.match(canaryJson, /CANARY_ALLOW_TOKEN/);
    assert.match(canaryJson, /ProfilesRestApi/);
    pr.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'CloudWatchSynthetics',
      MetricName: 'SuccessPercent',
      Threshold: 90,
      EvaluationPeriods: 1,
      Period: 60,
    });
    pr.hasResourceProperties('AWS::SecretsManager::Secret', {
      Name: 'yd-profiles-pr-7-canary-token',
    });
  });

  test('EventBridge 业务黑名单规则与 WAF IPSet 联动', () => {
    pr.hasResourceProperties('AWS::Events::EventBus', {
      Name: 'yd-profiles-pr-7-security-bus',
    });
    pr.hasResourceProperties('AWS::WAFv2::IPSet', {
      Name: 'yd-profiles-pr-7-blacklist',
      IPAddressVersion: 'IPV4',
      Addresses: ['192.0.2.1/32'],
    });
    const rules = pr.findResources('AWS::Events::Rule');
    const ruleJson = JSON.stringify(rules);
    assert.match(ruleJson, /yd\.profiles\.security/);
    assert.match(ruleJson, /BusinessBlacklistUpdated/);
    assert.match(ruleJson, /BusinessBlacklistFunction/);
    assert.match(ruleJson, /business-blacklist/);
    assert.match(ruleJson, /DeadLetterConfig/);
    assert.match(ruleJson, /RetryPolicy/);
    pr.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'yd-profiles-pr-7-blacklist-dlq',
    });
    const invokeConfigs = pr.findResources('AWS::Lambda::EventInvokeConfig');
    const invokeJson = JSON.stringify(invokeConfigs);
    assert.match(invokeJson, /OnFailure/);
    assert.match(invokeJson, /BusinessBlacklistDlq/);
    assert.match(invokeJson, /MaximumRetryAttempts/);
    const functions = pr.findResources('AWS::Lambda::Function');
    const functionJson = JSON.stringify(functions);
    assert.match(functionJson, /SECURITY_EVENT_BUS_NAME/);
    assert.match(functionJson, /BUSINESS_BLACKLIST_IP_SET_NAME/);
    assert.match(functionJson, /BLACKLIST_STATE_TABLE/);
    assert.match(functionJson, /yd-profiles-pr-7-blacklist/);
    assert.match(functionJson, /SECURITY_METRICS_MODE/);
    assert.match(functionJson, /WAF_METRICS_PREFIX/);
    assert.match(functionJson, /ydProfilesPr7Waf/);
    assert.match(functionJson, /yd-profiles-pr-7-canary/);
    pr.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'yd-profiles-pr-7-blacklist-state',
      BillingMode: 'PAY_PER_REQUEST',
    });
    const apiJson = JSON.stringify(pr.findResources('AWS::ApiGateway::RestApi'));
    assert.match(apiJson, /"Types":\["REGIONAL"\]/);
    const policies = JSON.stringify(pr.findResources('AWS::IAM::Policy'));
    assert.match(policies, /events:PutEvents/);
    assert.match(policies, /wafv2:GetIPSet/);
    assert.match(policies, /wafv2:UpdateIPSet/);
    assert.match(policies, /cloudwatch:GetMetricStatistics/);
  });

  test('S3 + CloudFront OAC 托管静态站点并将 /api/* 转发到 API Gateway', () => {
    pr.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: Match.objectLike({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      }),
    });
    pr.hasResource('Custom::CDKBucketDeployment', {});
    const distributions = pr.findResources('AWS::CloudFront::Distribution');
    assert.equal(Object.keys(distributions).length, 1);
    const distributionJson = JSON.stringify(distributions);
    assert.match(distributionJson, /"PathPattern":"\/api\/\*"/);
    assert.match(distributionJson, /"OriginPath":"\/prod"/);
    assert.match(distributionJson, /"DefaultRootObject":"index.html"/);
    assert.match(distributionJson, /"OriginAccessControlId"/);
    assert.match(distributionJson, /execute-api/);
    assert.match(distributionJson, /"FunctionAssociations"/);
    assert.match(distributionJson, /"EventType":"viewer-request"/);
    assert.match(distributionJson, /WebRewriteFunction/);
    const rewriteJson = JSON.stringify(pr.findResources('AWS::CloudFront::Function'));
    assert.match(rewriteJson, /yd-profiles-pr-7-web-rewrite/);
    assert.match(rewriteJson, /cloudfront-js-2\.0/);
    assert.match(rewriteJson, /index\.html/);
    assert.match(rewriteJson, /endsWith/);
  });

  test('WAF 规则指标名与后端查询映射一致', () => {
    const wafJson = JSON.stringify(pr.findResources('AWS::WAFv2::WebACL'));
    for (const metricName of [
      'ydProfilesPr7Waf',
      'ydProfilesPr7WafAllowCanary',
      'ydProfilesPr7WafBlacklist',
      'ydProfilesPr7WafCommon',
      'ydProfilesPr7WafKnownBadInputs',
      'ydProfilesPr7WafSqli',
      'ydProfilesPr7WafLinux',
      'ydProfilesPr7WafAdminProtection',
      'ydProfilesPr7WafIpReputation',
      'ydProfilesPr7WafAnonymousIp',
      'ydProfilesPr7WafRate',
    ]) {
      assert.match(wafJson, new RegExp(metricName));
    }
  });
});

describe('CodeBuild buildspec pr-env.yml', () => {
  const buildspec = readFileSync(
    fileURLToPath(new URL('../buildspec/pr-env.yml', import.meta.url)),
    'utf8',
  );

  test('包含 install/测试/Docker/ECR/前端/CDK 部署与销毁步骤', () => {
    for (const keyword of [
      'version: 0.2',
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
      'ACTION',
    ]) {
      assert.ok(buildspec.includes(keyword), `buildspec 缺少: ${keyword}`);
    }
  });
});
