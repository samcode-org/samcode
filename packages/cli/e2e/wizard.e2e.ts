/**
 * S6.7 first-run wizard, PTY end-to-end (Task 4.10). AC1: the steps in order, free options first,
 * the telemetry event list, folder trust, and the user config written. AC2: skippable, not shown
 * again, re-run with `/setup`. Temp config/data/home; no network, no keys.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type PtySession, sleep, startSamcode } from './pty.js';

const running: PtySession[] = [];
afterEach(() => {
  for (const s of running.splice(0)) s.kill();
});

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'samcode-wizard-'));
  const project = join(root, 'project');
  mkdirSync(project);
  mkdirSync(join(root, 'home'));
  const env = {
    SAMCODE_CONFIG_DIR: join(root, 'config'),
    SAMCODE_DATA_DIR: join(root, 'data'),
    HOME: join(root, 'home'),
  };
  const start = () => {
    const s = startSamcode({ cwd: project, env });
    running.push(s);
    return s;
  };
  const userConfig = () => readFileSync(join(env.SAMCODE_CONFIG_DIR, 'config.jsonc'), 'utf8');
  const marker = () => JSON.parse(readFileSync(join(env.SAMCODE_DATA_DIR, 'state', 'setup.json'), 'utf8'));
  const trustFile = () => {
    const projects = join(env.SAMCODE_DATA_DIR, 'projects');
    const dir = readdirSync(projects)[0] ?? '';
    return JSON.parse(readFileSync(join(projects, dir, 'trust.json'), 'utf8'));
  };
  return { project, env, start, userConfig, marker, trustFile };
}

describe('S6.7 first-run wizard (PTY)', () => {
  it('AC1: theme → provider (free first) → login → model → small model → telemetry → trust; writes user config', async () => {
    const box = sandbox();
    const s = box.start();
    await s.waitFor('Welcome to samcode: quick setup');
    await s.waitFor('step 1 of 7');
    await s.waitFor('✓ current');
    s.type('\r');
    await s.waitFor('Which provider do you want to use?');
    const providers = s.screen();
    expect(providers).toContain('Free to start');
    // Free options come first: OpenRouter (free models) and Ollama (local).
    expect(providers.indexOf('OpenRouter')).toBeLessThan(providers.indexOf('Anthropic'));
    expect(providers).toMatch(/Ollama.*runs locally/);
    s.type('ollama');
    await sleep(300);
    s.type('\r');
    // Ollama takes no key: the login step is passed over.
    await s.waitFor('Default model');
    s.type('\u001b');
    await s.waitFor('Small model');
    s.type('\u001b');
    await s.waitFor('Send anonymous usage events?');
    const telemetry = s.screen();
    expect(telemetry).toContain('No, keep telemetry off (default)');
    for (const event of ['app_started', 'session_completed', 'error { code, component }', 'feature_used { name }'])
      expect(telemetry).toContain(event);
    s.type('\r');
    await s.waitFor('Do you trust the files in');
    s.type('\r');
    await s.waitFor('Setup saved.');
    await s.waitFor('Ask anything');
    expect(box.userConfig()).toMatch(/"theme": "system"/);
    expect(box.userConfig()).toMatch(/"telemetry": false/);
    expect(box.trustFile()).toMatchObject({ trusted: true });
    expect(box.marker()).toMatchObject({ skipped: false, done: ['theme', 'provider', 'telemetry', 'trust'] });
  });

  it('AC2: ctrl+x skips; the next start has no wizard; /setup runs it again', async () => {
    const box = sandbox();
    const first = box.start();
    await first.waitFor('step 1 of 7');
    first.type('\u0018');
    await first.waitFor('Setup skipped. Run /setup any time.');
    // No key anywhere: the first run says so, in the conversation and the status bar.
    await first.waitFor('not logged in to any model provider');
    await first.waitFor('not logged in · /login');
    expect(box.marker()).toMatchObject({ skipped: true, done: [] });
    // Nothing was chosen, so nothing was written to the user config.
    expect(existsSync(join(box.env.SAMCODE_CONFIG_DIR, 'config.jsonc'))).toBe(false);
    first.kill();

    const second = box.start();
    // Trust was not decided, so only the trust prompt shows: no wizard steps.
    await second.waitFor('Do you trust the files in');
    expect(second.screen()).not.toContain('quick setup');
    second.type('\u001b');
    await second.waitFor('Ask anything');
    second.type('/setup');
    await sleep(300);
    second.type('\r');
    await second.waitFor('Welcome to samcode: quick setup');
  });
});
