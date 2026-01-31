// Bitbucket API Response Types

export interface BitbucketPipelineState {
  name: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'PAUSED' | 'HALTED';
  result?: {
    name: 'SUCCESSFUL' | 'FAILED' | 'STOPPED' | 'EXPIRED' | 'HALTED';
  };
  stage?: {
    name: string;
  };
}

export interface BitbucketPipelineTarget {
  ref_name: string;
  ref_type: 'branch' | 'tag' | 'bookmark';
  commit?: {
    hash: string;
    message?: string;
  };
  selector?: {
    type: string;
    pattern: string;
  };
}

export interface BitbucketPipeline {
  uuid: string;
  build_number: number;
  state: BitbucketPipelineState;
  target: BitbucketPipelineTarget;
  created_on: string;
  completed_on?: string;
  duration_in_seconds?: number;
  repository: {
    full_name: string;
    name: string;
  };
  creator?: {
    display_name: string;
    nickname?: string;
  };
  links: {
    self: {
      href: string;
    };
    html?: {
      href: string;
    };
  };
}

export interface BitbucketPipelinesResponse {
  values: BitbucketPipeline[];
  page: number;
  pagelen: number;
  size: number;
  next?: string;
}

// Application Types

export type PipelineStatus =
  | 'pending'
  | 'in_progress'
  | 'successful'
  | 'failed'
  | 'stopped'
  | 'expired'
  | 'paused'
  | 'halted';

export interface TrackedPipeline {
  uuid: string;
  buildNumber: number;
  repository: string;
  branch: string;
  status: PipelineStatus;
  createdAt: string;
  completedAt?: string;
  duration?: number;
  url: string;
  creator?: string;
  source?: 'bitbucket' | 'ecs';
}

export interface PipelineStateChange {
  pipeline: TrackedPipeline;
  previousStatus?: PipelineStatus;
  newStatus: PipelineStatus;
}

// Configuration Types

export interface Credentials {
  username: string;
  appPassword: string;
}

export interface ECSServiceConfig {
  cluster: string;
  service: string;
  displayName?: string;
}

export interface AWSConfig {
  enabled: boolean;
  profile: string;
  region: string;
  services: ECSServiceConfig[];
}

export interface NotificationSettings {
  onSuccess: boolean;
  onFailure: boolean;
  onStart: boolean;
  sound: boolean;
}

export interface AppConfig {
  credentials: Credentials;
  repositories: string[];
  pollingIntervalSeconds: number;
  notifications: NotificationSettings;
  autoStart: boolean;
  maxPipelinesPerRepo: number;
  aws?: AWSConfig;
}

export const DEFAULT_CONFIG: AppConfig = {
  credentials: {
    username: '',
    appPassword: ''
  },
  repositories: [],
  pollingIntervalSeconds: 30,
  notifications: {
    onSuccess: true,
    onFailure: true,
    onStart: false,
    sound: true
  },
  autoStart: false,
  maxPipelinesPerRepo: 10,
  aws: {
    enabled: false,
    profile: 'default',
    region: 'us-east-1',
    services: []
  }
};

// IPC Channel Types

export interface IPCChannels {
  'get-pipelines': () => TrackedPipeline[];
  'get-config': () => AppConfig;
  'save-config': (config: Partial<AppConfig>) => void;
  'refresh': () => void;
  'toggle-pause': () => boolean;
  'get-paused': () => boolean;
  'open-pipeline': (url: string) => void;
  'quit': () => void;
}

// Event Types

export interface PollerEvents {
  'pipeline-change': (change: PipelineStateChange) => void;
  'pipelines-updated': (pipelines: TrackedPipeline[]) => void;
  'error': (error: Error) => void;
}

// Menu Bar State

export type TrayIconState = 'idle' | 'success' | 'failed' | 'running';

export interface AppState {
  isPaused: boolean;
  lastRefresh?: Date;
  pipelines: TrackedPipeline[];
  iconState: TrayIconState;
}
