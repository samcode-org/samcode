import { describe, expect, it } from 'vitest';
import { initialState, reducer, type UiState } from '../../src/state/reducer.js';
import { ev, message, toolPart } from '../helpers.js';

const start = (): UiState =>
  reducer(initialState({ model: 'mock/m', banner: false }), { type: 'session', sessionId: 's1' });
const run = (s: UiState, ...events: Parameters<typeof ev>[]) =>
  reducer(s, { type: 'events', events: events.map((a) => ev(...a)) });

describe('reducer', () => {
  it('streams text live and moves it to done when the message completes', () => {
    let s = run(
      start(),
      ['message.created', { message: message('u1', 'user', 'hi') }],
      ['message.created', { message: message('a1', 'assistant') }],
    );
    s = run(
      s,
      ['message.part.delta', { messageId: 'a1', index: 0, kind: 'text', text: 'Hel' }],
      ['message.part.delta', { messageId: 'a1', index: 0, kind: 'text', text: 'lo' }],
    );
    expect(s.done).toEqual([{ kind: 'user', id: 'u1', text: 'hi' }]);
    expect(s.live?.parts).toEqual([{ kind: 'text', index: 0, text: 'Hello' }]);
    s = run(s, ['message.completed', { message: message('a1', 'assistant', 'Hello') }]);
    expect(s.live).toBeUndefined();
    expect(s.done.at(-1)).toEqual({ kind: 'text', id: 'a1-text-0', text: 'Hello' });
  });

  it('moves a finished tool card to done before the message completes (runner order)', () => {
    let s = run(
      start(),
      ['message.created', { message: message('a1', 'assistant') }],
      ['message.part.delta', { messageId: 'a1', index: 0, kind: 'text', text: 'Reading.' }],
    );
    s = run(s, ['tool.requested', { messageId: 'a1', part: toolPart('c1', 'read', { path: 'a.ts' }) }]);
    // A later part started: the text before it is final.
    expect(s.done.map((d) => d.kind)).toEqual(['text']);
    s = run(
      s,
      ['tool.started', { messageId: 'a1', callId: 'c1' }],
      ['tool.output', { callId: 'c1', stream: 'stdout', text: 'line\n' }],
    );
    expect(s.live?.parts[1]).toMatchObject({ kind: 'tool', output: 'line\n', part: { state: 'running' } });
    s = run(s, ['tool.completed', { messageId: 'a1', part: toolPart('c1', 'read', { path: 'a.ts' }, 'completed') }]);
    expect(s.done.map((d) => d.id)).toEqual(['a1-text-0', 'tool-c1']);
    expect(s.live?.flushed).toBe(2);
  });

  it('opens a permission dialog, marks the card as asking, and closes on answer', () => {
    let s = run(
      start(),
      ['message.created', { message: message('a1', 'assistant') }],
      ['tool.requested', { messageId: 'a1', part: toolPart('c1', 'bash', { command: 'ls' }) }],
    );
    s = run(s, ['permission.asked', { requestId: 'r1', callId: 'c1', tool: 'bash', input: { command: 'ls' } }]);
    expect(s.dialogs).toMatchObject([{ kind: 'permission', requestId: 'r1' }]);
    expect(s.live?.parts[0]).toMatchObject({ part: { state: 'asking' } });
    s = reducer(s, { type: 'answered', requestId: 'r1', answer: { answer: 'once' } });
    expect(s.dialogs).toEqual([]);
  });

  it('notes interrupts, budget stops and failures, and clears busy', () => {
    const busy = reducer(start(), { type: 'submitted' });
    expect(busy.busy).toBe(true);
    const i = run(busy, ['turn.completed', { turnId: 't', state: 'interrupted' }]);
    expect(i.busy).toBe(false);
    expect(i.done.at(-1)).toMatchObject({ kind: 'note', text: 'Interrupted.', tone: 'warning' });
    const f = run(busy, [
      'turn.failed',
      { turnId: 't', error: { code: 'PROVIDER_AUTH', message: 'Bad key', hint: 'Run samcode auth login' } },
    ]);
    expect(f.done.at(-1)).toMatchObject({
      kind: 'note',
      text: 'Bad key',
      tone: 'error',
      hint: 'Run samcode auth login',
    });
  });

  it('ignores events of other sessions and tracks cost, todos and model', () => {
    let s = run(start(), ['message.created', { message: message('x', 'user', 'other') }, 's2']);
    expect(s.done).toEqual([]);
    s = run(s, [
      'cost.updated',
      { totals: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, reasoning: 0, costUsd: 0.5 } },
    ]);
    expect(s.cost?.costUsd).toBe(0.5);
    s = reducer(s, { type: 'model', model: 'openai/gpt-5.2' });
    expect(s.model).toBe('openai/gpt-5.2');
  });

  it('shows provider retries as warnings', () => {
    const s = run(start(), ['error', { code: 'PROVIDER_RETRY', message: 'Retrying (1/4)…', hint: 'Waiting 2 s' }]);
    expect(s.done.at(-1)).toMatchObject({ kind: 'note', tone: 'warning', hint: 'Waiting 2 s' });
  });

  it('gives notes unique ids', () => {
    let s = reducer(start(), { type: 'note', text: 'a' });
    s = reducer(s, { type: 'note', text: 'b' });
    expect(new Set(s.done.map((d) => d.id)).size).toBe(2);
  });

  it('shows permission prompts from sub-sessions (/init, sub-agents) but not their other events', () => {
    const s = start();
    const other = reducer(s, {
      type: 'event',
      event: ev('message.created', { message: { ...message('x1', 'user', 'hidden'), sessionId: 'child' } }, 'child'),
    });
    expect(other.done).toEqual(s.done);
    const asked = reducer(s, {
      type: 'event',
      event: ev(
        'permission.asked',
        { requestId: 'r9', callId: 'c9', tool: 'bash', input: { command: 'find .' } } as never,
        'child',
      ),
    });
    expect(asked.dialogs).toMatchObject([{ kind: 'permission', requestId: 'r9' }]);
  });

  it('hides @mention contents from the user bubble', () => {
    const m = message('u1', 'user', 'why is build failing @package.json');
    m.parts.push({ type: 'text', text: '<mention file="package.json">{ big }</mention>', mention: true });
    const s = reducer(start(), { type: 'event', event: ev('message.created', { message: m }) });
    const text = JSON.stringify(s.done.at(-1));
    expect(text).toContain('why is build failing');
    expect(text).not.toContain('{ big }');
  });

  it('renders UPDATE_AVAILABLE as a non-fatal info note with upgrade hint', () => {
    const s = reducer(start(), {
      type: 'event',
      event: ev('error', {
        code: 'UPDATE_AVAILABLE',
        message: 'Update available: v0.1.0-beta.2 (current: v0.1.0-beta.1).',
        hint: 'Run `samcode upgrade --channel beta` to update.',
      }),
    });
    const last = s.done.at(-1);
    expect(last).toMatchObject({
      kind: 'note',
      tone: 'info',
      text: 'Update available: v0.1.0-beta.2 (current: v0.1.0-beta.1).',
      hint: 'Run `samcode upgrade --channel beta` to update.',
    });
  });
});
