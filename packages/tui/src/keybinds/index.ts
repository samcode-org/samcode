/**
 * Keybinding defaults, parsing, matching, override resolution, and display table
 * ([S04] S7.5, [S03] §7, [S10] §2 `keybinds`).
 */
import type { Key } from 'ink';

/** Canonical keybinding actions recognised by the TUI. */
export type KeybindAction =
  | 'submit'
  | 'newline'
  | 'interrupt'
  | 'quit'
  | 'model_picker'
  | 'agent_cycle'
  | 'agent_cycle_reverse'
  | 'todo_toggle'
  | 'expand_tool'
  | 'history_search'
  | 'external_editor'
  | 'clear_input'
  | 'rewind'
  | 'help'
  | 'settings';

/** Resolved map from canonical action name to keybinding specification string. */
export type KeybindMap = Record<KeybindAction, string>;

/** Parsed representation of a keybinding string. */
export interface ParsedKeybind {
  /** Lowercased canonical key name (single character or named key). */
  key: string;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  super: boolean;
}

/** Result of merging user keybind overrides over {@link DEFAULT_KEYBINDS}. */
export interface ResolvedKeybinds {
  keybinds: KeybindMap;
  warnings: string[];
}

/** Entry returned by {@link formatKeybindTable} for `/keys` display. */
export interface KeybindTableRow {
  action: KeybindAction;
  key: string;
}

/**
 * Default keybindings ([S03] §7).
 * Note: `ctrl+m` collides with Enter in many terminals, so `model_picker` defaults to `ctrl+o`.
 */
export const DEFAULT_KEYBINDS: Readonly<KeybindMap> = {
  submit: 'enter',
  newline: 'alt+enter',
  interrupt: 'escape',
  quit: 'ctrl+d',
  model_picker: 'ctrl+o',
  agent_cycle: 'tab',
  agent_cycle_reverse: 'shift+tab',
  todo_toggle: 'ctrl+t',
  expand_tool: 'ctrl+e',
  history_search: 'ctrl+r',
  external_editor: 'ctrl+g',
  clear_input: 'ctrl+u',
  rewind: 'ctrl+z',
  help: '?',
  settings: 'ctrl+,',
};

const ACTIONS = new Set<string>(Object.keys(DEFAULT_KEYBINDS));

/** Maps accepted key name aliases to a canonical named key. */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  enter: 'enter',
  return: 'enter',
  esc: 'escape',
  escape: 'escape',
  tab: 'tab',
  space: 'space',
  backspace: 'backspace',
  bs: 'backspace',
  delete: 'delete',
  del: 'delete',
  up: 'up',
  uparrow: 'up',
  down: 'down',
  downarrow: 'down',
  left: 'left',
  leftarrow: 'left',
  right: 'right',
  rightarrow: 'right',
  pageup: 'pageup',
  pgup: 'pageup',
  pagedown: 'pagedown',
  pgdn: 'pagedown',
  home: 'home',
  end: 'end',
};

const NAMED_KEYS = new Set<string>(Object.values(KEY_ALIASES));

/**
 * Parse a keybinding spec such as `ctrl+o`, `shift+tab`, `alt+enter`, `escape`, or `?`.
 * Returns `undefined` when the spec is empty or invalid.
 */
export function parseKeybind(spec: string): ParsedKeybind | undefined {
  const trimmed = spec.trim();
  if (!trimmed) return undefined;

  // Handle literal '+' key (e.g. '+' or 'ctrl++').
  let rawParts: string[];
  if (trimmed === '+') {
    rawParts = ['+'];
  } else if (trimmed.endsWith('++')) {
    rawParts = [...trimmed.slice(0, -2).split('+'), '+'];
  } else {
    rawParts = trimmed.split('+');
  }

  if (rawParts.some((part) => part.trim() === '')) return undefined;

  const parsed: ParsedKeybind = {
    key: '',
    ctrl: false,
    shift: false,
    meta: false,
    super: false,
  };

  for (let i = 0; i < rawParts.length - 1; i++) {
    const mod = rawParts[i]!.trim().toLowerCase();
    if (mod === 'ctrl' || mod === 'control') parsed.ctrl = true;
    else if (mod === 'shift') parsed.shift = true;
    else if (mod === 'alt' || mod === 'meta' || mod === 'opt' || mod === 'option') parsed.meta = true;
    else if (mod === 'super' || mod === 'cmd' || mod === 'command') parsed.super = true;
    else return undefined;
  }

  const rawKey = rawParts[rawParts.length - 1]!.trim();
  const lowerKey = rawKey.toLowerCase();

  if (lowerKey in KEY_ALIASES) {
    parsed.key = KEY_ALIASES[lowerKey]!;
  } else if (rawKey.length === 1) {
    parsed.key = lowerKey;
  } else {
    return undefined;
  }

  return parsed;
}

/** Normalise a parsed keybind into a canonical string for conflict comparison. */
function canonicalKeybind(parsed: ParsedKeybind): string {
  const mods: string[] = [];
  if (parsed.ctrl) mods.push('ctrl');
  if (parsed.meta) mods.push('alt');
  if (parsed.shift) mods.push('shift');
  if (parsed.super) mods.push('super');
  mods.push(parsed.key);
  return mods.join('+');
}

/**
 * Merge user config `keybinds` overrides over {@link DEFAULT_KEYBINDS}.
 * Unknown actions, empty values, and invalid specs are ignored with warnings.
 * Duplicate bindings across actions emit conflict warnings.
 */
export function resolveKeybinds(overrides?: Readonly<Record<string, string>>): ResolvedKeybinds {
  const keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };
  const warnings: string[] = [];

  if (overrides) {
    for (const [action, rawSpec] of Object.entries(overrides)) {
      if (!ACTIONS.has(action)) {
        warnings.push(`Unknown keybind action "${action}" ignored.`);
        continue;
      }
      if (typeof rawSpec !== 'string' || !rawSpec.trim()) {
        warnings.push(`Empty keybind for "${action}" ignored; using default "${keybinds[action as KeybindAction]}".`);
        continue;
      }
      if (!parseKeybind(rawSpec)) {
        warnings.push(
          `Invalid keybind "${rawSpec}" for "${action}" ignored; using default "${keybinds[action as KeybindAction]}".`,
        );
        continue;
      }
      keybinds[action as KeybindAction] = rawSpec.trim();
    }
  }

  // Detect conflicts between actions bound to the same canonical key chord.
  const seen = new Map<string, KeybindAction>();
  for (const action of Object.keys(keybinds) as KeybindAction[]) {
    const parsed = parseKeybind(keybinds[action]);
    if (!parsed) continue;
    const canon = canonicalKeybind(parsed);
    const existing = seen.get(canon);
    if (existing) {
      warnings.push(`Keybind conflict: "${existing}" and "${action}" are both bound to "${canon}".`);
    } else {
      seen.set(canon, action);
    }
  }

  return { keybinds, warnings };
}

/** Ink `Key` fields inspected by {@link matchesKeybind}. */
export type KeyInput = Partial<
  Pick<
    Key,
    | 'upArrow'
    | 'downArrow'
    | 'leftArrow'
    | 'rightArrow'
    | 'pageUp'
    | 'pageDown'
    | 'home'
    | 'end'
    | 'return'
    | 'escape'
    | 'ctrl'
    | 'shift'
    | 'tab'
    | 'backspace'
    | 'delete'
    | 'meta'
    | 'super'
  >
>;

function matchesNamedKey(name: string, input: string, key: KeyInput): boolean {
  switch (name) {
    case 'enter':
      return Boolean(key.return);
    case 'escape':
      return Boolean(key.escape);
    case 'tab':
      return Boolean(key.tab);
    case 'backspace':
      return Boolean(key.backspace);
    case 'delete':
      return Boolean(key.delete);
    case 'up':
      return Boolean(key.upArrow);
    case 'down':
      return Boolean(key.downArrow);
    case 'left':
      return Boolean(key.leftArrow);
    case 'right':
      return Boolean(key.rightArrow);
    case 'pageup':
      return Boolean(key.pageUp);
    case 'pagedown':
      return Boolean(key.pageDown);
    case 'home':
      return Boolean(key.home);
    case 'end':
      return Boolean(key.end);
    case 'space':
      return input === ' ';
    default:
      return false;
  }
}

/**
 * Test whether an Ink `(input, key)` event matches a keybinding spec string or parsed keybind.
 */
export function matchesKeybind(spec: string | ParsedKeybind, input: string, key: KeyInput): boolean {
  const parsed = typeof spec === 'string' ? parseKeybind(spec) : spec;
  if (!parsed) return false;

  if (Boolean(key.ctrl) !== parsed.ctrl) return false;
  if (Boolean(key.meta) !== parsed.meta) return false;
  if (Boolean(key.super) !== parsed.super) return false;

  const isNamed = NAMED_KEYS.has(parsed.key);
  if (isNamed) {
    if (Boolean(key.shift) !== parsed.shift) return false;
    return matchesNamedKey(parsed.key, input, key);
  }

  // Single printable character: allow terminals that do or do not set key.shift for shifted symbols like '?'.
  const isLetter = parsed.key >= 'a' && parsed.key <= 'z';
  if (isLetter || parsed.ctrl || parsed.meta || parsed.super || parsed.shift) {
    if (Boolean(key.shift) !== parsed.shift) return false;
  }

  return input.length === 1 && input.toLowerCase() === parsed.key;
}

/** Format a resolved {@link KeybindMap} as table rows for `/keys` display. */
export function formatKeybindTable(map: KeybindMap): KeybindTableRow[] {
  return (Object.keys(DEFAULT_KEYBINDS) as KeybindAction[]).map((action) => ({
    action,
    key: map[action],
  }));
}
