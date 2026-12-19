/**
 * MCP transports ([S12] §1.1, [S04] S11.1):
 * - `StdioMcpTransport` (local command via JSON-RPC 2.0 over stdin/stdout)
 * - `HttpMcpTransport` (Streamable HTTP POST, with read-only legacy SSE deprecation warning)
 * Sends MCP `2026-07-28` requests and falls back to the `2025-11-25` `initialize` handshake when
 * a server rejects the newer protocol version.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const MCP_PROTOCOL_LATEST = '2026-07-28';
export const MCP_PROTOCOL_FALLBACK = '2025-11-25';

export interface McpToolSpec {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpCallResult {
  content: { type: string; text?: string }[];
  isError?: boolean;
}

export interface McpResourceSpec {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpResourceReadResult {
  contents: { uri: string; mimeType?: string; text?: string; blob?: string }[];
}

export interface McpPromptSpec {
  name: string;
  description?: string;
  arguments?: { name: string; description?: string; required?: boolean }[];
}

export interface McpPromptResult {
  description?: string;
  messages: { role: string; content: { type: string; text?: string } }[];
}

export interface McpTransport {
  readonly protocolVersion: string;
  readonly warnings: readonly string[];
  readonly capabilities?: Readonly<Record<string, unknown>>;
  connect(signal?: AbortSignal): Promise<void>;
  listTools(signal?: AbortSignal): Promise<McpToolSpec[]>;
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult>;
  listResources?(signal?: AbortSignal): Promise<McpResourceSpec[]>;
  readResource?(uri: string, signal?: AbortSignal): Promise<McpResourceReadResult>;
  listPrompts?(signal?: AbortSignal): Promise<McpPromptSpec[]>;
  getPrompt?(name: string, args?: Record<string, string>, signal?: AbortSignal): Promise<McpPromptResult>;
  close(): Promise<void>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

function clientMeta(version: string) {
  return {
    protocolVersion: version,
    clientInfo: { name: 'samcode', version: '1.0.0' },
  };
}

/** Local stdio MCP client. */
export class StdioMcpTransport implements McpTransport {
  protocolVersion: string = MCP_PROTOCOL_LATEST;
  readonly warnings: string[] = [];
  capabilities: Record<string, unknown> | undefined;
  readonly #command: readonly string[];
  readonly #env: Readonly<Record<string, string>>;
  readonly #timeoutMs: number;
  #proc: ChildProcessWithoutNullStreams | undefined;
  #nextId = 1;
  readonly #pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(opts: { command: readonly string[]; env?: Readonly<Record<string, string>>; timeoutMs?: number }) {
    this.#command = opts.command;
    this.#env = opts.env ?? {};
    this.#timeoutMs = opts.timeoutMs ?? 30_000;
  }

  async connect(signal?: AbortSignal): Promise<void> {
    const [bin, ...args] = this.#command;
    if (!bin) throw new Error('MCP local server command is empty.');
    const proc = spawn(bin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...this.#env },
      windowsHide: true,
    });
    this.#proc = proc;

    const rl = createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as JsonRpcResponse;
        if (typeof msg.id === 'number') {
          const waiter = this.#pending.get(msg.id);
          if (waiter) {
            clearTimeout(waiter.timer);
            this.#pending.delete(msg.id);
            if (msg.error) waiter.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
            else waiter.resolve(msg.result);
          }
        }
      } catch {
        // Ignore non-JSON stdout noise
      }
    });

    proc.on('exit', (code) => {
      for (const [, w] of this.#pending) {
        clearTimeout(w.timer);
        w.reject(new Error(`MCP server exited (code ${code ?? 'unknown'}).`));
      }
      this.#pending.clear();
    });

    // Try 2026-07-28 first; fall back to 2025-11-25 initialize handshake if rejected.
    try {
      const init = (await this.#request(
        'initialize',
        {
          protocolVersion: MCP_PROTOCOL_LATEST,
          capabilities: {},
          clientInfo: { name: 'samcode', version: '1.0.0' },
          _meta: clientMeta(MCP_PROTOCOL_LATEST),
        },
        signal,
      )) as { capabilities?: Record<string, unknown> } | undefined;
      this.capabilities = init?.capabilities;
      this.protocolVersion = MCP_PROTOCOL_LATEST;
    } catch {
      const init = (await this.#request(
        'initialize',
        {
          protocolVersion: MCP_PROTOCOL_FALLBACK,
          capabilities: {},
          clientInfo: { name: 'samcode', version: '1.0.0' },
        },
        signal,
      )) as { capabilities?: Record<string, unknown> } | undefined;
      this.capabilities = init?.capabilities;
      this.protocolVersion = MCP_PROTOCOL_FALLBACK;
      this.#notify('notifications/initialized', {});
    }
  }

  async listTools(signal?: AbortSignal): Promise<McpToolSpec[]> {
    const res = (await this.#request(
      'tools/list',
      this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {},
      signal,
    )) as { tools?: McpToolSpec[] };
    return res?.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
    const params: Record<string, unknown> = {
      name,
      arguments: args,
      ...(this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {}),
    };
    const res = (await this.#request('tools/call', params, signal)) as McpCallResult;
    return res ?? { content: [] };
  }

  async listResources(signal?: AbortSignal): Promise<McpResourceSpec[]> {
    const res = (await this.#request(
      'resources/list',
      this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {},
      signal,
    )) as { resources?: McpResourceSpec[] };
    return res?.resources ?? [];
  }

  async readResource(uri: string, signal?: AbortSignal): Promise<McpResourceReadResult> {
    const res = (await this.#request(
      'resources/read',
      { uri, ...(this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {}) },
      signal,
    )) as McpResourceReadResult;
    return res ?? { contents: [] };
  }

  async listPrompts(signal?: AbortSignal): Promise<McpPromptSpec[]> {
    const res = (await this.#request(
      'prompts/list',
      this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {},
      signal,
    )) as { prompts?: McpPromptSpec[] };
    return res?.prompts ?? [];
  }

  async getPrompt(name: string, args?: Record<string, string>, signal?: AbortSignal): Promise<McpPromptResult> {
    const res = (await this.#request(
      'prompts/get',
      {
        name,
        ...(args ? { arguments: args } : {}),
        ...(this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {}),
      },
      signal,
    )) as McpPromptResult;
    return res ?? { messages: [] };
  }

  async close(): Promise<void> {
    for (const [, w] of this.#pending) {
      clearTimeout(w.timer);
      w.reject(new Error('MCP transport closed.'));
    }
    this.#pending.clear();
    if (this.#proc && !this.#proc.killed) {
      this.#proc.kill();
    }
    this.#proc = undefined;
  }

  #notify(method: string, params: Record<string, unknown>): void {
    this.#proc?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  #request(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.#proc || this.#proc.killed) {
        reject(new Error('MCP stdio process is not running.'));
        return;
      }
      const id = this.#nextId++;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out after ${this.#timeoutMs} ms.`));
      }, this.#timeoutMs);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            this.#pending.delete(id);
            reject(new Error('MCP request aborted.'));
          },
          { once: true },
        );
      }
      this.#pending.set(id, { resolve, reject, timer });
      this.#proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
}

/** Remote Streamable HTTP MCP client (with legacy SSE deprecation warning). */
export class HttpMcpTransport implements McpTransport {
  protocolVersion: string = MCP_PROTOCOL_LATEST;
  readonly warnings: string[] = [];
  capabilities: Record<string, unknown> | undefined;
  readonly #url: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;
  #nextId = 1;
  #sessionId: string | undefined;

  constructor(opts: {
    url: string;
    headers?: Readonly<Record<string, string>>;
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
  }) {
    this.#url = opts.url;
    this.#headers = opts.headers ?? {};
    this.#fetch = opts.fetch ?? globalThis.fetch;
    this.#timeoutMs = opts.timeoutMs ?? 30_000;
  }

  async connect(signal?: AbortSignal): Promise<void> {
    try {
      const init = (await this.#post(
        'initialize',
        {
          protocolVersion: MCP_PROTOCOL_LATEST,
          capabilities: {},
          clientInfo: { name: 'samcode', version: '1.0.0' },
          _meta: clientMeta(MCP_PROTOCOL_LATEST),
        },
        signal,
      )) as { capabilities?: Record<string, unknown> } | undefined;
      this.capabilities = init?.capabilities;
      this.protocolVersion = MCP_PROTOCOL_LATEST;
    } catch (err) {
      const msg = (err as Error).message ?? '';
      if (msg.includes('401') || msg.includes('403')) throw err;
      const init = (await this.#post(
        'initialize',
        {
          protocolVersion: MCP_PROTOCOL_FALLBACK,
          capabilities: {},
          clientInfo: { name: 'samcode', version: '1.0.0' },
        },
        signal,
      )) as { capabilities?: Record<string, unknown> } | undefined;
      this.capabilities = init?.capabilities;
      this.protocolVersion = MCP_PROTOCOL_FALLBACK;
    }
  }

  async listTools(signal?: AbortSignal): Promise<McpToolSpec[]> {
    const res = (await this.#post(
      'tools/list',
      this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {},
      signal,
    )) as { tools?: McpToolSpec[] };
    return res?.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<McpCallResult> {
    const res = (await this.#post(
      'tools/call',
      {
        name,
        arguments: args,
        ...(this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {}),
      },
      signal,
    )) as McpCallResult;
    return res ?? { content: [] };
  }

  async listResources(signal?: AbortSignal): Promise<McpResourceSpec[]> {
    const res = (await this.#post(
      'resources/list',
      this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {},
      signal,
    )) as { resources?: McpResourceSpec[] };
    return res?.resources ?? [];
  }

  async readResource(uri: string, signal?: AbortSignal): Promise<McpResourceReadResult> {
    const res = (await this.#post(
      'resources/read',
      { uri, ...(this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {}) },
      signal,
    )) as McpResourceReadResult;
    return res ?? { contents: [] };
  }

  async listPrompts(signal?: AbortSignal): Promise<McpPromptSpec[]> {
    const res = (await this.#post(
      'prompts/list',
      this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {},
      signal,
    )) as { prompts?: McpPromptSpec[] };
    return res?.prompts ?? [];
  }

  async getPrompt(name: string, args?: Record<string, string>, signal?: AbortSignal): Promise<McpPromptResult> {
    const res = (await this.#post(
      'prompts/get',
      {
        name,
        ...(args ? { arguments: args } : {}),
        ...(this.protocolVersion === MCP_PROTOCOL_LATEST ? { _meta: clientMeta(this.protocolVersion) } : {}),
      },
      signal,
    )) as McpPromptResult;
    return res ?? { messages: [] };
  }

  async close(): Promise<void> {
    this.#sessionId = undefined;
  }

  async #post(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const id = this.#nextId++;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.#timeoutMs);
    if (signal) signal.addEventListener('abort', () => ac.abort(), { once: true });

    try {
      const res = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': this.protocolVersion,
          ...(this.#sessionId ? { 'mcp-session-id': this.#sessionId } : {}),
          ...this.#headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: ac.signal,
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`HTTP ${res.status}: authentication required`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => res.statusText)}`);
      }
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.#sessionId = sid;

      const ctype = res.headers.get('content-type') ?? '';
      const raw = await res.text();
      if (ctype.includes('text/event-stream')) {
        if (!this.warnings.some((w) => w.includes('SSE'))) {
          this.warnings.push(`${this.#url}: server responded with SSE; legacy HTTP+SSE transport is deprecated.`);
        }
        const dataLine = raw
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .find(Boolean);
        if (!dataLine) return {};
        const parsed = JSON.parse(dataLine) as JsonRpcResponse;
        if (parsed.error) throw new Error(`MCP error ${parsed.error.code}: ${parsed.error.message}`);
        return parsed.result;
      }

      const parsed = JSON.parse(raw) as JsonRpcResponse;
      if (parsed.error) throw new Error(`MCP error ${parsed.error.code}: ${parsed.error.message}`);
      return parsed.result;
    } finally {
      clearTimeout(timer);
    }
  }
}
