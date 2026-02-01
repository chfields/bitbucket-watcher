# Bitbucket Watcher

A macOS/Windows menu bar app to monitor Bitbucket Pipelines and AWS ECS deployments.

## Features

- **Bitbucket Pipeline Monitoring**: Track pipeline status across multiple repositories
- **AWS ECS Deployment Monitoring**: Monitor ECS service deployments via AWS SSO
- **Menu Bar Integration**: Quick access from your system tray
- **Desktop Notifications**: Get notified on build success, failure, or start
- **Unified View**: See both Bitbucket and ECS deployments in one place, sorted by time
- **Broken Builds Section**: Failed builds are surfaced in a dedicated section so they don't get lost when newer builds push them off the list

## Installation

### From Release

Download the latest release for your platform from the [Releases](../../releases) page.

### From Source

```bash
# Clone the repository
git clone https://github.com/yourusername/bitbucket-watcher.git
cd bitbucket-watcher

# Install dependencies
npm install

# Build
npm run build

# Run in development
npm start

# Package for distribution
npm run package
```

## Configuration

### Bitbucket Setup

1. Create a Bitbucket App Password:
   - Go to Bitbucket Settings → App passwords
   - Create a new password with **Pipelines: Read** permission
2. Open the app and go to Settings
3. Enter your Bitbucket username and app password
4. Add repositories to watch (format: `workspace/repo-slug`)

### AWS ECS Setup

1. Configure AWS SSO in `~/.aws/config`
2. Login via AWS SSO:
   ```bash
   aws sso login --profile your-profile-name
   ```
3. In the app Settings, enable "ECS deployment monitoring"
4. Enter your SSO profile name and AWS region
5. Click "Discover Services" to find available ECS services
6. Select the services you want to monitor
7. Save settings

## Usage

- **Left-click** the tray icon to open the main window
- **Right-click** for quick access menu showing recent pipelines/deployments
- Click any pipeline/deployment to open it in your browser

### Status Icons

| Icon | Meaning |
|------|---------|
| Green | All builds passing |
| Red | Build failures detected |
| Blue (spinning) | Builds in progress |
| Gray | No recent activity |

### Source Indicators

- Cloud icon (☁) = AWS ECS deployment
- No icon = Bitbucket pipeline

### Broken Builds

Failed builds that are the latest for their branch are always shown in a dedicated "Broken Builds" section at the top, even if they've been pushed off the main list by newer builds. This ensures you never miss a broken build that needs attention.

## Development

```bash
# Watch for TypeScript changes
npm run watch

# Run the app
npm start

# Build release packages
npm run package
```

## Tech Stack

- Electron
- TypeScript
- AWS SDK v3 (ECS, SSO)
- Axios (Bitbucket API)
- electron-store (Configuration persistence)
- menubar (Menu bar integration)

## License

MIT
