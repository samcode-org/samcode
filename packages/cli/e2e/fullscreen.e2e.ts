/**
 * Fullscreen, the default ([S11] §1): the alternate screen, the input box and status bar pinned at
 * the bottom while the conversation scrolls above them with the mouse wheel or PgUp/PgDn. Wheel
 * sequences must never reach the input box, and mouse reporting is switched off on exit.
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

const LINES = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the answer.`);
const WHEEL_UP = '\u001B[<64;10;5M';
const WHEEL_DOWN = '\u001B[<65;10;5M';
const ROWS = 20;

describe('fullscreen mode (PTY)', () => {
  it('pins the input at the bottom while the conversation scrolls', async () => {
    const root = mkdtempSync(join(tmpdir(), 'samcode-fullscreen-'));
    const project = join(root, 'project');
    const config = join(root, 'config');
    for (const d of [project, config, join(root, 'home')]) mkdirSync(d);
    writeFileSync(join(config, 'config.jsonc'), JSON.stringify({ theme: 'samcode-dark' })); // fullscreen is the default
    const script = join(root, 'script.json');
    writeFileSync(script, JSON.stringify([LINES.join('\n\n'), 'Title', 'Second reply.']));
    const s = startSamcode({
      cwd: project,
      cols: 80,
      rows: ROWS,
      env: {
        SAMCODE_CONFIG_DIR: config,
        SAMCODE_DATA_DIR: join(root, 'data'),
        HOME: join(root, 'home'),
        SAMCODE_TEST_MODEL: `mock:${script}`,
      },
      args: ['-m', 'mock/m'],
    });
    running.push(s);
    await s.waitFor('Do you trust the files in');
    s.type('\r');
    await s.waitFor('Ask anything');
    expect(s.raw()).toContain('\u001B[?1006h'); // wheel reporting on
    s.type('hello');
    await sleep(250);
    s.type('\r');
    await s.waitFor('Line 30 of the answer.', 20_000);
    await sleep(500);

    const rows = () => s.screen().split('\n');
    const inputRow = () => rows().findIndex((l) => l.includes('Ask anything'));
    // Following the output: the latest line shows, the first does not, the input is at the bottom.
    expect(s.screen()).not.toContain('Line 1 of the answer.');
    expect(inputRow()).toBeGreaterThan(ROWS - 6);

    // Scroll up with the wheel: older lines appear, the input stays where it was.
    const pinned = inputRow();
    for (let i = 0; i < 40 && !s.screen().includes('Line 1 of the answer.'); i++) {
      s.type(WHEEL_UP);
      await sleep(60);
    }
    expect(s.screen()).not.toContain('Line 30 of the answer.');
    expect(s.screen()).toContain('more lines ·');
    expect(inputRow()).toBe(pinned);
    // Wheel sequences were not typed into the input box.
    expect(s.screen()).not.toMatch(/\[<6[45]/);

    // Wheel back down to the bottom: following again.
    for (let i = 0; i < 40; i++) s.type(WHEEL_DOWN);
    await s.waitFor('Line 30 of the answer.');
    expect(s.screen()).not.toContain('more lines ·');

    // PgUp scrolls a page; Ctrl+End jumps back to the latest output.
    s.type('\u001B[5~');
    await s.waitFor('more lines ·');
    s.type('\u001B[1;5F');
    await s.waitFor('Line 30 of the answer.');
    expect(s.screen()).not.toContain('more lines ·');
    expect(inputRow()).toBe(pinned);

    // Scrolled up, sending a message jumps back to the latest output.
    for (let i = 0; i < 4; i++) s.type(WHEEL_UP);
    await s.waitFor('more lines ·');
    s.type('again');
    await sleep(250);
    s.type('\r');
    await s.waitFor('Second reply.');
    await sleep(300);
    expect(s.screen()).not.toContain('more lines ·');

    // Quit: mouse reporting goes off again.
    s.type('\u0003');
    await sleep(200);
    s.type('\u0003');
    await s.exited();
    expect(s.raw()).toContain('\u001B[?1000l');
  });
});
