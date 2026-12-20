import type { EventFilter, SamCodeEvent } from '@samcode-code/core';
import { describe, expect, it, vi } from 'vitest';
import type { CoreClient } from '../src/client/in-process.js';
import { formatPlainEvent, runPlainLineMode, stripAnsi } from '../src/plain.js';

const AT = '2026-12-19T10:00:00.000Z';
// biome-ignore lint/suspicious/noControlCharactersInRegex: asserting zero ANSI escape sequences
const ANY_ANSI = /\u001b|\u009b/;
const BOX_DRAWING = /[\u2500-\u257f\u2580-\u259f\u2800-\u28ff]/;

function assertAccessible(text: string): void {
  expect(text).not.toMatch(ANY_ANSI);
  expect(text).not.toMatch(BOX_DRAWING);
}

describe('stripAnsi', () => {
  it('removes CSI color and cursor sequences', () => {
    expect(stripAnsi('\u001b[32mhello\u001b[0m \u001b[2K\u001b[1;5Hworld')).toBe('hello world');
  });

  it('removes OSC sequences terminated by BEL or ST', () => {
    expect(stripAnsi('\u001b]0;Window Title\u0007ok\u001b]8;;https://example.com\u001b\\link')).toBe('oklink');
  });

  it('keeps the final state of carriage-return progress updates', () => {
    expect(stripAnsi('25%\r50%\r100%\r\ndone')).toBe('100%\ndone');
  });
});

describe('formatPlainEvent', () => {
  it('formats text deltas and skips reasoning deltas', () => {
    const textEvent: SamCodeEvent = {
      type: 'message.part.delta',
      at: AT,
      data: { messageId: 'm1', index: 0, kind: 'text', text: '\u001b[1mHello\u001b[0m world' },
    };
    const out = formatPlainEvent(textEvent);
    expect(out).toBe('Hello world');
    assertAccessible(out ?? '');

    const reasoningEvent: SamCodeEvent = {
      type: 'message.part.delta',
      at: AT,
      data: { messageId: 'm1', index: 0, kind: 'reasoning', text: 'thinking...' },
    };
    expect(formatPlainEvent(reasoningEvent)).toBeNull();
  });

  it('formats tool lifecycle events with resolved tool names', () => {
    const toolNames = new Map<string, string>([['c1', 'bash']]);
    const started: SamCodeEvent = {
      type: 'tool.started',
      at: AT,
      data: { messageId: 'm1', callId: 'c1' },
    };
    const startedOut = formatPlainEvent(started, toolNames);
    expect(startedOut).toBe('[tool] bash started\n');
    assertAccessible(startedOut ?? '');

    const completed: SamCodeEvent = {
      type: 'tool.completed',
      at: AT,
      data: {
        messageId: 'm1',
        part: {
          type: 'tool_call',
          callId: 'c1',
          tool: 'bash',
          input: { command: 'ls' },
          state: 'completed',
        },
      },
    };
    const completedOut = formatPlainEvent(completed, toolNames);
    expect(completedOut).toBe('[tool] bash completed\n');
    assertAccessible(completedOut ?? '');
  });

  it('formats tool failure with stripped error text', () => {
    const failed: SamCodeEvent = {
      type: 'tool.completed',
      at: AT,
      data: {
        messageId: 'm1',
        part: {
          type: 'tool_call',
          callId: 'c2',
          tool: 'edit',
          input: {},
          state: 'failed',
          error: '\u001b[31mmismatch\u001b[0m',
        },
      },
    };
    const out = formatPlainEvent(failed);
    expect(out).toBe('[tool] edit failed: mismatch\n');
    assertAccessible(out ?? '');
  });

  it('formats permission.asked with subject or preview', () => {
    const event: SamCodeEvent = {
      type: 'permission.asked',
      at: AT,
      data: {
        requestId: 'r1',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'npm test' },
        subject: { tool: 'bash', value: 'npm test' },
      },
    };
    const out = formatPlainEvent(event);
    expect(out).toBe('[permission required] bash: npm test\n');
    assertAccessible(out ?? '');
  });

  it('formats error, turn.failed, and turn.completed events', () => {
    const errEvent: SamCodeEvent = {
      type: 'error',
      at: AT,
      data: { code: 'PROVIDER_ERROR', message: 'rate limited', hint: 'wait' },
    };
    const errOut = formatPlainEvent(errEvent);
    expect(errOut).toBe('[error] PROVIDER_ERROR: rate limited\n');
    assertAccessible(errOut ?? '');

    const turnFailed: SamCodeEvent = {
      type: 'turn.failed',
      at: AT,
      data: { turnId: 't1', error: { code: 'TIMEOUT', message: 'timed out', hint: 'retry' } },
    };
    const failedOut = formatPlainEvent(turnFailed);
    expect(failedOut).toBe('\n[error] TIMEOUT: timed out\n');
    assertAccessible(failedOut ?? '');

    const turnDone: SamCodeEvent = {
      type: 'turn.completed',
      at: AT,
      data: { turnId: 't1', state: 'done' },
    };
    const doneOut = formatPlainEvent(turnDone);
    expect(doneOut).toBe('\n[done]\n');
    assertAccessible(doneOut ?? '');

    const turnInterrupted: SamCodeEvent = {
      type: 'turn.completed',
      at: AT,
      data: { turnId: 't1', state: 'interrupted' },
    };
    expect(formatPlainEvent(turnInterrupted)).toBe('\n[done] (interrupted)\n');
  });

  it('returns null for background/meta events', () => {
    const meta: SamCodeEvent = {
      type: 'cost.updated',
      at: AT,
      data: { totals: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, reasoning: 0, costUsd: 0.01 } },
    };
    expect(formatPlainEvent(meta)).toBeNull();
  });
});

describe('runPlainLineMode', () => {
  function createMockClient() {
    let listener: ((event: SamCodeEvent) => void) | undefined;
    const unsubscribe = vi.fn();
    const answerPermission = vi.fn().mockResolvedValue(undefined);
    const client = {
      subscribe: (_filter: EventFilter, cb: (event: SamCodeEvent) => void) => {
        listener = cb;
        return unsubscribe;
      },
      answerPermission,
    } as unknown as CoreClient;
    return {
      client,
      emit: (event: SamCodeEvent) => listener?.(event),
      unsubscribe,
      answerPermission,
    };
  }

  it('streams formatted plain lines and stops cleanly on dispose', () => {
    const mock = createMockClient();
    const chunks: string[] = [];
    const stop = runPlainLineMode(mock.client, { write: (text) => chunks.push(text) });

    mock.emit({
      type: 'tool.requested',
      at: AT,
      data: {
        messageId: 'm1',
        part: { type: 'tool_call', callId: 'c1', tool: 'read', input: { path: 'a.ts' }, state: 'requested' },
      },
    });
    mock.emit({ type: 'tool.started', at: AT, data: { messageId: 'm1', callId: 'c1' } });
    mock.emit({
      type: 'tool.completed',
      at: AT,
      data: {
        messageId: 'm1',
        part: { type: 'tool_call', callId: 'c1', tool: 'read', input: { path: 'a.ts' }, state: 'completed' },
      },
    });
    mock.emit({
      type: 'message.part.delta',
      at: AT,
      data: { messageId: 'm1', index: 0, kind: 'text', text: '\u001b[34mAll good.\u001b[0m' },
    });
    mock.emit({ type: 'turn.completed', at: AT, data: { turnId: 't1', state: 'done' } });

    const output = chunks.join('');
    expect(output).toBe('[tool] read started\n[tool] read completed\nAll good.\n[done]\n');
    assertAccessible(output);

    stop();
    expect(mock.unsubscribe).toHaveBeenCalledTimes(1);

    mock.emit({
      type: 'error',
      at: AT,
      data: { code: 'LATE', message: 'should be ignored', hint: '' },
    });
    expect(chunks.join('')).toBe(output);
  });

  it('prompts via readLine and forwards permission answers', async () => {
    const mock = createMockClient();
    const chunks: string[] = [];
    const readLine = vi.fn().mockResolvedValue('y');
    const stop = runPlainLineMode(mock.client, { write: (text) => chunks.push(text), readLine });

    mock.emit({
      type: 'permission.asked',
      at: AT,
      data: {
        requestId: 'req-1',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'rm -rf dist' },
        subject: { tool: 'bash', value: 'rm -rf dist' },
      },
    });

    await vi.waitFor(() => {
      expect(mock.answerPermission).toHaveBeenCalledWith('req-1', { answer: 'once' });
    });
    expect(readLine).toHaveBeenCalledWith('Allow? [y/n/a] ');
    expect(chunks.join('')).toBe('[permission required] bash: rm -rf dist\n');
    stop();
  });
});
