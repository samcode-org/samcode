/** Glyphs with ASCII fallback ([S03] §5, `ui.asciiOnly`) and spinner frames (`ui.reducedMotion`). */

export interface Glyphs {
  /** The core of the `{ ■ }` mark: marks SamCode's replies. */
  brand: string;
  /** The one-line logo, for the header and narrow screens. */
  logo: string;
  user: string;
  toolRunning: string;
  toolDone: string;
  toolFailed: string;
  permission: string;
  todoPending: string;
  todoInProgress: string;
  todoDone: string;
  collapsed: string;
  expanded: string;
  separator: string;
}

export const UNICODE_GLYPHS: Glyphs = {
  brand: '■',
  logo: '{■}',
  user: '›',
  toolRunning: '⏺',
  toolDone: '✓',
  toolFailed: '✗',
  permission: '⚠',
  todoPending: '☐',
  todoInProgress: '◐',
  todoDone: '☑',
  collapsed: '▸',
  expanded: '▾',
  separator: '─',
};

export const ASCII_GLYPHS: Glyphs = {
  brand: '*',
  logo: '{#}',
  user: '>',
  toolRunning: 'o',
  toolDone: '+',
  toolFailed: 'x',
  permission: '!',
  todoPending: '[ ]',
  todoInProgress: '[~]',
  todoDone: '[x]',
  collapsed: '>',
  expanded: 'v',
  separator: '-',
};

export const SPINNER_UNICODE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;
export const SPINNER_ASCII = ['|', '/', '-', '\\'] as const;
/** Reduced motion: one static frame. */
export const SPINNER_STATIC = ['…'] as const;

export function glyphsFor(o: { asciiOnly?: boolean }): Glyphs {
  return o.asciiOnly ? ASCII_GLYPHS : UNICODE_GLYPHS;
}

/** Spinner frames: static under reduced motion or `--plain`, ASCII when `asciiOnly`. */
export function spinnerFrames(o: { asciiOnly?: boolean; reducedMotion?: boolean; plain?: boolean }): readonly string[] {
  if (o.reducedMotion || o.plain) return o.asciiOnly ? ['...'] : SPINNER_STATIC;
  return o.asciiOnly ? SPINNER_ASCII : SPINNER_UNICODE;
}
