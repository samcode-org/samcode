/**
 * Starts the interactive TUI ([S04] S6.1): detects colour depth and background (before Ink owns
 * stdin), loads the theme from config, renders inline with `<Static>` and ≤ 30 fps, and re-themes
 * live on `config.changed` ([S05] §8 "themes … apply live").
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CoreAPI, ModelRef, SamCodeConfig } from '@samcode-code/core';
import { render } from 'ink';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, type AppProps } from './app.js';
import { t } from './i18n/en.js';
import { MOUSE_OFF, MOUSE_ON, MouseInput } from './state/mouse.js';
import type { NoteTone } from './state/reducer.js';
import { type ThemeContextValue, ThemeProvider, themeContextValue } from './theme/context.js';
import { type CustomThemes, loadCustomThemes, themeErrorText, watchThemes } from './theme/custom.js';
import { detectBackground, detectColorDepth, supportsHyperlinks } from './theme/detect.js';
import { type ColorDepth, loadTheme, themeNames } from './theme/engine.js';
import type { ThemeType } from './theme/tokens.js';

/** Current branch from `.git/HEAD` (no subprocess); short sha when detached. */
export function readGitBranch(root: string): string | undefined {
  try {
    const head = readFileSync(join(root, '.git', 'HEAD'), 'utf8').trim();
    const ref = /^ref: refs\/heads\/(.+)$/.exec(head);
    return ref ? ref[1] : head.slice(0, 7) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the work tree has uncommitted changes (`git status --porcelain`), for the `●` after the
 * branch. Local only; gives up after `timeoutMs` (large repos) and on any error.
 */
export function readGitDirty(root: string, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['status', '--porcelain', '--untracked-files=normal'],
      { cwd: root, timeout: timeoutMs, windowsHide: true },
      (err, stdout) => resolve(!err && stdout.trim().length > 0),
    );
  });
}

export interface LaunchOptions extends Omit<AppProps, 'startupNotes'> {
  config: SamCodeConfig;
  env?: Readonly<Record<string, string | undefined>>;
  /** `--no-color`. */
  noColor?: boolean;
  /** `--plain`. */
  plain?: boolean;
  /** Ink's console patching (default on; tests turn it off). */
  patchConsole?: boolean;
  /** Folder of custom theme files (`<config>/themes`), watched for changes. */
  themesDir?: string;
  startupNotes?: { text: string; tone?: NoteTone; hint?: string }[];
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
}

export function themeValue(
  config: SamCodeConfig,
  depth: ColorDepth,
  background: ThemeType,
  plain: boolean,
  hyperlinks: boolean,
  custom: CustomThemes = { themes: new Map(), errors: [] },
) {
  const { theme, error } = loadTheme(config.theme, { depth, background, custom: custom.themes });
  const fileErrors = themeErrorText(custom.errors);
  const themeError = [fileErrors, error ? `${error.message}; using samcode-dark` : undefined]
    .filter(Boolean)
    .join('\n');
  const ui = config.ui ?? {};
  const value = themeContextValue(theme, {
    asciiOnly: ui.asciiOnly ?? false,
    reducedMotion: ui.reducedMotion ?? false,
    plain: plain || (ui.plain ?? false),
    hyperlinks,
    codeLineNumbers: ui.codeLineNumbers ?? false,
    ...(ui.diffStyle ? { diffStyle: ui.diffStyle } : {}),
    ...(ui.notifications ? { notifications: ui.notifications } : {}),
    ...(ui.showCost !== undefined ? { showCost: ui.showCost } : {}),
    ...(ui.showTokens !== undefined ? { showTokens: ui.showTokens } : {}),
    themeNames: themeNames(custom.themes),
    ...(themeError ? { themeError } : {}),
  });
  return { value, error };
}

function Root(props: {
  client: CoreAPI;
  initial: ThemeContextValue;
  config: SamCodeConfig;
  rebuild: (c: SamCodeConfig) => ThemeContextValue;
  /** Re-read custom theme files; then `rebuild` uses them. */
  reloadThemes?: () => void;
  themesDir?: string;
  app: AppProps;
}) {
  const [value, setValue] = useState(props.initial);
  const [preview, setPreview] = useState<ThemeContextValue | undefined>();
  const config = useRef(props.config);
  // Custom theme files apply as they are saved ([S04] S7.2 AC2).
  // biome-ignore lint/correctness/useExhaustiveDependencies: one watcher for the session
  useEffect(() => {
    const dir = props.themesDir;
    if (!dir) return;
    const ac = new AbortController();
    watchThemes(
      dir,
      () => {
        props.reloadThemes?.();
        setValue(props.rebuild(config.current));
      },
      ac.signal,
    );
    return () => ac.abort();
  }, []);
  useEffect(
    () =>
      props.client.subscribe({ types: ['config.changed'] }, (e) => {
        const keys = (e.data as { keys: string[] }).keys;
        if (!keys.includes('theme') && !keys.includes('ui')) return;
        props.client.getConfig().then(
          (c) => {
            config.current = c as SamCodeConfig;
            setValue(props.rebuild(config.current));
          },
          () => undefined,
        );
      }),
    [props.client, props.rebuild],
  );
  const previewTheme = useCallback(
    (name: string | undefined) =>
      setPreview(name === undefined ? undefined : props.rebuild({ ...config.current, theme: name })),
    [props.rebuild],
  );
  const shown = useMemo(() => ({ ...(preview ?? value), preview: previewTheme }), [preview, value, previewTheme]);
  return (
    <ThemeProvider value={shown}>
      <App {...props.app} />
    </ThemeProvider>
  );
}

export async function launchTui(o: LaunchOptions): Promise<void> {
  const stdout = o.stdout ?? process.stdout;
  const stdin = o.stdin ?? process.stdin;
  const env = o.env ?? process.env;
  const depth = detectColorDepth({ env, isTTY: stdout.isTTY === true, ...(o.noColor ? { noColor: true } : {}) });
  const wantsSystem = !o.config.theme || o.config.theme === 'system';
  const background = wantsSystem ? await detectBackground({ env, streams: { stdin, stdout } }) : 'dark';
  const plain = o.plain ?? false;
  const hyperlinks = supportsHyperlinks({ env, isTTY: stdout.isTTY === true });
  let custom = loadCustomThemes(o.themesDir);
  const { value } = themeValue(o.config, depth, background, plain, hyperlinks, custom);
  const notes = [...(o.startupNotes ?? [])];
  // Fullscreen is the default (input pinned at the bottom). It needs a real terminal; piped or CI
  // output, `--plain` / `ui.plain` (screen readers) and `ui.fullscreen: false` stay inline.
  const fullscreen =
    o.config.ui?.fullscreen !== false &&
    !plain &&
    o.config.ui?.plain !== true &&
    stdout.isTTY === true &&
    stdin.isTTY === true;
  if (fullscreen) notes.push({ text: t('fullscreen.hint'), tone: 'info' });
  const mouse = fullscreen ? new MouseInput(stdin) : undefined;
  const {
    config: _c,
    env: _e,
    noColor: _n,
    plain: _p,
    stdin: _i,
    stdout: _o,
    startupNotes: _s,
    themesDir: _t,
    patchConsole: _pc,
    ...app
  } = o;
  const instance = render(
    <Root
      client={o.client}
      initial={value}
      config={o.config}
      rebuild={(c) => themeValue(c, depth, background, plain, hyperlinks, custom).value}
      reloadThemes={() => {
        custom = loadCustomThemes(o.themesDir);
      }}
      {...(o.themesDir ? { themesDir: o.themesDir } : {})}
      app={{
        ...app,
        startupNotes: notes,
        ...(fullscreen ? { fullscreen: { ...(mouse ? { scroll: mouse } : {}) } } : {}),
      }}
    />,
    {
      stdin: mouse ?? stdin,
      stdout,
      exitOnCtrlC: false,
      maxFps: 30,
      patchConsole: o.patchConsole ?? true,
      alternateScreen: fullscreen,
    },
  );
  if (!mouse) return void (await instance.waitUntilExit());
  // Wheel reporting on for the session; always switched off again, even on a crash.
  const mouseOff = () => stdout.write(MOUSE_OFF);
  stdout.write(MOUSE_ON);
  process.once('exit', mouseOff);
  try {
    await instance.waitUntilExit();
  } finally {
    mouseOff();
    process.off('exit', mouseOff);
    mouse.dispose();
  }
}

export type { ModelRef };
