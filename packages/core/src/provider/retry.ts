/**
 * Provider error handling ([S07] §1.2, [S04] S2.6). We call `streamText` with `maxRetries: 0`
 * and own retries here: 429 / 529 / 5xx / network → 4 retries, backoff 1 / 2 / 4 / 8 s + jitter,
 * honouring `retry-after`. Errors are recognised by shape (status code, headers, message), so this
 * module never imports the AI SDK.
 */
export type ErrorClass =
  | { kind: 'retryable'; status?: number; retryAfterMs?: number; network?: boolean }
  | { kind: 'context-length' }
  | { kind: 'auth'; status: number }
  | { kind: 'aborted' }
  | { kind: 'fatal' };

const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_SOCKET',
]);
/** Messages of connection failures (fetch, undici, Bun, the AI SDK's `Cannot connect to API`). */
const NETWORK_MESSAGE =
  /fetch failed|cannot connect to api|network ?error|socket hang up|socket connection was closed|getaddrinfo|connection (?:refused|reset)|unable to connect/i;
const CONTEXT_LENGTH =
  /context[_ -]length|maximum context|context window|too many tokens|prompt is too long|input is too long|exceeds the (model'?s )?(maximum|max)/i;

interface ErrorShape {
  name?: string;
  message?: string;
  statusCode?: number;
  status?: number;
  code?: string;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  cause?: unknown;
}

function header(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name) return v;
  return undefined;
}

/** `retry-after-ms`, `retry-after` (seconds or HTTP date) → milliseconds; capped at 60 s. */
export function retryAfterMs(headers: Record<string, string> | undefined, now = Date.now()): number | undefined {
  const ms = Number(header(headers, 'retry-after-ms'));
  if (Number.isFinite(ms) && ms >= 0 && header(headers, 'retry-after-ms') !== undefined) return Math.min(ms, 60_000);
  const raw = header(headers, 'retry-after');
  if (raw === undefined) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, 60_000);
  const date = Date.parse(raw);
  return Number.isNaN(date) ? undefined : Math.min(Math.max(date - now, 0), 60_000);
}

export function classifyError(error: unknown): ErrorClass {
  const e = (error ?? {}) as ErrorShape;
  if (e.name === 'AbortError' || e.name === 'TimeoutError' || e.name === 'ResponseAborted') return { kind: 'aborted' };
  const status = e.statusCode ?? e.status;
  const text = `${e.message ?? ''} ${e.responseBody ?? ''}`;
  if (status === 401 || status === 403) return { kind: 'auth', status };
  if (CONTEXT_LENGTH.test(text) && (status === undefined || status === 400 || status === 413 || status === 422)) {
    return { kind: 'context-length' };
  }
  if (status === 408 || status === 409 || status === 429 || status === 529 || (status !== undefined && status >= 500)) {
    const after = retryAfterMs(e.responseHeaders);
    return after === undefined ? { kind: 'retryable', status } : { kind: 'retryable', status, retryAfterMs: after };
  }
  if (status === undefined) {
    const cause = e.cause as ErrorShape | undefined;
    const code = e.code ?? cause?.code;
    if (
      (e.name === 'TypeError' && /fetch failed|network|socket/i.test(e.message ?? '')) ||
      NETWORK_MESSAGE.test(e.message ?? '') ||
      NETWORK_MESSAGE.test(cause?.message ?? '') ||
      (code && NETWORK_CODES.has(code))
    ) {
      return { kind: 'retryable', network: true };
    }
  }
  return { kind: 'fatal' };
}

/** The provider could not be reached (offline, DNS, refused, reset or a stalled stream). */
export function isNetworkError(error: unknown): boolean {
  const cls = classifyError(error);
  return cls.kind === 'retryable' && cls.network === true;
}

export interface RetryOptions {
  /** Retries after the first attempt (default 4). */
  retries?: number;
  /** First backoff in ms (default 1000; then ×2). */
  baseDelayMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** 0..1, for jitter (default Math.random). */
  random?: () => number;
  /** Called before each retry wait: attempt is 1-based (`Retrying (2/4)…`). */
  onRetry?: (info: { attempt: number; of: number; delayMs: number; error: unknown }) => void;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Backoff for retry `attempt` (1-based): retry-after wins, else base·2^(n-1) plus up to 25 % jitter. */
export function backoffMs(attempt: number, cls: ErrorClass, base: number, random: () => number): number {
  if (cls.kind === 'retryable' && cls.retryAfterMs !== undefined) return cls.retryAfterMs;
  const delay = base * 2 ** (attempt - 1);
  return Math.round(delay + delay * 0.25 * random());
}

/** Run `fn`, retrying retryable errors. Other errors (and the last retryable one) are rethrown. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const retries = options.retries ?? 4;
  const wait = options.sleep ?? sleep;
  const random = options.random ?? Math.random;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      const cls = classifyError(error);
      if (cls.kind !== 'retryable' || attempt >= retries || options.signal?.aborted) throw error;
      const delayMs = backoffMs(attempt + 1, cls, options.baseDelayMs ?? 1000, random);
      options.onRetry?.({ attempt: attempt + 1, of: retries, delayMs, error });
      await wait(delayMs, options.signal);
    }
  }
}
