// This file will be compiled separately or included as vanilla JS
// Type declarations are in preload.ts

interface TrackedPipeline {
  uuid: string;
  buildNumber: number;
  repository: string;
  branch: string;
  status: string;
  createdAt: string;
  completedAt?: string;
  duration?: number;
  url: string;
  creator?: string;
  source?: 'bitbucket' | 'ecs';
}

interface ECSServiceConfig {
  cluster: string;
  service: string;
  displayName?: string;
}

interface AWSConfig {
  enabled: boolean;
  profile: string;
  region: string;
  services: ECSServiceConfig[];
}

interface DiscoveredService {
  cluster: string;
  services: string[];
}

interface AppConfig {
  credentials: {
    username: string;
    appPassword: string;
  };
  repositories: string[];
  pollingIntervalSeconds: number;
  notifications: {
    onSuccess: boolean;
    onFailure: boolean;
    onStart: boolean;
    sound: boolean;
  };
  autoStart: boolean;
  maxPipelinesPerRepo: number;
  aws?: AWSConfig;
}

// DOM Elements
const refreshBtn = document.getElementById('refreshBtn') as HTMLButtonElement;
const pauseBtn = document.getElementById('pauseBtn') as HTMLButtonElement;
const pauseIcon = document.getElementById('pauseIcon') as HTMLSpanElement;
const pipelinesList = document.getElementById('pipelines-list') as HTMLDivElement;
const notConfigured = document.getElementById('not-configured') as HTMLDivElement;
const settingsForm = document.getElementById('settings-form') as HTMLFormElement;
const testNotificationBtn = document.getElementById('testNotificationBtn') as HTMLButtonElement;
const quitBtn = document.getElementById('quitBtn') as HTMLButtonElement;
const tabs = document.querySelectorAll('.tab') as NodeListOf<HTMLButtonElement>;

// Settings inputs
const usernameInput = document.getElementById('username') as HTMLInputElement;
const appPasswordInput = document.getElementById('appPassword') as HTMLInputElement;
const repositoriesInput = document.getElementById('repositories') as HTMLTextAreaElement;
const pollingIntervalInput = document.getElementById('pollingInterval') as HTMLInputElement;
const notifySuccessInput = document.getElementById('notifySuccess') as HTMLInputElement;
const notifyFailureInput = document.getElementById('notifyFailure') as HTMLInputElement;
const notifyStartInput = document.getElementById('notifyStart') as HTMLInputElement;
const notifySoundInput = document.getElementById('notifySound') as HTMLInputElement;
const autoStartInput = document.getElementById('autoStart') as HTMLInputElement;

// AWS Settings inputs
const awsEnabledInput = document.getElementById('awsEnabled') as HTMLInputElement;
const awsSettingsDiv = document.getElementById('aws-settings') as HTMLDivElement;
const awsProfileInput = document.getElementById('awsProfile') as HTMLInputElement;
const awsRegionInput = document.getElementById('awsRegion') as HTMLInputElement;
const discoverServicesBtn = document.getElementById('discoverServicesBtn') as HTMLButtonElement;
const discoverStatus = document.getElementById('discoverStatus') as HTMLSpanElement;
const servicesContainer = document.getElementById('services-container') as HTMLDivElement;

// State
let selectedServices: ECSServiceConfig[] = [];

// State
let isPaused = false;
let discoveredServices: DiscoveredService[] = [];

// Initialize
async function init() {
  await loadConfig();
  await loadPipelines();
  await updatePauseState();
  setupEventListeners();
}

// Load configuration into form
async function loadConfig() {
  try {
    const config: AppConfig = await window.electronAPI.getConfig();

    usernameInput.value = config.credentials.username || '';
    appPasswordInput.value = config.credentials.appPassword || '';
    repositoriesInput.value = config.repositories.join('\n');
    pollingIntervalInput.value = String(config.pollingIntervalSeconds);
    notifySuccessInput.checked = config.notifications.onSuccess;
    notifyFailureInput.checked = config.notifications.onFailure;
    notifyStartInput.checked = config.notifications.onStart;
    notifySoundInput.checked = config.notifications.sound;
    autoStartInput.checked = config.autoStart;

    // AWS Settings
    awsEnabledInput.checked = config.aws?.enabled || false;
    awsProfileInput.value = config.aws?.profile || 'default';
    awsRegionInput.value = config.aws?.region || 'us-east-1';
    selectedServices = config.aws?.services || [];
    toggleAWSSettings(awsEnabledInput.checked);
  } catch (error) {
    console.error('Failed to load config:', error);
  }
}

// Load and display pipelines
async function loadPipelines() {
  try {
    const isConfigured = await window.electronAPI.isConfigured();

    if (!isConfigured) {
      pipelinesList.style.display = 'none';
      notConfigured.style.display = 'block';
      return;
    }

    pipelinesList.style.display = 'block';
    notConfigured.style.display = 'none';

    const pipelines: TrackedPipeline[] = await window.electronAPI.getPipelines();
    renderPipelines(pipelines);
  } catch (error) {
    console.error('Failed to load pipelines:', error);
    pipelinesList.innerHTML = '<div class="loading">Error loading pipelines</div>';
  }
}

// Render pipelines list
function renderPipelines(pipelines: TrackedPipeline[]) {
  if (pipelines.length === 0) {
    pipelinesList.innerHTML = '<div class="loading">No pipelines found</div>';
    return;
  }

  const html = pipelines.slice(0, 15).map(pipeline => {
    const repoName = pipeline.repository.split('/').pop() || pipeline.repository;
    const timeAgo = formatTimeAgo(pipeline.createdAt);
    const statusEmoji = getStatusEmoji(pipeline.status);
    const statusClass = `status-${pipeline.status}`;
    const sourceIcon = getSourceIcon(pipeline.source);

    return `
      <div class="pipeline-item" data-url="${escapeHtml(pipeline.url)}">
        <span class="pipeline-status ${statusClass}">${statusEmoji}</span>
        <div class="pipeline-info">
          <div class="pipeline-repo">${escapeHtml(repoName)} / ${escapeHtml(pipeline.branch)}</div>
          <div class="pipeline-meta">${timeAgo}${pipeline.duration ? ` • ${formatDuration(pipeline.duration)}` : ''}</div>
        </div>
        <span class="pipeline-build">#${pipeline.buildNumber}</span>
        ${sourceIcon}
      </div>
    `;
  }).join('');

  pipelinesList.innerHTML = html;

  // Add click handlers
  pipelinesList.querySelectorAll('.pipeline-item').forEach(item => {
    item.addEventListener('click', () => {
      const url = item.getAttribute('data-url');
      if (url) {
        window.electronAPI.openPipeline(url);
      }
    });
  });
}

// Update pause button state
async function updatePauseState() {
  try {
    isPaused = await window.electronAPI.getPaused();
    pauseIcon.textContent = isPaused ? '\u25B6' : '\u23F8';
    pauseBtn.classList.toggle('paused', isPaused);
    pauseBtn.title = isPaused ? 'Resume' : 'Pause';
  } catch (error) {
    console.error('Failed to get pause state:', error);
  }
}

// Setup event listeners
function setupEventListeners() {
  // Tab switching
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const tabId = tab.dataset.tab;
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');

      document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
      });
      document.getElementById(`${tabId}-tab`)?.classList.add('active');
    });
  });

  // Refresh button
  refreshBtn.addEventListener('click', async () => {
    refreshBtn.querySelector('.icon')?.classList.add('spinning');
    try {
      await window.electronAPI.refresh();
      await loadPipelines();
    } finally {
      refreshBtn.querySelector('.icon')?.classList.remove('spinning');
    }
  });

  // Pause button
  pauseBtn.addEventListener('click', async () => {
    isPaused = await window.electronAPI.togglePause();
    await updatePauseState();
  });

  // Settings form
  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveSettings();
  });

  // Test notification
  testNotificationBtn.addEventListener('click', () => {
    window.electronAPI.testNotification();
  });

  // AWS Enable checkbox
  awsEnabledInput.addEventListener('change', () => {
    toggleAWSSettings(awsEnabledInput.checked);
  });

  // Discover Services button
  discoverServicesBtn.addEventListener('click', discoverServices);

  // Quit button
  quitBtn.addEventListener('click', () => {
    window.electronAPI.quit();
  });

  // Listen for pipeline updates
  window.electronAPI.onPipelinesUpdated((pipelines: TrackedPipeline[]) => {
    renderPipelines(pipelines);
  });
}

// Save settings
async function saveSettings() {
  const repositories = repositoriesInput.value
    .split('\n')
    .map(r => r.trim())
    .filter(r => r.length > 0);

  const config: Partial<AppConfig> = {
    credentials: {
      username: usernameInput.value.trim(),
      appPassword: appPasswordInput.value.trim()
    },
    repositories,
    pollingIntervalSeconds: Math.max(10, parseInt(pollingIntervalInput.value, 10) || 30),
    notifications: {
      onSuccess: notifySuccessInput.checked,
      onFailure: notifyFailureInput.checked,
      onStart: notifyStartInput.checked,
      sound: notifySoundInput.checked
    },
    autoStart: autoStartInput.checked,
    aws: {
      enabled: awsEnabledInput.checked,
      profile: awsProfileInput.value.trim() || 'default',
      region: awsRegionInput.value.trim() || 'us-east-1',
      services: getSelectedServices()
    }
  };

  try {
    await window.electronAPI.saveConfig(config);

    // Switch to pipelines tab and refresh
    tabs.forEach(t => t.classList.remove('active'));
    document.querySelector('.tab[data-tab="pipelines"]')?.classList.add('active');
    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.remove('active');
    });
    document.getElementById('pipelines-tab')?.classList.add('active');

    await window.electronAPI.refresh();
    await loadPipelines();
  } catch (error) {
    console.error('Failed to save settings:', error);
  }
}

// Utility functions
function getStatusEmoji(status: string): string {
  const emojis: Record<string, string> = {
    successful: '\u2705',
    failed: '\u274C',
    stopped: '\u23F9',
    expired: '\u23F1',
    in_progress: '\u{1F504}',
    pending: '\u23F3',
    paused: '\u23F8'
  };
  return emojis[status] || '\u2753';
}

function formatTimeAgo(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return date.toLocaleDateString();
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m ${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function getSourceIcon(source?: 'bitbucket' | 'ecs'): string {
  if (source === 'ecs') {
    return '<span class="source-icon source-ecs" title="AWS ECS">\u2601</span>'; // Cloud icon
  }
  if (source === 'bitbucket') {
    return '<span class="source-icon source-bitbucket" title="Bitbucket">\u{1F6A7}</span>'; // Construction icon
  }
  return '';
}

function toggleAWSSettings(show: boolean): void {
  awsSettingsDiv.style.display = show ? 'block' : 'none';
}

async function discoverServices(): Promise<void> {
  discoverServicesBtn.disabled = true;
  discoverStatus.textContent = 'Discovering...';
  discoverStatus.className = 'discover-status loading';

  try {
    // First save the current profile and region so the backend uses them
    const tempConfig: Partial<AppConfig> = {
      aws: {
        enabled: awsEnabledInput.checked,
        profile: awsProfileInput.value.trim() || 'default',
        region: awsRegionInput.value.trim() || 'us-east-1',
        services: selectedServices
      }
    };
    await window.electronAPI.saveConfig(tempConfig);

    discoveredServices = await window.electronAPI.discoverECSServices();

    if (discoveredServices.length === 0) {
      discoverStatus.textContent = 'No services found';
      discoverStatus.className = 'discover-status';
      servicesContainer.innerHTML = '';
    } else {
      const totalServices = discoveredServices.reduce((sum, c) => sum + c.services.length, 0);
      discoverStatus.textContent = `Found ${totalServices} services`;
      discoverStatus.className = 'discover-status success';
      renderServicesList();
    }
  } catch (error) {
    console.error('Failed to discover services:', error);
    discoverStatus.textContent = 'Discovery failed - check SSO login';
    discoverStatus.className = 'discover-status error';
  } finally {
    discoverServicesBtn.disabled = false;
  }
}

function renderServicesList(): void {
  const html = discoveredServices.map(cluster => {
    const servicesHtml = cluster.services.map(service => {
      const isSelected = selectedServices.some(
        s => s.cluster === cluster.cluster && s.service === service
      );
      const checkboxId = `service-${cluster.cluster}-${service}`;

      return `
        <div class="service-item">
          <label>
            <input type="checkbox"
                   id="${escapeHtml(checkboxId)}"
                   data-cluster="${escapeHtml(cluster.cluster)}"
                   data-service="${escapeHtml(service)}"
                   ${isSelected ? 'checked' : ''}>
            ${escapeHtml(service)}
          </label>
        </div>
      `;
    }).join('');

    return `
      <div class="cluster-group">
        <div class="cluster-name">${escapeHtml(cluster.cluster)}</div>
        ${servicesHtml}
      </div>
    `;
  }).join('');

  servicesContainer.innerHTML = html;

  // Add change handlers to checkboxes
  servicesContainer.querySelectorAll('input[type="checkbox"]').forEach(checkbox => {
    checkbox.addEventListener('change', updateSelectedServices);
  });
}

function updateSelectedServices(): void {
  selectedServices = [];
  servicesContainer.querySelectorAll('input[type="checkbox"]:checked').forEach(checkbox => {
    const input = checkbox as HTMLInputElement;
    const cluster = input.dataset.cluster;
    const service = input.dataset.service;
    if (cluster && service) {
      selectedServices.push({ cluster, service });
    }
  });
}

function getSelectedServices(): ECSServiceConfig[] {
  return selectedServices;
}

// Start the app
init();
