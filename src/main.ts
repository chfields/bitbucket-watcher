import { app, Tray, Menu, nativeImage, shell, ipcMain, BrowserWindow } from 'electron';
import { menubar, Menubar } from 'menubar';
import path from 'path';
import { TrayIconState, TrackedPipeline, AppConfig } from './types';
import configManager from './config';
import pipelinePoller from './services/poller';
import notificationService from './services/notifier';
import ecsService from './services/ecs';

class BitbucketWatcherApp {
  private mb: Menubar | null = null;
  private tray: Tray | null = null;
  private currentIconState: TrayIconState = 'idle';
  private assetsPath: string;

  constructor() {
    // Determine assets path based on whether we're in development or production
    if (app.isPackaged) {
      this.assetsPath = path.join(process.resourcesPath, 'assets');
    } else {
      this.assetsPath = path.join(__dirname, '..', 'assets');
    }
  }

  async initialize(): Promise<void> {
    // Wait for Electron app to be ready
    await app.whenReady();

    // Set up notification service with icon path
    notificationService.setIconPath(path.join(this.assetsPath, '..'));

    // Create tray icon
    this.createTray();

    // Create menubar
    this.createMenubar();

    // Set up IPC handlers
    this.setupIPC();

    // Set up poller event handlers
    this.setupPollerEvents();

    // Start polling
    pipelinePoller.start();

    console.log('Bitbucket Watcher initialized');
    console.log('Config path:', configManager.getStorePath());
  }

  private createTray(): void {
    const iconPath = this.getIconPath('idle');
    const icon = this.createIcon(iconPath);

    this.tray = new Tray(icon);
    this.tray.setToolTip('Bitbucket Pipeline Watcher');

    // Set up right-click menu
    this.updateContextMenu();
  }

  private createMenubar(): void {
    if (!this.tray) return;

    const indexPath = app.isPackaged
      ? path.join(__dirname, '..', 'src', 'ui', 'index.html')
      : path.join(__dirname, '..', 'src', 'ui', 'index.html');

    this.mb = menubar({
      tray: this.tray,
      index: `file://${indexPath}`,
      preloadWindow: true,
      showDockIcon: false,
      browserWindow: {
        width: 380,
        height: 500,
        resizable: false,
        skipTaskbar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          preload: path.join(__dirname, 'preload.js')
        }
      }
    });

    this.mb.on('ready', () => {
      console.log('Menubar ready');
      // Intercept tray clicks to show context menu instead of window
      if (this.tray) {
        this.tray.removeAllListeners('click');
        this.tray.on('click', () => {
          this.mb?.hideWindow();
          this.tray?.popUpContextMenu();
        });
      }
    });

    this.mb.on('after-create-window', () => {
      // Enable DevTools in development (uncomment to debug)
      // if (!app.isPackaged && this.mb?.window) {
      //   this.mb.window.webContents.openDevTools({ mode: 'detach' });
      // }
    });
  }

  private setupIPC(): void {
    // Get all pipelines
    ipcMain.handle('get-pipelines', (): TrackedPipeline[] => {
      return pipelinePoller.getPipelines();
    });

    // Get configuration
    ipcMain.handle('get-config', (): AppConfig => {
      return configManager.getConfig();
    });

    // Save configuration
    ipcMain.handle('save-config', (_event, config: Partial<AppConfig>) => {
      configManager.setConfig(config);
      // Restart polling with new interval if changed
      pipelinePoller.stop();
      pipelinePoller.start();
      // Update login item if autoStart changed
      if (config.autoStart !== undefined) {
        this.configureAutoStart(config.autoStart);
      }
    });

    // Manual refresh
    ipcMain.handle('refresh', async () => {
      await pipelinePoller.refresh();
    });

    // Toggle pause state
    ipcMain.handle('toggle-pause', (): boolean => {
      return pipelinePoller.togglePause();
    });

    // Get pause state
    ipcMain.handle('get-paused', (): boolean => {
      return pipelinePoller.isPausedState();
    });

    // Open pipeline URL
    ipcMain.handle('open-pipeline', (_event, url: string) => {
      shell.openExternal(url);
    });

    // Test notification
    ipcMain.handle('test-notification', () => {
      notificationService.sendTestNotification();
    });

    // Quit app
    ipcMain.handle('quit', () => {
      app.quit();
    });

    // Check if configured
    ipcMain.handle('is-configured', (): boolean => {
      return configManager.isConfigured();
    });

    // AWS ECS handlers
    ipcMain.handle('discover-ecs-services', async () => {
      try {
        return await ecsService.discoverAllServices();
      } catch (error) {
        console.error('Error discovering ECS services:', error);
        throw error;
      }
    });

    ipcMain.handle('test-aws-connection', async (): Promise<boolean> => {
      try {
        return await ecsService.testConnection();
      } catch (error) {
        console.error('Error testing AWS connection:', error);
        return false;
      }
    });
  }

  private setupPollerEvents(): void {
    pipelinePoller.on('icon-change', (state: TrayIconState) => {
      this.updateIcon(state);
    });

    pipelinePoller.on('pipelines-updated', (pipelines: TrackedPipeline[]) => {
      this.updateContextMenu();
      // Notify renderer if window is open
      if (this.mb?.window) {
        this.mb.window.webContents.send('pipelines-updated', pipelines);
      }
    });

    pipelinePoller.on('error', (error: Error) => {
      console.error('Poller error:', error.message);
    });
  }

  private updateIcon(state: TrayIconState): void {
    console.log(`updateIcon called: ${state}, current: ${this.currentIconState}`);
    if (state === this.currentIconState || !this.tray) return;

    this.currentIconState = state;
    const iconPath = this.getIconPath(state);
    console.log(`Setting icon to: ${iconPath}`);
    const icon = this.createIcon(iconPath);
    this.tray.setImage(icon);

    // Update tooltip
    const tooltips: Record<TrayIconState, string> = {
      idle: 'Bitbucket Watcher - No recent activity',
      success: 'Bitbucket Watcher - Builds passing',
      failed: 'Bitbucket Watcher - Build failures detected',
      running: 'Bitbucket Watcher - Builds in progress'
    };
    this.tray.setToolTip(tooltips[state]);
  }

  private getIconPath(state: TrayIconState): string {
    const ext = process.platform === 'win32' ? 'ico' : 'png';
    const iconFiles: Record<TrayIconState, string> = {
      idle: `icon-idle.${ext}`,
      success: `icon-success.${ext}`,
      failed: `icon-failed.${ext}`,
      running: `icon-running.${ext}`
    };
    return path.join(this.assetsPath, iconFiles[state]);
  }

  private createIcon(iconPath: string): Electron.NativeImage {
    let icon = nativeImage.createFromPath(iconPath);
    console.log(`Icon loaded from ${iconPath}, isEmpty: ${icon.isEmpty()}`);

    // If icon doesn't exist, create a placeholder
    if (icon.isEmpty()) {
      // Create a simple colored circle as placeholder
      console.log('WARNING: Icon is empty, using placeholder');
      icon = nativeImage.createEmpty();
    }

    // Resize for menu bar (16x16 is standard for macOS menu bar)
    return icon.resize({ width: 16, height: 16 });
  }

  private updateContextMenu(): void {
    if (!this.tray) return;

    const allPipelines = pipelinePoller.getPipelines();
    const displayedPipelines = allPipelines.slice(0, 10);
    const displayedUuids = new Set(displayedPipelines.map(p => p.uuid));
    const isPaused = pipelinePoller.isPausedState();

    // Find broken builds not in displayed list
    const brokenBuilds = this.findHiddenBrokenBuilds(allPipelines, displayedUuids);

    const menuItems: Electron.MenuItemConstructorOptions[] = [];

    // Add broken builds section if any
    if (brokenBuilds.length > 0) {
      menuItems.push({
        label: 'BROKEN BUILDS',
        enabled: false
      });
      brokenBuilds.forEach(p => {
        const sourceIcon = p.source === 'ecs' ? '\u2601 ' : '';
        menuItems.push({
          label: `${this.getStatusEmoji(p.status)} ${sourceIcon}${p.repository.split('/').pop()}/${p.branch} #${p.buildNumber}`,
          click: () => shell.openExternal(p.url)
        });
      });
      menuItems.push({ type: 'separator' });
    }

    // Add regular pipelines
    const pipelineMenuItems: Electron.MenuItemConstructorOptions[] = displayedPipelines.map(p => {
      const sourceIcon = p.source === 'ecs' ? '\u2601 ' : ''; // Cloud for ECS
      return {
        label: `${this.getStatusEmoji(p.status)} ${sourceIcon}${p.repository.split('/').pop()}/${p.branch} #${p.buildNumber}`,
        click: () => shell.openExternal(p.url)
      };
    });

    if (pipelineMenuItems.length === 0) {
      pipelineMenuItems.push({
        label: 'No recent pipelines',
        enabled: false
      });
    }

    const contextMenu = Menu.buildFromTemplate([
      ...menuItems,
      ...pipelineMenuItems,
      { type: 'separator' },
      {
        label: 'Refresh Now',
        click: () => pipelinePoller.refresh()
      },
      {
        label: isPaused ? 'Resume Watching' : 'Pause Watching',
        click: () => {
          pipelinePoller.togglePause();
          this.updateContextMenu();
        }
      },
      { type: 'separator' },
      {
        label: 'Settings...',
        click: () => this.mb?.showWindow()
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => app.quit()
      }
    ]);

    this.tray.setContextMenu(contextMenu);
  }

  private findHiddenBrokenBuilds(pipelines: TrackedPipeline[], displayedUuids: Set<string>): TrackedPipeline[] {
    // Group by repo+branch and find latest for each
    const latestByBranch = new Map<string, TrackedPipeline>();
    for (const pipeline of pipelines) {
      const key = `${pipeline.repository}:${pipeline.branch}`;
      const existing = latestByBranch.get(key);
      if (!existing || new Date(pipeline.createdAt) > new Date(existing.createdAt)) {
        latestByBranch.set(key, pipeline);
      }
    }

    // Filter to failed ones not in displayed list
    const failedStatuses = ['failed', 'stopped', 'expired', 'halted'];
    return Array.from(latestByBranch.values())
      .filter(p => failedStatuses.includes(p.status) && !displayedUuids.has(p.uuid));
  }

  private getStatusEmoji(status: string): string {
    const emojis: Record<string, string> = {
      successful: '\u2705',
      failed: '\u274C',
      stopped: '\u23F9',
      expired: '\u23F1',
      halted: '\u{1F6D1}',
      in_progress: '\u{1F504}',
      pending: '\u23F3',
      paused: '\u23F8'
    };
    return emojis[status] || '\u2753';
  }

  private configureAutoStart(autoStart: boolean): void {
    app.setLoginItemSettings({
      openAtLogin: autoStart,
      openAsHidden: true
    });
  }
}

// Prevent multiple instances
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  const watcher = new BitbucketWatcherApp();
  watcher.initialize().catch(console.error);

  // Handle second instance
  app.on('second-instance', () => {
    // Focus the menubar window if it exists
  });

  // macOS: Don't quit when all windows are closed (menu bar app)
  app.on('window-all-closed', () => {
    // Do nothing - keep running in menu bar
  });

  // Cleanup on quit
  app.on('before-quit', () => {
    pipelinePoller.stop();
  });
}
