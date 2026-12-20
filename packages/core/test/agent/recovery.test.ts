import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../../src/api/types.js';
import { reasoningOptions } from '../../src/provider/reasoning.js';
import { contextLengthExceeded, fail, hang, rateLimited, text } from '../mock-model.js';
import { harness } from './harness.js';

const errors = (h: ReturnType<typeof harness>) =>
  h.events.filter((e) => e.type === 'error').map((e) => (e.data as { code: string; message: string }).message);

describe('S2.6 retries and fallbacks', () => {
  it('AC1: 429 retried 4× honouring retry-after, status events emitted', async () => {
    const h = harness([
      rateLimited(3),
      rateLimited(),
      fail({ kind: 'rate-limit', status: 529 }),
      fail({ kind: 'network' }),
      text('finally'),
    ]);
    const r = await h.run('go');
    expect(r).toMatchObject({ state: 'done' });
    expect(h.sleeps).toEqual([3000, 2000, 4000, 8000]); // retry-after 3 s, then 2/4/8 s backoff (no jitter)
    expect(errors(h)).toEqual([
      'Retrying (1/4)… mock/model: Rate limit exceeded',
      'Retrying (2/4)… mock/model: Rate limit exceeded',
      'Retrying (3/4)… mock/model: Server error 529',
      "Network problem: can't reach mock. Retrying (4/4)…",
    ]);
    expect(h.session.messages.at(-1)?.parts).toEqual([{ type: 'text', text: 'finally' }]);
  });

  it('after 4 retries with no fallback → turn.failed PROVIDER_ERROR', async () => {
    const h = harness(Array.from({ length: 5 }, () => rateLimited()));
    const r = await h.run('go');
    expect(r.state).toBe('error');
    expect(r.error?.code).toBe('PROVIDER_ERROR');
    expect(h.types().at(-1)).toBe('turn.failed');
    expect(h.session.turnState).toBe('idle');
  });

  it('network failures end with PROVIDER_NETWORK and a check-your-connection hint', async () => {
    const h = harness(Array.from({ length: 5 }, () => fail({ kind: 'network' })));
    const r = await h.run('go');
    expect(r.state).toBe('error');
    expect(r.error?.code).toBe('PROVIDER_NETWORK');
    expect(r.error?.message).toMatch(/^Network problem: can't reach mock\./);
    expect(r.error?.hint).toMatch(/internet connection/);
  });

  it('a stream that goes silent is aborted as a network failure and retried', async () => {
    const before = process.env.SAMCODE_STALL_TIMEOUT_MS;
    process.env.SAMCODE_STALL_TIMEOUT_MS = '50';
    try {
      const h = harness([hang('partial '), text('back online')]);
      const r = await h.run('go');
      expect(r).toMatchObject({ state: 'done' });
      expect(errors(h)[0]).toBe("Network problem: can't reach mock. Retrying (1/4)…");
      expect(h.session.messages.at(-1)?.parts).toEqual([{ type: 'text', text: 'back online' }]);
    } finally {
      if (before === undefined) delete process.env.SAMCODE_STALL_TIMEOUT_MS;
      else process.env.SAMCODE_STALL_TIMEOUT_MS = before;
    }
  });

  it('AC2: fallback model used after retries fail, with a note', async () => {
    const h = harness(
      { 'mock/primary': Array.from({ length: 5 }, () => rateLimited()), 'mock/backup': [text('from backup')] },
      { model: 'mock/primary', fallbackModels: ['mock/backup'] },
    );
    const r = await h.run('go');
    expect(r.state).toBe('done');
    expect(h.getModel.mock.calls.map((c) => c[0])).toEqual([...Array(5).fill('mock/primary'), 'mock/backup']);
    const notes = h.session.messages.filter((m) => m.role === 'system_note').map((m) => m.parts[0]);
    expect(notes).toEqual([
      { type: 'text', text: 'Switched to fallback model mock/backup (mock/primary kept failing).' },
    ]);
    expect(h.session.messages.find((m) => m.role === 'assistant')).toMatchObject({
      model: 'mock/backup',
      parts: [{ type: 'text', text: 'from backup' }],
    });
  });

  it('401 → AUTH_FAILED with /login hint, no retries', async () => {
    const h = harness([fail({ kind: 'auth', status: 401 })], { model: 'mock/m' });
    const r = await h.run('go');
    expect(r.error?.code).toBe('AUTH_FAILED');
    expect(r.error?.hint).toBe('Run /login or `samcode auth login mock`.');
    expect(h.sleeps).toEqual([]);
  });

  it('context length → compaction hook, retry once; twice → CONTEXT_TOO_LONG', async () => {
    const compact = vi.fn(async () => {});
    const h = harness([contextLengthExceeded(), text('fits now')], { onContextOverflow: compact });
    expect((await h.run('go')).state).toBe('done');
    expect(compact).toHaveBeenCalledOnce();
    const h2 = harness([contextLengthExceeded(), contextLengthExceeded()], { onContextOverflow: compact });
    expect((await h2.run('go')).error?.code).toBe('CONTEXT_TOO_LONG');
  });
});

describe('S2.6 AC3: reasoning controls', () => {
  const info = (reasoning: boolean) => ({ capabilities: { reasoning } }) as ModelInfo;

  it('/think high maps per provider', () => {
    expect(reasoningOptions('anthropic', 'high').providerOptions).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 32000 } },
    });
    expect(reasoningOptions('openai', 'high').providerOptions).toEqual({ openai: { reasoningEffort: 'high' } });
    expect(reasoningOptions('google', 'high').providerOptions).toEqual({
      google: { thinkingConfig: { thinkingBudget: 32000, includeThoughts: true } },
    });
    expect(reasoningOptions('openrouter', 'high').providerOptions).toEqual({
      openrouter: { reasoning: { effort: 'high' } },
    });
    expect(reasoningOptions('anthropic', 'off')).toEqual({ providerOptions: {}, unsupported: false });
    expect(reasoningOptions('groq', 'low').unsupported).toBe(true);
    expect(reasoningOptions('anthropic', 'low', info(false)).unsupported).toBe(true);
  });

  it('the options reach the model call', async () => {
    const h = harness([text('ok')], { model: 'anthropic/claude-x', reasoning: 'medium' });
    await h.run('go');
    expect(h.mock.calls[0]?.providerOptions).toMatchObject({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 16000 } },
    });
  });

  it('/think: UserInput.reasoning overrides the configured effort and sticks for the session', async () => {
    const h = harness([text('a'), text('b')], { model: 'openai/gpt-x', reasoning: 'low' });
    await h.runner.runTurn(
      h.session,
      { parts: [{ type: 'text', text: 'go' }], reasoning: 'high' },
      new AbortController().signal,
    );
    await h.run('again');
    expect(h.mock.calls[0]?.providerOptions).toEqual({ openai: { reasoningEffort: 'high' } });
    expect(h.mock.calls[1]?.providerOptions).toEqual({ openai: { reasoningEffort: 'high' } });
    expect(h.session.reasoning).toBe('high');
  });

  it('unsupported → one notice per session and model, not per step', async () => {
    const h = harness([text('a'), text('b')], { model: 'groq/llama', reasoning: 'high' });
    await h.run('one');
    await h.run('two');
    const notes = h.session.messages.filter((m) => m.role === 'system_note');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.parts[0]).toEqual({
      type: 'text',
      text: 'groq/llama does not support reasoning controls; /think high is ignored for it.',
    });
  });
});
