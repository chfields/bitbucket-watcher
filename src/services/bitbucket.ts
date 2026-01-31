import axios, { AxiosInstance, AxiosError } from 'axios';
import {
  BitbucketPipeline,
  BitbucketPipelinesResponse,
  TrackedPipeline,
  PipelineStatus
} from '../types';
import configManager from '../config';

const BITBUCKET_API_BASE = 'https://api.bitbucket.org/2.0';

class BitbucketClient {
  private client: AxiosInstance;
  private rateLimitRemaining: number = 1000;
  private rateLimitReset?: Date;

  constructor() {
    this.client = axios.create({
      baseURL: BITBUCKET_API_BASE,
      timeout: 30000,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      }
    });

    this.setupInterceptors();
  }

  private setupInterceptors(): void {
    // Response interceptor for rate limiting
    this.client.interceptors.response.use(
      (response) => {
        // Track rate limit headers
        const remaining = response.headers['x-ratelimit-remaining'];
        const reset = response.headers['x-ratelimit-reset'];

        if (remaining !== undefined) {
          this.rateLimitRemaining = parseInt(remaining, 10);
        }
        if (reset !== undefined) {
          this.rateLimitReset = new Date(parseInt(reset, 10) * 1000);
        }

        return response;
      },
      (error: AxiosError) => {
        if (error.response?.status === 429) {
          console.error('Rate limited by Bitbucket API');
          const retryAfter = error.response.headers['retry-after'];
          if (retryAfter) {
            console.log(`Retry after: ${retryAfter} seconds`);
          }
        }
        return Promise.reject(error);
      }
    );
  }

  private getAuthHeader(): string {
    const { username, appPassword } = configManager.getCredentials();
    if (!username || !appPassword) {
      throw new Error('Bitbucket credentials not configured');
    }
    const credentials = Buffer.from(`${username}:${appPassword}`).toString('base64');
    return `Basic ${credentials}`;
  }

  async testConnection(): Promise<boolean> {
    try {
      const response = await this.client.get('/user', {
        headers: {
          Authorization: this.getAuthHeader()
        }
      });
      return response.status === 200;
    } catch (error) {
      return false;
    }
  }

  async checkRepository(workspace: string, repoSlug: string): Promise<boolean> {
    try {
      await this.client.get(`/repositories/${workspace}/${repoSlug}`, {
        headers: { Authorization: this.getAuthHeader() }
      });
      return true;
    } catch (error) {
      if (error instanceof AxiosError) {
        if (error.response?.status === 404) {
          console.error(`Repository ${workspace}/${repoSlug} not found. Check the workspace and repo name.`);
        } else if (error.response?.status === 401) {
          console.error(`Authentication failed. Check username and app password.`);
        } else if (error.response?.status === 403) {
          console.error(`No access to ${workspace}/${repoSlug}. Check your permissions.`);
        }
      }
      return false;
    }
  }

  async listPipelines(
    workspace: string,
    repoSlug: string,
    limit: number = 10
  ): Promise<BitbucketPipeline[]> {
    const url = `/repositories/${workspace}/${repoSlug}/pipelines/`;
    console.log(`Fetching: ${BITBUCKET_API_BASE}${url}`);

    try {
      const response = await this.client.get<BitbucketPipelinesResponse>(
        url,
        {
          headers: {
            Authorization: this.getAuthHeader()
          },
          params: {
            sort: '-created_on',
            pagelen: limit
          }
        }
      );

      return response.data.values || [];
    } catch (error) {
      if (error instanceof AxiosError) {
        console.error(`API Error: ${error.response?.status} - ${JSON.stringify(error.response?.data)}`);
        if (error.response?.status === 401) {
          throw new Error('Authentication failed. Check your credentials.');
        }
        if (error.response?.status === 404) {
          // Check if repo exists at all
          const repoExists = await this.checkRepository(workspace, repoSlug);
          if (!repoExists) {
            throw new Error(`Repository ${workspace}/${repoSlug} not found. Verify workspace and repo name.`);
          }
          throw new Error(`Pipelines not enabled for ${workspace}/${repoSlug}.`);
        }
        if (error.response?.status === 403) {
          throw new Error(`Access denied to ${workspace}/${repoSlug}. Check app password permissions.`);
        }
      }
      throw error;
    }
  }

  async getPipeline(
    workspace: string,
    repoSlug: string,
    pipelineUuid: string
  ): Promise<BitbucketPipeline | null> {
    try {
      const response = await this.client.get<BitbucketPipeline>(
        `/repositories/${workspace}/${repoSlug}/pipelines/${pipelineUuid}`,
        {
          headers: {
            Authorization: this.getAuthHeader()
          }
        }
      );

      return response.data;
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 404) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Parse a repository path that could be in various formats:
   * - workspace/repo
   * - https://bitbucket.org/workspace/repo
   * - https://bitbucket.org/workspace/repo/src/main
   * Returns [workspace, repoSlug] or null if invalid
   */
  parseRepoPath(repoPath: string): [string, string] | null {
    let workspace: string;
    let repoSlug: string;

    // Handle URLs
    if (repoPath.includes('bitbucket.org')) {
      try {
        const url = new URL(repoPath);
        const parts = url.pathname.split('/').filter(p => p.length > 0);
        if (parts.length >= 2) {
          workspace = parts[0];
          repoSlug = parts[1];
        } else {
          return null;
        }
      } catch {
        // Not a valid URL, try parsing as path
        const match = repoPath.match(/bitbucket\.org\/([^\/]+)\/([^\/]+)/);
        if (match) {
          workspace = match[1];
          repoSlug = match[2];
        } else {
          return null;
        }
      }
    } else {
      // Handle workspace/repo format
      const parts = repoPath.split('/').filter(p => p.length > 0);
      if (parts.length >= 2) {
        workspace = parts[0];
        repoSlug = parts[1];
      } else {
        return null;
      }
    }

    return [workspace, repoSlug];
  }

  async getAllConfiguredPipelines(): Promise<TrackedPipeline[]> {
    const repositories = configManager.getRepositories();
    const maxPerRepo = configManager.getConfig().maxPipelinesPerRepo;
    const allPipelines: TrackedPipeline[] = [];

    await Promise.all(
      repositories.map(async (repoPath) => {
        try {
          const parsed = this.parseRepoPath(repoPath);
          if (!parsed) {
            console.error(`Invalid repository path: ${repoPath}`);
            return;
          }

          const [workspace, repoSlug] = parsed;
          const normalizedPath = `${workspace}/${repoSlug}`;

          const pipelines = await this.listPipelines(workspace, repoSlug, maxPerRepo);
          const tracked = pipelines.map(p => this.toTrackedPipeline(p, normalizedPath));
          allPipelines.push(...tracked);
        } catch (error) {
          console.error(`Error fetching pipelines for ${repoPath}:`, error);
        }
      })
    );

    // Sort by created date, newest first
    allPipelines.sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return allPipelines;
  }

  toTrackedPipeline(pipeline: BitbucketPipeline, repoPath: string): TrackedPipeline {
    const [workspace, repoSlug] = repoPath.split('/');

    return {
      uuid: pipeline.uuid,
      buildNumber: pipeline.build_number,
      repository: repoPath,
      branch: pipeline.target.ref_name,
      status: this.mapStatus(pipeline.state),
      createdAt: pipeline.created_on,
      completedAt: pipeline.completed_on,
      duration: pipeline.duration_in_seconds,
      url: pipeline.links.html?.href ||
           `https://bitbucket.org/${workspace}/${repoSlug}/pipelines/results/${pipeline.build_number}`,
      creator: pipeline.creator?.display_name
    };
  }

  private mapStatus(state: BitbucketPipeline['state']): PipelineStatus {
    // Check for halted stage (happens when IN_PROGRESS but waiting for manual trigger)
    if (state.stage?.name === 'HALTED') {
      return 'halted';
    }

    switch (state.name) {
      case 'PENDING':
        return 'pending';
      case 'IN_PROGRESS':
        return 'in_progress';
      case 'PAUSED':
        return 'paused';
      case 'HALTED':
        return 'halted';
      case 'COMPLETED':
        if (state.result) {
          switch (state.result.name) {
            case 'SUCCESSFUL':
              return 'successful';
            case 'FAILED':
              return 'failed';
            case 'STOPPED':
              return 'stopped';
            case 'EXPIRED':
              return 'expired';
            case 'HALTED':
              return 'halted';
          }
        }
        return 'successful'; // Default completed state
      default:
        return 'pending';
    }
  }

  getRateLimitInfo(): { remaining: number; resetsAt?: Date } {
    return {
      remaining: this.rateLimitRemaining,
      resetsAt: this.rateLimitReset
    };
  }

  isRateLimited(): boolean {
    if (this.rateLimitRemaining <= 0 && this.rateLimitReset) {
      return new Date() < this.rateLimitReset;
    }
    return false;
  }
}

export const bitbucketClient = new BitbucketClient();
export default bitbucketClient;
