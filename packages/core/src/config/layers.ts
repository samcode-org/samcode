/**
 * The fixed config layers ([S10] §1): managed file location (layer 1), environment variables
 * (layer 3, [S10] §3) and built-in defaults (layer 7, values from [S10] §2).
 */
import nodePath from 'node:path';
import { validateConfig } from './loader.js';
import type { SamCodeConfig } from './schema.js';

export type ConfigLayerName = 'managed' | 'flags' | 'env' | 'projectLocal' | 'project' | 'user' | 'defaults';

/** Highest precedence first. */
export const CONFIG_LAYER_ORDER: readonly ConfigLayerName[] = [
  'managed',
  'flags',
  'env',
  'projectLocal',
  'project',
  'user',
  'defaults',
];

/** Where admins put `managed.jsonc` ([S10] §1 layer 1). */
export function managedConfigPath(
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (platform === 'win32') {
    return nodePath.win32.join(env.ProgramData ?? env.PROGRAMDATA ?? 'C:\\ProgramData', 'SamCode', 'managed.jsonc');
  }
  if (platform === 'darwin') return '/Library/Application Support/SamCode/managed.jsonc';
  return '/etc/samcode/managed.jsonc';
}

const ENV_SOURCE = 'SAMCODE_* environment variables';

/**
 * The quick-override variables ([S10] §3) as a config layer. `SAMCODE_CONFIG` (an extra file) is read
 * by `ConfigService`, below these.
 */
export function envConfig(env: Readonly<Record<string, string | undefined>>): SamCodeConfig {
  const out: Record<string, unknown> = {};
  const set = (name: string): string | undefined => {
    const v = env[name];
    return v !== undefined && v.trim() !== '' ? v.trim() : undefined;
  };
  const model = set('SAMCODE_MODEL');
  if (model) out.model = model;
  const agent = set('SAMCODE_AGENT');
  if (agent) out.agent = agent;
  const theme = set('SAMCODE_THEME');
  if (theme) out.theme = theme;
  const mode = set('SAMCODE_PERMISSION_MODE');
  if (mode) out.permission = { mode };
  const telemetry = set('SAMCODE_TELEMETRY');
  if (telemetry === '0' || telemetry === 'false') out.telemetry = false;
  if (set('SAMCODE_DISABLE_AUTOUPDATE') === '1') out.autoupdate = 'off';
  return validateConfig(out, ENV_SOURCE);
}

/** Layer 7. Only keys whose default is a plain value; rules and models have no config default. */
export const CONFIG_DEFAULTS: SamCodeConfig = {
  agent: 'build',
  maxSteps: 100,
  compaction: { auto: true, threshold: 0.85, keepRecentTurns: 2, pruneToolOutputs: true },
  edit: { format: 'auto' },
  theme: 'system',
  ui: {
    diffStyle: 'auto',
    showReasoning: 'collapsed',
    codeLineNumbers: false,
    asciiOnly: false,
    reducedMotion: false,
    plain: false,
    showCost: true,
    showTokens: true,
    compactToolCards: true,
    scrollback: 2000,
    notifications: 'bell',
    fullscreen: true,
  },
  language: 'en',
  autoupdate: 'notify',
  channel: 'stable',
  telemetry: false,
  sessions: { retentionDays: 90, checkpoints: { enabled: true, maxTurns: 50, maxFileSizeMb: 5 } },
};
