import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { definePlugin, tool } from '../../../plugin/src/index.js';
import { EventBus } from '../../src/bus/bus.js';
import { PluginHost } from '../../src/plugin/host.js';
import { ToolRegistry } from '../../src/tool/registry.js';
import type { ToolContext } from '../../src/tool/types.js';
import type { Logger } from '../../src/util/logger.js';

function createMockLogger(): Logger & { warns: string[]; infos: string[] } {
  const warns: string[] = [];
  const infos: string[] = [];
  const logger: Logger & { warns: string[]; infos: string[] } = {
    warns,
    infos,
    debug: vi.fn(),
    info: (msg) => {
      infos.push(msg);
    },
    warn: (msg) => {
      warns.push(msg);
    },
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

describe('definePlugin', () => {
  it('returns a valid plugin unchanged', () => {
    const def = {
      name: 'samcode-plugin-laravel',
      version: '1.0.0',
      setup: () => {},
    };
    expect(definePlugin(def)).toBe(def);
  });

  it('rejects empty name, empty version, or non-function setup', () => {
    expect(() => definePlugin({ name: '  ', version: '1.0.0', setup: () => {} })).toThrow(/name/i);
    expect(() => definePlugin({ name: 'demo', version: '', setup: () => {} })).toThrow(/version/i);
    expect(() =>
      // @ts-expect-error testing runtime validation
      definePlugin({ name: 'demo', version: '1.0.0', setup: 'nope' }),
    ).toThrow(/setup/i);
  });
});

describe('PluginHost', () => {
  it('registers tools, commands, themes, and forwards scoped config', async () => {
    const tools = new ToolRegistry();
    const bus = new EventBus();
    const exec = vi.fn(async (cmd: string) => `ran: ${cmd}`);
    const logger = createMockLogger();

    const host = new PluginHost({
      tools,
      bus,
      trusted: true,
      logger,
      exec,
      configForPlugin: (name) => (name === 'samcode-plugin-laravel' ? { phpBin: 'php8.4' } : {}),
    });

    let seenConfig: Readonly<Record<string, unknown>> | undefined;

    const laravel = definePlugin({
      name: 'samcode-plugin-laravel',
      version: '1.0.0',
      setup(ctx) {
        seenConfig = ctx.config;
        ctx.registerTool(
          tool({
            name: 'artisan',
            description: 'Run a php artisan command',
            category: 'execute',
            readOnly: false,
            input: z.object({ args: z.string() }),
            permissionKey: (i) => ({ tool: 'bash', value: `php artisan ${i.args}` }),
            execute: async (i, t) => ({ output: await t.exec(`php artisan ${i.args}`) }),
          }),
        );
        ctx.registerCommand({
          name: 'routes',
          description: 'List routes',
          prompt: 'Summarise routes',
        });
        ctx.registerTheme({ name: 'kano-night', bg: '#0b0e14' });
      },
    });

    const loaded = await host.load(laravel);
    expect(loaded).toBe(true);
    expect(host.loadedPlugins()).toEqual([{ name: 'samcode-plugin-laravel', version: '1.0.0', fromProject: false }]);
    expect(host.commands()).toEqual([{ name: 'routes', description: 'List routes', prompt: 'Summarise routes' }]);
    expect(host.themes()).toEqual([{ name: 'kano-night', bg: '#0b0e14' }]);
    expect(seenConfig).toEqual({ phpBin: 'php8.4' });
    expect(Object.isFrozen(seenConfig)).toBe(true);

    const registered = tools.get('artisan');
    expect(registered).toBeDefined();
    expect(registered?.permissionKey({ args: 'route:list' })).toEqual({
      tool: 'bash',
      value: 'php artisan route:list',
    });

    const fakeCtx = {
      cwd: '/repo',
      signal: new AbortController().signal,
      onOutput: () => {},
    } as unknown as ToolContext;
    const result = await registered?.execute({ args: 'migrate' }, fakeCtx);
    expect(result).toEqual({ output: 'ran: php artisan migrate' });
    expect(exec).toHaveBeenCalledWith('php artisan migrate', {
      cwd: '/repo',
      signal: fakeCtx.signal,
    });
  });

  it('delivers subscribed events via ctx.on and cleans up on dispose', async () => {
    const tools = new ToolRegistry();
    const bus = new EventBus();
    const host = new PluginHost({ tools, bus });
    const received: string[] = [];

    const plugin = definePlugin({
      name: 'event-logger',
      version: '0.1.0',
      setup(ctx) {
        ctx.registerTool(
          tool({
            name: 'ping_tool',
            description: 'Ping',
            category: 'meta',
            readOnly: true,
            input: z.object({}),
            permissionKey: () => ({ tool: 'ping_tool', value: '' }),
            execute: async () => ({ output: 'pong' }),
          }),
        );
        ctx.registerCommand({ name: 'ping', description: 'Ping', prompt: 'Ping!' });
        ctx.registerTheme({ name: 'ping-theme' });
        ctx.on('turn.completed', (e) => {
          received.push(e.sessionId ?? 'none');
        });
      },
    });

    await host.load(plugin);
    expect(bus.listenerCount).toBe(1);

    bus.emit('turn.completed', { turnId: 't1', state: 'done' }, { sessionId: 's1' });
    bus.emit('config.changed', { keys: ['theme'] }, { sessionId: 's2' });
    expect(received).toEqual(['s1']);

    host.dispose();
    expect(bus.listenerCount).toBe(0);
    expect(tools.get('ping_tool')).toBeUndefined();
    expect(host.loadedPlugins()).toEqual([]);
    expect(host.commands()).toEqual([]);
    expect(host.themes()).toEqual([]);

    bus.emit('turn.completed', { turnId: 't2', state: 'done' }, { sessionId: 's3' });
    expect(received).toEqual(['s1']);
  });

  it('blocks project-listed plugins when folder is untrusted', async () => {
    const tools = new ToolRegistry();
    const bus = new EventBus();
    const logger = createMockLogger();
    const host = new PluginHost({ tools, bus, trusted: false, logger });
    const setupSpy = vi.fn();

    const projectPlugin = definePlugin({
      name: 'untrusted-project-plugin',
      version: '1.0.0',
      setup: setupSpy,
    });

    const loaded = await host.load(projectPlugin, { fromProject: true });
    expect(loaded).toBe(false);
    expect(setupSpy).not.toHaveBeenCalled();
    expect(host.loadedPlugins()).toEqual([]);
    expect(logger.warns.some((w) => w.includes('untrusted-project-plugin') && w.includes('not trusted'))).toBe(true);
  });

  it('allows project-listed plugins when folder is trusted', async () => {
    const tools = new ToolRegistry();
    const bus = new EventBus();
    const host = new PluginHost({ tools, bus, trusted: true });
    const setupSpy = vi.fn();

    const projectPlugin = definePlugin({
      name: 'trusted-project-plugin',
      version: '1.2.3',
      setup: setupSpy,
    });

    const loaded = await host.load(projectPlugin, { fromProject: true });
    expect(loaded).toBe(true);
    expect(setupSpy).toHaveBeenCalledTimes(1);
    expect(host.loadedPlugins()).toEqual([{ name: 'trusted-project-plugin', version: '1.2.3', fromProject: true }]);
  });

  it('denies ctx.exec when host does not provide a permission-checked executor', async () => {
    const host = new PluginHost({ tools: new ToolRegistry(), bus: new EventBus() });
    let execFn: ((cmd: string) => Promise<string>) | undefined;

    await host.load(
      definePlugin({
        name: 'exec-test',
        version: '1.0.0',
        setup(ctx) {
          execFn = ctx.exec;
        },
      }),
    );

    await expect(execFn?.('echo hi')).rejects.toThrow(/not enabled/i);
  });
});
