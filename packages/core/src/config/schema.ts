/**
 * Config schema: every key of [S10] §2 (Task 4.1). `bun run gen:schema` writes it to
 * `schema/config.json` and the configuration reference.
 */
import { z } from 'zod';
import { ModelRefSchema } from '../api/schemas.js';
import { PermissionConfigSchema } from '../permission/rules.js';

/** One model declared under a provider ([S09] §2.1). Prices are USD per 1M tokens. */
export const ProviderModelConfigSchema = z.object({
  name: z.string().optional(),
  context: z.number().int().positive().optional(),
  maxOutput: z.number().int().positive().optional(),
  cost: z
    .object({
      input: z.number().nonnegative(),
      output: z.number().nonnegative(),
      cacheRead: z.number().nonnegative().optional(),
      cacheWrite: z.number().nonnegative().optional(),
    })
    .optional(),
  tools: z.boolean().optional(),
  vision: z.boolean().optional(),
  reasoning: z.boolean().optional(),
});

/**
 * `provider.<id>`: either a custom provider (`type: "openai-compatible"`, needs `baseURL`) or
 * overrides for a built-in one (no `type`).
 */
export const ProviderConfigSchema = z
  .object({
    type: z.literal('openai-compatible').optional(),
    name: z.string().optional(),
    baseURL: z.url().optional(),
    apiKey: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    models: z.record(z.string(), ProviderModelConfigSchema).optional(),
  })
  .refine((p) => p.type === undefined || p.baseURL !== undefined, {
    message: 'an openai-compatible provider needs a baseURL',
    path: ['baseURL'],
  });

export const ReasoningEffortSchema = z.enum(['off', 'low', 'medium', 'high']);

const ReasoningSchema = z
  .object({ effort: ReasoningEffortSchema, budgetTokens: z.number().int().positive().optional() })
  .describe('Reasoning effort, and an optional token budget for providers that take one ([S09] §5).');

/** `agents.<name>`: overrides for a built-in or Markdown agent ([S07] §2). */
export const AgentConfigSchema = z.looseObject({
  description: z.string().optional(),
  mode: z.enum(['primary', 'subagent', 'all']).optional(),
  model: ModelRefSchema.optional(),
  temperature: z.number().min(0).max(2).optional(),
  reasoning: ReasoningSchema.optional(),
  tools: z.record(z.string(), z.boolean()).optional(),
  permission: PermissionConfigSchema.optional(),
  prompt: z.string().optional(),
  maxSteps: z.number().int().positive().optional(),
  color: z.string().optional(),
});

/** `mcp.<name>` ([S12] §2). */
export const McpServerConfigSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('local'),
    command: z.array(z.string()).min(1),
    env: z.record(z.string(), z.string()).optional(),
    enabled: z.boolean().optional(),
    timeoutMs: z.number().int().positive().optional(),
    tools: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal('remote'),
    url: z.url(),
    headers: z.record(z.string(), z.string()).optional(),
    oauth: z.boolean().optional(),
    enabled: z.boolean().optional(),
    timeoutMs: z.number().int().positive().optional(),
    tools: z.array(z.string()).optional(),
  }),
]);

/** Hook events ([S12] §3). */
export const HOOK_EVENTS = [
  'session_start',
  'user_prompt',
  'pre_tool',
  'post_tool',
  'stop',
  'notification',
  'pre_compact',
] as const;
export const HookSchema = z.object({
  match: z.string().optional(),
  command: z.string().min(1),
  timeoutMs: z.number().int().positive().optional(),
  blocking: z.boolean().optional(),
});

export const UiConfigSchema = z.object({
  diffStyle: z.enum(['auto', 'unified', 'split']).optional().describe('Diff layout; auto = split at 140+ columns.'),
  showReasoning: z.enum(['hidden', 'collapsed', 'expanded']).optional(),
  codeLineNumbers: z.boolean().optional(),
  asciiOnly: z.boolean().optional().describe('Use ASCII instead of Unicode glyphs.'),
  reducedMotion: z.boolean().optional().describe('No spinners or animation.'),
  plain: z.boolean().optional().describe('Screen-reader friendly output.'),
  showCost: z.boolean().optional(),
  showTokens: z.boolean().optional(),
  compactToolCards: z.boolean().optional(),
  scrollback: z.number().int().positive().optional(),
  notifications: z.enum(['off', 'bell', 'os']).optional(),
  fullscreen: z
    .boolean()
    .optional()
    .describe(
      'Fullscreen (alternate screen, the default in a terminal): input pinned at the bottom, conversation scrolls with the mouse wheel or PgUp/PgDn. Set false for the inline view that uses native scrollback.',
    ),
});

/**
 * The whole config ([S10] §2). Unknown keys are kept (`looseObject`) so a config written for a later
 * version still loads; the loader warns about them.
 */
export const ConfigSchema = z.looseObject({
  $schema: z.string().optional(),
  // — Models —
  model: ModelRefSchema.optional().describe('Default model, provider/model-id.'),
  smallModel: ModelRefSchema.optional().describe('Cheap model for titles, summaries and compaction.'),
  fallbackModels: z.array(ModelRefSchema).optional().describe('Tried in order when the model fails.'),
  reasoning: ReasoningSchema.optional(),
  provider: z
    .record(z.string(), ProviderConfigSchema)
    .optional()
    .describe('Custom providers and overrides ([S09] §2.1).'),
  disabledProviders: z.array(z.string()).optional().describe('Providers to hide and never call.'),
  enabledProviders: z.array(z.string()).nullable().optional().describe('Allow-list of providers (null = all).'),
  // — Agents & behaviour —
  agent: z.string().optional().describe('Default primary agent.'),
  agents: z.record(z.string(), AgentConfigSchema).optional().describe('Overrides for agents ([S07] §2).'),
  maxSteps: z.number().int().positive().optional().describe('Model steps per turn before stopping.'),
  instructions: z.array(z.string()).optional().describe('Extra rules files; merged across layers.'),
  compaction: z
    .object({
      auto: z.boolean().optional(),
      threshold: z.number().gt(0).max(1).optional(),
      keepRecentTurns: z.number().int().nonnegative().optional(),
      pruneToolOutputs: z.boolean().optional(),
    })
    .optional()
    .describe('When and how long conversations are summarised to fit the context window.'),
  edit: z
    .object({ format: z.enum(['auto', 'replace', 'patch']).optional() })
    .optional()
    .describe('Edit format: auto picks per model family; replace (search/replace) or patch.'),
  // — Permissions —
  permission: PermissionConfigSchema.optional().describe('Permission rules and mode ([S08] §3, [S10] §4).'),
  sandbox: z
    .object({
      enabled: z.boolean().optional(),
      network: z.enum(['allow', 'deny', 'ask']).optional(),
      writablePaths: z.array(z.string()).optional(),
    })
    .optional()
    .describe('OS sandbox for shell commands (P2).'),
  protectedBranches: z.array(z.string()).optional().describe('Branches git push --force may never target.'),
  // — UI —
  theme: z.string().optional().describe('Theme name, or "system".'),
  ui: UiConfigSchema.optional().describe('Display options.'),
  keybinds: z.record(z.string(), z.string()).optional().describe('Key bindings by action, e.g. model.picker = ctrl+m.'),
  language: z.string().optional().describe('UI language code.'),
  // — Shell & tools —
  /** Shell for `bash` ([S10] §2): unix `auto` or a path; windows pwsh | powershell | git-bash | cmd. */
  shell: z
    .object({
      unix: z.string().optional(),
      windows: z.enum(['pwsh', 'powershell', 'git-bash', 'cmd']).optional(),
    })
    .optional()
    .describe('Shell for the bash tool: unix auto or a path; windows pwsh, powershell, git-bash or cmd.'),
  tools: z.record(z.string(), z.boolean()).optional().describe('Turn optional tools on or off, e.g. web_search, lsp.'),
  lsp: z
    .record(
      z.string(),
      z.object({
        command: z.array(z.string()).min(1),
        extensions: z.array(z.string()).optional(),
        env: z.record(z.string(), z.string()).optional(),
      }),
    )
    .optional()
    .describe('Language servers by name (when tools.lsp is on).'),
  /** Globs `list`, `glob` and `grep` skip, on top of .gitignore ([S10] §2). */
  ignore: z.array(z.string()).optional().describe('Globs the list, glob and grep tools skip, on top of .gitignore.'),
  // — Extensibility —
  mcp: z.record(z.string(), McpServerConfigSchema).optional().describe('MCP servers by name ([S12] §2).'),
  hooks: z.partialRecord(z.enum(HOOK_EVENTS), z.array(HookSchema)).optional().describe('Shell hooks ([S12] §3).'),
  plugins: z.array(z.string()).optional().describe('Plugin packages or files; merged across layers.'),
  skills: z
    .object({ paths: z.array(z.string()).optional() })
    .optional()
    .describe('Folders with SKILL.md skills.'),
  // — Cost —
  budget: z
    .object({
      session: z.number().positive().nullable().optional(),
      daily: z.number().positive().nullable().optional(),
    })
    .optional()
    .describe('Spending limits in USD (null = none).'),
  currency: z
    .object({
      code: z.string().length(3),
      rate: z.number().positive().optional(),
      source: z.literal('manual').optional(),
    })
    .optional()
    .describe('Currency for cost display; USD amounts are converted with rate.'),
  // — Updates & telemetry —
  autoupdate: z.enum(['off', 'notify', 'auto']).optional().describe('Update behaviour.'),
  channel: z.enum(['stable', 'beta', 'nightly']).optional().describe('Release channel.'),
  telemetry: z.boolean().optional().describe('Anonymous usage events; off by default ([S16] §5).'),
  // — Sessions —
  sessions: z
    .object({
      retentionDays: z.number().int().positive().optional(),
      checkpoints: z
        .object({
          enabled: z.boolean().optional(),
          maxTurns: z.number().int().positive().optional(),
          maxFileSizeMb: z.number().positive().optional(),
        })
        .optional(),
    })
    .optional()
    .describe('Session retention and checkpoints (undo).'),
  // — Cloud —
  cloud: z
    .object({ url: z.url().optional(), sync: z.boolean().optional() })
    .optional()
    .describe('SamCode Cloud (future; ignored without a token).'),
});

/** Top-level keys the schema knows; anything else gets an "unknown key" warning. */
export const KNOWN_CONFIG_KEYS: ReadonlySet<string> = new Set(Object.keys(ConfigSchema.shape));

export type ProviderModelConfig = z.infer<typeof ProviderModelConfigSchema>;
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;
export type SamCodeConfig = z.infer<typeof ConfigSchema>;
export type AgentConfig = z.infer<typeof AgentConfigSchema>;
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;
export type UiConfig = z.infer<typeof UiConfigSchema>;
