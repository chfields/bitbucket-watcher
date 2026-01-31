import { Notification, shell } from 'electron';
import path from 'path';
import { TrackedPipeline, PipelineStatus, PipelineStateChange } from '../types';
import configManager from '../config';

class NotificationService {
  private appIconPath: string;

  constructor() {
    this.appIconPath = '';
  }

  setIconPath(basePath: string): void {
    this.appIconPath = path.join(basePath, 'assets', 'icon-idle.png');
    console.log('Notification icon path:', this.appIconPath);
  }

  shouldNotify(change: PipelineStateChange): boolean {
    const settings = configManager.getNotificationSettings();
    const { newStatus, previousStatus } = change;

    // Don't notify if this is a newly discovered pipeline that's already completed
    if (!previousStatus && (newStatus === 'successful' || newStatus === 'failed' || newStatus === 'stopped' || newStatus === 'halted')) {
      return false;
    }

    // Check notification preferences
    if (newStatus === 'successful' && settings.onSuccess) {
      return true;
    }
    if ((newStatus === 'failed' || newStatus === 'stopped' || newStatus === 'expired' || newStatus === 'halted') && settings.onFailure) {
      return true;
    }
    if (newStatus === 'in_progress' && settings.onStart && previousStatus === 'pending') {
      return true;
    }

    return false;
  }

  notify(change: PipelineStateChange): void {
    if (!this.shouldNotify(change)) {
      return;
    }

    const { pipeline, newStatus } = change;

    const title = this.getNotificationTitle(newStatus, pipeline.source);
    const body = this.getNotificationMessage(pipeline);

    const isFailure = newStatus === 'failed' || newStatus === 'stopped' ||
                      newStatus === 'expired' || newStatus === 'halted';

    // Use platform-specific alert sounds for failures
    const soundEnabled = configManager.getNotificationSettings().sound;
    const notificationOptions: Electron.NotificationConstructorOptions = {
      title,
      body,
      silent: !soundEnabled
    };

    // macOS: use Basso (error sound) for failures
    if (soundEnabled && isFailure && process.platform === 'darwin') {
      notificationOptions.sound = 'Basso';
    }

    const notification = new Notification(notificationOptions);

    notification.on('click', () => {
      if (pipeline.url) {
        shell.openExternal(pipeline.url);
      }
    });

    notification.show();
    console.log('Notification sent:', title);
  }

  private getNotificationTitle(status: PipelineStatus, source?: 'bitbucket' | 'ecs'): string {
    const label = source === 'ecs' ? 'Deployment' : 'Build';
    switch (status) {
      case 'successful':
        return `${label} Successful`;
      case 'failed':
        return `${label} Failed`;
      case 'stopped':
        return `${label} Stopped`;
      case 'expired':
        return `${label} Expired`;
      case 'halted':
        return `${label} Halted`;
      case 'in_progress':
        return `${label} Started`;
      case 'pending':
        return `${label} Pending`;
      case 'paused':
        return `${label} Paused`;
      default:
        return source === 'ecs' ? 'Deployment Update' : 'Pipeline Update';
    }
  }

  private getNotificationMessage(pipeline: TrackedPipeline): string {
    const repoName = pipeline.repository.split('/').pop() || pipeline.repository;
    const branch = pipeline.branch;
    const buildNum = pipeline.buildNumber;

    let message = `${repoName} #${buildNum} - ${branch}`;

    if (pipeline.duration) {
      const duration = this.formatDuration(pipeline.duration);
      message += ` (${duration})`;
    }

    return message;
  }

  private formatDuration(seconds: number): string {
    if (seconds < 60) {
      return `${seconds}s`;
    }
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    if (minutes < 60) {
      return `${minutes}m ${remainingSeconds}s`;
    }
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return `${hours}h ${remainingMinutes}m`;
  }

  // Test notification
  sendTestNotification(): void {
    console.log('Sending test notification...');

    const notification = new Notification({
      title: 'Bitbucket Watcher',
      body: 'Notifications are working!',
      silent: false
    });

    notification.on('click', () => {
      console.log('Test notification clicked');
    });

    notification.on('show', () => {
      console.log('Test notification shown');
    });

    notification.on('close', () => {
      console.log('Test notification closed');
    });

    notification.show();
  }
}

export const notificationService = new NotificationService();
export default notificationService;
