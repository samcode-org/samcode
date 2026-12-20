> **Maintainers:** if `BUILD-PLAN.md` and `specs/` exist in your checkout, follow `BUILD-PLAN.md` §1 before any task (mandatory spec reading and checklist marking). They are private planning files: git-ignored, never committed or pushed. Contributors without them follow [CONTRIBUTING.md](CONTRIBUTING.md).

# AGENTS.md — SamCode repository

Context for AI coding agents (Claude Code, SamCode itself, Kilo, Cursor…) working on this repo. Tags like `[S05] §4` in code comments point to the maintainers' private spec pack (`specs/`, not in the public repo).

## What this is
SamCode: an MIT-licensed terminal coding agent that works with any model provider. TypeScript, Bun workspaces.
`packages/core` = engine (sessions, agent loop, tools, permissions, providers, MCP, server). `packages/tui` = Ink UI.
`packages/cli` = `samcode` binary. The TUI talks to core **only** through `CoreAPI`/`CoreClient`.

## Golden rules
1. **Every tool call goes through `PermissionEngine.check()`.** Never execute a side effect from a tool without it. Never weaken hard denies (`core/src/permission/hard-deny.ts`) without a security review.
2. **`core` never imports `tui`.** UI state comes from events only (05 §6).
3. **Names are canonical** (05 §4, 10). Don't invent synonyms for classes, events, config keys or statuses.
4. **Config schema changes** go through Zod in `core/src/config/schema.ts`, then `bun run gen:schema`, plus a migration if a key is renamed.
5. **Prompt or tool-description changes** need an eval comparison (`bun run evals --suite quick`) in the PR.
6. **No network on the startup path.** Lazy-load providers, MCP, shiki.
7. **Never log secrets.** Use the redacting logger; never `console.log` in library code.
8. **Windows is first-class.** Use `path` helpers, test pwsh + git-bash, no POSIX-only assumptions.

## Commands
> `evals` arrives in Phase 8 (Build Plan Task 8.x). `bun run dev` launches the TUI from source (the prototype UI was removed in Task 4.2).
```
bun install
bun run dev            # run CLI from source (uses SAMCODE_DATA_DIR=.samcode-dev)
bun run test           # unit + integration (mock model)
bun run test:e2e       # PTY end-to-end
bun run typecheck && bun run lint
bun run build          # npm bundle + binary for this OS
bun run evals -- --suite quick --model <provider/model>
bun run changeset      # every user-facing change needs one
```

## Testing
Use `MockLanguageModel` scripts for loop behaviour (15 §2). Golden tests for edit matching, bash splitting, permission resolution and theme rendering. Add a test for every bug fix.

## Style
TypeScript strict, ESM, no default exports (except plugin entry points), Zod for all external input, `SamCodeError` with `code`/`hint` for user-facing errors, `AbortSignal` threaded through anything async that can be cancelled. Small files (< 400 lines), one tool per folder under `core/src/tool/`.

## Where things are
Agent loop `core/src/agent/runner.ts` · prompts `core/src/agent/prompts/` · tools `core/src/tool/*` · permissions `core/src/permission/` · providers `core/src/provider/` · config `core/src/config/` · server `core/src/server/` · TUI components `tui/src/components/` · themes `tui/src/theme/themes/`.

## Repository & branches
- Remote: `origin` = https://github.com/samcode-org/samcode.git. Default branch `main`.
- `main` holds all finished work (Phases 1–7 were fast-forwarded into it and their branches deleted on 2026-12-16). Start each new piece of work on a branch from `main`, named after the change (e.g. `feat/release-v1-readiness`), and delete it once merged.
- **Never push, open PRs or merge unless the owner asks in that conversation.** Never force-push.
- Several agents (Claude Code, antigravity…) may share this working tree. Run `git status` before committing, and commit only your own files.
- Commits: `git commit -s`, Conventional Commit messages, and a changeset for user-facing changes. Maintainers also add a "Spec read receipt" and log each finished task in the BUILD-PLAN progress table.
- **Never commit `specs/`, `BUILD-PLAN.md` or `docs/dev/prototype-behaviour.md`** (git-ignored; the repository is public). Tests that read `specs/` skip when it is absent (`HAS_SPECS` in `packages/core/test/specs.ts`).
- Branch names describe the change, never a phase number: `feat/…`, `fix/…`, `docs/…`, `test/…`, `refactor/…`, `chore/…`.

## TUI rendering rules (learned the hard way)
- Inline mode (`ui.fullscreen: false`, and `--plain` or non-TTY output): Ink redraws the live region by erasing it, and lines that scrolled off the top can't be erased. **Never let the live region grow taller than the window**, or every redraw leaves a duplicate in the scrollback. Streaming text commits finished paragraphs to `<Static>` (`tui/src/state/stream-split.ts`), and the live tail is clipped with `fitRows`.
- A change in width clears the screen and reprints `<Static>` (`useResizeRepaint` in `tui/src/state/app-hooks.ts`). Don't remove this: without it, narrowing the window leaves copies of the input box.
- Fullscreen mode (`ui.fullscreen`, the default in a terminal since v0.1.0-beta.2): alternate screen, laid out by `tui/src/components/Screen.tsx`, with the input and status bar pinned below a scroll view. The mouse wheel arrives as SGR sequences that `tui/src/state/mouse.ts` filters out *before* Ink, otherwise they get typed into the input box. Keep `app.tsx` under 400 lines.
- The project overview (`core/src/context/project-overview.ts`), file map and explore-first rules go into the system prompt. Changing them is a prompt change and needs evals.

## Test helpers
- PTY end-to-end harness: `packages/cli/e2e/pty.ts`. `startSamcode({cwd, env, cols, rows})` provides `screen()`, `waitFor`, `type`, `resize`. Always set temp `SAMCODE_CONFIG_DIR`, `SAMCODE_DATA_DIR` and `HOME`: never touch the real `~/.samcode` or the keychain.
- Mock model: `SAMCODE_TEST_MODEL=mock:<script.json>` (each turn, and the session title, uses one script entry). `SAMCODE_TEST_STREAM_MS=<ms>` slows streaming for render tests.
- Wait for the expected screen (`vi.waitFor`, `waitFor`), not fixed sleeps. Fixed delays have caused flaky tests under full-suite load.
