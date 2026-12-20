import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { ToolCallPart } from '../../src/api/types.js';
import { ToolRegistry } from '../../src/tool/registry.js';
import { defineTool } from '../../src/tool/types.js';
import { malformedToolCall, step, text, toolCall } from '../mock-model.js';
import { harness } from './harness.js';

const toolParts = (h: ReturnType<typeof harness>) =>
  h.session.messages.flatMap((m) => m.parts).filter((p): p is ToolCallPart => p.type === 'tool_call');

describe('AgentRunner — S3.2 AC1', () => {
  it('text-only turn: one step, done, idle', async () => {
    const h = harness([text('Hello there.')]);
    const r = await h.run('hi');
    expect(r).toMatchObject({ state: 'done', steps: 1 });
    expect(h.session.turnState).toBe('idle');
    expect(h.session.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(h.session.messages[1]?.parts).toEqual([{ type: 'text', text: 'Hello there.' }]);
    expect(h.mock.calls[0]?.prompt.at(-1)).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'hi' }] });
  });

  it('single tool: read a file, result goes back to the model', async () => {
    const h = harness([toolCall('read', { path: 'a.txt' }), text('It says alpha.')]);
    const r = await h.run('what is in a.txt?');
    expect(r).toMatchObject({ state: 'done', steps: 2 });
    expect(toolParts(h)).toEqual([
      expect.objectContaining({ tool: 'read', state: 'completed', output: '     1\talpha' }),
    ]);
    const second = h.mock.calls[1]?.prompt ?? [];
    expect(second.at(-1)).toMatchObject({
      role: 'tool',
      content: [
        { type: 'tool-result', output: { type: 'text', value: '<tool_output>\n     1\talpha\n</tool_output>' } },
      ],
    });
  });

  it('multi-step: edit, then bash, then answer', async () => {
    const h = harness([
      toolCall('write', { path: 'c.txt', content: 'gamma' }),
      toolCall('bash', { command: 'cat c.txt' }),
      text('Done.'),
    ]);
    const r = await h.run('make c.txt');
    expect(r).toMatchObject({ state: 'done', steps: 3 });
    expect(h.project.read('c.txt')).toBe('gamma');
    expect(toolParts(h).map((p) => [p.tool, p.state, p.output])).toEqual([
      ['write', 'completed', 'Created c.txt (1 line).'],
      ['bash', 'completed', 'gamma'],
    ]);
  });

  it('parallel read-only tools in one step (max 8), others sequential', async () => {
    let running = 0;
    let peak = 0;
    const slowRead = defineTool({
      name: 'read',
      description: 'r',
      input: z.object({ path: z.string() }),
      category: 'read',
      readOnly: true,
      permissionKey: (i) => ({ tool: 'read', value: i.path }),
      async execute(i) {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 15));
        running--;
        return { output: i.path };
      },
    });
    const order: string[] = [];
    const write = defineTool({
      name: 'edit',
      description: 'w',
      input: z.object({ path: z.string() }),
      category: 'edit',
      readOnly: false,
      permissionKey: (i) => ({ tool: 'edit', value: i.path }),
      async execute(i) {
        order.push(`edit ${i.path} (reads running: ${running})`);
        return { output: 'ok' };
      },
    });
    const reads = Array.from({ length: 10 }, (_, i) => toolCall('read', { path: `f${i}` }));
    const h = harness([step(...reads, toolCall('edit', { path: 'x' })), text('ok')], {
      tools: new ToolRegistry([slowRead, write]),
    });
    await h.run('go');
    expect(peak).toBe(8);
    expect(order).toEqual(['edit x (reads running: 0)']);
    expect(toolParts(h).map((p) => p.output)).toEqual([...Array.from({ length: 10 }, (_, i) => `f${i}`), 'ok']);
  });
});

describe('AgentRunner — S3.2 AC2/AC3', () => {
  it('AC2: maxSteps stops the turn with a note, state done', async () => {
    const h = harness(
      Array.from({ length: 5 }, () => toolCall('read', { path: 'a.txt' })),
      { maxSteps: 3 },
    );
    const r = await h.run('loop');
    expect(r).toMatchObject({ state: 'done', steps: 3 });
    expect(h.mock.remaining).toBe(2);
    const note = h.session.messages.at(-1);
    expect(note).toMatchObject({
      role: 'system_note',
      parts: [{ type: 'text', text: 'Stopped after 3 steps (maxSteps). Send a message to continue.' }],
    });
    // system notes are never sent to the model
    const h2 = harness([toolCall('read', { path: 'a.txt' }), text('x')], { maxSteps: 1 });
    await h2.run('one');
    expect(h2.session.messages.at(-1)?.role).toBe('system_note');
  });

  it('AC3: invalid tool input → error result, loop continues', async () => {
    const h = harness([
      toolCall('read', { file: 'a.txt' }),
      malformedToolCall('read', '{"path": '),
      toolCall('nope', {}),
      text('Recovered.'),
    ]);
    const r = await h.run('go');
    expect(r).toMatchObject({ state: 'done', steps: 4 });
    const [bad, malformed, unknown] = toolParts(h);
    expect(bad).toMatchObject({
      state: 'failed',
      output: 'Invalid input: path: Invalid input: expected string, received undefined',
    });
    expect(malformed?.state).toBe('failed');
    expect(malformed?.output).toMatch(/^Invalid input: the arguments were not valid JSON/);
    expect(unknown).toMatchObject({
      state: 'failed',
      output:
        'Error: unknown tool "nope". Available tools: read, list, glob, grep, edit, multi_edit, write, apply_patch, bash, bash_output, bash_kill, todo_write, todo_read, ask_user.',
    });
    expect(h.mock.calls[1]?.prompt.at(-1)).toMatchObject({
      role: 'tool',
      content: [{ output: { type: 'error-text' } }],
    });
  });
});

describe('AgentRunner — S3.2 AC4: event order ([S05] §6)', () => {
  it('created → deltas → tool.requested → started → completed → message.completed → cost → turn.completed', async () => {
    const h = harness([step(text('Reading.'), toolCall('read', { path: 'a.txt' })), text('Done')]);
    await h.run('go');
    const compact = h.types().filter((t, i, a) => !(t === 'message.part.delta' && a[i - 1] === t));
    expect(compact).toEqual([
      'session.created',
      'message.created', // user
      'message.created', // assistant step 1
      'message.part.delta',
      'tool.requested',
      'tool.started',
      'tool.completed',
      'message.completed',
      'cost.updated',
      'message.created', // assistant step 2
      'message.part.delta',
      'message.completed',
      'cost.updated',
      'turn.completed',
    ]);
    const states = h.events
      .filter((e) => e.type === 'session.updated')
      .map((e) => (e.data as { session: { status: string } }).session.status);
    expect(states.at(-1)).toBe('idle');
    const done = h.events.find((e) => e.type === 'turn.completed');
    expect(done?.data).toMatchObject({ state: 'done', usage: { input: 200, output: 40 } });
  });

  it('permission deny and ask go through the engine; deny returns a tool result', async () => {
    const { StubPermissionEngine } = await import('../../src/permission/engine.js');
    const h = harness([toolCall('bash', { command: 'rm x' }), text('ok')], {
      permissions: new StubPermissionEngine('deny'),
    });
    await h.run('go');
    expect(toolParts(h)[0]).toMatchObject({
      state: 'denied',
      output: 'Denied: no user is available to approve this (--permission-default deny).',
    });

    const asked: string[] = [];
    const h2 = harness(
      [toolCall('bash', { command: 'echo hi' }), toolCall('bash', { command: 'echo no' }), text('ok')],
      {
        permissions: new StubPermissionEngine('ask'),
        askPermission: async (req) => {
          asked.push(String((req.input as { command: string }).command));
          return asked.length === 1 ? { answer: 'once' } : { answer: 'deny', feedback: 'Use pnpm instead.' };
        },
      },
    );
    await h2.run('go');
    expect(asked).toEqual(['echo hi', 'echo no']);
    expect(toolParts(h2).map((p) => [p.state, p.output])).toEqual([
      ['completed', 'hi'],
      ['denied', 'Denied by user: Use pnpm instead.'],
    ]);
    expect(h2.types()).toContain('permission.asked');
    expect(h2.types()).toContain('permission.answered');
  });
});
