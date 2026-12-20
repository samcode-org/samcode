/**
 * HTTP + SSE `CoreAPI` client for `samcode serve` attach mode ([S04] S12.2, [S14] §2, [S05] §8).
 * Talks to `@samcode-code/core` solely through type-only imports.
 */
import type {
  AgentInfo,
  CommandInfo,
  ConfigScope,
  CoreAPI,
  EventFilter,
  McpServerStatus,
  ModelInfo,
  ModelRef,
  PermissionAnswer,
  ProviderInfo,
  ResolvedConfig,
  SamCodeEvent,
  SessionDetail,
  SessionInfo,
  TrustState,
  TurnHandle,
  Unsubscribe,
  UserInput,
} from '@samcode-code/core';

export interface HttpCoreClientOptions {
  /** Base URL of `samcode serve` (trailing slashes are stripped). */
  url: string;
  /** Bearer token printed or configured by `samcode serve`. */
  token: string;
  /** Injected fetch implementation (defaults to `globalThis.fetch`). */
  fetch?: typeof globalThis.fetch;
  /** Initial reconnect delay in ms for dropped SSE streams (default 250). */
  reconnectDelayMs?: number;
  /** Maximum reconnect backoff delay in ms for SSE streams (default 5000). */
  maxReconnectDelayMs?: number;
  /** Optional hook called when an SSE frame fails to parse or the stream errors. */
  onStreamError?: (error: unknown) => void;
}

class HttpClientError extends Error {
  readonly code: string;
  readonly status: number | undefined;
  readonly hint: string | undefined;

  constructor(code: string, message: string, opts?: { status?: number; hint?: string }) {
    super(message);
    this.name = 'HttpClientError';
    this.code = code;
    this.status = opts?.status;
    this.hint = opts?.hint;
  }
}

interface ServerErrorPayload {
  error?: {
    code?: unknown;
    message?: unknown;
    hint?: unknown;
  };
}

function matchesFilter(event: SamCodeEvent, filter: EventFilter): boolean {
  if (filter.sessionId !== undefined && event.sessionId !== filter.sessionId) {
    return false;
  }
  if (filter.types !== undefined && !filter.types.includes(event.type)) {
    return false;
  }
  return true;
}

function parseSseData(block: string): string | undefined {
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  return dataLines.length > 0 ? dataLines.join('\n') : undefined;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

function trustUnsupported(): never {
  throw new HttpClientError('NOT_SUPPORTED', 'Folder trust is managed by the samcode serve host process.', {
    hint: 'Update folder trust on the machine running samcode serve.',
  });
}

export class HttpCoreClient implements CoreAPI {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #reconnectDelayMs: number;
  readonly #maxReconnectDelayMs: number;
  readonly #onStreamError: ((error: unknown) => void) | undefined;

  constructor(options: HttpCoreClientOptions) {
    this.#baseUrl = options.url.replace(/\/+$/, '');
    this.#token = options.token;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#reconnectDelayMs = options.reconnectDelayMs ?? 250;
    this.#maxReconnectDelayMs = Math.max(options.maxReconnectDelayMs ?? 5000, this.#reconnectDelayMs);
    this.#onStreamError = options.onStreamError;
  }

  #headers(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.#token}`,
      ...extra,
    };
  }

  async #fetchRaw(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    const reqHeaders =
      body !== undefined ? this.#headers({ 'Content-Type': 'application/json', ...headers }) : this.#headers(headers);
    const init: RequestInit = {
      method,
      headers: reqHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };
    const res = await this.#fetch(`${this.#baseUrl}${path}`, init);
    if (!res.ok) {
      throw await this.#toError(res);
    }
    return res;
  }

  async #toError(res: Response): Promise<HttpClientError> {
    let raw = '';
    try {
      raw = await res.text();
    } catch {
      // ignore body read failures
    }
    if (raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as ServerErrorPayload;
        const err = parsed?.error;
        if (err && typeof err === 'object') {
          const code = typeof err.code === 'string' ? err.code : `HTTP_${res.status}`;
          const message = typeof err.message === 'string' ? err.message : res.statusText || `HTTP ${res.status}`;
          const hint = typeof err.hint === 'string' ? err.hint : undefined;
          return new HttpClientError(code, message, { status: res.status, ...(hint ? { hint } : {}) });
        }
      } catch {
        // non-JSON error body
      }
    }
    return new HttpClientError(
      `HTTP_${res.status}`,
      raw.trim() || res.statusText || `Request failed with status ${res.status}`,
      { status: res.status },
    );
  }

  async #json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.#fetchRaw(method, path, body);
    return (await res.json()) as T;
  }

  async #void(method: string, path: string, body?: unknown): Promise<void> {
    await this.#fetchRaw(method, path, body);
  }

  // ── Sessions ───────────────────────────────────────────────────────────────────────────

  async createSession(opts: { cwd: string; agent?: string; model?: ModelRef; title?: string }): Promise<SessionInfo> {
    return this.#json<SessionInfo>('POST', '/sessions', opts);
  }

  async listSessions(q?: { cwd?: string; limit?: number }): Promise<SessionInfo[]> {
    const qs = buildQuery({ cwd: q?.cwd, limit: q?.limit });
    return this.#json<SessionInfo[]>('GET', `/sessions${qs}`);
  }

  async getSession(id: string): Promise<SessionDetail> {
    return this.#json<SessionDetail>('GET', `/sessions/${encodeURIComponent(id)}`);
  }

  async prompt(sessionId: string, input: UserInput): Promise<TurnHandle> {
    return this.#json<TurnHandle>('POST', `/sessions/${encodeURIComponent(sessionId)}/prompt`, input);
  }

  async interrupt(sessionId: string): Promise<void> {
    await this.#void('POST', `/sessions/${encodeURIComponent(sessionId)}/interrupt`);
  }

  async answerPermission(requestId: string, answer: PermissionAnswer): Promise<void> {
    await this.#void('POST', `/permissions/${encodeURIComponent(requestId)}`, answer);
  }

  async answerQuestion(requestId: string, answer: string | string[]): Promise<void> {
    await this.#void('POST', `/questions/${encodeURIComponent(requestId)}`, { answer });
  }

  async undo(sessionId: string): Promise<void> {
    await this.#void('POST', `/sessions/${encodeURIComponent(sessionId)}/undo`);
  }

  async rewind(sessionId: string, messageId: string, opts: { files: boolean; conversation: boolean }): Promise<void> {
    await this.#void('POST', `/sessions/${encodeURIComponent(sessionId)}/rewind`, {
      messageId,
      files: opts.files,
      conversation: opts.conversation,
    });
  }

  async compact(sessionId: string, focus?: string): Promise<{ action: 'none' | 'pruned' | 'summarised' }> {
    const body = focus !== undefined ? { focus } : {};
    return this.#json<{ action: 'none' | 'pruned' | 'summarised' }>(
      'POST',
      `/sessions/${encodeURIComponent(sessionId)}/compact`,
      body,
    );
  }

  async setModel(sessionId: string, model: ModelRef): Promise<void> {
    await this.#void('PUT', `/sessions/${encodeURIComponent(sessionId)}/model`, { model });
  }

  async setAgent(sessionId: string, agent: string): Promise<void> {
    await this.#void('PUT', `/sessions/${encodeURIComponent(sessionId)}/agent`, { agent });
  }

  async exportSession(id: string, format: 'md' | 'json'): Promise<string> {
    const qs = buildQuery({ format });
    const res = await this.#fetchRaw('GET', `/sessions/${encodeURIComponent(id)}/export${qs}`);
    return res.text();
  }

  // ── Catalogue & config ─────────────────────────────────────────────────────────────────

  async listProviders(): Promise<ProviderInfo[]> {
    return this.#json<ProviderInfo[]>('GET', '/providers');
  }

  async listModels(provider?: string): Promise<ModelInfo[]> {
    const qs = buildQuery({ provider });
    return this.#json<ModelInfo[]>('GET', `/models${qs}`);
  }

  async listAgents(): Promise<AgentInfo[]> {
    return this.#json<AgentInfo[]>('GET', '/agents');
  }

  async listCommands(): Promise<CommandInfo[]> {
    return this.#json<CommandInfo[]>('GET', '/commands');
  }

  async getConfig(): Promise<ResolvedConfig> {
    return this.#json<ResolvedConfig>('GET', '/config');
  }

  async updateConfig(scope: ConfigScope, patch: object): Promise<void> {
    const qs = buildQuery({ scope });
    await this.#void('PATCH', `/config${qs}`, patch);
  }

  async mcpStatus(): Promise<McpServerStatus[]> {
    return this.#json<McpServerStatus[]>('GET', '/mcp');
  }

  // ── Folder trust (managed by host server) ──────────────────────────────────────────────

  async getTrust(_cwd: string): Promise<TrustState> {
    trustUnsupported();
  }

  async setTrust(_folder: string, _trusted: boolean): Promise<void> {
    trustUnsupported();
  }

  async revokeTrust(_cwd: string): Promise<string | undefined> {
    trustUnsupported();
  }

  // ── SSE event subscription ─────────────────────────────────────────────────────────────

  subscribe(filter: EventFilter, cb: (e: SamCodeEvent) => void): Unsubscribe {
    const controller = new AbortController();
    let closed = false;
    const qs = buildQuery({
      sessionId: filter.sessionId,
      types: filter.types && filter.types.length > 0 ? filter.types.join(',') : undefined,
    });
    const streamUrl = `${this.#baseUrl}/events${qs}`;

    const run = async (): Promise<void> => {
      let delay = this.#reconnectDelayMs;
      while (!closed && !controller.signal.aborted) {
        try {
          const res = await this.#fetch(streamUrl, {
            method: 'GET',
            headers: this.#headers({ Accept: 'text/event-stream' }),
            signal: controller.signal,
          });
          if (!res.ok) {
            throw await this.#toError(res);
          }
          if (!res.body) {
            throw new HttpClientError('STREAM_EMPTY', 'SSE response did not include a readable body.');
          }
          delay = this.#reconnectDelayMs;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          try {
            while (!closed && !controller.signal.aborted) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const frames = buffer.split(/\r?\n\r?\n/);
              buffer = frames.pop() ?? '';
              for (const frame of frames) {
                const rawData = parseSseData(frame);
                if (!rawData) continue;
                let event: SamCodeEvent;
                try {
                  const parsed: unknown = JSON.parse(rawData);
                  if (
                    !parsed ||
                    typeof parsed !== 'object' ||
                    typeof (parsed as { type?: unknown }).type !== 'string'
                  ) {
                    continue;
                  }
                  event = parsed as SamCodeEvent;
                } catch (err) {
                  this.#onStreamError?.(err);
                  continue;
                }
                if (matchesFilter(event, filter)) {
                  cb(event);
                }
              }
            }
          } finally {
            reader.releaseLock();
          }
        } catch (err) {
          if (closed || controller.signal.aborted) break;
          this.#onStreamError?.(err);
        }

        if (closed || controller.signal.aborted) break;
        await sleepWithAbort(delay, controller.signal);
        delay = Math.min(delay * 2, this.#maxReconnectDelayMs);
      }
    };

    void run();

    return () => {
      if (closed) return;
      closed = true;
      controller.abort();
    };
  }
}
