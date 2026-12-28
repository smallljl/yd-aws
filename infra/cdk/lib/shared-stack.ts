import * as cdk from 'aws-cdk-lib';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as servicediscovery from 'aws-cdk-lib/aws-servicediscovery';
import type { Construct } from 'constructs';

/** 共享栈：单 PR 环境共用的 VPC、ECR、ECS 集群、CloudMap 命名空间与 CodeBuild 项目。 */
export class SharedStack extends cdk.Stack {
  public readonly vpc: ec2.Vpc;
  public readonly repository: ecr.Repository;
  public readonly cluster: ecs.Cluster;
  public readonly namespace: servicediscovery.PrivateDnsNamespace;
  public readonly codeBuildProject: codebuild.Project;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    this.vpc = new ec2.Vpc(this, 'SharedVpc', {
      vpcName: 'yd-profiles-pr-shared-vpc',
      ipAddresses: ec2.IpAddresses.cidr('10.30.0.0/16'),
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        { name: 'Public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'Private', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: 'Isolated', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    this.repository = new ecr.Repository(this, 'GoServiceRepository', {
      repositoryName: 'yd-go-service',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
      lifecycleRules: [{ maxImageCount: 20, description: '保留最近 20 个 PR 镜像' }],
    });

    this.cluster = new ecs.Cluster(this, 'GoServiceCluster', {
      clusterName: 'yd-go-service-cluster',
      vpc: this.vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    this.namespace = new servicediscovery.PrivateDnsNamespace(this, 'GoServiceNamespace', {
      name: 'yd-go.internal',
      vpc: this.vpc,
    });

    const githubOwner = String(this.node.tryGetContext('githubOwner') ?? 'yd-org');
    const githubRepo = String(this.node.tryGetContext('githubRepo') ?? 'yd-aws');
    this.codeBuildProject = new codebuild.Project(this, 'PrEnvironmentProject', {
      projectName: 'yd-profiles-pr-env',
      description: '单 PR 环境：测试、构建 Go 镜像推送 ECR、CDK 部署/销毁前端到后端到 Go',
      source: codebuild.Source.gitHub({
        owner: githubOwner,
        repo: githubRepo,
        branchOrRef: 'main',
        reportBuildStatus: false,
      }),
      buildSpec: codebuild.BuildSpec.fromSourceFilename('infra/cdk/buildspec/pr-env.yml'),
      environment: {
        buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
        computeType: codebuild.ComputeType.MEDIUM,
        privileged: true,
        environmentVariables: {
          AWS_REGION: { value: this.region },
          ACTION: { value: 'deploy' },
          PR_NUMBER: { value: '0' },
          IMAGE_TAG: { value: 'latest' },
        },
      },
      timeout: cdk.Duration.minutes(60),
      concurrentBuildLimit: 4,
    });

    new cdk.CfnOutput(this, 'SharedVpcId', { value: this.vpc.vpcId, exportName: 'YdProfilesShared:VpcId' });
    const subnetExports: Array<[string, string, ec2.ISubnet | undefined]> = [
      ['PublicSubnet1', 'YdProfilesShared:PublicSubnet1', this.vpc.publicSubnets[0]],
      ['PublicSubnet2', 'YdProfilesShared:PublicSubnet2', this.vpc.publicSubnets[1]],
      ['PrivateSubnet1', 'YdProfilesShared:PrivateSubnet1', this.vpc.privateSubnets[0]],
      ['PrivateSubnet2', 'YdProfilesShared:PrivateSubnet2', this.vpc.privateSubnets[1]],
      ['IsolatedSubnet1', 'YdProfilesShared:IsolatedSubnet1', this.vpc.isolatedSubnets[0]],
      ['IsolatedSubnet2', 'YdProfilesShared:IsolatedSubnet2', this.vpc.isolatedSubnets[1]],
    ];
    for (const [outputName, exportName, subnet] of subnetExports) {
      if (!subnet) throw new Error(`共享 VPC 缺少子网 ${outputName}`);
      new cdk.CfnOutput(this, outputName, { value: subnet.subnetId, exportName });
    }
    new cdk.CfnOutput(this, 'GoRepositoryName', {
      value: this.repository.repositoryName,
      exportName: 'YdProfilesShared:GoRepositoryName',
    });
    new cdk.CfnOutput(this, 'GoRepositoryUri', {
      value: this.repository.repositoryUri,
      exportName: 'YdProfilesShared:GoRepositoryUri',
    });
    new cdk.CfnOutput(this, 'GoClusterName', {
      value: this.cluster.clusterName,
      exportName: 'YdProfilesShared:GoClusterName',
    });
    new cdk.CfnOutput(this, 'GoNamespaceId', {
      value: this.namespace.namespaceId,
      exportName: 'YdProfilesShared:GoNamespaceId',
    });
    new cdk.CfnOutput(this, 'GoNamespaceArn', {
      value: this.namespace.namespaceArn,
      exportName: 'YdProfilesShared:GoNamespaceArn',
    });
    new cdk.CfnOutput(this, 'GoNamespaceName', {
      value: this.namespace.namespaceName,
      exportName: 'YdProfilesShared:GoNamespaceName',
    });
    new cdk.CfnOutput(this, 'PrEnvironmentCodeBuildProject', {
      value: this.codeBuildProject.projectName,
      exportName: 'YdProfilesShared:CodeBuildProjectName',
    });
  }
}
