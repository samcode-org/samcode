/**
 * `McpManager` ([S05] §4, §7.3, [S12] §1.3, [S04] S11.1, [S16] T3):
 * Manages local (stdio) and remote (Streamable HTTP) MCP servers:
 * - Lazy connect after startup; never blocks startup.
 * - States: `disabled | connecting | connected | needs_auth | failed` (retry ×3 with backoff).
 * - Untrusted project servers do not auto-start.
 * - Tools namespaced `mcp__<server>__<tool>`, descriptions ≤ 1,024 chars, per-server allow-list,
 *   warning when total MCP tools > 40, and all tools default to `ask` in `PermissionEngine`.
 */
import { z } from 'zod';
import type { McpServerState, McpServerStatus } from '../api/types.js';
import type { EventBus } from '../bus/bus.js';
import type { McpServerConfig } from '../config/schema.js';
import type { ToolRegistry } from '../tool/registry.js';
import { defineTool } from '../tool/types.js';
import type { McpTokenStore } from './oauth.js';
import {
  HttpMcpTransport,
  type McpPromptResult,
  type McpPromptSpec,
  type McpResourceReadResult,
  type McpResourceSpec,
  type McpTransport,
  StdioMcpTransport,
} from './transport.js';

export const MAX_MCP_DESCRIPTION_CHARS = 1_024;
export const MAX_MCP_TOOLS_WARNING = 40;
export const MAX_MCP_RETRIES = 3;

export interface McpServerEntry {
  name: string;
  config: McpServerConfig;
  /** True when defined by the project config (blocked from auto-start in untrusted folders). */
  fromProject?: boolean;
}

export interface McpManagerOptions {
  servers: readonly McpServerEntry[];
  tools?: ToolRegistry;
  bus?: EventBus;
  trusted?: boolean;
  fetch?: typeof globalThis.fetch;
  tokenStore?: McpTokenStore;
  retryDelayMs?: number;
  onWarning?: (message: string) => void;
}

export interface ManagedMcpResource extends McpResourceSpec {
  server: string;
  mention: string;
}

export interface ManagedMcpPrompt extends McpPromptSpec {
  server: string;
  command: string;
}

interface ManagedServer {
  entry: McpServerEntry;
  state: McpServerState;
  transport?: McpTransport;
  registeredTools: string[];
  resources: McpResourceSpec[];
  prompts: McpPromptSpec[];
  error?: string;
}

function sanitizeSegment(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function mcpToolName(serverName: string, toolName: string): string {
  return `mcp__${sanitizeSegment(serverName)}__${sanitizeSegment(toolName)}`;
}

export function truncateDescription(desc: string | undefined, fallback: string): string {
  const s = (desc ?? '').trim() || fallback;
  return s.length <= MAX_MCP_DESCRIPTION_CHARS ? s : `${s.slice(0, MAX_MCP_DESCRIPTION_CHARS - 1)}…`;
}

export class McpManager {
  readonly #o: McpManagerOptions;
  readonly #servers = new Map<string, ManagedServer>();

  constructor(options: McpManagerOptions) {
    this.#o = options;
    for (const entry of options.servers) {
      const untrustedProject = entry.fromProject === true && options.trusted === false;
      const disabled = entry.config.enabled === false || untrustedProject;
      this.#servers.set(entry.name, {
        entry,
        state: disabled ? 'disabled' : 'connecting',
        registeredTools: [],
        resources: [],
        prompts: [],
        ...(untrustedProject ? { error: 'Untrusted folder — enable after trusting.' } : {}),
      });
    }
  }

  /** Status of every configured MCP server (`CoreAPI.mcpStatus()`). */
  status(): McpServerStatus[] {
    return [...this.#servers.values()].map((s) => ({
      name: s.entry.name,
      state: s.state,
      tools: s.registeredTools.length,
      ...(s.error ? { error: s.error } : {}),
    }));
  }

  /** Connect all enabled (and trusted) servers lazily in parallel. */
  async connectAll(signal?: AbortSignal): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const [name, s] of this.#servers) {
      if (s.state === 'disabled') continue;
      tasks.push(this.connect(name, signal));
    }
    await Promise.all(tasks);
    this.#checkToolCountWarning();
  }

  /** Connect (or reconnect) a single server with up to 3 retries. */
  async connect(name: string, signal?: AbortSignal): Promise<void> {
    const srv = this.#servers.get(name);
    if (!srv) return;
    if (srv.entry.fromProject && this.#o.trusted === false) {
      this.#setState(srv, 'disabled', 'Untrusted folder — enable after trusting.');
      return;
    }

    await this.#disconnectServer(srv);
    this.#setState(srv, 'connecting');

    const baseDelay = this.#o.retryDelayMs ?? 250;
    let lastError = '';
    for (let attempt = 1; attempt <= MAX_MCP_RETRIES; attempt++) {
      const oauthToken =
        srv.entry.config.type === 'remote' && srv.entry.config.oauth && this.#o.tokenStore
          ? await this.#o.tokenStore.get(name)
          : undefined;
      const transport = this.#createTransport(srv.entry.config, oauthToken?.accessToken);
      try {
        await transport.connect(signal);
        const specs = await transport.listTools(signal);
        for (const w of transport.warnings) this.#o.onWarning?.(w);

        const allowSet = srv.entry.config.tools ? new Set(srv.entry.config.tools) : undefined;
        const filtered = allowSet ? specs.filter((t) => allowSet.has(t.name)) : specs;

        srv.transport = transport;
        srv.registeredTools = [];
        srv.resources =
          !transport.capabilities || 'resources' in transport.capabilities
            ? ((await transport.listResources?.(signal).catch(() => [])) ?? [])
            : [];
        srv.prompts =
          !transport.capabilities || 'prompts' in transport.capabilities
            ? ((await transport.listPrompts?.(signal).catch(() => [])) ?? [])
            : [];
        for (const spec of filtered) {
          const fullName = mcpToolName(name, spec.name);
          srv.registeredTools.push(fullName);
          this.#o.tools?.register(
            defineTool({
              name: fullName,
              description: truncateDescription(spec.description, `MCP tool ${spec.name} from ${name}`),
              category: 'mcp',
              readOnly: false,
              input: z.object({}).passthrough(),
              permissionKey: () => ({ tool: fullName, value: name }),
              execute: async (input, ctx) => {
                const res = await transport.callTool(spec.name, input as Record<string, unknown>, ctx.signal);
                const text = res.content
                  .map((c) => c.text ?? JSON.stringify(c))
                  .join('\n')
                  .trim();
                return res.isError
                  ? { output: text || 'MCP tool returned an error.', isError: true }
                  : { output: text };
              },
            }),
          );
        }
        this.#setState(srv, 'connected');
        this.#checkToolCountWarning();
        return;
      } catch (err) {
        await transport.close().catch(() => undefined);
        lastError = (err as Error).message ?? String(err);
        if (lastError.includes('401') || lastError.includes('403')) {
          this.#setState(srv, 'needs_auth', lastError);
          return;
        }
        if (attempt < MAX_MCP_RETRIES && baseDelay > 0) {
          await new Promise((r) => setTimeout(r, baseDelay * attempt));
        }
      }
    }
    this.#setState(srv, 'failed', lastError || 'Connection failed after 3 attempts.');
  }

  /** All discovered resources across connected MCP servers (`@server:uri`). */
  listResources(): ManagedMcpResource[] {
    const out: ManagedMcpResource[] = [];
    for (const [name, srv] of this.#servers) {
      if (srv.state !== 'connected') continue;
      for (const r of srv.resources) {
        out.push({ ...r, server: name, mention: `@${name}:${r.uri}` });
      }
    }
    return out;
  }

  /** Read a resource from a connected MCP server. */
  async readResource(serverName: string, uri: string, signal?: AbortSignal): Promise<McpResourceReadResult> {
    const srv = this.#servers.get(serverName);
    if (!srv?.transport?.readResource || srv.state !== 'connected') {
      throw new Error(`MCP server "${serverName}" is not connected or does not support resources.`);
    }
    return srv.transport.readResource(uri, signal);
  }

  /** All discovered prompts across connected MCP servers (`/mcp__server__prompt`). */
  listPrompts(): ManagedMcpPrompt[] {
    const out: ManagedMcpPrompt[] = [];
    for (const [name, srv] of this.#servers) {
      if (srv.state !== 'connected') continue;
      for (const p of srv.prompts) {
        out.push({ ...p, server: name, command: mcpToolName(name, p.name) });
      }
    }
    return out;
  }

  /** Fetch a rendered prompt from a connected MCP server. */
  async getPrompt(
    serverName: string,
    promptName: string,
    args?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<McpPromptResult> {
    const srv = this.#servers.get(serverName);
    if (!srv?.transport?.getPrompt || srv.state !== 'connected') {
      throw new Error(`MCP server "${serverName}" is not connected or does not support prompts.`);
    }
    return srv.transport.getPrompt(promptName, args, signal);
  }

  /** Close all active transports and unregister their tools. */
  async closeAll(): Promise<void> {
    for (const srv of this.#servers.values()) {
      await this.#disconnectServer(srv);
    }
  }

  #createTransport(cfg: McpServerConfig, bearerToken?: string): McpTransport {
    if (cfg.type === 'local') {
      return new StdioMcpTransport({
        command: cfg.command ?? [],
        ...(cfg.env ? { env: cfg.env } : {}),
        ...(cfg.timeoutMs ? { timeoutMs: cfg.timeoutMs } : {}),
      });
    }
    const headers: Record<string, string> = {
      ...(cfg.headers ?? {}),
      ...(bearerToken && !cfg.headers?.Authorization && !cfg.headers?.authorization
        ? { Authorization: `Bearer ${bearerToken}` }
        : {}),
    };
    return new HttpMcpTransport({
      url: cfg.url ?? '',
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(this.#o.fetch ? { fetch: this.#o.fetch } : {}),
      ...(cfg.timeoutMs ? { timeoutMs: cfg.timeoutMs } : {}),
    });
  }

  async #disconnectServer(srv: ManagedServer): Promise<void> {
    for (const toolName of srv.registeredTools) {
      this.#o.tools?.unregister(toolName);
    }
    srv.registeredTools = [];
    srv.resources = [];
    srv.prompts = [];
    if (srv.transport) {
      await srv.transport.close().catch(() => undefined);
      srv.transport = undefined;
    }
  }

  #setState(srv: ManagedServer, state: McpServerState, error?: string): void {
    srv.state = state;
    srv.error = error;
    this.#o.bus?.emit('mcp.status', {
      server: {
        name: srv.entry.name,
        state,
        tools: srv.registeredTools.length,
        ...(error ? { error } : {}),
      },
    });
  }

  #checkToolCountWarning(): void {
    let total = 0;
    for (const s of this.#servers.values()) total += s.registeredTools.length;
    if (total > MAX_MCP_TOOLS_WARNING) {
      this.#o.onWarning?.(
        `${total} MCP tools are loaded (> ${MAX_MCP_TOOLS_WARNING}); consider setting a per-server "tools" allow-list to preserve model quality.`,
      );
    }
  }
}
