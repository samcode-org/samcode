/**
 * The shell against a scripted client. AC1 ([S04] S6.1): finished messages are written to the
 * terminal once (`<Static>`), never re-rendered while later output streams; checked with Ink's real
 * (non-debug) renderer on a TTY-like stream.
 */
import { render } from 'ink';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/app.js';
import { ev, FakeClient, FakeStdin, FakeStdout, message, plain, Themed, tick, toolPart } from '../helpers.js';

const instances: { unmount: () => void }[] = [];
afterEach(() => {
  for (const i of instances.splice(0)) i.unmount();
});

function mount(client: FakeClient, extra: Partial<Parameters<typeof App>[0]> = {}) {
  const stdout = new FakeStdout();
  const stdin = new FakeStdin();
  const instance = render(
    <Themed>
      <App
        client={client.asCore()}
        cwd="/work/demo"
        project="demo"
        branch="main"
        model="mock/m"
        frameMs={0}
        {...extra}
      />
    </Themed>,
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: stdin as unknown as NodeJS.ReadStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );
  instances.push(instance);
  return { stdout, stdin };
}

const count = (hay: string, needle: string) => hay.split(needle).length - 1;

describe('App', () => {
  it('writes finished items once while the live region streams (AC1)', async () => {
    const client = new FakeClient();
    client.onPrompt = () =>
      client.emit(
        ev('message.created', { message: message('u1', 'user', 'list files') }),
        ev('message.created', { message: message('a1', 'assistant') }),
        ev('message.part.delta', { messageId: 'a1', index: 0, kind: 'text', text: 'FIRST-ANSWER done.' }),
        ev('tool.requested', { messageId: 'a1', part: toolPart('c1', 'list', { path: 'src' }) }),
      );
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('list files');
    await tick();
    stdin.write('\r');
    await tick(50);
    expect(client.called('prompt')).toEqual([['s1', { parts: [{ type: 'text', text: 'list files' }] }]]);
    // Stream 30 more frames of output from the running tool.
    for (let i = 0; i < 30; i++) {
      client.emit(ev('tool.output', { callId: 'c1', stream: 'stdout', text: `file${i}.ts\n` }));
      await tick(5);
    }
    client.emit(
      ev('tool.completed', { messageId: 'a1', part: toolPart('c1', 'list', { path: 'src' }, 'completed') }),
      ev('message.completed', { message: message('a1', 'assistant') }),
      ev('turn.completed', { turnId: 't1', state: 'done' }),
    );
    await tick(50);
    const out = plain(stdout.output);
    expect(count(out, 'FIRST-ANSWER done.')).toBe(1);
    // The welcome box is static too.
    expect(count(out, 'the open-source coding agent')).toBe(1);
    expect(count(out, 'demo · main')).toBe(1);
    // The typed text also shows inside the input box (│ › …); the conversation line has no border.
    expect(out.split('\n').filter((l) => l === '› list files')).toHaveLength(1);
    expect(out).toContain('✓ list src');
  });

  it('shows a reply with code through the highlight gate and finishes it', async () => {
    const client = new FakeClient();
    const reply = 'Here:\n\n```python\nGATE_CHECK = 41 + 1\n```';
    client.onPrompt = () =>
      client.emit(
        ev('message.created', { message: message('u1', 'user', 'code please') }),
        ev('message.created', { message: message('a1', 'assistant') }),
        ev('message.part.delta', { messageId: 'a1', index: 0, kind: 'text', text: reply }),
        ev('message.completed', { message: message('a1', 'assistant') }),
        ev('turn.completed', { turnId: 't1', state: 'done' }),
      );
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('code please');
    await tick();
    stdin.write('\r');
    // shiki + the python grammar load on first use; the gate waits for them (≤ 1.5 s).
    for (let i = 0; i < 40 && !/GATE_CHECK[\s\S]*╰/.test(plain(stdout.output.split('code please').at(-1) ?? '')); i++)
      await tick(50);
    await tick(100);
    const out = plain(stdout.output);
    // The last write with the code is the finished reply (the gate let it through to <Static>).
    const last = stdout.writes.filter((w) => w.includes('GATE_CHECK')).at(-1) ?? '';
    expect(plain(last)).toContain('GATE_CHECK = 41 + 1');
    expect(out).toContain('■ Here:');
  });

  it('answers a permission ask with a number key and shows the 5 options', async () => {
    const client = new FakeClient();
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('go');
    await tick();
    stdin.write('\r');
    await tick(30);
    client.emit(
      ev('message.created', { message: message('a1', 'assistant') }),
      ev('tool.requested', { messageId: 'a1', part: toolPart('c1', 'bash', { command: 'npm test' }) }),
      ev('permission.asked', {
        requestId: 'r1',
        callId: 'c1',
        tool: 'bash',
        input: { command: 'npm test' },
        preview: 'npm test',
        suggestedPattern: 'npm test*',
      }),
    );
    await tick(30);
    const frame = plain(stdout.output);
    for (const label of ['Allow bash?', 'Allow once', 'Deny', 'Rule: npm test*']) expect(frame).toContain(label);
    stdin.write('2');
    await tick(30);
    expect(client.called('answerPermission')).toEqual([['r1', { answer: 'session', pattern: 'npm test*' }]]);
  });

  it('/model opens the picker, filters, and sets + saves the chosen model', async () => {
    const client = new FakeClient();
    const saved: string[] = [];
    const { stdout, stdin } = mount(client, { saveModel: async (r) => void saved.push(r) });
    await tick();
    stdin.write('/model');
    await tick();
    stdin.write('\r');
    await tick(50);
    expect(plain(stdout.output)).toContain('free');
    stdin.write('gpt');
    await tick(30);
    stdin.write('\r');
    await tick(50);
    expect(saved).toEqual(['openai/gpt-5.2']);
    expect(plain(stdout.output)).toContain('Model set to openai/gpt-5.2');
  });

  it('/agent explains that agents arrive later when core has none yet', async () => {
    const client = new FakeClient();
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('/agent');
    await tick(30);
    stdin.write('\r');
    await tick(80);
    expect(plain(stdout.output)).toContain('Switching agents arrives');
  });

  it('Ctrl+O opens the model picker; /agent switches the agent shown in the status bar', async () => {
    const client = new FakeClient();
    (client as unknown as { listAgents: () => Promise<unknown[]> }).listAgents = async () => [
      { name: 'build', description: 'b', mode: 'primary' },
      { name: 'plan', description: 'p', mode: 'primary' },
    ];
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('\u000f');
    await tick(60);
    expect(plain(stdout.output)).toContain('Select a model');
    stdin.write('\u001b');
    await tick(60);
    stdin.write('/agent plan');
    await tick(30);
    stdin.write('\r');
    await tick(80);
    const out = plain(stdout.output);
    expect(out).toContain('Agent set to plan');
    expect(out.slice(out.lastIndexOf('╰'))).toContain(' plan · ');
  });

  it('does not submit pasted text that ends with a newline (K9)', async () => {
    const client = new FakeClient();
    const { stdin } = mount(client);
    await tick();
    stdin.write('\u001b[200~line one\nline two\n\u001b[201~');
    await tick(30);
    expect(client.called('prompt')).toEqual([]);
    stdin.write('\r');
    await tick(50);
    expect(client.called('prompt')[0]?.[1]).toEqual({ parts: [{ type: 'text', text: 'line one\nline two\n' }] });
  });

  it('shows the command menu on / and runs the highlighted command with ⏎', async () => {
    const client = new FakeClient();
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('/');
    await tick(30);
    const menu = plain(stdout.output);
    for (const line of [
      '/model [provider/model]',
      'Start a new conversation (/clear)',
      '/help',
      'Leave SamCode',
      'tab complete',
    ])
      expect(menu).toContain(line);
    stdin.write('he');
    await tick(30);
    stdin.write('\r');
    await tick(50);
    expect(plain(stdout.output)).toContain('Commands:');
  });

  it('moves with ↓, completes with Tab and closes with Esc without interrupting', async () => {
    const client = new FakeClient();
    const { stdout, stdin } = mount(client);
    await tick();
    stdin.write('/');
    await tick(80);
    stdin.write('\u001b[B'); // ↓ → /new
    await tick(80);
    expect(plain(stdout.output)).toContain('› /new');
    stdin.write('\t');
    await tick(80);
    expect(plain(stdout.output)).toContain('│ › /new');
    stdin.write('\u001b');
    await tick(60);
    const after = plain(stdout.output.slice(stdout.output.lastIndexOf('╭')));
    expect(after).not.toContain('tab complete');
    expect(client.called('interrupt')).toEqual([]);
  });

  it('shows open todos in the live region', async () => {
    const client = new FakeClient();
    const { stdout } = mount(client, { firstPrompt: 'plan' });
    await tick(30);
    client.emit(
      ev('todo.updated', {
        todos: [
          { id: '1', content: 'TODO-A write tests', status: 'in_progress' },
          { id: '2', content: 'TODO-B ship', status: 'pending' },
        ],
      }),
    );
    await tick(30);
    expect(plain(stdout.output)).toContain('TODO-A write tests');
    expect(plain(stdout.output)).toContain('☐ TODO-B ship');
  });

  it('runs the first prompt and shows startup notes', async () => {
    const client = new FakeClient();
    const { stdout } = mount(client, { firstPrompt: 'hello', startupNotes: [{ text: 'NOTE-1', tone: 'warning' }] });
    await tick(50);
    expect(client.called('prompt')).toHaveLength(1);
    expect(plain(stdout.output)).toContain('NOTE-1');
  });
});
