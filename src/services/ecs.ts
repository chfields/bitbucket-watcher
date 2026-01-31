import {
  ECSClient,
  ListClustersCommand,
  ListServicesCommand,
  DescribeServicesCommand,
  Service,
  Deployment
} from '@aws-sdk/client-ecs';
import { fromSSO } from '@aws-sdk/credential-providers';
import { TrackedPipeline, PipelineStatus, ECSServiceConfig } from '../types';
import configManager from '../config';

interface DiscoveredService {
  cluster: string;
  services: string[];
}

class ECSService {
  private client: ECSClient | null = null;
  private lastProfile: string = '';
  private lastRegion: string = '';

  private getClient(): ECSClient {
    const awsConfig = configManager.getConfig().aws;
    const profile = awsConfig?.profile || 'default';
    const region = awsConfig?.region || 'us-east-1';

    // Recreate client if profile or region changed
    if (!this.client || this.lastProfile !== profile || this.lastRegion !== region) {
      this.client = new ECSClient({
        region,
        credentials: fromSSO({ profile })
      });
      this.lastProfile = profile;
      this.lastRegion = region;
    }

    return this.client;
  }

  async testConnection(): Promise<boolean> {
    try {
      const client = this.getClient();
      await client.send(new ListClustersCommand({ maxResults: 1 }));
      return true;
    } catch (error) {
      console.error('AWS ECS connection test failed:', error);
      return false;
    }
  }

  async discoverClusters(): Promise<string[]> {
    const client = this.getClient();
    const clusters: string[] = [];
    let nextToken: string | undefined;

    do {
      const response = await client.send(new ListClustersCommand({
        nextToken,
        maxResults: 100
      }));

      if (response.clusterArns) {
        clusters.push(...response.clusterArns);
      }
      nextToken = response.nextToken;
    } while (nextToken);

    return clusters;
  }

  async discoverServices(clusterArn: string): Promise<string[]> {
    const client = this.getClient();
    const services: string[] = [];
    let nextToken: string | undefined;

    do {
      const response = await client.send(new ListServicesCommand({
        cluster: clusterArn,
        nextToken,
        maxResults: 100
      }));

      if (response.serviceArns) {
        services.push(...response.serviceArns);
      }
      nextToken = response.nextToken;
    } while (nextToken);

    return services;
  }

  async discoverAllServices(): Promise<DiscoveredService[]> {
    const clusterArns = await this.discoverClusters();
    const results: DiscoveredService[] = [];

    await Promise.all(
      clusterArns.map(async (clusterArn) => {
        try {
          const services = await this.discoverServices(clusterArn);
          // Extract cluster name from ARN
          const clusterName = this.extractNameFromArn(clusterArn);
          // Extract service names from ARNs
          const serviceNames = services.map(arn => this.extractNameFromArn(arn));

          if (serviceNames.length > 0) {
            results.push({
              cluster: clusterName,
              services: serviceNames
            });
          }
        } catch (error) {
          console.error(`Error discovering services for cluster ${clusterArn}:`, error);
        }
      })
    );

    // Sort by cluster name
    results.sort((a, b) => a.cluster.localeCompare(b.cluster));
    return results;
  }

  async getDeployments(serviceConfigs: ECSServiceConfig[]): Promise<TrackedPipeline[]> {
    if (serviceConfigs.length === 0) {
      return [];
    }

    const client = this.getClient();
    const awsConfig = configManager.getConfig().aws;
    const region = awsConfig?.region || 'us-east-1';
    const pipelines: TrackedPipeline[] = [];

    // Group services by cluster for batch requests
    const servicesByCluster = new Map<string, ECSServiceConfig[]>();
    for (const config of serviceConfigs) {
      const existing = servicesByCluster.get(config.cluster) || [];
      existing.push(config);
      servicesByCluster.set(config.cluster, existing);
    }

    // Fetch services in parallel by cluster
    await Promise.all(
      Array.from(servicesByCluster.entries()).map(async ([cluster, configs]) => {
        try {
          const serviceNames = configs.map(c => c.service);

          // DescribeServices accepts max 10 services at a time
          for (let i = 0; i < serviceNames.length; i += 10) {
            const batch = serviceNames.slice(i, i + 10);
            const response = await client.send(new DescribeServicesCommand({
              cluster,
              services: batch
            }));

            if (response.services) {
              for (const service of response.services) {
                const config = configs.find(c => c.service === service.serviceName);
                const deployments = this.serviceToTrackedPipelines(service, cluster, region, config);
                pipelines.push(...deployments);
              }
            }
          }
        } catch (error) {
          console.error(`Error fetching ECS services for cluster ${cluster}:`, error);
        }
      })
    );

    // Sort by createdAt descending
    pipelines.sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return pipelines;
  }

  private serviceToTrackedPipelines(
    service: Service,
    cluster: string,
    region: string,
    config?: ECSServiceConfig
  ): TrackedPipeline[] {
    if (!service.deployments) {
      return [];
    }

    // Debug: log all deployments
    console.log(`ECS Service ${service.serviceName} deployments:`);
    service.deployments.forEach(d => {
      console.log(`  - status=${d.status}, rolloutState=${d.rolloutState}, taskDef=${d.taskDefinition}, running=${d.runningCount}/${d.desiredCount}`);
    });

    // Only show PRIMARY deployment (current target state) - this is the one that matters
    // If there's an IN_PROGRESS deployment anywhere, prioritize showing that
    const inProgressDeployment = service.deployments.find(d => d.rolloutState === 'IN_PROGRESS');
    const primaryDeployment = service.deployments.find(d => d.status === 'PRIMARY');
    const deployment = inProgressDeployment || primaryDeployment;

    if (!deployment) {
      return [];
    }

    const displayName = config?.displayName || `${cluster}/${service.serviceName}`;
    const taskDefParts = deployment.taskDefinition?.split('/') || [];
    const taskDefName = taskDefParts[taskDefParts.length - 1] || 'unknown';

    return [{
      uuid: deployment.id || `ecs-${service.serviceName}-${deployment.createdAt?.getTime()}`,
      buildNumber: this.extractRevision(deployment.taskDefinition),
      repository: displayName,
      branch: taskDefName,
      status: this.mapRolloutState(deployment.rolloutState),
      createdAt: deployment.createdAt?.toISOString() || new Date().toISOString(),
      completedAt: deployment.rolloutState === 'COMPLETED' || deployment.rolloutState === 'FAILED'
        ? new Date().toISOString()
        : undefined,
      url: this.buildConsoleUrl(region, cluster, service.serviceName || ''),
      source: 'ecs' as const
    }];
  }

  private mapRolloutState(state?: string): PipelineStatus {
    switch (state) {
      case 'COMPLETED':
        return 'successful';
      case 'FAILED':
        return 'failed';
      case 'IN_PROGRESS':
        return 'in_progress';
      default:
        return 'pending';
    }
  }

  private extractNameFromArn(arn: string): string {
    // ARN format: arn:aws:ecs:region:account:resource-type/resource-name
    // or: arn:aws:ecs:region:account:resource-type/cluster-name/resource-name
    const parts = arn.split('/');
    return parts[parts.length - 1];
  }

  private extractRevision(taskDefinition?: string): number {
    if (!taskDefinition) return 0;
    // Task definition format: family:revision or arn ending in family:revision
    const match = taskDefinition.match(/:(\d+)$/);
    return match ? parseInt(match[1], 10) : 0;
  }

  private buildConsoleUrl(region: string, cluster: string, service: string): string {
    return `https://${region}.console.aws.amazon.com/ecs/v2/clusters/${cluster}/services/${service}/deployments`;
  }

  isConfigured(): boolean {
    const awsConfig = configManager.getConfig().aws;
    return !!(
      awsConfig?.enabled &&
      awsConfig?.profile &&
      awsConfig?.region &&
      awsConfig?.services &&
      awsConfig.services.length > 0
    );
  }

  clearClient(): void {
    this.client = null;
    this.lastProfile = '';
    this.lastRegion = '';
  }
}

export const ecsService = new ECSService();
export default ecsService;
