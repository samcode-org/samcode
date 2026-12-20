import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYBINDS,
  formatKeybindTable,
  type KeybindAction,
  matchesKeybind,
  parseKeybind,
  resolveKeybinds,
} from '../src/keybinds/index.js';

const EXPECTED_ACTIONS: KeybindAction[] = [
  'submit',
  'newline',
  'interrupt',
  'quit',
  'model_picker',
  'agent_cycle',
  'agent_cycle_reverse',
  'todo_toggle',
  'expand_tool',
  'history_search',
  'external_editor',
  'clear_input',
  'rewind',
  'help',
  'settings',
];

describe('DEFAULT_KEYBINDS', () => {
  it('defines every canonical action with a valid, unique binding', () => {
    expect(Object.keys(DEFAULT_KEYBINDS).sort()).toEqual([...EXPECTED_ACTIONS].sort());
    for (const action of EXPECTED_ACTIONS) {
      expect(parseKeybind(DEFAULT_KEYBINDS[action])).toBeDefined();
    }
    const { warnings } = resolveKeybinds();
    expect(warnings).toEqual([]);
  });
});

describe('parseKeybind', () => {
  it('parses modifier chords and named keys', () => {
    expect(parseKeybind('ctrl+o')).toEqual({ key: 'o', ctrl: true, shift: false, meta: false, super: false });
    expect(parseKeybind('shift+tab')).toEqual({ key: 'tab', ctrl: false, shift: true, meta: false, super: false });
    expect(parseKeybind('alt+enter')).toEqual({ key: 'enter', ctrl: false, shift: false, meta: true, super: false });
    expect(parseKeybind('escape')).toEqual({ key: 'escape', ctrl: false, shift: false, meta: false, super: false });
    expect(parseKeybind('esc')).toEqual({ key: 'escape', ctrl: false, shift: false, meta: false, super: false });
    expect(parseKeybind('return')).toEqual({ key: 'enter', ctrl: false, shift: false, meta: false, super: false });
    expect(parseKeybind('?')).toEqual({ key: '?', ctrl: false, shift: false, meta: false, super: false });
    expect(parseKeybind('Ctrl+Shift+P')).toEqual({ key: 'p', ctrl: true, shift: true, meta: false, super: false });
    expect(parseKeybind('meta+k')).toEqual({ key: 'k', ctrl: false, shift: false, meta: true, super: false });
    expect(parseKeybind('ctrl++')).toEqual({ key: '+', ctrl: true, shift: false, meta: false, super: false });
  });

  it('returns undefined for empty or invalid specs', () => {
    expect(parseKeybind('')).toBeUndefined();
    expect(parseKeybind('   ')).toBeUndefined();
    expect(parseKeybind('ctrl+')).toBeUndefined();
    expect(parseKeybind('bogus+x')).toBeUndefined();
    expect(parseKeybind('ctrl+foobar')).toBeUndefined();
    expect(parseKeybind('ctrl++x')).toBeUndefined();
  });
});

describe('matchesKeybind', () => {
  it('matches ctrl, shift, alt/meta, escape, and character specs against Ink keys', () => {
    expect(matchesKeybind('ctrl+o', 'o', { ctrl: true })).toBe(true);
    expect(matchesKeybind('ctrl+o', 'o', {})).toBe(false);
    expect(matchesKeybind('ctrl+o', 'e', { ctrl: true })).toBe(false);

    expect(matchesKeybind('ctrl+e', 'E', { ctrl: true })).toBe(true);
    expect(matchesKeybind('ctrl+e', 'e', { ctrl: true, meta: true })).toBe(false);

    expect(matchesKeybind('shift+tab', '', { tab: true, shift: true })).toBe(true);
    expect(matchesKeybind('shift+tab', '', { tab: true, shift: false })).toBe(false);
    expect(matchesKeybind('tab', '', { tab: true })).toBe(true);
    expect(matchesKeybind('tab', '', { tab: true, shift: true })).toBe(false);

    expect(matchesKeybind('alt+enter', '', { return: true, meta: true })).toBe(true);
    expect(matchesKeybind('alt+enter', '', { return: true })).toBe(false);
    expect(matchesKeybind('enter', '', { return: true })).toBe(true);

    expect(matchesKeybind('escape', '', { escape: true })).toBe(true);
    expect(matchesKeybind('escape', '', { escape: false })).toBe(false);

    expect(matchesKeybind('?', '?', {})).toBe(true);
    expect(matchesKeybind('?', '?', { shift: true })).toBe(true);
    expect(matchesKeybind('?', '?', { ctrl: true })).toBe(false);
    expect(matchesKeybind('?', '/', {})).toBe(false);
  });

  it('returns false for invalid specs', () => {
    expect(matchesKeybind('invalid+key', 'k', { ctrl: true })).toBe(false);
  });

  it('accepts a pre-parsed keybind object', () => {
    const parsed = parseKeybind('ctrl+r');
    expect(parsed).toBeDefined();
    expect(matchesKeybind(parsed!, 'r', { ctrl: true })).toBe(true);
    expect(matchesKeybind(parsed!, 'r', {})).toBe(false);
  });
});

describe('resolveKeybinds', () => {
  it('merges valid overrides over defaults with no warnings', () => {
    const { keybinds, warnings } = resolveKeybinds({
      model_picker: 'ctrl+k',
      settings: 'alt+s',
    });
    expect(warnings).toEqual([]);
    expect(keybinds.model_picker).toBe('ctrl+k');
    expect(keybinds.settings).toBe('alt+s');
    expect(keybinds.quit).toBe(DEFAULT_KEYBINDS.quit);
  });

  it('ignores empty, invalid, and unknown overrides with warnings', () => {
    const { keybinds, warnings } = resolveKeybinds({
      model_picker: '',
      todo_toggle: 'bogus+t',
      nonexistent_action: 'ctrl+x',
    });
    expect(keybinds.model_picker).toBe(DEFAULT_KEYBINDS.model_picker);
    expect(keybinds.todo_toggle).toBe(DEFAULT_KEYBINDS.todo_toggle);
    expect(warnings).toHaveLength(3);
    expect(warnings.some((w) => w.includes('nonexistent_action'))).toBe(true);
    expect(warnings.some((w) => w.includes('model_picker'))).toBe(true);
    expect(warnings.some((w) => w.includes('todo_toggle'))).toBe(true);
  });

  it('warns when two actions share the same canonical binding', () => {
    const { warnings } = resolveKeybinds({
      model_picker: 'ctrl+e',
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('conflict');
    expect(warnings[0]).toContain('model_picker');
    expect(warnings[0]).toContain('expand_tool');
  });
});

describe('formatKeybindTable', () => {
  it('returns action/key rows in canonical order', () => {
    const rows = formatKeybindTable(DEFAULT_KEYBINDS);
    expect(rows).toHaveLength(EXPECTED_ACTIONS.length);
    expect(rows[0]).toEqual({ action: 'submit', key: DEFAULT_KEYBINDS.submit });
    expect(rows.find((r) => r.action === 'help')).toEqual({ action: 'help', key: '?' });
  });
});
