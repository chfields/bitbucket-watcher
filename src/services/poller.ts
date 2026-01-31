import { EventEmitter } from 'events';
import {
  TrackedPipeline,
  PipelineStateChange,
  PipelineStatus,
  TrayIconState
} from '../types';
import configManager from '../config';
import bitbucketClient from './bitbucket';
import ecsService from './ecs';
import notificationService from './notifier';

interface PollerEvents {
  'pipeline-change': (change: PipelineStateChange) => void;
  'pipelines-updated': (pipelines: TrackedPipeline[]) => void;
  'icon-change': (state: TrayIconState) => void;
  'error': (error: Error) => void;
}

declare interface PipelinePoller {
  on<U extends keyof PollerEvents>(event: U, listener: PollerEvents[U]): this;
  emit<U extends keyof PollerEvents>(event: U, ...args: Parameters<PollerEvents[U]>): boolean;
}

class PipelinePoller extends EventEmitter {
  private pollTimer: NodeJS.Timeout | null = null;
  private isPaused: boolean = false;
  private isPolling: boolean = false;
  private pipelines: TrackedPipeline[] = [];
  private lastError: Error | null = null;

  constructor() {
    super();
    // Load cached pipelines on startup
    this.pipelines = configManager.getRecentPipelines();
  }

  start(): void {
    if (this.pollTimer) {
      return; // Already running
    }

    console.log('Starting pipeline poller');
    this.scheduleNextPoll(0); // Poll immediately on start
  }

  stop(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    console.log('Pipeline poller stopped');
  }

  pause(): void {
    this.isPaused = true;
    console.log('Pipeline poller paused');
  }

  resume(): void {
    this.isPaused = false;
    console.log('Pipeline poller resumed');
    this.scheduleNextPoll(0); // Poll immediately on resume
  }

  togglePause(): boolean {
    if (this.isPaused) {
      this.resume();
    } else {
      this.pause();
    }
    return this.isPaused;
  }

  isPausedState(): boolean {
    return this.isPaused;
  }

  async refresh(): Promise<void> {
    await this.poll();
  }

  getPipelines(): TrackedPipeline[] {
    return this.pipelines;
  }

  getLastError(): Error | null {
    return this.lastError;
  }

  private scheduleNextPoll(delay?: number): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
    }

    const interval = delay ?? configManager.getPollingInterval();
    this.pollTimer = setTimeout(() => this.poll(), interval);
  }

  private async poll(): Promise<void> {
    if (this.isPaused || this.isPolling) {
      this.scheduleNextPoll();
      return;
    }

    if (!configManager.isConfigured()) {
      console.log('Not configured, skipping poll');
      this.scheduleNextPoll();
      return;
    }

    if (bitbucketClient.isRateLimited()) {
      console.log('Rate limited, skipping poll');
      this.scheduleNextPoll();
      return;
    }

    this.isPolling = true;
    this.lastError = null;

    try {
      console.log('Polling pipelines...');

      // Fetch from both sources in parallel
      const [bitbucketPipelines, ecsPipelines] = await Promise.all([
        configManager.isBitbucketConfigured()
          ? bitbucketClient.getAllConfiguredPipelines()
          : Promise.resolve([]),
        configManager.isAWSConfigured()
          ? ecsService.getDeployments(configManager.getConfig().aws?.services || [])
          : Promise.resolve([])
      ]);

      // Tag Bitbucket pipelines with source
      const taggedBitbucketPipelines = bitbucketPipelines.map(p => ({
        ...p,
        source: 'bitbucket' as const
      }));

      // Merge and sort by createdAt
      const newPipelines = [...taggedBitbucketPipelines, ...ecsPipelines]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      // Debug: log first 15 pipelines with source
      console.log('Pipeline order (first 15):');
      newPipelines.slice(0, 15).forEach((p, i) => {
        console.log(`  ${i + 1}. [${p.source || 'bitbucket'}] ${p.repository} - ${p.createdAt}`);
      });

      // Detect changes
      const changes = this.detectChanges(newPipelines);

      // Update stored pipelines
      this.pipelines = newPipelines;
      configManager.setRecentPipelines(newPipelines);

      // Emit events for changes
      for (const change of changes) {
        this.emit('pipeline-change', change);
        notificationService.notify(change);

        // Update seen status
        configManager.setSeenPipelineStatus(change.pipeline.uuid, change.newStatus);
      }

      // Emit updated pipelines
      this.emit('pipelines-updated', this.pipelines);

      // Determine icon state
      const iconState = this.determineIconState(this.pipelines);
      console.log('Determined icon state:', iconState);
      this.emit('icon-change', iconState);

      // Cleanup old seen pipelines periodically
      configManager.cleanupSeenPipelines();

      console.log(`Poll complete. ${this.pipelines.length} pipelines, ${changes.length} changes`);
    } catch (error) {
      console.error('Poll error:', error);
      this.lastError = error instanceof Error ? error : new Error(String(error));
      this.emit('error', this.lastError);
    } finally {
      this.isPolling = false;
      this.scheduleNextPoll();
    }
  }

  private detectChanges(newPipelines: TrackedPipeline[]): PipelineStateChange[] {
    const changes: PipelineStateChange[] = [];

    for (const pipeline of newPipelines) {
      const previousStatus = configManager.getPreviousStatus(pipeline.uuid);

      if (previousStatus !== pipeline.status) {
        changes.push({
          pipeline,
          previousStatus: previousStatus as PipelineStatus | undefined,
          newStatus: pipeline.status
        });
      }
    }

    return changes;
  }

  private determineIconState(pipelines: TrackedPipeline[]): TrayIconState {
    if (pipelines.length === 0) {
      return 'idle';
    }

    // Check for any running builds
    const hasRunning = pipelines.some(p =>
      p.status === 'in_progress' || p.status === 'pending'
    );
    if (hasRunning) {
      return 'running';
    }

    // Group pipelines by repo+branch, get most recent for each
    const latestByBranch = this.getLatestPipelinesByBranch(pipelines);

    // Debug: log latest by branch
    console.log('Latest pipelines by branch:');
    for (const [key, p] of latestByBranch) {
      console.log(`  ${key}: #${p.buildNumber} ${p.status}`);
    }

    // Check if any branch's latest build is a failure
    const hasUnresolvedFailure = Array.from(latestByBranch.values()).some(p =>
      p.status === 'failed' || p.status === 'stopped' ||
      p.status === 'expired' || p.status === 'halted'
    );
    if (hasUnresolvedFailure) {
      return 'failed';
    }

    // Check if any branch has a recent success
    const hasSuccess = Array.from(latestByBranch.values()).some(p =>
      p.status === 'successful'
    );
    if (hasSuccess) {
      return 'success';
    }

    return 'idle';
  }

  private getLatestPipelinesByBranch(pipelines: TrackedPipeline[]): Map<string, TrackedPipeline> {
    const latestByBranch = new Map<string, TrackedPipeline>();

    for (const pipeline of pipelines) {
      const key = `${pipeline.repository}:${pipeline.branch}`;
      const existing = latestByBranch.get(key);

      if (!existing || new Date(pipeline.createdAt) > new Date(existing.createdAt)) {
        latestByBranch.set(key, pipeline);
      }
    }

    return latestByBranch;
  }
}

export const pipelinePoller = new PipelinePoller();
export default pipelinePoller;
