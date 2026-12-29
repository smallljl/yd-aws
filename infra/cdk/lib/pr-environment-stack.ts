import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as destinations from 'aws-cdk-lib/aws-lambda-destinations';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as servicediscovery from 'aws-cdk-lib/aws-servicediscovery';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as synthetics from 'aws-cdk-lib/aws-synthetics';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import * as custom from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';

const currentDir = fileURLToPath(new URL('.', import.meta.url));

export interface PrEnvironmentStackProps extends cdk.StackProps {
  /** PR 编号，用于命名与查找独立资源。 */
  prNumber: string;
  /** 已推送到 ECR 的 Go 镜像标签（例如 pr-123-abc）。 */
  imageTag: string;
  /** 前端静态导出目录；默认 apps/app-view/out，测试可注入临时目录。 */
  webAssetPath?: string;
}

/** 单 PR 独立环境：从 CloudFront 前端到 Lambda + WAF，再到 ALB/CloudMap/Fargate Go 服务与 Aurora。 */
export class PrEnvironmentStack extends cdk.Stack {
  public readonly apiFunction: nodejs.NodejsFunction;
  public readonly loadBalancer: elbv2.ApplicationLoadBalancer;
  public readonly database: cdk.CustomResource;
  public readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: PrEnvironmentStackProps) {
    super(scope, id, props);
    const { prNumber, imageTag } = props;

    const vpc = ec2.Vpc.fromVpcAttributes(this, 'SharedVpc', {
      vpcId: cdk.Fn.importValue('YdProfilesShared:VpcId'),
      availabilityZones: ['ap-southeast-2a', 'ap-southeast-2b'],
      publicSubnetIds: [
        cdk.Fn.importValue('YdProfilesShared:PublicSubnet1'),
        cdk.Fn.importValue('YdProfilesShared:PublicSubnet2'),
      ],
      privateSubnetIds: [
        cdk.Fn.importValue('YdProfilesShared:PrivateSubnet1'),
        cdk.Fn.importValue('YdProfilesShared:PrivateSubnet2'),
      ],
      isolatedSubnetIds: [
        cdk.Fn.importValue('YdProfilesShared:IsolatedSubnet1'),
        cdk.Fn.importValue('YdProfilesShared:IsolatedSubnet2'),
      ],
    });

    const repository = ecr.Repository.fromRepositoryName(
      this,
      'GoServiceRepository',
      cdk.Fn.importValue('YdProfilesShared:GoRepositoryName'),
    );
    const cluster = ecs.Cluster.fromClusterAttributes(this, 'GoServiceCluster', {
      clusterName: cdk.Fn.importValue('YdProfilesShared:GoClusterName'),
      vpc,
    });
    const namespace = servicediscovery.PrivateDnsNamespace.fromPrivateDnsNamespaceAttributes(
      this,
      'GoServiceNamespace',
      {
        namespaceId: cdk.Fn.importValue('YdProfilesShared:GoNamespaceId'),
        namespaceArn: cdk.Fn.importValue('YdProfilesShared:GoNamespaceArn'),
        namespaceName: cdk.Fn.importValue('YdProfilesShared:GoNamespaceName'),
      },
    );

    const dbSecurityGroup = new ec2.SecurityGroup(this, 'DbSecurityGroup', {
      vpc,
      description: `PR ${prNumber} Aurora allows Go service port 5432 only`,
      allowAllOutbound: false,
    });
    const goSecurityGroup = new ec2.SecurityGroup(this, 'GoServiceSecurityGroup', {
      vpc,
      description: `PR ${prNumber} Go Fargate service security group`,
      allowAllOutbound: true,
    });
    const albSecurityGroup = new ec2.SecurityGroup(this, 'AlbSecurityGroup', {
      vpc,
      description: `PR ${prNumber} internal ALB allows Lambda port 80 only`,
      allowAllOutbound: true,
    });
    const lambdaSecurityGroup = new ec2.SecurityGroup(this, 'LambdaSecurityGroup', {
      vpc,
      description: `PR ${prNumber} Lambda to ALB and internet egress`,
      allowAllOutbound: true,
    });
    albSecurityGroup.addIngressRule(lambdaSecurityGroup, ec2.Port.tcp(80), 'Allow Lambda to internal ALB');
    goSecurityGroup.addIngressRule(albSecurityGroup, ec2.Port.tcp(8080), 'Allow ALB to Go service');
    dbSecurityGroup.addIngressRule(goSecurityGroup, ec2.Port.tcp(5432), 'Allow Go service to Aurora');

    // Free Plan 账号的 Aurora 仅支持 Express Configuration，且 CloudFormation 的 DBCluster 资源处理器创建会返回 500，
    // 因此由自定义资源 Lambda 直接调用 RDS API 创建集群，并在就绪后写入主密码、关闭 IAM 认证。
    const databaseSecret = new secretsmanager.Secret(this, 'ProfilesDatabaseSecret', {
      secretName: `yd-profiles-pr-${prNumber}-db`,
      description: `PR ${prNumber} Aurora 主用户密钥`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'postgres' }),
        generateStringKey: 'password',
        passwordLength: 30,
        // RDS 禁止密码包含空格、/、@、"，必须全部排除。
        excludeCharacters: ' "%+~`#$&*()|[]{}:;<>?!\'/@\\',
      },
    });
    // Express 配置要求 DB 子网组覆盖区域全部可用区（ap-southeast-2a/2b/2c）。
    const dbSubnetGroup = new rds.CfnDBSubnetGroup(this, 'ProfilesDatabaseSubnets', {
      dbSubnetGroupDescription: `PR ${prNumber} Aurora isolated subnets`,
      subnetIds: [
        ...vpc.isolatedSubnets.map((subnet) => subnet.subnetId),
        cdk.Fn.importValue('YdProfilesShared:IsolatedSubnet3'),
      ],
    });
    const databaseHandler = new nodejs.NodejsFunction(this, 'ProfilesDatabaseHandler', {
      description: `PR ${prNumber} Aurora Express 集群创建/初始化/销毁`,
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: join(currentDir, 'aurora-cluster-handler.ts'),
      handler: 'handler',
      depsLockFilePath: join(currentDir, '../package-lock.json'),
      timeout: cdk.Duration.minutes(14),
      // 运行时自带的 RDS SDK 较旧，不认识 Express 配置的 VPC 联网字段，必须打包新版 SDK。
      bundling: { externalModules: [] },
    });
    databaseHandler.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'rds:AddTagsToResource',
          'rds:CreateDBCluster',
          'rds:CreateDBInstance',
          'rds:DescribeDBClusters',
          'rds:DescribeDBInstances',
          'rds:DescribeDBParameterGroups',
          'rds:DescribeDBClusterParameterGroups',
          'rds:DescribeDBSubnetGroups',
          'rds:DeleteDBCluster',
          'rds:DeleteDBInstance',
          'rds:DisableInternetAccessGateway',
          'rds:DisableVPCNetworking',
          'rds:EnableInternetAccessGateway',
          'rds:EnableVPCNetworking',
          'rds:ListTagsForResource',
          'rds:ModifyDBCluster',
          'rds:ModifyDBInstance',
          'rds:RemoveTagsFromResource',
        ],
        resources: ['*'],
      }),
    );
    databaseSecret.grantRead(databaseHandler);
    const databaseProvider = new custom.Provider(this, 'ProfilesDatabaseProvider', {
      onEventHandler: databaseHandler,
    });
    const database = new cdk.CustomResource(this, 'ProfilesDatabase', {
      serviceToken: databaseProvider.serviceToken,
      resourceType: 'Custom::AuroraCluster',
      properties: {
        ClusterIdentifier: `yd-profiles-pr-${prNumber}-db`,
        SubnetGroupName: dbSubnetGroup.ref,
        SecurityGroupIds: [dbSecurityGroup.securityGroupId],
        SecretArn: databaseSecret.secretArn,
      },
    });
    const databaseEndpoint = database.getAttString('Endpoint');
    const dbUserRef = ecs.Secret.fromSecretsManager(databaseSecret, 'username');
    const dbPassRef = ecs.Secret.fromSecretsManager(databaseSecret, 'password');

    const taskDefinition = new ecs.FargateTaskDefinition(this, 'GoServiceTaskDefinition', {
      family: `yd-profiles-pr-${prNumber}-go`,
      cpu: 256,
      memoryLimitMiB: 512,
    });
    taskDefinition.addContainer('GoServiceContainer', {
      containerName: 'go-service',
      image: ecs.ContainerImage.fromEcrRepository(repository, imageTag),
      portMappings: [{ containerPort: 8080, protocol: ecs.Protocol.TCP }],
      environment: {
        PORT: '8080',
        DB_HOST: databaseEndpoint,
        DB_PORT: '5432',
        DB_NAME: 'postgres',
        DB_SSL: 'true',
        DB_SSL_MODE: 'verify-full',
        AUTO_MIGRATE: 'true',
      },
      secrets: {
        DB_USER: dbUserRef,
        DB_PASSWORD: dbPassRef,
      },
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: `yd-pr-${prNumber}-go` }),
    });

    const loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'GoServiceAlb', {
      vpc,
      internetFacing: false,
      securityGroup: albSecurityGroup,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      loadBalancerName: `yd-pr-${prNumber}-go-alb`,
    });
    const targetGroup = new elbv2.ApplicationTargetGroup(this, 'GoServiceTargetGroup', {
      vpc,
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      healthCheck: {
        path: '/healthz',
        healthyHttpCodes: '200',
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
      },
      deregistrationDelay: cdk.Duration.seconds(15),
    });
    loadBalancer.addListener('HttpListener', {
      port: 80,
      protocol: elbv2.ApplicationProtocol.HTTP,
      defaultTargetGroups: [targetGroup],
    });

    const goService = new ecs.FargateService(this, 'GoService', {
      cluster,
      taskDefinition,
      serviceName: `yd-pr-${prNumber}-go-service`,
      desiredCount: 1,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [goSecurityGroup],
      cloudMapOptions: {
        // 每个 PR 使用独立 CloudMap 服务名，避免多 PR 环境同名冲突。
        name: `go-service-pr-${prNumber}`,
        cloudMapNamespace: namespace,
        dnsRecordType: servicediscovery.DnsRecordType.A,
        dnsTtl: cdk.Duration.seconds(30),
      },
      circuitBreaker: { rollback: true },
      minHealthyPercent: 50,
      maxHealthyPercent: 200,
    });
    goService.attachToApplicationTargetGroup(targetGroup);

    const adminKeySecret = new secretsmanager.Secret(this, 'AdminApiKeySecret', {
      secretName: `yd-profiles-pr-${prNumber}-admin-key`,
      description: `PR ${prNumber} 写入接口 X-Admin-Key 密钥`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'admin' }),
        generateStringKey: 'key',
        passwordLength: 32,
        excludePunctuation: true,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const adminKey = adminKeySecret.secretValueFromJson('key').unsafeUnwrap();
    const blacklistIpSetName = `yd-profiles-pr-${prNumber}-blacklist`;
    const businessBlacklistIpSet = new wafv2.CfnIPSet(this, 'BusinessBlacklistIpSet', {
      name: blacklistIpSetName,
      scope: 'REGIONAL',
      ipAddressVersion: 'IPV4',
      // RFC 5737 TEST-NET-1 占位地址：WAF IPSet 需非空，接口层读取时会过滤该地址。
      addresses: ['192.0.2.1/32'],
    });
    const securityEventBus = new events.EventBus(this, 'SecurityEventBus', {
      eventBusName: `yd-profiles-pr-${prNumber}-security-bus`,
    });
    const canaryName = `yd-profiles-pr-${prNumber}-canary`;
    const wafMetrics = `ydProfilesPr${prNumber}Waf`;
    const apiFunction = new nodejs.NodejsFunction(this, 'ProfilesApiFunction', {
      functionName: `yd-profiles-pr-${prNumber}-api`,
      description: `PR ${prNumber} GitHub 人员 API：经内部 ALB 读取 Go 数据服务`,
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: join(currentDir, '../../../apps/server/src/handler.ts'),
      handler: 'handler',
      depsLockFilePath: join(currentDir, '../../../apps/server/package-lock.json'),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [lambdaSecurityGroup],
      environment: {
        GO_SERVICE_URL: `http://${loadBalancer.loadBalancerDnsName}`,
        ADMIN_API_KEY: adminKey,
        CORS_ORIGIN: '*',
        SECURITY_EVENT_BUS_NAME: securityEventBus.eventBusName,
        BUSINESS_BLACKLIST_IP_SET_NAME: blacklistIpSetName,
        BUSINESS_BLACKLIST_IP_SET_ID: businessBlacklistIpSet.attrId,
        SECURITY_METRICS_MODE: 'aws',
        WAF_WEB_ACL_NAME: `yd-profiles-pr-${prNumber}-waf`,
        WAF_METRICS_PREFIX: wafMetrics,
        CANARY_NAME: canaryName,
      },
      bundling: {
        minify: false,
        sourceMap: false,
        externalModules: ['pg-native'],
      },
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
    });
    securityEventBus.grantPutEventsTo(apiFunction);
    apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['wafv2:GetIPSet'],
        resources: [businessBlacklistIpSet.attrArn],
      }),
    );
    apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['cloudwatch:GetMetricStatistics'],
        resources: ['*'],
      }),
    );

    const blacklistStateTable = new dynamodb.Table(this, 'BusinessBlacklistStateTable', {
      tableName: `yd-profiles-pr-${prNumber}-blacklist-state`,
      partitionKey: { name: 'ip', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const blacklistHandler = new nodejs.NodejsFunction(this, 'BusinessBlacklistFunction', {
      functionName: `yd-profiles-pr-${prNumber}-blacklist`,
      description: `PR ${prNumber} 消费 EventBridge 业务黑名单事件并更新 WAF IPSet`,
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: join(currentDir, '../../../apps/server/src/blacklist-handler.ts'),
      handler: 'handler',
      depsLockFilePath: join(currentDir, '../../../apps/server/package-lock.json'),
      environment: {
        BUSINESS_BLACKLIST_IP_SET_NAME: blacklistIpSetName,
        BUSINESS_BLACKLIST_IP_SET_ID: businessBlacklistIpSet.attrId,
        BLACKLIST_STATE_TABLE: blacklistStateTable.tableName,
      },
      bundling: {
        minify: false,
        sourceMap: false,
        externalModules: ['pg-native'],
      },
      timeout: cdk.Duration.seconds(15),
      memorySize: 128,
    });
    blacklistHandler.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['wafv2:GetIPSet', 'wafv2:UpdateIPSet'],
        resources: [businessBlacklistIpSet.attrArn],
      }),
    );
    blacklistStateTable.grant(blacklistHandler, 'dynamodb:UpdateItem');
    const blacklistDlq = new sqs.Queue(this, 'BusinessBlacklistDlq', {
      queueName: `yd-profiles-pr-${prNumber}-blacklist-dlq`,
      retentionPeriod: cdk.Duration.days(14),
    });
    blacklistDlq.grantSendMessages(blacklistHandler);
    blacklistHandler.configureAsyncInvoke({
      maxEventAge: cdk.Duration.hours(1),
      retryAttempts: 2,
      onFailure: new destinations.SqsDestination(blacklistDlq),
    });
    new events.Rule(this, 'BusinessBlacklistRule', {
      ruleName: `yd-profiles-pr-${prNumber}-business-blacklist`,
      eventBus: securityEventBus,
      eventPattern: {
        source: ['yd.profiles.security'],
        detailType: ['BusinessBlacklistUpdated'],
      },
      targets: [
        new targets.LambdaFunction(blacklistHandler, {
          deadLetterQueue: blacklistDlq,
          retryAttempts: 3,
        }),
      ],
    });

    // 区域 WAF 仅支持关联 API Gateway REST API stage，HTTP API 无法直接关联。
    // 站点自身已有 CloudFront，REST API 必须为 REGIONAL，避免双层 CloudFront 改变 X-Forwarded-For。
    const restApi = new apigw.RestApi(this, 'ProfilesRestApi', {
      restApiName: `yd-profiles-pr-${prNumber}-api`,
      endpointTypes: [apigw.EndpointType.REGIONAL],
      deployOptions: { stageName: 'prod' },
    });
    const corsPreflight: apigw.CorsOptions = {
      allowOrigins: ['*'],
      allowHeaders: ['Content-Type', 'X-Admin-Key'],
      allowMethods: apigw.Cors.ALL_METHODS,
    };
    const integration = new apigw.LambdaIntegration(apiFunction);
    restApi.root.addCorsPreflight(corsPreflight);
    restApi.root.addMethod('ANY', integration);
    const proxy = restApi.root.addProxy({
      defaultIntegration: integration,
      anyMethod: true,
    });
    proxy.addCorsPreflight(corsPreflight);

    const canaryTokenSecret = new secretsmanager.Secret(this, 'CanaryTokenSecret', {
      secretName: `yd-profiles-pr-${prNumber}-canary-token`,
      description: `PR ${prNumber} Synthetics Canary 请求头 x-yd-canary-token 加白密钥`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'canary' }),
        generateStringKey: 'token',
        passwordLength: 32,
        excludePunctuation: true,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const canaryToken = canaryTokenSecret.secretValueFromJson('token').unsafeUnwrap();
    const canaryScript = `
const https = require('https');
const API_URL = process.env.API_URL;
const TOKEN = process.env.CANARY_ALLOW_TOKEN;
function fetchUrl(url) {
  return new Promise(function (resolve, reject) {
    const req = https.get(url, { headers: { 'x-yd-canary-token': TOKEN } }, function (res) {
      let body = '';
      res.on('data', function (chunk) { body += chunk; });
      res.on('end', function () { resolve({ status: res.statusCode, body: body }); });
    });
    req.on('error', reject);
    req.setTimeout(10000, function () { req.destroy(new Error('request timeout')); });
  });
}
exports.handler = async function () {
  for (let i = 0; i < 5; i += 1) {
    const res = await fetchUrl(API_URL);
    if (res.status !== 200) throw new Error('API HTTP ' + res.status);
    const parsed = JSON.parse(res.body);
    if (!Array.isArray(parsed.items)) throw new Error('API 响应缺少 items 数组');
  }
};
`;
    const profilesCanary = new synthetics.Canary(this, 'ProfilesCanary', {
      canaryName,
      runtime: synthetics.Runtime.SYNTHETICS_NODEJS_PUPPETEER_9_1,
      test: synthetics.Test.custom({
        code: synthetics.Code.fromInline(canaryScript),
        handler: 'index.handler',
      }),
      schedule: synthetics.Schedule.rate(cdk.Duration.minutes(1)),
      startAfterCreation: true,
      environmentVariables: {
        API_URL: restApi.urlForPath('/profiles'),
        CANARY_ALLOW_TOKEN: canaryToken,
      },
    });
    new cloudwatch.Alarm(this, 'CanaryFailureAlarm', {
      alarmName: `yd-profiles-pr-${prNumber}-canary-failure`,
      alarmDescription: `PR ${prNumber} Synthetics Canary 成功率低于 90%`,
      metric: new cloudwatch.Metric({
        namespace: 'CloudWatchSynthetics',
        metricName: 'SuccessPercent',
        dimensionsMap: { CanaryName: profilesCanary.canaryName },
        statistic: 'Average',
        period: cdk.Duration.minutes(1),
      }),
      threshold: 90,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    });

    // 规则指标后缀与 apps/server/src/security/metrics.ts 的 WAF_RULE_METRIC_SUFFIXES 保持一致。
    const managedRuleGroups = [
      { name: 'AWSManagedRulesCommonRuleSet', suffix: 'Common' },
      { name: 'AWSManagedRulesKnownBadInputsRuleSet', suffix: 'KnownBadInputs' },
      { name: 'AWSManagedRulesSQLiRuleSet', suffix: 'Sqli' },
      { name: 'AWSManagedRulesLinuxRuleSet', suffix: 'Linux' },
      { name: 'AWSManagedRulesAdminProtectionRuleSet', suffix: 'AdminProtection' },
      { name: 'AWSManagedRulesAmazonIpReputationList', suffix: 'IpReputation' },
      { name: 'AWSManagedRulesAnonymousIpList', suffix: 'AnonymousIp' },
    ];
    const managedRules = managedRuleGroups.map(({ name, suffix }, index) => ({
      name,
      priority: 10 + index,
      overrideAction: { none: {} },
      statement: {
        managedRuleGroupStatement: {
          name,
          vendorName: 'AWS',
        },
      },
      visibilityConfig: {
        cloudWatchMetricsEnabled: true,
        metricName: `${wafMetrics}${suffix}`,
        sampledRequestsEnabled: true,
      },
    }));
    const webAcl = new wafv2.CfnWebACL(this, 'ProfilesWebAcl', {
      name: `yd-profiles-pr-${prNumber}-waf`,
      scope: 'REGIONAL',
      defaultAction: { allow: {} },
      visibilityConfig: {
        cloudWatchMetricsEnabled: true,
        metricName: wafMetrics,
        sampledRequestsEnabled: true,
      },
      rules: [
        {
          name: 'AllowCanary',
          priority: 0,
          action: { allow: {} },
          statement: {
            byteMatchStatement: {
              searchString: canaryToken,
              // CDK 对 SingleHeader 内层对象不做驼峰转 PascalCase，需直接提供 CloudFormation 的 Name 字段。
              fieldToMatch: {
                singleHeader: { Name: 'x-yd-canary-token' } as unknown as { name: string },
              },
              textTransformations: [{ priority: 0, type: 'NONE' }],
              positionalConstraint: 'EXACTLY',
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: `${wafMetrics}AllowCanary`,
            sampledRequestsEnabled: true,
          },
        },
        {
          name: 'BusinessBlacklist',
          priority: 1,
          action: { block: {} },
          statement: {
            // 同时匹配直连来源 IP 与 CloudFront 经 X-Forwarded-For 传入的访客 IP；
            // 取最右值避免客户端伪造前缀，直连时仍由第一条来源 IP 规则兜底。
            orStatement: {
              statements: [
                { ipSetReferenceStatement: { arn: businessBlacklistIpSet.attrArn } },
                {
                  ipSetReferenceStatement: {
                    arn: businessBlacklistIpSet.attrArn,
                    ipSetForwardedIpConfig: {
                      fallbackBehavior: 'NO_MATCH',
                      headerName: 'X-Forwarded-For',
                      position: 'LAST',
                    },
                  },
                },
              ],
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: `${wafMetrics}Blacklist`,
            sampledRequestsEnabled: true,
          },
        },
        ...managedRules,
        {
          name: 'RateLimitPerIp',
          priority: 20,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              aggregateKeyType: 'IP',
              limit: 2000,
            },
          },
          visibilityConfig: {
            cloudWatchMetricsEnabled: true,
            metricName: `${wafMetrics}Rate`,
            sampledRequestsEnabled: true,
          },
        },
      ],
    });
    new wafv2.CfnWebACLAssociation(this, 'ProfilesWebAclAssociation', {
      resourceArn: `arn:${this.partition}:apigateway:${this.region}::/restapis/${restApi.restApiId}/stages/${restApi.deploymentStage.stageName}`,
      webAclArn: webAcl.attrArn,
    });

    const webBucket = new s3.Bucket(this, 'WebBucket', {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
    });

    // Next.js 静态导出启用 trailingSlash，子路径如 /security/ 需重写到 /security/index.html。
    const webRewriteFunction = new cloudfront.Function(this, 'WebRewriteFunction', {
      functionName: `yd-profiles-pr-${prNumber}-web-rewrite`,
      comment: '静态导出目录路径补齐 index.html',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        [
          'function handler(event) {',
          '  var request = event.request;',
          '  var uri = request.uri;',
          "  if (uri.endsWith('/')) { request.uri = uri + 'index.html'; }",
          "  else if (uri.indexOf('.') === -1) { request.uri = uri + '/index.html'; }",
          '  return request;',
          '}',
        ].join('\n'),
      ),
    });
    const distribution = new cloudfront.Distribution(this, 'WebDistribution', {
      comment: `yd-profiles-pr-${prNumber} 前端与 /api 转发`,
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
        functionAssociations: [
          {
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            function: webRewriteFunction,
          },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(
            `${restApi.restApiId}.execute-api.${this.region}.amazonaws.com`,
            {
              protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
              originPath: '/prod',
            },
          ),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          compress: true,
        },
      },
    });

    const webAssetPath = props.webAssetPath ?? join(currentDir, '../../../apps/app-view/out');
    new s3deploy.BucketDeployment(this, 'DeployWeb', {
      sources: [s3deploy.Source.asset(webAssetPath)],
      destinationBucket: webBucket,
      distribution,
      distributionPaths: ['/*'],
      prune: true,
    });

    this.apiFunction = apiFunction;
    this.loadBalancer = loadBalancer;
    this.database = database;
    this.distribution = distribution;

    new cdk.CfnOutput(this, 'CloudFrontUrl', { value: `https://${distribution.distributionDomainName}` });
    new cdk.CfnOutput(this, 'ApiUrl', { value: restApi.url });
    new cdk.CfnOutput(this, 'GoServiceAlbDns', { value: loadBalancer.loadBalancerDnsName });
    new cdk.CfnOutput(this, 'GoServiceRepositoryUri', { value: repository.repositoryUri });
    new cdk.CfnOutput(this, 'AdminApiKeySecretName', { value: adminKeySecret.secretName });
    new cdk.CfnOutput(this, 'DatabaseEndpoint', { value: databaseEndpoint });
    new cdk.CfnOutput(this, 'SecurityEventBusName', {
      value: securityEventBus.eventBusName,
    });
    new cdk.CfnOutput(this, 'CanaryName', { value: profilesCanary.canaryName });
  }
}
