---
title: SamCode Documentation
description: The open-source coding agent that works with any model.
---

Welcome to **SamCode** — an MIT-licensed terminal coding agent built in TypeScript that works with Anthropic, OpenAI, Google Gemini, DeepSeek, OpenRouter, Ollama, and any OpenAI-compatible provider.

## Quick Start

```bash
npm install -g @samcode-code/cli@beta
samcode
```

Or install the standalone binary on macOS / Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install | SAMCODE_VERSION=v0.1.0-beta.1 bash
samcode
```

Or on Windows (PowerShell):

```powershell
$env:SAMCODE_VERSION='v0.1.0-beta.1'; irm https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install.ps1 | iex
samcode
```

## Documentation Index

- **Installation & Providers:** see `docs/user/installation.md`, `docs/user/providers.md`, `docs/user/authentication.md`, `docs/user/custom-providers.md`, `docs/user/models.md`
- **Configuration & Themes:** see `docs/user/configuration.md`, `docs/user/themes.md`, `docs/user/custom-themes.md`
- **Sessions & Extensibility:** see `docs/user/sessions.md`, `docs/user/write-an-agent.md`, `docs/user/write-a-command.md`, `docs/user/mcp-servers.md`, `docs/user/hooks-cookbook.md`
- **Headless, Server, SDK & CI:** see `docs/user/headless.md`, `docs/user/server-api.md`, `docs/user/sdk.md`, `docs/user/github-action.md`
- **Security, Telemetry & Troubleshooting:** see `docs/security/controls.md`, `docs/telemetry.md`, `docs/user/troubleshooting.md`
