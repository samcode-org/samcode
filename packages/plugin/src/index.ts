/**
 * Public plugin types and helpers for SamCode plugins ([S04] S11.5, [S12] §6).
 */

/** Package name, used in diagnostics and by the scaffold test. */
export const PACKAGE_NAME = '@samcode-code/plugin';

export type PluginToolCategory = 'read' | 'edit' | 'execute' | 'network' | 'meta' | 'mcp';

/** What permission rules match against ([S08] §3.1). */
export interface PluginPermissionSubject {
  tool: string;
  value: string;
}

/** Execution context passed to a plugin tool's `execute` handler. */
export interface PluginToolExecutionContext {
  cwd: string;
  signal: AbortSignal;
  onOutput(chunk: string): void;
  /** Execute a command through the host (subject to permission checks). */
  exec(command: string): Promise<string>;
}

/** Return value of a plugin tool's `execute` handler. */
export interface PluginToolResult {
  output: string;
  meta?: Record<string, unknown>;
  isError?: boolean;
}

/** Structural match for Zod schemas without adding a runtime dependency. */
export interface PluginInputSchema<TOutput = unknown> {
  parse(input: unknown): TOutput;
}

/** Definition of a tool registered by a plugin. */
// biome-ignore lint/suspicious/noExplicitAny: plugin tools accept any schema input type
export interface PluginToolDef<I = any> {
  name: string;
  description: string;
  category: PluginToolCategory;
  readOnly: boolean;
  input: PluginInputSchema<I>;
  permissionKey(input: I): PluginPermissionSubject;
  affectedPaths?(input: I): string[];
  execute(input: I, ctx: PluginToolExecutionContext): Promise<PluginToolResult>;
}

/** A slash command registered by a plugin. */
export interface PluginCommand {
  name: string;
  description: string;
  prompt: string;
  argumentHint?: string;
}

/** A colour theme registered by a plugin. */
export interface PluginTheme {
  name: string;
  [key: string]: unknown;
}

/** Scoped logger exposed to plugins via `ctx.log`. */
export interface PluginLogger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

/** Event shape delivered to plugin listeners via `ctx.on`. */
export interface PluginEvent {
  type: string;
  sessionId?: string;
  at: string;
  data: unknown;
}

export type PluginEventHandler = (event: PluginEvent) => void;
export type PluginUnsubscribe = () => void;

/** Scoped API given to a plugin's `setup(ctx)` function ([S12] §6). */
export interface PluginContext {
  registerTool<I>(def: PluginToolDef<I>): void;
  registerCommand(cmd: PluginCommand): void;
  registerTheme(theme: PluginTheme): void;
  on(event: string, handler: PluginEventHandler): PluginUnsubscribe;
  log: PluginLogger;
  /** Execute a command through the host (subject to permission checks). */
  exec(command: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<string>;
  /** Read-only config for this plugin's own namespace. */
  config: Readonly<Record<string, unknown>>;
}

/** Public contract implemented by every SamCode plugin. */
export interface SamCodePlugin {
  name: string;
  version: string;
  setup(ctx: PluginContext): void | Promise<void>;
}

/** Identity helper that validates basic plugin metadata (`name`, `version`, `setup`). */
export function definePlugin(plugin: SamCodePlugin): SamCodePlugin {
  if (typeof plugin !== 'object' || plugin === null) {
    throw new Error('Plugin definition must be an object.');
  }
  if (typeof plugin.name !== 'string' || plugin.name.trim() === '') {
    throw new Error('Plugin "name" must be a non-empty string.');
  }
  if (typeof plugin.version !== 'string' || plugin.version.trim() === '') {
    throw new Error('Plugin "version" must be a non-empty string.');
  }
  if (typeof plugin.setup !== 'function') {
    throw new Error(`Plugin "${plugin.name}" must provide a "setup" function.`);
  }
  return plugin;
}

/** Identity helper that preserves the input type of a plugin tool definition. */
export function tool<I>(def: PluginToolDef<I>): PluginToolDef<I> {
  return def;
}
