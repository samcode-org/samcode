---
title: Getting Started
description: Install SamCode and run your first coding session.
---

Install SamCode (`v0.1.0-beta.2`) using npm or a standalone binary:

**npm (Node.js 22+):**

```bash
npm install -g @samcode-code/cli@beta
# or run directly:
npx @samcode-code/cli@beta
```

**macOS / Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install | SAMCODE_VERSION=v0.1.0-beta.2 bash
```

**Windows (PowerShell):**

```powershell
$env:SAMCODE_VERSION='v0.1.0-beta.2'; irm https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install.ps1 | iex
```

Then run `samcode` inside any project directory to launch the interactive TUI, or `samcode run "Fix the tests"` for headless automation.
