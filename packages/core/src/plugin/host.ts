/**
 * `PluginHost` ([S04] S11.5, [S12] §6, [S16] T3/T7): loads SamCode plugins with scoped APIs,
 * blocks project-listed plugins in untrusted folders, registers plugin tools into `ToolRegistry`
 * (so every call goes through `PermissionEngine.check()`), and tracks subscriptions for cleanup.
 */

import type { z } from 'zod';
import type {
  PluginCommand,
  PluginContext,
  PluginEventHandler,
  PluginLogger,
  PluginTheme,
  PluginToolDef,
  SamCodePlugin,
} from '../../../plugin/src/index.js';
import type { EventBus } from '../bus/bus.js';
import { isSamCodeEventType, type Unsubscribe } from '../bus/events.js';
import type { ToolRegistry } from '../tool/registry.js';
import type { ToolContext, ToolDef } from '../tool/types.js';
import { SamCodeError } from '../util/errors.js';
import type { Logger } from '../util/logger.js';

export type PluginExecFn = (command: string, opts?: { cwd?: string; signal?: AbortSignal }) => Promise<string>;

export interface PluginHostOptions {
  /** Tool registry plugin tools are added to (calls still go through `PermissionEngine.check()`). */
  tools: ToolRegistry;
  /** Event bus `ctx.on(...)` subscribes on. */
  bus: EventBus;
  /** Whether the current project folder is trusted ([S16] T3). Defaults to `false`. */
  trusted?: boolean;
  /** Redacting host logger. */
  logger?: Logger;
  /** Optional command executor (must go through `PermissionEngine`). */
  exec?: PluginExecFn;
  /** Returns a read-only config snapshot scoped to a plugin's own namespace. */
  configForPlugin?: (pluginName: string) => Readonly<Record<string, unknown>>;
}

export interface LoadPluginOptions {
  /** True when the plugin was declared by the project config (requires folder trust). */
  fromProject?: boolean;
}

export interface LoadedPluginInfo {
  name: string;
  version: string;
  fromProject: boolean;
}

const NOOP_LOGGER: PluginLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const EMPTY_CONFIG: Readonly<Record<string, unknown>> = Object.freeze({});

export class PluginHost {
  readonly #tools: ToolRegistry;
  readonly #bus: EventBus;
  readonly #trusted: boolean;
  readonly #logger: Logger | undefined;
  readonly #exec: PluginExecFn;
  readonly #configForPlugin: (pluginName: string) => Readonly<Record<string, unknown>>;

  readonly #loaded: LoadedPluginInfo[] = [];
  readonly #commands: PluginCommand[] = [];
  readonly #themes: PluginTheme[] = [];
  readonly #registeredTools: string[] = [];
  readonly #unsubscribers = new Set<Unsubscribe>();

  constructor(options: PluginHostOptions) {
    this.#tools = options.tools;
    this.#bus = options.bus;
    this.#trusted = options.trusted ?? false;
    this.#logger = options.logger;
    this.#exec =
      options.exec ??
      (async () => {
        throw new SamCodeError('PERMISSION_DENIED', 'Plugin command execution is not enabled in this host.', {
          hint: 'Provide a permission-checked `exec` handler when creating `PluginHost`.',
        });
      });
    this.#configForPlugin = options.configForPlugin ?? (() => EMPTY_CONFIG);
  }

  /**
   * Load and initialise a plugin with a scoped `PluginContext`.
   * Returns `false` if blocked (e.g. project-listed plugin in an untrusted folder).
   */
  async load(plugin: SamCodePlugin, options: LoadPluginOptions = {}): Promise<boolean> {
    if (options.fromProject && !this.#trusted) {
      this.#logger?.warn(
        `Blocked project plugin "${plugin.name}" because this folder is not trusted. Trust the folder to enable project-listed plugins.`,
        { plugin: plugin.name, version: plugin.version, fromProject: true },
      );
      return false;
    }

    const pluginLogger: PluginLogger = this.#logger ? this.#logger.child({ plugin: plugin.name }) : NOOP_LOGGER;

    const ctx: PluginContext = {
      registerTool: <I>(def: PluginToolDef<I>) => {
        const adapted: ToolDef = {
          name: def.name,
          description: def.description,
          category: def.category,
          readOnly: def.readOnly,
          input: def.input as unknown as z.ZodType,
          permissionKey: (input) => def.permissionKey(input as I),
          affectedPaths: def.affectedPaths ? (input) => def.affectedPaths?.(input as I) ?? [] : undefined,
          execute: async (input, toolCtx: ToolContext) =>
            def.execute(input as I, {
              cwd: toolCtx.cwd,
              signal: toolCtx.signal,
              onOutput: toolCtx.onOutput,
              exec: (command) => this.#exec(command, { cwd: toolCtx.cwd, signal: toolCtx.signal }),
            }),
        };
        this.#tools.register(adapted);
        this.#registeredTools.push(adapted.name);
      },
      registerCommand: (cmd: PluginCommand) => {
        this.#commands.push({ ...cmd });
      },
      registerTheme: (theme: PluginTheme) => {
        this.#themes.push({ ...theme });
      },
      on: (event: string, handler: PluginEventHandler) => {
        const filter = isSamCodeEventType(event) ? { types: [event] as const } : {};
        const unsub = this.#bus.subscribe(filter, (ev) => {
          if (ev.type !== event) return;
          handler(ev);
        });
        const wrapped: Unsubscribe = () => {
          this.#unsubscribers.delete(wrapped);
          unsub();
        };
        this.#unsubscribers.add(wrapped);
        return wrapped;
      },
      log: pluginLogger,
      exec: (command, opts) => this.#exec(command, opts),
      config: Object.freeze({ ...this.#configForPlugin(plugin.name) }),
    };

    await plugin.setup(ctx);
    this.#loaded.push({
      name: plugin.name,
      version: plugin.version,
      fromProject: Boolean(options.fromProject),
    });
    this.#logger?.info(`Loaded plugin "${plugin.name}" v${plugin.version}`, {
      plugin: plugin.name,
      version: plugin.version,
      fromProject: Boolean(options.fromProject),
    });
    return true;
  }

  loadedPlugins(): LoadedPluginInfo[] {
    return [...this.#loaded];
  }

  commands(): PluginCommand[] {
    return [...this.#commands];
  }

  themes(): PluginTheme[] {
    return [...this.#themes];
  }

  /** Unsubscribe all plugin event listeners, unregister plugin tools, and clear registered state. */
  dispose(): void {
    for (const unsub of [...this.#unsubscribers]) {
      unsub();
    }
    this.#unsubscribers.clear();

    for (const name of this.#registeredTools) {
      this.#tools.unregister(name);
    }
    this.#registeredTools.length = 0;
    this.#commands.length = 0;
    this.#themes.length = 0;
    this.#loaded.length = 0;
  }
}
