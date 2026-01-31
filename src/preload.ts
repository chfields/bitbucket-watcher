import { contextBridge, ipcRenderer } from 'electron';
import { TrackedPipeline, AppConfig, ECSServiceConfig } from './types';

interface DiscoveredService {
  cluster: string;
  services: string[];
}

// Expose protected methods to the renderer process
contextBridge.exposeInMainWorld('electronAPI', {
  // Pipeline operations
  getPipelines: (): Promise<TrackedPipeline[]> =>
    ipcRenderer.invoke('get-pipelines'),

  refresh: (): Promise<void> =>
    ipcRenderer.invoke('refresh'),

  openPipeline: (url: string): Promise<void> =>
    ipcRenderer.invoke('open-pipeline', url),

  // Configuration
  getConfig: (): Promise<AppConfig> =>
    ipcRenderer.invoke('get-config'),

  saveConfig: (config: Partial<AppConfig>): Promise<void> =>
    ipcRenderer.invoke('save-config', config),

  isConfigured: (): Promise<boolean> =>
    ipcRenderer.invoke('is-configured'),

  // App control
  togglePause: (): Promise<boolean> =>
    ipcRenderer.invoke('toggle-pause'),

  getPaused: (): Promise<boolean> =>
    ipcRenderer.invoke('get-paused'),

  testNotification: (): Promise<void> =>
    ipcRenderer.invoke('test-notification'),

  quit: (): Promise<void> =>
    ipcRenderer.invoke('quit'),

  // AWS ECS operations
  discoverECSServices: (): Promise<DiscoveredService[]> =>
    ipcRenderer.invoke('discover-ecs-services'),

  testAWSConnection: (): Promise<boolean> =>
    ipcRenderer.invoke('test-aws-connection'),

  // Event listeners
  onPipelinesUpdated: (callback: (pipelines: TrackedPipeline[]) => void) => {
    const subscription = (_event: Electron.IpcRendererEvent, pipelines: TrackedPipeline[]) => {
      callback(pipelines);
    };
    ipcRenderer.on('pipelines-updated', subscription);
    return () => {
      ipcRenderer.removeListener('pipelines-updated', subscription);
    };
  }
});

// Type declaration for the exposed API
export interface ElectronAPI {
  getPipelines: () => Promise<TrackedPipeline[]>;
  refresh: () => Promise<void>;
  openPipeline: (url: string) => Promise<void>;
  getConfig: () => Promise<AppConfig>;
  saveConfig: (config: Partial<AppConfig>) => Promise<void>;
  isConfigured: () => Promise<boolean>;
  togglePause: () => Promise<boolean>;
  getPaused: () => Promise<boolean>;
  testNotification: () => Promise<void>;
  quit: () => Promise<void>;
  discoverECSServices: () => Promise<DiscoveredService[]>;
  testAWSConnection: () => Promise<boolean>;
  onPipelinesUpdated: (callback: (pipelines: TrackedPipeline[]) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
