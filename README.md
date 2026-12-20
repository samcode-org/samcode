<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/samcode-logo-dark.svg">
    <img src="docs/assets/brand/samcode-logo-light.svg" alt="SamCode" width="360">
  </picture>
</h1>

<p align="center"><strong>The open-source coding agent for your terminal that works with any model.</strong></p>

SamCode reads your project, edits files, runs commands and tests, and explains what it's doing, all
from your terminal. Bring any model: Claude, GPT, Gemini, DeepSeek, Grok, open models on OpenRouter
(including free ones), or a model running on your own machine.

[![CI](https://github.com/samcode-org/samcode/actions/workflows/ci.yml/badge.svg)](https://github.com/samcode-org/samcode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **Status: public beta (`v0.1.0-beta.2`).** Install via npm or a prebuilt binary below. See [installation](docs/user/installation.md).

## Features

- **Any model, your choice.** 16 providers built in: Anthropic, OpenAI, Google, Azure, Amazon
  Bedrock, Google Vertex, Mistral, xAI, DeepSeek, Groq, Cerebras, Together, Fireworks, OpenRouter,
  and local models through Ollama and LM Studio. Switch models mid-conversation with `/model`.
- **Understands your project.** Detects your languages, frameworks and build/test commands, reads
  `AGENTS.md` / `CLAUDE.md` rules, and explores the code before changing it.
- **Safe by default.** Every file edit and shell command goes through a permission check. You
  approve once, for the session, or always. Dangerous commands are always blocked, and untrusted
  folders run read-only.
- **Undo anything.** Every change is checkpointed: `/undo` the last turn or `/rewind` to any earlier
  point, files and conversation included.
- **Agents for the job.** `build` (writes code), `plan` (read-only planning), `ask`, `debug`,
  `review`, plus your own custom agents, slash commands and skills.
- **Extensible.** MCP servers, hooks, custom providers, and a local HTTP API with a TypeScript SDK.
- **Built for the terminal.** Fast streaming UI, syntax-highlighted diffs, 13 themes (including
  high-contrast), a fullscreen view with the input pinned at the bottom, and a plain mode for screen
  readers.
- **Scriptable.** `samcode run "…"` for CI and scripts, plus a GitHub Action that reviews and fixes
  pull requests.
- **Cost-aware.** Live token and cost display, per-session budgets, and free-model support.
- **Cross-platform.** macOS, Linux and Windows, all first-class.

## Install

**Via npm** (Node.js 22+):

```bash
npm install -g @samcode-code/cli@beta
# or run without installing:
npx @samcode-code/cli@beta
```

**macOS / Linux** (standalone binary, verifies SHA-256 checksum):

```bash
curl -fsSL https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install | SAMCODE_VERSION=v0.1.0-beta.2 bash
```

**Windows** (PowerShell, standalone binary):

```powershell
$env:SAMCODE_VERSION='v0.1.0-beta.2'; irm https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install.ps1 | iex
```

You can also download archives directly from [GitHub Releases](https://github.com/samcode-org/samcode/releases/tag/v0.1.0-beta.2) or build from source. Full guide for macOS, Linux and Windows: [docs/user/installation.md](docs/user/installation.md).

## Update SamCode

Check for a new version, then update the same way you installed:

```bash
samcode upgrade --channel beta     # tells you if an update is available and the command to run
```

**npm:**

```bash
npm install -g @samcode-code/cli@beta
```

**macOS / Linux binary:** run the install script again; it replaces the old binary.

```bash
curl -fsSL https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install | SAMCODE_VERSION=v0.1.0-beta.2 bash
```

**Windows binary** (PowerShell):

```powershell
$env:SAMCODE_VERSION='v0.1.0-beta.2'; irm https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install.ps1 | iex
```

Check the version with `samcode --version`. SamCode also shows a notice once a day when a new
version is out.

## What's new in v0.1.0-beta.2

- **Long commands no longer freeze the agent.** A command that floods output (scanning or cleaning
  up files) stays responsive, and a command that leaves a background process holding its output now
  finishes and returns its result.
- **Network problems are shown.** If the provider can't be reached or the connection goes silent,
  SamCode says "Network problem", retries (up to 4 times) and then asks you to check your
  connection, instead of waiting forever.
- **Input stays at the bottom.** The fullscreen view is now the default: the input box and status
  bar are pinned to the bottom of the terminal and only the conversation scrolls. Prefer the old
  inline view? `samcode config set ui.fullscreen false`.
- **Login state on first run.** If you are not logged in to any provider, the welcome box, the
  status bar and a message in the conversation say so, with `/login` to fix it.
- **New `{ ■ }` logo and accessible colours.** Every text colour in the SamCode themes meets WCAG AA.

## Quick start

```bash
cd your-project
samcode
```

On first run, SamCode asks whether you trust the folder, then helps you pick a provider and model.
Paste an API key, or log in to OpenRouter in your browser and use a free model. Then just ask:

```text
› explain how authentication works in this project
› add input validation to the signup form and run the tests
```

Press **Tab** to switch to the read-only `plan` agent (or start with `samcode --plan`) when you want
a plan before any code changes.

Handy commands: `/model` (switch model), `/agent`, `/login` (add a key), `/settings`, `/undo`,
`/rewind`, `/help`. Type `/` to see them all, and `@` to mention a file.

Headless, for scripts and CI:

```bash
samcode run "fix the failing test in src/date.test.ts" --max-cost 0.50
```

## Documentation

| Topic | |
|---|---|
| Getting started | [Installation](docs/user/installation.md) · [Authentication](docs/user/authentication.md) · [Models](docs/user/models.md) · [Providers](docs/user/providers.md) |
| Configuring | [Configuration reference](docs/user/configuration.md) · [Themes](docs/user/themes.md) · [Custom providers](docs/user/custom-providers.md) |
| Working with it | [Sessions](docs/user/sessions.md) · [Headless mode](docs/user/headless.md) |
| Extending | [MCP servers](docs/user/mcp-servers.md) · [Custom agents](docs/user/write-an-agent.md) · [Custom commands](docs/user/write-a-command.md) · [Hooks](docs/user/hooks-cookbook.md) |
| Integrations | [HTTP server API](docs/user/server-api.md) · [TypeScript SDK](docs/user/sdk.md) · [GitHub Action](docs/user/github-action.md) |
| Developing SamCode | [Development setup](docs/dev/development-setup.md) · [Contributing](CONTRIBUTING.md) · [Error codes](docs/dev/error-codes.md) |

## Contributing

Contributions are very welcome, from typo fixes to new providers. Start with
[CONTRIBUTING.md](CONTRIBUTING.md) and the [development setup](docs/dev/development-setup.md), and
look for issues labelled
[`good first issue`](https://github.com/samcode-org/samcode/labels/good%20first%20issue).

Found a security problem? Please report it privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Theme palette credits: [THEMES-CREDITS.md](THEMES-CREDITS.md).
