# @samcode-code/tui

## 0.1.0

### Minor Changes

- 8040bee: New interactive TUI (Task 4.2): `samcode [prompt]` opens the new interface built on the SamCode core. Finished messages go into your terminal's normal scrollback; only the live part redraws (at most 30 times a second). Tool calls show as cards with diffs and live command output, and permission asks offer five answers (keys 1–5). Pasting never sends by accident. `/model` opens a model picker with prices and remembers your choice; `/new`, `/help` and `/quit` work too. `--model`, `--yolo`, `--config` and `--plain` work on the root command. The project folder is the git root when you are inside a repository. The old prototype UI is gone.
- 2e6d3cc: The `/` list and `/help` now show every built-in command, including those not built yet (`/agent`, `/think`, `/cost`, `/status`, `/permissions`, `/theme`, `/keys`, `/settings`, `/init`, `/memory`, `/compact`, `/resume`, `/rename`, `/export`, `/undo`, `/rewind`, `/review`, `/mcp`, `/doctor`, `/bug`, `/commit`). Those appear dimmed with the release task that brings them, and running one says when it arrives. The list scrolls (8 rows at a time).
- df4e710: Custom themes: put a JSON theme file in `~/.config/samcode/themes/` (`%APPDATA%\samcode\themes\` on Windows), start from any theme with `extends`, name your own colours in `defs`, and change only the tokens you want. Edits apply while SamCode runs. A broken file is explained in the conversation and in `/settings → Appearance`, and SamCode uses `samcode-dark` until it is fixed. Editors get autocomplete from the published `schema/theme.json`. See docs/user/themes.md.
- 802df3e: New opt-in fullscreen mode (`ui.fullscreen: true`, or Settings → Appearance → Fullscreen): the input box and status bar stay pinned at the bottom while the conversation scrolls above them with the mouse wheel, PgUp/PgDn, Ctrl+Home and Ctrl+End. Scrolled up, the view stays where you are reading while a reply streams; sending a message jumps back to the latest output. To select text, hold Shift (Option in iTerm2) while dragging.
- bea6d5b: A more capable input box. ↑ and ↓ bring back earlier prompts (kept between runs) and Ctrl+R searches them. Ctrl+G edits the prompt in your `$EDITOR`. Type `@` to pick a project file, `!` to run a shell command without involving the agent (dangerous commands such as `rm -rf /` are still refused), and `@shot.png` or drag an image into the terminal to attach it for models that can see images. You can keep typing while the agent works: messages are queued and the agent picks them up after its current step. Esc twice clears the input and Ctrl+D on an empty input quits.
  
  Core: `UserInput.queue` queues a message while a turn runs instead of failing with `TURN_IN_PROGRESS`; `runUserShell` and `walk` are exported.
- e1b2dfd: Replies are now formatted instead of showing raw Markdown: headings, **bold**, *italic*, ~~strikethrough~~, inline code, links, nested and numbered lists, task lists, quotes, tables and code blocks (in a box with the language name) all render properly, without `*`, `#` or backticks. Each reply starts with the ✦ star. The welcome logo is about 30 % smaller, with the ✦ star beside it.
- b442c1e: New pickers with fuzzy search. The model picker (`/model` or Ctrl+O) groups favourites, recent models and providers, and shows context size, price and tags (vision, reasoning, chat only); press Tab to star a favourite. `/theme` previews each theme as you move through the list and saves it with ⏎. `/resume` lists this project's sessions. The permission dialog shows edits as a diff with line numbers and web requests by domain, and Tab lets you edit the rule saved for "this session" and "always" answers. Questions from the agent can allow several answers.
- 6715596: `/settings` opens a settings screen: groups on the left (General, Appearance, Permissions, Providers, Context, Keybindings, MCP, Privacy, Advanced), fields on the right. Tab chooses the file a change goes to (User, Project or Project local), comments in your config files are kept, invalid values are refused with the reason shown, changes that let SamCode do more without asking are confirmed first, and settings fixed by your organisation show a 🔒. The Permissions group lists the folders you trusted or distrusted, and you can forget a decision there. Theme changes preview as you move and apply right away.
  
  Core: `TrustStore.list()` returns every folder decision.
- 7a1ddf7: A setup wizard on first launch: pick a theme, a provider (free options such as OpenRouter's free models and local Ollama come first), log in, choose a default and a small model, decide on anonymous telemetry (off by default, with the exact list of events shown), and decide whether to trust the current folder. Every step can be skipped (esc), the whole wizard too (ctrl+x), and `/setup` runs it again. Opening SamCode in a folder you have not decided on yet asks whether to trust it.
- 30a2000: More slash commands work: `/think off|low|medium|high` sets the reasoning effort for the rest of the session, `/cost` shows what this session, today and this month cost (with a per-model breakdown), `/status` shows version, folder, model, providers you are logged in to, context use and config files, `/permissions` shows the mode and your permission rules, and `/keys` lists the keyboard shortcuts. `/help` (or `?` on an empty input) opens a scrollable list of commands and keys.
  
  Core: `UserInput.reasoning` sets the reasoning effort from that message on.
- 468a0a8: Typing `/` in the prompt now lists the available commands with a short description. Keep typing to filter, use ↑/↓ to choose, Tab to complete, ⏎ to run the highlighted command and Esc to close the list (Esc there no longer stops a running turn).
- 41d31f0: The status bar now shows how full the context window is (`▰▰▱▱▱ 31%`), tokens sent and received, the estimated cost and a badge for the permission mode (YOLO, PLAN, EDITS). On narrow terminals it drops the token counts and shortens the model name. The todo list is a titled panel, docked on the right in wide terminals; Ctrl+T hides it. When a turn that ran longer than 30 seconds finishes or needs your permission, SamCode rings the bell (or shows a system notification with `ui.notifications: "os"`). A `●` after the branch marks uncommitted changes.
- ac93762: Code blocks in replies are now syntax-highlighted in your theme's colours (32 common languages, loaded only when a reply contains code). Links are clickable in terminals that support it (iTerm2, WezTerm, Windows Terminal, VS Code, Ghostty, kitty, GNOME Terminal and others; set `FORCE_HYPERLINK=1` or `0` to override); elsewhere the address is shown after the link text. Set `ui.codeLineNumbers` to `true` for line numbers in code blocks.
- fd66ddc: Theme engine (Task 4.3): 13 built-in themes (samcode-dark/light, high-contrast dark/light, tokyo-night, catppuccin mocha/latte, dracula, gruvbox-dark, nord, one-dark, solarized-light, ansi) plus `system`, which follows your terminal's background. Colours adapt to truecolor, 256-colour, 16-colour and no-colour terminals (`NO_COLOR`, `FORCE_COLOR`). ASCII glyphs and reduced motion are available for accessibility. Every built-in theme meets WCAG AA for the text it paints on backgrounds.
- 9a7c976: Tool calls read better: each card is one line with the key argument and a summary (`edit src/app.ts (+2 −1)`, `bash npm test exit 1 · 3.1s`). Edits show a diff with line numbers and the changed words highlighted, side by side in terminals 140 columns or wider. Running commands show their last 10 lines live. Press Ctrl+E to see the last tool call in full.
- 7796cd2: Log in without leaving SamCode: `/login [provider]` lists the providers with their key status, then takes a pasted API key (shown masked, checked before it is saved) or, for OpenRouter, a browser login. `/logout [provider]` removes a saved key. A new key works from the next message, with no restart. `/help` now lists every command, and the "no API key" error points to `/login`.
- b7125fb: New welcome box at the top of the TUI: a large SAMCODE logo in the brand colours, the version, and a summary of the session (model name and id, provider, reasoning effort, agent, project and branch) plus quick hints. Narrow terminals and `--plain` get a one-line logo; ASCII-only mode draws the logo with `#`.

### Patch Changes

- 34c96ef: New logo and accessible brand colours in the TUI. The welcome box draws the `{ ■ }` symbol in brand green next to the `SamCode` wordmark in the text colour (3 rows instead of 4, no amber), and the header shows `{■} samcode`. Replies are marked with a green `■` instead of the amber `✦`. Every text colour in `samcode-dark` and `samcode-light` now reaches WCAG AA (4.5:1) on the background and panels: lighter subtle text, comments and danger in dark; a lighter panel, darker amber, warning, subtle text and comments in light. Markdown headings use the text colour, and light-mode success has its own green (`#116329`), so "passed" is no longer the brand colour.
- d17d6e0: Built-in agents and Tab switching (Task 6.1 / S10.1): `AgentRegistry` (`build`, `plan`, `ask`, `debug`, `review`, sub-agents `general`, `explore`), per-agent tool filtering and stricter permission enforcement (`plan` read-only, `review` bash limited to `git diff/log/show/status`), chat-only models restricted to `ask`, `CoreAPI.listAgents`/`setAgent`, Tab/Shift+Tab cycling, `/review`, and `--agent`/`--plan` CLI flags. Eval pending.
- 7b6f7e2: `Compactor` and output pruning (Task 5.5 / S8.4): auto-compaction at configured threshold (default 0.85) and manual `/compact [focus]` via `CoreAPI.compact`; prunes old `read`/`grep`/`bash` tool outputs (> 3 turns old) first and skips LLM summarisation if ≥ 20 % freed; summarises older turns with `smallModel` (goal, decisions, files changed, state, todos, errors, preferences) while keeping `keepRecentTurns` intact and preserving originals in the session log for `/rewind`; emits `compaction.started`/`completed` with tokens before/after; hooks context-length-exceeded recovery in `AgentRunner`. Eval pending.
- d870ae9: Long commands no longer freeze the agent: `bash` sends live output to the UI at most every 100 ms, finishes 2 s after the command exits even if a background child keeps its output pipe open, and force-finishes after a timeout or Esc. Network problems are shown: a model stream that is silent for 3 minutes (`SAMCODE_STALL_TIMEOUT_MS`) is treated as a dropped connection and retried, retries say "Network problem: can't reach <provider>", and a final failure is the new `PROVIDER_NETWORK` error with a check-your-connection hint. The fullscreen view (input and status bar pinned at the bottom) is now the default in a terminal; set `ui.fullscreen` to `false` for the inline view. When no provider is logged in, the welcome box, the status bar and a message in the conversation say so, with `/login`.
- 243739c: The todo list now docks on the right from exactly 120 columns, and diffs show side by side from exactly 140 columns (before, both needed one column more).
- 657cf03: MCP client (Task 6.4 / S11.1): `McpManager` with stdio and Streamable HTTP transports (plus read-only legacy SSE deprecation warning), MCP `2026-07-28` requests with automatic `2025-11-25` handshake fallback, lazy connect after startup, `disabled|connecting|connected|needs_auth|failed` states with 3× retry and `mcp.status` events, `mcp__<server>__<tool>` namespacing, 1,024-char description cap, per-server `tools` allow-list, > 40 tools warning, untrusted project server blocking, `CoreAPI.mcpStatus`, `samcode mcp add|list|remove`, `/mcp`, and `docs/user/mcp-servers.md`.
- 8079f92: The model picker has a Free group near the top (free models that can use tools), and typing "free" finds them. Picking a model while SAMCODE_MODEL is set (for example from a .env file) still saves your choice, and now warns that the variable will override it on the next start.
- 00b3087: Long replies no longer print several times in the scrollback: finished paragraphs are committed as the reply streams, and the part still being written never grows taller than the window. Narrowing the terminal no longer leaves copies of the input box behind: the screen is cleared and the conversation reprinted at the new width.
- afdb225: Monorepo scaffold: Bun workspaces, Turborepo, Biome, Vitest projects, dependency-cruiser boundaries (Task 1.1).
- e108432: Fixes from the Phase 5 review:
  - Compaction: a second compaction no longer brings back what the first one summarised; the summary comes before the kept turns; one long turn can shed old tool output; no "Compacted" note when nothing was freed; a too-long request is not retried unchanged; summaries and auto-titles count in /cost and budgets; token calibration compares like with like.
  - @mentions that need permission show the prompt (and Esc cancels it) instead of hanging; their contents no longer fill your message bubble or the rewind prefill.
  - /init shows its permission prompts, never replaces an existing AGENTS.md (the draft goes to AGENTS.draft.md), and writes nothing if it stopped early.
  - /resume shows the resumed session's activity; `samcode -c "prompt"` sends the prompt to the resumed session; rewinding no longer duplicates the message you edit; /undo, /rewind and /compact wait for the running turn.
  - Security: `@import` cannot follow a symlink out of the project; text containing `</tool_output>` or `</mention>` cannot close the wrapper; session ids with path separators are rejected.
  - The environment block names the configured shell, hides ignored paths, and is built once per turn.
- 222be66: "Compacted conversation" now appears after /compact and auto-compaction (the TUI was not listening for it), and /compact says so when there is nothing to compact yet.
- ff49391: `RulesLoader`, `/init`, `/memory`, and `#` memory prefix (Task 5.2 / S8.2): loads global and project rules (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, always-apply `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`), expands `@import` up to depth 3 inside root, lazily loads nested `AGENTS.md` on `read`, enforces the 8k-token budget with `/status` warnings, labels untrusted folders, wires `/init` (via `explore` sub-agent), `/memory` (`$EDITOR`), and `# <note>`.
- 1d87c55: Session resume, continue, rename, export, and auto-titles (Task 5.7 / S9.1): `samcode -c`, `samcode -r [id]`, `/resume` picker (hides child sessions, re-validates model and resets stale-read snapshots on resume), auto-title generation via `smallModel` (≤ 6 words, 50-char fallback), `/rename`, `/export [md|json] [path]`, `samcode export <id>`, `samcode sessions list|export|delete`, redacted Markdown (`<details>` tool calls + diff fences) and versioned JSON export, plus `docs/user/sessions.md`.
- 41a8bf6: Token estimation and context meter (Task 5.4 / S8.5): `TokenEstimator` with OpenAI-family pre-tokenizer and `chars / 3.6` heuristic, per-model running correction factor calibrated from provider-reported usage, effective context window (`context - maxOutput`), and status bar meter updates after each step and compaction.
- 22210db: Undo and rewind (Task 5.8 / S9.2): `CoreAPI.undo` restores all files changed in the last turn (in reverse checkpoint order, deleting created files) and informs the model with a system note; `CoreAPI.rewind(messageId, { files, conversation })` supports files + conversation, conversation only, and files only with a `rewind` JSONL record; `RewindDialog` (wired to `/rewind` and `Esc Esc` on empty input) displays the three modes, prefills the input box on conversation rewind, and shows the limitations notice; `/undo` wired in TUI.
- Updated dependencies [db0bd3a]
- Updated dependencies [8040bee]
- Updated dependencies [74bc446]
- Updated dependencies [b2886b6]
- Updated dependencies [d17d6e0]
- Updated dependencies [d9f1611]
- Updated dependencies [7b6f7e2]
- Updated dependencies [67c372f]
- Updated dependencies [4051f04]
- Updated dependencies [8264d89]
- Updated dependencies [090aa71]
- Updated dependencies [4ea4bc2]
- Updated dependencies [81b9a6b]
- Updated dependencies [ec2227a]
- Updated dependencies [7b474c1]
- Updated dependencies [2ae666b]
- Updated dependencies [aefeb13]
- Updated dependencies [802df3e]
- Updated dependencies [d870ae9]
- Updated dependencies [ef2b2be]
- Updated dependencies [bea6d5b]
- Updated dependencies [2d27119]
- Updated dependencies [657cf03]
- Updated dependencies [69b8b42]
- Updated dependencies [8e66f01]
- Updated dependencies [d4c5d78]
- Updated dependencies [92a347d]
- Updated dependencies [072dc03]
- Updated dependencies [37c8418]
- Updated dependencies [f6858ad]
- Updated dependencies [afdb225]
- Updated dependencies [e108432]
- Updated dependencies [222be66]
- Updated dependencies [cbaedba]
- Updated dependencies [db39e3e]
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
- Updated dependencies [fbf5e40]
- Updated dependencies [30a2000]
- Updated dependencies [28179a1]
- Updated dependencies [41a8bf6]
- Updated dependencies [f5a559c]
- Updated dependencies [7796cd2]
- Updated dependencies [22210db]
  - @samcode-code/core@0.1.0
