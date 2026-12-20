/**
 * `samcode [prompt]` ([S11] §5, Task 4.2): the interactive TUI on the in-process core. The project
 * root is the git root when inside a repository. Config errors don't stop the TUI: the broken file
 * keeps its last valid content and a note explains (S7.3 AC2).
 */
import { basename, join } from 'node:path';
import { checkForUpdate, type ModelRef, type UpdateChannel } from '@samcode-code/core';
import { launchTui, readGitBranch, readGitDirty } from '@samcode-code/tui';
import { createAuthBridge } from '../auth-bridge.js';
import type { CliContext } from '../core.js';
import { createHostInfo } from '../host-info.js';
import { createInputServices } from '../input-services.js';
import { createModelPrefsStore, saveModel } from '../model-prefs.js';
import { buildSessionCore, findProjectRoot } from '../session-core.js';
import { createSettingsHost } from '../settings-host.js';
import { markSetupDone, setupSteps } from '../setup-state.js';
import { samcodeVersion } from '../version.js';

export interface InteractiveOptions {
  prompt: string[];
  continue?: boolean;
  resume?: string | boolean;
  model?: string;
  agent?: string;
  plan?: boolean;
  yolo?: boolean;
  config?: string;
  plain?: boolean;
}

export async function startInteractive(opts: InteractiveOptions, ctx: CliContext): Promise<void> {
  const projectDir = findProjectRoot(ctx.cwd);
  const core = buildSessionCore(ctx, {
    projectDir,
    interactive: true,
    strict: false,
    ...(opts.model ? { flags: { model: opts.model as ModelRef } } : {}),
    ...(opts.config ? { extraConfig: opts.config } : {}),
    ...(opts.yolo ? { modeFlag: 'auto' as const } : {}),
  });
  const notes: { text: string; tone?: 'info' | 'warning' | 'error'; hint?: string }[] = core.configService.errors.map(
    (e) => ({ text: e.message, tone: 'error' as const, hint: 'SamCode uses the last valid settings of that file.' }),
  );
  const trust = await core.client.getTrust(projectDir);
  // A folder the user chose not to trust: say what that means (an unknown one gets the trust prompt).
  if (trust.state === 'untrusted') {
    notes.push({
      text: 'This folder is not trusted: project settings that can run code are off and project permission rules can only be stricter.',
      tone: 'info',
      hint: 'Change it in /settings, or run /setup.',
    });
  }
  const steps = setupSteps({
    userConfigFile: core.configService.fileFor('user'),
    stateDir: core.paths.state,
    trust,
    hasPrompt: opts.prompt.length > 0,
  });
  // Local only (bundled snapshot + disk cache): no network on the startup path.
  await core.catalog.load();
  const watcher = new AbortController();
  core.configService.watch(watcher.signal);
  const branch = readGitBranch(projectDir);
  const dirty = branch ? await readGitDirty(projectDir) : false;
  const provider = core.model?.split('/')[0];
  const modelName = core.model ? core.catalog.get(core.model)?.name : undefined;
  const welcome = {
    version: samcodeVersion(),
    ...(core.model ? { model: core.model } : {}),
    ...(modelName ? { modelName } : {}),
    ...(provider ? { provider: core.registry.providerName(provider) } : {}),
    ...(core.config.reasoning?.effort ? { effort: core.config.reasoning.effort } : {}),
  };
  let resumeSessionId: string | undefined;
  let openResumePicker = false;
  if (opts.continue) {
    const latest = core.sessions.latest();
    if (latest) {
      resumeSessionId = latest.id;
    } else {
      notes.push({ text: 'No previous session found in this project; starting a new session.', tone: 'info' });
    }
  } else if (typeof opts.resume === 'string' && opts.resume.trim()) {
    resumeSessionId = opts.resume.trim();
  } else if (opts.resume === true) {
    openResumePicker = true;
  }

  try {
    // Lazy MCP connect after startup (never blocks TUI launch, [S12] §1.3).
    const mcpAbort = new AbortController();
    queueMicrotask(() => void core.mcp.connectAll(mcpAbort.signal));
    // Non-blocking daily update check (never blocks startup or fails offline, [S06] §7 / Task 8.4).
    if (core.config.autoupdate !== 'off' && !ctx.env.SAMCODE_TEST_MODEL) {
      const currentVersion = samcodeVersion();
      const channel: UpdateChannel =
        core.config.channel ??
        (currentVersion.includes('-beta') ? 'beta' : currentVersion.includes('-nightly') ? 'nightly' : 'stable');
      queueMicrotask(() => {
        void checkForUpdate({
          currentVersion,
          stateDir: core.paths.state,
          channel,
          fetch: ctx.fetch,
        })
          .then((res) => {
            if (!res?.updateAvailable) return;
            core.bus.emit('error', {
              code: 'UPDATE_AVAILABLE',
              message: `Update available: v${res.latestVersion} (current: v${res.currentVersion}).`,
              hint:
                channel === 'stable'
                  ? 'Run `samcode upgrade` to update.'
                  : `Run \`samcode upgrade --channel ${channel}\` to update.`,
            });
          })
          .catch(() => {});
      });
    }
    await launchTui({
      client: core.client,
      cwd: projectDir,
      project: basename(projectDir),
      config: core.config,
      env: ctx.env,
      startupNotes: notes,
      ...(branch ? { branch } : {}),
      ...(core.model ? { model: core.model } : {}),
      ...(opts.plan
        ? { agent: 'plan' }
        : opts.agent
          ? { agent: opts.agent }
          : core.config.agent
            ? { agent: core.config.agent }
            : {}),
      ...(opts.prompt.length > 0 ? { firstPrompt: opts.prompt.join(' ') } : {}),
      ...(resumeSessionId ? { resumeSessionId } : {}),
      ...(openResumePicker ? { openResumePicker: true } : {}),
      ...(opts.plain ? { plain: true } : {}),
      mode: core.permissionMode,
      ...(dirty ? { dirty } : {}),
      // /model choices are remembered in the user config (prototype check #14).
      welcome,
      saveModel: (ref) => saveModel(core.client, ctx.env, ref),
      modelPrefs: createModelPrefsStore(core.paths.state),
      ...(steps
        ? {
            setup: {
              steps,
              onDone: (r: { skipped: boolean; done: readonly string[] }) => {
                if (steps.length > 1) markSetupDone(core.paths.state, r);
              },
            },
          }
        : {}),
      themesDir: join(core.paths.config, 'themes'),
      settings: createSettingsHost({ configService: core.configService, trust: core.trust, client: core.client }),
      host: createHostInfo({
        version: samcodeVersion(),
        configService: core.configService,
        tracker: core.tracker,
        projectDir,
        rulesLoader: core.rulesLoader,
        runner: core.runner,
        sessions: core.sessions,
        model: () => core.model,
        env: ctx.env,
      }),
      input: createInputServices({
        projectDir,
        stateDir: core.paths.state,
        configDir: core.paths.config,
        config: core.config,
      }),
      ...(core.config.theme ? { theme: core.config.theme } : {}),
      auth: createAuthBridge({
        auth: core.auth,
        registry: core.registry,
        ...(ctx.fetch ? { fetch: ctx.fetch } : {}),
        ...(ctx.openBrowser ? { openBrowser: ctx.openBrowser } : {}),
      }),
    });
  } finally {
    await core.mcp.closeAll().catch(() => undefined);
    watcher.abort();
    const ckp = core.config.sessions?.checkpoints;
    await core.checkpoints?.prune(ckp?.maxTurns ? { maxTurns: ckp.maxTurns } : {}).catch(() => undefined);
  }
}
