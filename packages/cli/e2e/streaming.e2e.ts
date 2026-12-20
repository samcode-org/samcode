/**
 * A reply taller than the terminal must appear once in the scrollback. Ink redraws the live region
 * by erasing it; lines that already scrolled off the top cannot be erased, so a live region taller
 * than the window leaves a copy behind on every redraw. Finished paragraphs therefore move out of
 * the live region while the reply streams ([S03] §6, [S04] S6.1 AC2). Inline view only
 * (`ui.fullscreen: false`): fullscreen has no scrollback to duplicate into.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type PtySession, sleep, startSamcode } from './pty.js';

const running: PtySession[] = [];
afterEach(() => {
  for (const s of running.splice(0)) s.kill();
});

const PARAGRAPHS = Array.from(
  { length: 12 },
  (_, i) => `Paragraph ${i + 1}: SamCode checks the code, explains what it found, and suggests a fix for it.`,
);

describe('long streamed replies (PTY)', () => {
  it('a reply taller than the window is printed once', async () => {
    const root = mkdtempSync(join(tmpdir(), 'samcode-stream-'));
    const project = join(root, 'project');
    const config = join(root, 'config');
    for (const d of [project, config, join(root, 'home')]) mkdirSync(d);
    writeFileSync(join(config, 'config.jsonc'), JSON.stringify({ theme: 'samcode-dark', ui: { fullscreen: false } }));
    const script = join(root, 'script.json');
    writeFileSync(
      script,
      JSON.stringify([
        [{ reasoning: 'The user said hello; I should introduce myself.' }, PARAGRAPHS.join('\n\n')],
        'Hi',
      ]),
    );
    const s = startSamcode({
      cwd: project,
      cols: 62,
      rows: 20,
      env: {
        SAMCODE_CONFIG_DIR: config,
        SAMCODE_DATA_DIR: join(root, 'data'),
        HOME: join(root, 'home'),
        SAMCODE_TEST_MODEL: `mock:${script}`,
        SAMCODE_TEST_STREAM_MS: '4',
      },
      args: ['-m', 'mock/m'],
    });
    running.push(s);
    await s.waitFor('Do you trust the files in');
    s.type('\r');
    await s.waitFor('Ask anything');
    s.type('hello');
    await sleep(250);
    s.type('\r');
    await s.waitFor('Paragraph 12:', 30_000);
    await sleep(800);
    const all = s.screen(); // scrollback included
    for (const n of [1, 6, 12]) {
      const copies = all.split(`Paragraph ${n}:`).length - 1;
      expect(copies, `Paragraph ${n} printed ${copies} times`).toBe(1);
    }
  }, 60_000);

  it('narrowing the window leaves one input box, not a copy', async () => {
    const root = mkdtempSync(join(tmpdir(), 'samcode-resize-'));
    const project = join(root, 'project');
    const config = join(root, 'config');
    for (const d of [project, config, join(root, 'home')]) mkdirSync(d);
    writeFileSync(join(config, 'config.jsonc'), JSON.stringify({ theme: 'samcode-dark', ui: { fullscreen: false } }));
    writeFileSync(join(root, 'script.json'), JSON.stringify(['ok', 'Title']));
    const s = startSamcode({
      cwd: project,
      cols: 110,
      rows: 30,
      env: {
        SAMCODE_CONFIG_DIR: config,
        SAMCODE_DATA_DIR: join(root, 'data'),
        HOME: join(root, 'home'),
        SAMCODE_TEST_MODEL: `mock:${join(root, 'script.json')}`,
      },
      args: ['-m', 'mock/m'],
    });
    running.push(s);
    await s.waitFor('Do you trust the files in');
    s.type('\r');
    await s.waitFor('Ask anything');
    s.type('first question');
    await sleep(250);
    s.type('\r');
    await s.waitFor('ok');
    s.type('typing something');
    await sleep(300);
    for (const cols of [90, 70, 55]) {
      s.resize(cols, 30);
      await sleep(400);
    }
    await sleep(500);
    // Only what is on the visible screen now (the last 30 rows).
    const visible = s.screen().split('\n').slice(-30).join('\n');
    const copies = visible.split('typing something').length - 1;
    expect(copies, `input shown ${copies} times:\n${visible}`).toBe(1);
    // The conversation is reprinted at the new width, once (scrollback included).
    expect(s.screen().split('first question').length - 1).toBe(1);
  }, 60_000);
});
