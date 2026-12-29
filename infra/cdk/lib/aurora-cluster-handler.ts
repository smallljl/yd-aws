import {
  CreateDBClusterCommand,
  DeleteDBClusterCommand,
  DeleteDBInstanceCommand,
  DescribeDBClustersCommand,
  DescribeDBInstancesCommand,
  ModifyDBClusterCommand,
  RDSClient,
  type DBCluster,
} from '@aws-sdk/client-rds';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const rds = new RDSClient({});
const secrets = new SecretsManagerClient({});

interface AuroraClusterEvent {
  RequestType: 'Create' | 'Update' | 'Delete';
  PhysicalResourceId?: string;
  ResourceProperties: {
    ClusterIdentifier: string;
    SubnetGroupName: string;
    SecurityGroupIds: string[];
    SecretArn: string;
  };
}

interface AuroraClusterResponse {
  PhysicalResourceId: string;
  Data: {
    ClusterIdentifier: string;
    Endpoint: string;
    Port: string;
  };
}

const WAIT_TIMEOUT_MS = 10 * 60 * 1000;
const POLL_INTERVAL_MS = 10 * 1000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function isNotFound(error: unknown): boolean {
  return error instanceof Error && error.name === 'DBClusterNotFoundFault';
}

async function describeCluster(clusterId: string): Promise<DBCluster | undefined> {
  try {
    const output = await rds.send(
      new DescribeDBClustersCommand({ DBClusterIdentifier: clusterId }),
    );
    return output.DBClusters?.[0];
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

async function waitForCluster(
  clusterId: string,
  predicate: (cluster: DBCluster) => boolean,
  label: string,
): Promise<DBCluster> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  let lastStatus = 'unknown';
  while (Date.now() < deadline) {
    const cluster = await describeCluster(clusterId);
    if (cluster) {
      lastStatus = `status=${cluster.Status ?? 'unknown'}, vpc=${String(cluster.VPCNetworkingEnabled)}`;
      if (predicate(cluster)) return cluster;
    } else {
      lastStatus = 'not-found';
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`等待 Aurora 集群 ${clusterId} ${label} 超时，最后状态: ${lastStatus}`);
}

async function readPassword(secretArn: string): Promise<string> {
  const output = await secrets.send(new GetSecretValueCommand({ SecretId: secretArn }));
  if (!output.SecretString) throw new Error(`Aurora 密钥 ${secretArn} 缺少 SecretString`);
  const parsed = JSON.parse(output.SecretString) as { password?: string };
  if (!parsed.password) throw new Error(`Aurora 密钥 ${secretArn} 缺少 password`);
  return parsed.password;
}

async function applyPassword(clusterId: string, secretArn: string): Promise<DBCluster> {
  const password = await readPassword(secretArn);
  await rds.send(
    new ModifyDBClusterCommand({
      DBClusterIdentifier: clusterId,
      MasterUserPassword: password,
      EnableIAMDatabaseAuthentication: false,
      ApplyImmediately: true,
    }),
  );
  return waitForCluster(
    clusterId,
    (cluster) =>
      cluster.Status === 'available' && !cluster.PendingModifiedValues?.MasterUserPassword,
    '密码生效',
  );
}

async function createOrEnsureCluster(event: AuroraClusterEvent): Promise<AuroraClusterResponse> {
  const {
    ClusterIdentifier: clusterId,
    SubnetGroupName,
    SecurityGroupIds,
    SecretArn,
  } = event.ResourceProperties;
  let cluster = await describeCluster(clusterId);
  if (!cluster) {
    await rds.send(
      new CreateDBClusterCommand({
        DBClusterIdentifier: clusterId,
        Engine: 'aurora-postgresql',
        MasterUsername: 'postgres',
        DBSubnetGroupName: SubnetGroupName,
        VpcSecurityGroupIds: SecurityGroupIds,
        ServerlessV2ScalingConfiguration: { MinCapacity: 0.5, MaxCapacity: 2 },
        WithExpressConfiguration: true,
        EnableVPCNetworking: true,
        EnableInternetAccessGateway: false,
        NetworkType: 'IPv4',
        BackupRetentionPeriod: 1,
        DeletionProtection: false,
        CopyTagsToSnapshot: true,
      }),
    );
    cluster = await waitForCluster(
      clusterId,
      (item) => item.Status === 'available' && item.VPCNetworkingEnabled === true,
      '就绪并进入 VPC',
    );
  } else if (cluster.Status !== 'available') {
    cluster = await waitForCluster(clusterId, (item) => item.Status === 'available', '就绪');
  }
  cluster = await applyPassword(clusterId, SecretArn);
  if (!cluster.Endpoint) throw new Error(`Aurora 集群 ${clusterId} 缺少 Endpoint`);
  return {
    PhysicalResourceId: clusterId,
    Data: {
      ClusterIdentifier: clusterId,
      Endpoint: cluster.Endpoint,
      Port: String(cluster.Port ?? 5432),
    },
  };
}

async function waitForInstancesGone(clusterId: string): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const output = await rds.send(
      new DescribeDBInstancesCommand({ Filters: [{ Name: 'db-cluster-id', Values: [clusterId] }] }),
    );
    if (!output.DBInstances || output.DBInstances.length === 0) return;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`等待 Aurora 集群 ${clusterId} 实例删除超时`);
}

async function waitForClusterGone(clusterId: string): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const cluster = await describeCluster(clusterId);
    if (!cluster) return;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`等待 Aurora 集群 ${clusterId} 删除超时`);
}

async function deleteCluster(clusterId: string): Promise<void> {
  const cluster = await describeCluster(clusterId);
  if (!cluster) return;
  const instances = await rds.send(
    new DescribeDBInstancesCommand({ Filters: [{ Name: 'db-cluster-id', Values: [clusterId] }] }),
  );
  for (const instance of instances.DBInstances ?? []) {
    if (!instance.DBInstanceIdentifier) continue;
    try {
      await rds.send(
        new DeleteDBInstanceCommand({
          DBInstanceIdentifier: instance.DBInstanceIdentifier,
          SkipFinalSnapshot: true,
          DeleteAutomatedBackups: true,
        }),
      );
    } catch (error) {
      if (!(error instanceof Error && error.name === 'DBInstanceNotFoundFault')) throw error;
    }
  }
  await waitForInstancesGone(clusterId);
  try {
    await rds.send(
      new DeleteDBClusterCommand({ DBClusterIdentifier: clusterId, SkipFinalSnapshot: true }),
    );
  } catch (error) {
    if (!isNotFound(error)) throw error;
    return;
  }
  await waitForClusterGone(clusterId);
}

export async function handler(
  event: AuroraClusterEvent,
): Promise<AuroraClusterResponse | void> {
  const clusterId = event.PhysicalResourceId ?? event.ResourceProperties.ClusterIdentifier;
  if (event.RequestType === 'Delete') {
    await deleteCluster(clusterId);
    return;
  }
  return createOrEnsureCluster(event);
}
