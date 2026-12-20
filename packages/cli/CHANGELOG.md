# @samcode-code/cli

## 0.1.0

### Minor Changes

- 8040bee: New interactive TUI (Task 4.2): `samcode [prompt]` opens the new interface built on the SamCode core. Finished messages go into your terminal's normal scrollback; only the live part redraws (at most 30 times a second). Tool calls show as cards with diffs and live command output, and permission asks offer five answers (keys 1–5). Pasting never sends by accident. `/model` opens a model picker with prices and remembers your choice; `/new`, `/help` and `/quit` work too. `--model`, `--yolo`, `--config` and `--plain` work on the root command. The project folder is the git root when you are inside a repository. The old prototype UI is gone.
- d9f1611: Checkpoints (Task 3.9): before `edit`, `multi_edit` or `write` changes a file, SamCode saves the file in a private git repository under its data folder. Your own `.git` is never touched. Before `bash` runs in the build agent, it saves the whole project, but only when something changed since the last save. Ignored files, `node_modules`, `vendor` and files over 5 MB are skipped. Without git installed, files are copied instead. Each tool call records its checkpoint id; `/undo` and `/rewind` will use them. Old checkpoints are pruned after 50 turns or 7 days. Settings: `sessions.checkpoints.enabled`, `maxTurns`, `maxFileSizeMb`.
- 67c372f: Layered configuration (Task 4.1):
  - SamCode now reads managed settings, `SAMCODE_*` environment variables, `<project>/.samcode/config.local.jsonc`, `<project>/.samcode/config.jsonc` (or `samcode.jsonc`) and `~/.config/samcode/config.jsonc`, in that order of precedence. In a folder you have not trusted, project files may only set display and model keys.
  - New `samcode config get|set|edit|path [--scope user|project|local]`. `set` keeps your comments and refuses invalid values. `get` hides API keys and header values.
  - Config errors now show the file, the line and the key.
  - `protectedBranches` is a top-level key, as in the configuration reference. It is no longer accepted inside `permission`.
  - The prototype's `~/.samcode/config.json` is moved into the new config once. The old file is kept as `config.json.bak`.
  - JSON Schema at `schema/config.json` (`bun run gen:schema`) and a generated configuration reference in the docs.
- df4e710: Custom themes: put a JSON theme file in `~/.config/samcode/themes/` (`%APPDATA%\samcode\themes\` on Windows), start from any theme with `extends`, name your own colours in `defs`, and change only the tokens you want. Edits apply while SamCode runs. A broken file is explained in the conversation and in `/settings → Appearance`, and SamCode uses `samcode-dark` until it is fixed. Editors get autocomplete from the published `schema/theme.json`. See docs/user/themes.md.
- aefeb13: Folder trust (Task 3.8): a trust decision is saved per folder in `trust.json` and covers its subfolders. In a folder that is not trusted (`samcode run` never asks, so an undecided folder is not trusted), project permission rules from `samcode.jsonc`, `.samcode/config.jsonc` and `.samcode/config.local.jsonc` can only make decisions stricter: their allows, `mode`, `trustedInstallHosts` and removals of protected branches are ignored. `auto` mode is refused there. The core API gains `getTrust`, `setTrust` and `revokeTrust` for the coming trust prompt and settings screen.
- bea6d5b: A more capable input box. ↑ and ↓ bring back earlier prompts (kept between runs) and Ctrl+R searches them. Ctrl+G edits the prompt in your `$EDITOR`. Type `@` to pick a project file, `!` to run a shell command without involving the agent (dangerous commands such as `rm -rf /` are still refused), and `@shot.png` or drag an image into the terminal to attach it for models that can see images. You can keep typing while the agent works: messages are queued and the agent picks them up after its current step. Esc twice clears the input and Ctrl+D on an empty input quits.
  
  Core: `UserInput.queue` queues a message while a turn runs instead of failing with `TURN_IN_PROGRESS`; `runUserShell` and `walk` are exported.
- 37c8418: Permission rules (Task 3.5): a new `permission` setting with allow/ask/deny rules per tool (`read`, `edit`, `bash`, `web_fetch`, `external_directory`, `mcp__…`), layered as managed > flags > project local > project > user > agent > built-in, where the longest matching pattern wins. Bash command lines are split into their simple commands (pipes, `&&`, `$(…)`, backticks, redirections) and the strictest decision wins. Defaults: reads allowed except secret files (`.env`, keys), edits and most commands ask, a safe list of read-only commands runs without asking, paths outside the project ask. A hard-deny list (`rm -rf /`, `curl … | sh`, force-push to main, writes to `~/.ssh`…) cannot be overridden by project or user rules. Commands that send data out or read secrets always ask. `samcode run` now uses these rules; asks are answered by `--permission-default`.
- f6858ad: Permission modes (Task 3.7): each session has a mode — `default`, `acceptEdits` (edits inside the project run without asking), `plan` (no edits; only read-only git commands) or `auto` (everything runs except the hard-deny list). Set it with `SAMCODE_PERMISSION_MODE` or `permission.mode` in config. `auto` is refused in a folder that is not trusted, unless the sandbox is on. `git commit` and `git push` now ask by default, also in `acceptEdits`.
- 0db69f4: Add the composite GitHub Action (`integrations/github-action`) supporting `review` mode (summary + ≤ 20 inline comments), `fix` mode (`/samcode fix` branch → headless `--max-cost` → PR), `custom` mode, fork/`pull_request_target` security guard, and least-privilege `GITHUB_TOKEN` documentation.
- cbaedba: Implement the local HTTP + SSE server (`samcode serve`) with OpenAPI 3.1.0 schema generation from Zod, Bearer token authentication (`state/server.json` mode `0600`), DNS-rebinding Host-header protection, optional CORS, 20 req/s rate limiting, and `/docs` Scalar reference in `--dev` mode.
- db39e3e: Add opt-in telemetry (`TelemetryClient`, off by default, `SAMCODE_TELEMETRY=0`), update checker + SHA-256 verification + atomic self-replace (`core/src/update/`), and wire `samcode doctor`, `samcode upgrade`, and `samcode uninstall` CLI commands.
- 1306faf: Loop and spending guards (Task 3.11). The agent stops and asks "I seem to be stuck repeating …" when:
  - the same tool call fails 3 times in a turn;
  - it makes 4 identical calls in a row;
  - or it is past 80 % of `maxSteps` with no file changes and nothing new for 3 steps.
  
  `budget.session` and `budget.daily` (USD) add a note at 80 % and stop the turn at 100 %. The turn ends as `budget_exceeded` and `samcode run` exits with code 3.
- 542c2e6: `samcode run` is complete (Task 3.12):
  - `--allow "tool(pattern)"` and `--deny "tool(pattern)"` (repeatable) add rules for this run only.
  - Exit code `2` when an action was denied or the agent needed input: an `ask_user` question with nobody to answer, or it got stuck repeating itself. `exitReason` is then `permission_denied` or `needs_input`.
  - Exit code `3` covers step, cost and budget limits.
- 6715596: `/settings` opens a settings screen: groups on the left (General, Appearance, Permissions, Providers, Context, Keybindings, MCP, Privacy, Advanced), fields on the right. Tab chooses the file a change goes to (User, Project or Project local), comments in your config files are kept, invalid values are refused with the reason shown, changes that let SamCode do more without asking are confirmed first, and settings fixed by your organisation show a 🔒. The Permissions group lists the folders you trusted or distrusted, and you can forget a decision there. Theme changes preview as you move and apply right away.
  
  Core: `TrustStore.list()` returns every folder decision.
- 7a1ddf7: A setup wizard on first launch: pick a theme, a provider (free options such as OpenRouter's free models and local Ollama come first), log in, choose a default and a small model, decide on anonymous telemetry (off by default, with the exact list of events shown), and decide whether to trust the current folder. Every step can be skipped (esc), the whole wizard too (ctrl+x), and `/setup` runs it again. Opening SamCode in a folder you have not decided on yet asks whether to trust it.
- 30a2000: More slash commands work: `/think off|low|medium|high` sets the reasoning effort for the rest of the session, `/cost` shows what this session, today and this month cost (with a per-model breakdown), `/status` shows version, folder, model, providers you are logged in to, context use and config files, `/permissions` shows the mode and your permission rules, and `/keys` lists the keyboard shortcuts. `/help` (or `?` on an empty input) opens a scrollable list of commands and keys.
  
  Core: `UserInput.reasoning` sets the reasoning effort from that message on.
- 7796cd2: Log in without leaving SamCode: `/login [provider]` lists the providers with their key status, then takes a pasted API key (shown masked, checked before it is saved) or, for OpenRouter, a browser login. `/logout [provider]` removes a saved key. A new key works from the next message, with no restart. `/help` now lists every command, and the "no API key" error points to `/login`.

### Patch Changes

- 74bc446: `AuthStore` with OS keychain storage (encrypted-file fallback with a warning), key resolution flag → env → config → keychain, key verification before saving, OpenRouter OAuth PKCE browser login, `DeviceFlowAuth` interface, and `samcode auth login|logout|list` (Task 2.4). The prototype no longer loads an install-folder `.env`.
- b2886b6: New `bash` tool (Task 3.4): runs commands in your shell (the new `shell` setting picks it; on Windows pwsh, powershell, git-bash or cmd), with a non-interactive environment, live output, colours stripped for the model, `cd` that persists between calls, a timeout (2 min default, 10 max) that stops the command and its child processes (SIGTERM, then SIGKILL after 3 s), and background mode with `bash_output` and `bash_kill`. Background commands stop when the session closes or SamCode exits.
- 1965380: Release builds: `bun run build` (npm bundle + binary for this OS) and `bun run build:all` (npm bundle for Node ≥ 22, 8 standalone binaries, archives and SHA256SUMS). Binaries never auto-load `.env`/`bunfig.toml` from the working folder (Task 1.4).
- d17d6e0: Built-in agents and Tab switching (Task 6.1 / S10.1): `AgentRegistry` (`build`, `plan`, `ask`, `debug`, `review`, sub-agents `general`, `explore`), per-agent tool filtering and stricter permission enforcement (`plan` read-only, `review` bash limited to `git diff/log/show/status`), chat-only models restricted to `ask`, `CoreAPI.listAgents`/`setAgent`, Tab/Shift+Tab cycling, `/review`, and `--agent`/`--plan` CLI flags. Eval pending.
- 75bd835: `samcode` command line with commander: `--version` (`x.y.z (<os>-<arch>, <runtime>)`), `--help` listing every command from the CLI reference, helpful errors for unknown flags, and "not implemented yet" stubs that name the Build Plan task (Task 1.3).
- 7b6f7e2: `Compactor` and output pruning (Task 5.5 / S8.4): auto-compaction at configured threshold (default 0.85) and manual `/compact [focus]` via `CoreAPI.compact`; prunes old `read`/`grep`/`bash` tool outputs (> 3 turns old) first and skips LLM summarisation if ≥ 20 % freed; summarises older turns with `smallModel` (goal, decisions, files changed, state, todos, errors, preferences) while keeping `keepRecentTurns` intact and preserving originals in the session log for `/rewind`; emits `compaction.started`/`completed` with tokens before/after; hooks context-length-exceeded recovery in `AgentRunner`. Eval pending.
- 4ea4bc2: Custom agents from Markdown (Task 6.2 / S10.2): YAML front-matter parser + Zod validation (`CustomAgentFrontMatterSchema`), discovery from `~/.config/samcode/agents/*.md` and `.samcode/agents/*.md`, warnings on unknown tools/keys, stripping of relaxing permissions from project agents in untrusted folders, `samcode agent create` generator, and `docs/user/write-an-agent.md`.
- 81b9a6b: Custom slash commands (Task 6.3 / S10.3): discovers `~/.config/samcode/commands/**/*.md` and `.samcode/commands/**/*.md` with subfolder `ns:name` namespaces and front-matter (`description`, `agent`, `model`, `argument-hint`), expands `$ARGUMENTS`, `$1..$9`, permission-gated `` !`cmd` `` (always requiring confirmation in untrusted folders), and `@file` mentions; wired `CoreAPI.listCommands` and `docs/user/write-a-command.md`.
- 7b474c1: New documentation: installation on macOS, Linux and Windows, development setup, a rewritten contributing guide and a project README. "Not implemented yet" messages no longer point to internal planning files, and the configuration reference and editor tooltips no longer show internal spec references.
- d870ae9: Long commands no longer freeze the agent: `bash` sends live output to the UI at most every 100 ms, finishes 2 s after the command exits even if a background child keeps its output pipe open, and force-finishes after a timeout or Esc. Network problems are shown: a model stream that is silent for 3 minutes (`SAMCODE_STALL_TIMEOUT_MS`) is treated as a dropped connection and retried, retries say "Network problem: can't reach <provider>", and a final failure is the new `PROVIDER_NETWORK` error with a check-your-connection hint. The fullscreen view (input and status bar pinned at the bottom) is now the default in a terminal; set `ui.fullscreen` to `false` for the inline view. When no provider is logged in, the welcome box, the status bar and a message in the conversation say so, with `/login`.
- ef2b2be: Lifecycle hooks (Task 6.5 / S11.3): `HookRunner` supporting `session_start`, `user_prompt`, `pre_tool`, `post_tool`, `stop`, `notification`, and `pre_compact` with JSON stdin, `SAMCODE_EVENT`/`SAMCODE_TOOL`/`SAMCODE_FILE_PATHS`/`SAMCODE_SESSION_ID` env vars, `match` regex, 60 s default timeout, exit 0 (`{ context }`), exit 2 blocking (stderr returned to model/user), non-zero warning, untrusted-folder project hook blocking, loop integration in `AgentRunner` & `dispatchTools`, and `docs/user/hooks-cookbook.md`.
- 657cf03: MCP client (Task 6.4 / S11.1): `McpManager` with stdio and Streamable HTTP transports (plus read-only legacy SSE deprecation warning), MCP `2026-07-28` requests with automatic `2025-11-25` handshake fallback, lazy connect after startup, `disabled|connecting|connected|needs_auth|failed` states with 3× retry and `mcp.status` events, `mcp__<server>__<tool>` namespacing, 1,024-char description cap, per-server `tools` allow-list, > 40 tools warning, untrusted project server blocking, `CoreAPI.mcpStatus`, `samcode mcp add|list|remove`, `/mcp`, and `docs/user/mcp-servers.md`.
- d4c5d78: Model catalogue with prices and capabilities: bundled models.dev snapshot (976 models, prototype presets first), daily remote refresh and provider lists (OpenRouter, Ollama) cached off the startup path, config overrides, chat-only flag, and `samcode models [provider] [--refresh] [--json]` (Task 2.5).
- 8079f92: The model picker has a Free group near the top (free models that can use tools), and typing "free" finds them. Picking a model while SAMCODE_MODEL is set (for example from a .env file) still saves your choice, and now warns that the variable will override it on the next start.
- afdb225: Monorepo scaffold: Bun workspaces, Turborepo, Biome, Vitest projects, dependency-cruiser boundaries (Task 1.1).
- e108432: Fixes from the Phase 5 review:
  - Compaction: a second compaction no longer brings back what the first one summarised; the summary comes before the kept turns; one long turn can shed old tool output; no "Compacted" note when nothing was freed; a too-long request is not retried unchanged; summaries and auto-titles count in /cost and budgets; token calibration compares like with like.
  - @mentions that need permission show the prompt (and Esc cancels it) instead of hanging; their contents no longer fill your message bubble or the rewind prefill.
  - /init shows its permission prompts, never replaces an existing AGENTS.md (the draft goes to AGENTS.draft.md), and writes nothing if it stopped early.
  - /resume shows the resumed session's activity; `samcode -c "prompt"` sends the prompt to the resumed session; rewinding no longer duplicates the message you edit; /undo, /rewind and /compact wait for the running turn.
  - Security: `@import` cannot follow a symlink out of the project; text containing `</tool_output>` or `</mention>` cannot close the wrapper; session ids with path separators are rejected.
  - The environment block names the configured shell, hides ignored paths, and is built once per turn.
- b442c1e: New pickers with fuzzy search. The model picker (`/model` or Ctrl+O) groups favourites, recent models and providers, and shows context size, price and tags (vision, reasoning, chat only); press Tab to star a favourite. `/theme` previews each theme as you move through the list and saves it with ⏎. `/resume` lists this project's sessions. The permission dialog shows edits as a diff with line numbers and web requests by domain, and Tab lets you edit the rule saved for "this session" and "always" answers. Questions from the agent can allow several answers.
- 6f2310d: New exploration tools (Task 3.2): `read` now numbers lines like `cat -n` with offset/limit (2,000 lines by default), cuts long lines, refuses binary files with their type, sends images to vision models, reads PDFs (≤ 50 pages per call) and Jupyter notebooks, and records a read snapshot for stale-read protection. New `list`, `glob` and `grep` tools respect `.gitignore` and the new `ignore` setting. `grep` uses ripgrep (from PATH, or downloaded once into the cache with a pinned checksum) and falls back to a built-in search.
- ff49391: `RulesLoader`, `/init`, `/memory`, and `#` memory prefix (Task 5.2 / S8.2): loads global and project rules (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, always-apply `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`), expands `@import` up to depth 3 inside root, lazily loads nested `AGENTS.md` on `read`, enforces the 8k-token budget with `/status` warnings, labels untrusted folders, wires `/init` (via `explore` sub-agent), `/memory` (`$EDITOR`), and `# <note>`.
- 180780a: `samcode run "<prompt>"`: headless runs with text, `--json` or `--stream-json` output, `-m`, `-a`, `--max-steps`, `--max-cost`, `--permission-default allow|deny`, `--continue`/`--session`, piped stdin, and exit codes 0/1/3/130. The npm bundle is now minified and split into lazily loaded chunks (7.7 MB in total, 0.1 MB parsed at startup), and it starts on Node again: `jsonc-parser`'s UMD build had broken it (Task 2.10).
- 1d87c55: Session resume, continue, rename, export, and auto-titles (Task 5.7 / S9.1): `samcode -c`, `samcode -r [id]`, `/resume` picker (hides child sessions, re-validates model and resets stale-read snapshots on resume), auto-title generation via `smallModel` (≤ 6 words, 50-char fallback), `/rename`, `/export [md|json] [path]`, `samcode export <id>`, `samcode sessions list|export|delete`, redacted Markdown (`<details>` tool calls + diff fences) and versioned JSON export, plus `docs/user/sessions.md`.
- fbf5e40: Skills discovery and `skill` tool (Task 6.6 / S11.4): `SkillRegistry` + `loadSkills` discovering `SKILL.md` folders from `skills.paths` (compatible with standard `SKILL.md` layouts), injecting only `name` + `description` into `ContextBuilder` and loading full `SKILL.md` content on demand via the `skill` tool; plus untrusted-folder E2E security test for the Phase 6 exit gate. Eval pending.
- 41d31f0: The status bar now shows how full the context window is (`▰▰▱▱▱ 31%`), tokens sent and received, the estimated cost and a badge for the permission mode (YOLO, PLAN, EDITS). On narrow terminals it drops the token counts and shortens the model name. The todo list is a titled panel, docked on the right in wide terminals; Ctrl+T hides it. When a turn that ran longer than 30 seconds finishes or needs your permission, SamCode rings the bell (or shows a system notification with `ui.notifications: "os"`). A `●` after the branch marks uncommitted changes.
- 22210db: Undo and rewind (Task 5.8 / S9.2): `CoreAPI.undo` restores all files changed in the last turn (in reverse checkpoint order, deleting created files) and informs the model with a system note; `CoreAPI.rewind(messageId, { files, conversation })` supports files + conversation, conversation only, and files only with a `rewind` JSONL record; `RewindDialog` (wired to `/rewind` and `Esc Esc` on empty input) displays the three modes, prefills the input box on conversation rewind, and shows the limitations notice; `/undo` wired in TUI.
- b7125fb: New welcome box at the top of the TUI: a large SAMCODE logo in the brand colours, the version, and a summary of the session (model name and id, provider, reasoning effort, agent, project and branch) plus quick hints. Narrow terminals and `--plain` get a one-line logo; ASCII-only mode draws the logo with `#`.
- Updated dependencies [db0bd3a]
- Updated dependencies [8040bee]
- Updated dependencies [74bc446]
- Updated dependencies [b2886b6]
- Updated dependencies [34c96ef]
- Updated dependencies [d17d6e0]
- Updated dependencies [d9f1611]
- Updated dependencies [2e6d3cc]
- Updated dependencies [7b6f7e2]
- Updated dependencies [67c372f]
- Updated dependencies [4051f04]
- Updated dependencies [8264d89]
- Updated dependencies [090aa71]
- Updated dependencies [4ea4bc2]
- Updated dependencies [81b9a6b]
- Updated dependencies [ec2227a]
- Updated dependencies [df4e710]
- Updated dependencies [7b474c1]
- Updated dependencies [2ae666b]
- Updated dependencies [aefeb13]
- Updated dependencies [802df3e]
- Updated dependencies [d870ae9]
- Updated dependencies [ef2b2be]
- Updated dependencies [bea6d5b]
- Updated dependencies [2d27119]
- Updated dependencies [243739c]
- Updated dependencies [e1b2dfd]
- Updated dependencies [657cf03]
- Updated dependencies [69b8b42]
- Updated dependencies [8e66f01]
- Updated dependencies [d4c5d78]
- Updated dependencies [8079f92]
- Updated dependencies [92a347d]
- Updated dependencies [00b3087]
- Updated dependencies [072dc03]
- Updated dependencies [37c8418]
- Updated dependencies [f6858ad]
- Updated dependencies [afdb225]
- Updated dependencies [e108432]
- Updated dependencies [222be66]
- Updated dependencies [cbaedba]
- Updated dependencies [db39e3e]
- Updated dependencies [b442c1e]
- Updated dependencies [cd7017f]
- Updated dependencies [353e49d]
- Updated dependencies [6f2310d]
- Updated dependencies [1306faf]
- Updated dependencies [ff49391]
- Updated dependencies [542c2e6]
- Updated dependencies [180780a]
- Updated dependencies [d185194]
- Updated dependencies [1d87c55]
- Updated dependencies [6715596]
- Updated dependencies [7a1ddf7]
- Updated dependencies [fbf5e40]
- Updated dependencies [30a2000]
- Updated dependencies [468a0a8]
- Updated dependencies [41d31f0]
- Updated dependencies [ac93762]
- Updated dependencies [fd66ddc]
- Updated dependencies [28179a1]
- Updated dependencies [41a8bf6]
- Updated dependencies [9a7c976]
- Updated dependencies [f5a559c]
- Updated dependencies [7796cd2]
- Updated dependencies [22210db]
- Updated dependencies [b7125fb]
  - @samcode-code/core@0.1.0
  - @samcode-code/tui@0.1.0
