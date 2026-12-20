/**
 * [S04] S7.4 settings screen. AC1 groups and fields with inline validation; AC2 the target scope
 * selector decides the file written; AC3 relaxing permissions asks first, managed keys are locked.
 * Plus the trusted-folders list with revoke.
 */
import type { ConfigScope } from '@samcode-code/core';
import { render } from 'ink';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Settings, type SettingsHost } from '../../src/screens/Settings.js';
import { display, parseInput, relaxes } from '../../src/screens/settings-fields.js';
import { FakeClient, FakeStdin, FakeStdout, plain, Themed, tick } from '../helpers.js';

const instances: { unmount: () => void }[] = [];
afterEach(() => {
  for (const i of instances.splice(0)) i.unmount();
});

class SettingsClient extends FakeClient {
  config: Record<string, unknown> = { permission: { mode: 'default' }, ui: { showCost: true }, theme: 'samcode-dark' };
  fail?: string;
  override async getConfig() {
    return this.config;
  }
  async listProviders() {
    return [{ id: 'anthropic', name: 'Anthropic', configured: true }];
  }
  async updateConfig(scope: ConfigScope, patch: object) {
    this.calls.push({ method: 'updateConfig', args: [scope, patch] });
    if (this.fail) throw new Error(this.fail);
  }
}

function host(over: Partial<SettingsHost> = {}): SettingsHost {
  return {
    scopes: [
      { scope: 'user', file: '/home/u/.config/samcode/config.jsonc' },
      { scope: 'project', file: '/p/samcode.jsonc' },
      { scope: 'local', file: '/p/.samcode/config.local.jsonc' },
    ],
    read: (scope) => (scope === 'user' ? { theme: 'samcode-dark' } : {}),
    locked: () => [],
    trustedFolders: () => [],
    revokeTrust: vi.fn(),
    ...over,
  };
}

function mount(client: SettingsClient, h: SettingsHost) {
  const stdout = new FakeStdout();
  stdout.rows = 40;
  const stdin = new FakeStdin();
  const onClose = vi.fn();
  const instance = render(
    <Themed>
      <Settings client={client.asCore()} host={h} width={79} onClose={onClose} />
    </Themed>,
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: stdin as unknown as NodeJS.ReadStream,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );
  instances.push(instance);
  const frame = () => plain(stdout.writes.findLast((w) => plain(w).trim().length > 0) ?? '');
  const keys = async (...ks: string[]) => {
    for (const k of ks) {
      stdin.write(k);
      await tick(40);
    }
  };
  return { frame, keys, onClose };
}

const DOWN = '\u001b[B';
const RIGHT = '\u001b[C';
const updates = (c: FakeClient) => c.called('updateConfig');

describe('S7.4 AC1: groups, fields, inline validation', () => {
  it('lists the [S10] §5 groups and the fields of the selected one', async () => {
    const client = new SettingsClient();
    const { frame, keys } = mount(client, host());
    await tick(60);
    for (const g of [
      'General',
      'Appearance',
      'Permissions',
      'Providers',
      'Context',
      'Keybindings',
      'MCP',
      'Privacy',
      'Advanced',
    ])
      expect(frame()).toContain(g);
    expect(frame()).toContain('Default agent');
    await keys(DOWN);
    expect(frame()).toMatch(/Theme\s+samcode-dark ▾/);
    expect(frame()).toMatch(/Show cost\s+on \(from another file\)/);
  });

  it('a toggle saves at once; a rejected value is shown inline and nothing else changes', async () => {
    const client = new SettingsClient();
    const { frame, keys } = mount(client, host());
    await tick(60);
    // Appearance → Show cost (9th field) → toggle off.
    await keys(DOWN, RIGHT, ...Array(8).fill(DOWN), '\r');
    expect(updates(client).at(-1)).toEqual(['user', { 'ui.showCost': false }]);
    await tick(60);
    expect(frame()).toContain('Saved Show cost to /home/u/.config/samcode/config.jsonc.');
    client.fail = 'Not saved: maxSteps: Too small: expected number to be >0';
    await keys('\u001b[D', ...Array(7).fill(DOWN), RIGHT, '\r');
    await keys('\u0015', '0', '\r');
    expect(updates(client).at(-1)).toEqual(['user', { maxSteps: 0 }]);
    await tick(60);
    expect(frame()).toContain('Not saved: maxSteps');
  });
});

describe('S7.4 AC2: target scope selector', () => {
  it('tab cycles User → Project → Project local and saves go to that file', async () => {
    const client = new SettingsClient();
    const { frame, keys } = mount(client, host());
    // Wait for each frame instead of a fixed delay: renders are slower on a loaded machine.
    await vi.waitFor(() => expect(frame()).toContain('Save to: [User ▾] /home/u/.config/samcode/config.jsonc'));
    await keys('\t');
    await vi.waitFor(() => expect(frame()).toContain('[Project ▾] /p/samcode.jsonc'));
    await keys('\t');
    await vi.waitFor(() => expect(frame()).toContain('[Project local ▾] /p/.samcode/config.local.jsonc'));
    // General → Language: type a value.
    await keys(RIGHT, ...Array(5).fill(DOWN), '\r', 'fr', '\r');
    expect(updates(client).at(-1)).toEqual(['local', { language: 'fr' }]);
    // ⌫ removes it from that file again.
    await keys('\u007f');
    expect(updates(client).at(-1)).toEqual(['local', { language: undefined }]);
  });
});

describe('S7.4 AC3: relaxations confirmed, managed keys locked', () => {
  it('mode default → auto asks first; n cancels, y saves; a stricter choice saves directly', async () => {
    const client = new SettingsClient();
    const { frame, keys } = mount(client, host());
    await tick(60);
    // Permissions → Mode → select auto (4th option).
    await keys(DOWN, DOWN, RIGHT, '\r', DOWN, DOWN, DOWN, '\r');
    expect(frame()).toContain('This lets SamCode do more without asking: Mode default → auto.');
    expect(updates(client)).toEqual([]);
    await keys('n');
    expect(updates(client)).toEqual([]);
    await keys('\r', DOWN, DOWN, DOWN, '\r', 'y');
    expect(updates(client).at(-1)).toEqual(['user', { 'permission.mode': 'auto' }]);
    await keys('\r', DOWN, DOWN, '\r');
    expect(updates(client).at(-1)).toEqual(['user', { 'permission.mode': 'plan' }]);
  });

  it('managed keys show 🔒 and are not changed', async () => {
    const client = new SettingsClient();
    const { frame, keys } = mount(client, host({ locked: () => ['telemetry'] }));
    await tick(60);
    await keys(...Array(7).fill(DOWN), RIGHT);
    expect(frame()).toContain('🔒 Anonymous usage events');
    await keys('\r');
    expect(frame()).toContain('telemetry is set by your organisation');
    expect(updates(client)).toEqual([]);
  });

  it('relaxes(): mode ladder and rule actions', () => {
    expect(relaxes('permission.mode', 'plan', 'default')).toBe(true);
    expect(relaxes('permission.mode', 'auto', 'acceptEdits')).toBe(false);
    expect(relaxes('permission.edit', 'ask', 'allow')).toBe(true);
    expect(relaxes('permission.edit', 'allow', 'deny')).toBe(false);
    expect(relaxes('permission.bash', { 'rm *': 'deny' }, {})).toBe(true);
    expect(relaxes('permission.bash', 'ask', { 'npm test': 'allow' })).toBe(true);
    expect(relaxes('permission.bash', 'ask', { 'git push *': 'deny' })).toBe(false);
    expect(relaxes('ui.showCost', false, true)).toBe(false);
  });

  it('rules and lists edit as comma-separated text', () => {
    const rules = parseInput({ type: 'rules' }, 'npm test = allow, git push * = ask');
    expect(rules).toEqual({ 'npm test': 'allow', 'git push *': 'ask' });
    expect(display({ type: 'rules' }, rules)).toBe('npm test = allow, git push * = ask');
    expect(parseInput({ type: 'rules' }, '* = deny')).toBe('deny');
    expect(parseInput({ type: 'list' }, 'main, release/*')).toEqual(['main', 'release/*']);
    expect(parseInput({ type: 'number' }, '0.8')).toBe(0.8);
    expect(parseInput({ type: 'text' }, '  ')).toBeUndefined();
  });
});

describe('trusted folders', () => {
  it('Permissions lists decided folders; ⏎ forgets one', async () => {
    const revokeTrust = vi.fn();
    const client = new SettingsClient();
    const { frame, keys } = mount(
      client,
      host({
        trustedFolders: () => [
          { path: '/work/app', trusted: true, decidedAt: '2026-12-14' },
          { path: '/work/app/vendor', trusted: false, decidedAt: '2026-12-14' },
        ],
        revokeTrust,
      }),
    );
    await tick(60);
    await keys(DOWN, DOWN, RIGHT, ...Array(6).fill(DOWN));
    expect(frame()).toMatch(/trusted\s+\/work\/app/);
    expect(frame()).toMatch(/untrusted \/work\/app\/vendor/);
    await keys('\r');
    expect(revokeTrust).toHaveBeenCalledWith('/work/app');
    await vi.waitFor(() => expect(frame()).toContain('Forgot the trust decision for /work/app.'));
  });
});
