// Renderer process script for the menu bar UI

// DOM Elements
const refreshBtn = document.getElementById('refreshBtn');
const pauseBtn = document.getElementById('pauseBtn');
const pauseIcon = document.getElementById('pauseIcon');
const pipelinesList = document.getElementById('pipelines-list');
const notConfigured = document.getElementById('not-configured');
const brokenBuildsSection = document.getElementById('broken-builds');
const brokenBuildsList = document.getElementById('broken-builds-list');
const settingsForm = document.getElementById('settings-form');
const testNotificationBtn = document.getElementById('testNotificationBtn');
const quitBtn = document.getElementById('quitBtn');
const tabs = document.querySelectorAll('.tab');

// Settings inputs
const usernameInput = document.getElementById('username');
const appPasswordInput = document.getElementById('appPassword');
const repositoriesInput = document.getElementById('repositories');
const pollingIntervalInput = document.getElementById('pollingInterval');
const notifySuccessInput = document.getElementById('notifySuccess');
const notifyFailureInput = document.getElementById('notifyFailure');
const notifyStartInput = document.getElementById('notifyStart');
const notifySoundInput = document.getElementById('notifySound');
const autoStartInput = document.getElementById('autoStart');

// AWS Settings inputs
const awsEnabledInput = document.getElementById('awsEnabled');
const awsSettingsDiv = document.getElementById('aws-settings');
const awsProfileInput = document.getElementById('awsProfile');
const awsRegionInput = document.getElementById('awsRegion');
const discoverServicesBtn = document.getElementById('discoverServicesBtn');
const discoverStatus = document.getElementById('discoverStatus');
const servicesContainer = document.getElementById('services-container');

// State
let isPaused = false;
let selectedServices = [];
let discoveredServices = [];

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
    const config = await window.electronAPI.getConfig();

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

    const pipelines = await window.electronAPI.getPipelines();
    renderPipelines(pipelines);
  } catch (error) {
    console.error('Failed to load pipelines:', error);
    pipelinesList.innerHTML = '<div class="loading">Error loading pipelines</div>';
  }
}

// Render pipelines list
function renderPipelines(pipelines) {
  if (pipelines.length === 0) {
    pipelinesList.innerHTML = '<div class="loading">No pipelines found</div>';
    brokenBuildsSection.style.display = 'none';
    return;
  }

  const displayedPipelines = pipelines.slice(0, 15);
  const displayedUuids = new Set(displayedPipelines.map(p => p.uuid));

  // Find broken builds not in displayed list
  const brokenBuilds = findHiddenBrokenBuilds(pipelines, displayedUuids);

  // Render broken builds section
  if (brokenBuilds.length > 0) {
    brokenBuildsSection.style.display = 'block';
    brokenBuildsList.innerHTML = brokenBuilds.map(pipeline => renderPipelineItem(pipeline)).join('');
    addPipelineClickHandlers(brokenBuildsList);
  } else {
    brokenBuildsSection.style.display = 'none';
  }

  // Render main pipelines list
  const html = displayedPipelines.map(pipeline => renderPipelineItem(pipeline)).join('');
  pipelinesList.innerHTML = html;
  addPipelineClickHandlers(pipelinesList);
}

// Find broken builds that are latest for their branch but not in displayed list
function findHiddenBrokenBuilds(pipelines, displayedUuids) {
  // Group by repo+branch and find latest for each
  const latestByBranch = new Map();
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

// Render a single pipeline item
function renderPipelineItem(pipeline) {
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
        <div class="pipeline-meta">${timeAgo}${pipeline.duration ? ` \u2022 ${formatDuration(pipeline.duration)}` : ''}</div>
      </div>
      <span class="pipeline-build">#${pipeline.buildNumber}</span>
      ${sourceIcon}
    </div>
  `;
}

// Add click handlers to pipeline items
function addPipelineClickHandlers(container) {
  container.querySelectorAll('.pipeline-item').forEach(item => {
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
      const targetTab = document.getElementById(`${tabId}-tab`);
      if (targetTab) {
        targetTab.classList.add('active');
      }
    });
  });

  // Refresh button
  refreshBtn.addEventListener('click', async () => {
    const icon = refreshBtn.querySelector('.icon');
    if (icon) icon.classList.add('spinning');
    try {
      await window.electronAPI.refresh();
      await loadPipelines();
    } finally {
      if (icon) icon.classList.remove('spinning');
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
  window.electronAPI.onPipelinesUpdated((pipelines) => {
    renderPipelines(pipelines);
  });
}

// Save settings
async function saveSettings() {
  const repositories = repositoriesInput.value
    .split('\n')
    .map(r => r.trim())
    .filter(r => r.length > 0);

  const config = {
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
    const pipelinesTab = document.querySelector('.tab[data-tab="pipelines"]');
    if (pipelinesTab) pipelinesTab.classList.add('active');

    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.remove('active');
    });
    const pipelinesTabContent = document.getElementById('pipelines-tab');
    if (pipelinesTabContent) pipelinesTabContent.classList.add('active');

    await window.electronAPI.refresh();
    await loadPipelines();
  } catch (error) {
    console.error('Failed to save settings:', error);
  }
}

// Utility functions
function getStatusEmoji(status) {
  const emojis = {
    successful: '\u2705',
    failed: '\u274C',
    stopped: '\u23F9',
    expired: '\u23F1',
    halted: '\u{1F6D1}',
    in_progress: '\uD83D\uDD04',
    pending: '\u23F3',
    paused: '\u23F8'
  };
  return emojis[status] || '\u2753';
}

function formatTimeAgo(dateString) {
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return date.toLocaleDateString();
}

function formatDuration(seconds) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m ${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function getSourceIcon(source) {
  if (source === 'ecs') {
    return '<span class="source-icon source-ecs" title="AWS ECS">\u2601</span>'; // Cloud icon
  }
  if (source === 'bitbucket') {
    return '<span class="source-icon source-bitbucket" title="Bitbucket">\uD83D\uDEA7</span>'; // Construction icon
  }
  return '';
}

function toggleAWSSettings(show) {
  awsSettingsDiv.style.display = show ? 'block' : 'none';
}

async function discoverServices() {
  discoverServicesBtn.disabled = true;
  discoverStatus.textContent = 'Discovering...';
  discoverStatus.className = 'discover-status loading';

  try {
    // First save the current profile and region so the backend uses them
    const tempConfig = {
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

function renderServicesList() {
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

function updateSelectedServices() {
  selectedServices = [];
  servicesContainer.querySelectorAll('input[type="checkbox"]:checked').forEach(checkbox => {
    const cluster = checkbox.dataset.cluster;
    const service = checkbox.dataset.service;
    if (cluster && service) {
      selectedServices.push({ cluster, service });
    }
  });
}

function getSelectedServices() {
  return selectedServices;
}

// Start the app
init();
