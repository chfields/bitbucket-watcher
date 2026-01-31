import Store from 'electron-store';
import { AppConfig, DEFAULT_CONFIG, TrackedPipeline } from './types';

interface StoreSchema {
  config: AppConfig;
  seenPipelines: Record<string, string>;
  recentPipelines: TrackedPipeline[];
}

class ConfigManager {
  private store: Store<StoreSchema>;

  constructor() {
    this.store = new Store<StoreSchema>({
      name: 'bitbucket-watcher-config',
      defaults: {
        config: DEFAULT_CONFIG,
        seenPipelines: {},
        recentPipelines: []
      }
    });
  }

  getConfig(): AppConfig {
    return this.store.get('config', DEFAULT_CONFIG);
  }

  setConfig(config: Partial<AppConfig>): void {
    const currentConfig = this.getConfig();
    this.store.set('config', { ...currentConfig, ...config });
  }

  getCredentials() {
    return this.getConfig().credentials;
  }

  setCredentials(username: string, appPassword: string): void {
    this.setConfig({
      credentials: { username, appPassword }
    });
  }

  getRepositories(): string[] {
    return this.getConfig().repositories;
  }

  setRepositories(repositories: string[]): void {
    this.setConfig({ repositories });
  }

  addRepository(repo: string): void {
    const repos = this.getRepositories();
    if (!repos.includes(repo)) {
      this.setRepositories([...repos, repo]);
    }
  }

  removeRepository(repo: string): void {
    const repos = this.getRepositories();
    this.setRepositories(repos.filter(r => r !== repo));
  }

  getPollingInterval(): number {
    return this.getConfig().pollingIntervalSeconds * 1000;
  }

  setPollingInterval(seconds: number): void {
    this.setConfig({ pollingIntervalSeconds: Math.max(10, seconds) });
  }

  getNotificationSettings() {
    return this.getConfig().notifications;
  }

  setNotificationSettings(settings: Partial<AppConfig['notifications']>): void {
    const current = this.getNotificationSettings();
    this.setConfig({
      notifications: { ...current, ...settings }
    });
  }

  // Pipeline state tracking (for detecting changes)
  getSeenPipelines(): Record<string, string> {
    return this.store.get('seenPipelines', {});
  }

  setSeenPipelineStatus(uuid: string, status: string): void {
    const seen = this.getSeenPipelines();
    seen[uuid] = status;
    this.store.set('seenPipelines', seen);
  }

  getPreviousStatus(uuid: string): string | undefined {
    return this.getSeenPipelines()[uuid];
  }

  // Recent pipelines for display
  getRecentPipelines(): TrackedPipeline[] {
    return this.store.get('recentPipelines', []);
  }

  setRecentPipelines(pipelines: TrackedPipeline[]): void {
    // Keep only the most recent 50 pipelines
    this.store.set('recentPipelines', pipelines.slice(0, 50));
  }

  // Cleanup old seen pipelines (keep last 200)
  cleanupSeenPipelines(): void {
    const seen = this.getSeenPipelines();
    const uuids = Object.keys(seen);
    if (uuids.length > 200) {
      const toKeep = uuids.slice(-200);
      const newSeen: Record<string, string> = {};
      toKeep.forEach(uuid => {
        newSeen[uuid] = seen[uuid];
      });
      this.store.set('seenPipelines', newSeen);
    }
  }

  isConfigured(): boolean {
    const config = this.getConfig();
    const bitbucketConfigured = !!(
      config.credentials.username &&
      config.credentials.appPassword &&
      config.repositories.length > 0
    );
    const awsConfigured = !!(
      config.aws?.enabled &&
      config.aws?.profile &&
      config.aws?.region &&
      config.aws?.services &&
      config.aws.services.length > 0
    );
    return bitbucketConfigured || awsConfigured;
  }

  isBitbucketConfigured(): boolean {
    const config = this.getConfig();
    return !!(
      config.credentials.username &&
      config.credentials.appPassword &&
      config.repositories.length > 0
    );
  }

  isAWSConfigured(): boolean {
    const config = this.getConfig();
    return !!(
      config.aws?.enabled &&
      config.aws?.profile &&
      config.aws?.region &&
      config.aws?.services &&
      config.aws.services.length > 0
    );
  }

  resetConfig(): void {
    this.store.clear();
  }

  getStorePath(): string {
    return this.store.path;
  }
}

export const configManager = new ConfigManager();
export default configManager;
