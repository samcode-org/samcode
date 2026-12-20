import { describe, expect, it, vi } from 'vitest';
import { StreamStallError } from '../../src/agent/step.js';
import { applyQuirks, QUIRKS } from '../../src/provider/quirks.js';
import { backoffMs, classifyError, isNetworkError, retryAfterMs, withRetry } from '../../src/provider/retry.js';
import { MAX_CHARS, truncateOutput } from '../../src/tool/truncate.js';
import { tempProject } from '../fixtures.js';

describe('classifyError', () => {
  it('maps status codes, network errors and context-length messages', () => {
    expect(classifyError({ statusCode: 429, responseHeaders: { 'Retry-After': '7' } })).toEqual({
      kind: 'retryable',
      status: 429,
      retryAfterMs: 7000,
    });
    expect(classifyError({ statusCode: 529 })).toEqual({ kind: 'retryable', status: 529 });
    expect(classifyError({ statusCode: 503 })).toMatchObject({ kind: 'retryable' });
    expect(classifyError(new TypeError('fetch failed'))).toEqual({ kind: 'retryable', network: true });
    expect(classifyError(new Error('Cannot connect to API: getaddrinfo ENOTFOUND api.example.com'))).toEqual({
      kind: 'retryable',
      network: true,
    });
    expect(classifyError(new StreamStallError(180_000))).toEqual({ kind: 'retryable', network: true });
    expect(isNetworkError({ statusCode: 429 })).toBe(false);
    expect(classifyError({ code: 'ECONNRESET', message: 'socket hang up' })).toEqual({
      kind: 'retryable',
      network: true,
    });
    expect(classifyError({ statusCode: 401 })).toEqual({ kind: 'auth', status: 401 });
    expect(classifyError({ statusCode: 400, message: 'prompt is too long: 210000 tokens > 200000 maximum' })).toEqual({
      kind: 'context-length',
    });
    expect(classifyError({ statusCode: 400, message: 'bad request' })).toEqual({ kind: 'fatal' });
    expect(classifyError(new DOMException('x', 'AbortError'))).toEqual({ kind: 'aborted' });
  });

  it('retry-after: seconds, ms, HTTP date, capped at 60 s', () => {
    expect(retryAfterMs({ 'retry-after-ms': '250' })).toBe(250);
    expect(retryAfterMs({ 'retry-after': '120' })).toBe(60_000);
    expect(retryAfterMs({ 'retry-after': new Date(10_000).toUTCString() }, 4_000)).toBe(6_000);
    expect(retryAfterMs({ 'retry-after': 'soon' })).toBeUndefined();
    expect(retryAfterMs(undefined)).toBeUndefined();
  });

  it('backoff 1/2/4/8 s with up to 25 % jitter', () => {
    const r = { kind: 'retryable' } as const;
    expect([1, 2, 3, 4].map((n) => backoffMs(n, r, 1000, () => 0))).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffMs(1, r, 1000, () => 1)).toBe(1250);
  });
});

describe('withRetry', () => {
  it('fatal errors are not retried; abort stops waiting', async () => {
    const fn = vi.fn(async () => {
      throw { statusCode: 400, message: 'bad' };
    });
    await expect(withRetry(fn, { sleep: async () => {} })).rejects.toEqual({ statusCode: 400, message: 'bad' });
    expect(fn).toHaveBeenCalledOnce();
    const ac = new AbortController();
    const p = withRetry(
      async () => {
        throw { statusCode: 429 };
      },
      { signal: ac.signal, baseDelayMs: 10_000 },
    );
    setTimeout(() => ac.abort(new DOMException('stop', 'AbortError')), 5);
    await expect(p).rejects.toThrow('stop');
  });
});

describe('quirks', () => {
  it('registry starts empty; matching quirks apply in order', () => {
    expect(QUIRKS).toEqual([]);
    const q = {
      id: 't',
      description: 'd',
      matches: (r: string) => r.startsWith('x/'),
      apply: (req: { providerOptions: Record<string, Record<string, unknown>> }) => ({ ...req, temperature: 0 }),
    };
    expect(applyQuirks('x/m', { providerOptions: {} }, [q])).toEqual({ providerOptions: {}, temperature: 0 });
    expect(applyQuirks('y/m', { providerOptions: {} }, [q])).toEqual({ providerOptions: {} });
  });
});

describe('truncateOutput', () => {
  it('short output untouched; long output keeps head/tail and saves the full text', () => {
    const p = tempProject();
    expect(truncateOutput('small', 'call_1', p.dir)).toEqual({ output: 'small' });
    const lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
    const t = truncateOutput(lines, 'call_2', p.dir);
    expect(t.truncatedPath).toBe(p.path('call_2.txt'));
    expect(p.read('call_2.txt')).toBe(lines);
    expect(t.output.startsWith('line 0\n')).toBe(true);
    expect(t.output.endsWith('line 4999')).toBe(true);
    expect(t.output).toContain('output truncated: 5000 lines');
    expect(t.output).not.toContain('line 800\n');
    const wide = 'x'.repeat(100_000);
    expect(truncateOutput(wide, 'call_3', p.dir).output.length).toBeLessThan(MAX_CHARS);
  });
});
