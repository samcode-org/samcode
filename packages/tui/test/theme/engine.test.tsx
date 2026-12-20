import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';
import { contrastRatio, nearestXterm256, XTERM_256 } from '../../src/theme/color.js';
import { ThemeProvider, themeContextValue } from '../../src/theme/context.js';
import { backgroundFromColorFgBg, detectBackground, detectColorDepth, parseOsc11 } from '../../src/theme/detect.js';
import { createTheme, loadTheme, parseThemeFile, resolveTheme, ThemeError } from '../../src/theme/engine.js';
import { ASCII_GLYPHS, glyphsFor, SPINNER_STATIC, spinnerFrames } from '../../src/theme/glyphs.js';
import { ThemePreview } from '../../src/theme/preview.js';
import type { ThemeFile } from '../../src/theme/tokens.js';

describe('S7.1 AC2 — system theme detection', () => {
  it('OSC 11 replies: dark and light backgrounds, 2- and 4-digit channels, BEL or ST', () => {
    expect(parseOsc11('\u001b]11;rgb:1616/1818/1d1d\u0007')).toBe('dark');
    expect(parseOsc11('\u001b]11;rgb:fb/fa/f7\u001b\\')).toBe('light');
    expect(parseOsc11('garbage')).toBeUndefined();
  });

  it('COLORFGBG fallback', () => {
    expect(backgroundFromColorFgBg('15;0')).toBe('dark');
    expect(backgroundFromColorFgBg('0;15')).toBe('light');
    expect(backgroundFromColorFgBg('0;default;7')).toBe('light');
    expect(backgroundFromColorFgBg('12;8')).toBe('dark');
    expect(backgroundFromColorFgBg('nope')).toBeUndefined();
  });

  it('order: OSC 11 → COLORFGBG → dark; no terminal means no query', async () => {
    expect(await detectBackground({ env: { COLORFGBG: '0;15' } })).toBe('light');
    expect(await detectBackground({ env: {} })).toBe('dark');
    const notTty = { stdin: { isTTY: false }, stdout: { isTTY: false } } as unknown as {
      stdin: NodeJS.ReadStream;
      stdout: NodeJS.WriteStream;
    };
    expect(await detectBackground({ env: { COLORFGBG: '0;15' }, streams: notTty })).toBe('light');
  });

  it('system picks samcode-light / samcode-dark', () => {
    expect(loadTheme('system', { depth: 'truecolor', background: 'light' }).theme.name).toBe('samcode-light');
    expect(loadTheme('system', { depth: 'truecolor', background: 'dark' }).theme.name).toBe('samcode-dark');
    expect(loadTheme(undefined, { depth: 'truecolor' }).theme.name).toBe('samcode-dark');
  });
});

describe('S7.1 AC3 — colour depth and degradation ([S03] §3.2)', () => {
  it('detects depth from NO_COLOR, --no-color, FORCE_COLOR, COLORTERM and TERM', () => {
    const none = { supports: false } as const;
    expect(detectColorDepth({ env: { NO_COLOR: '1', COLORTERM: 'truecolor' }, ...none })).toBe('none');
    expect(detectColorDepth({ env: { COLORTERM: 'truecolor' }, noColor: true, ...none })).toBe('none');
    expect(detectColorDepth({ env: { FORCE_COLOR: '0', COLORTERM: 'truecolor' }, ...none })).toBe('none');
    expect(detectColorDepth({ env: { FORCE_COLOR: '2' }, isTTY: false, ...none })).toBe('256');
    expect(detectColorDepth({ env: { COLORTERM: 'truecolor' }, isTTY: true, ...none })).toBe('truecolor');
    expect(detectColorDepth({ env: { TERM: 'xterm-256color' }, isTTY: true, ...none })).toBe('256');
    expect(detectColorDepth({ env: { TERM: 'xterm' }, isTTY: true, ...none })).toBe('16');
    expect(detectColorDepth({ env: { TERM: 'dumb' }, isTTY: true, ...none })).toBe('none');
    expect(detectColorDepth({ env: { TERM: 'xterm' }, isTTY: false, ...none })).toBe('none');
    expect(detectColorDepth({ env: { WT_SESSION: 'x' }, isTTY: true, ...none })).toBe('truecolor');
    expect(detectColorDepth({ env: {}, isTTY: true, supports: { has256: true } })).toBe('256');
  });

  it('truecolor keeps hex; 256 maps to the nearest xterm index; 16 uses the ansi theme; none paints nothing', () => {
    const dark = resolveTheme('samcode-dark');
    expect(createTheme(dark, 'truecolor').color('primary')).toBe('#1FAF6B');
    const t256 = createTheme(dark, '256');
    expect(t256.color('primary')).toMatch(/^ansi256\((\d+)\)$/);
    const idx = Number(/\d+/.exec(t256.color('primary') ?? '')?.[0]);
    expect(idx).toBeGreaterThanOrEqual(16);
    expect(createTheme(dark, '16').color('primary')).toBe('green');
    expect(createTheme(dark, '16').color('text')).toBeUndefined(); // terminal default
    const mono = createTheme(dark, 'none');
    expect(mono.mono).toBe(true);
    expect(mono.color('danger')).toBeUndefined();
  });

  it('nearestXterm256 finds exact cube and grey entries', () => {
    expect(nearestXterm256('#ff0000')).toBe(196);
    expect(nearestXterm256('#000000')).toBe(16);
    expect(nearestXterm256('#808080')).toBe(244);
    expect(XTERM_256).toHaveLength(256);
    expect(contrastRatio('#000000', '#FFFFFF')).toBe(21);
  });

  it('a monochrome render has no colour codes', () => {
    const value = themeContextValue(createTheme(resolveTheme('dracula'), 'none'));
    const { lastFrame } = render(
      <ThemeProvider value={value}>
        <ThemePreview width={80} />
      </ThemeProvider>,
    );
    expect(lastFrame()).not.toContain('\u001b[38;');
    expect(lastFrame()).not.toContain('\u001b[48;');
    expect(lastFrame()).toContain('samcode');
  });
});

describe('theme files: extends, defs, errors ([S03] §3.1)', () => {
  const kano: ThemeFile = parseThemeFile({
    name: 'kano-night',
    type: 'dark',
    extends: 'samcode-dark',
    defs: { sand: '#E8C07D', green: '#1FAF6B' },
    tokens: { primary: 'green', accent: 'sand', border: '#30343C' },
  });

  it('missing tokens inherit from extends; defs resolve', () => {
    const t = resolveTheme('kano-night', new Map([['kano-night', kano]]));
    expect(t.tokens).toMatchObject({ primary: '#1FAF6B', accent: '#E8C07D', border: '#30343C', bg: '#16181D' });
  });

  it('bad references, unknown parents and loops are ThemeErrors; loadTheme falls back to samcode-dark', () => {
    const bad = parseThemeFile({ name: 'bad', type: 'dark', tokens: { primary: 'nope' } });
    expect(() => resolveTheme('bad', new Map([['bad', bad]]))).toThrow(/tokens\.primary: "nope"/);
    const orphan = parseThemeFile({ name: 'orphan', type: 'dark', extends: 'missing' });
    expect(() => resolveTheme('orphan', new Map([['orphan', orphan]]))).toThrow(ThemeError);
    const a = parseThemeFile({ name: 'a', type: 'dark', extends: 'b' });
    const b = parseThemeFile({ name: 'b', type: 'dark', extends: 'a' });
    expect(() =>
      resolveTheme(
        'a',
        new Map([
          ['a', a],
          ['b', b],
        ]),
      ),
    ).toThrow(/loops/);
    const r = loadTheme('does-not-exist', { depth: 'truecolor' });
    expect(r.theme.name).toBe('samcode-dark');
    expect(r.error?.message).toMatch(/unknown theme "does-not-exist"/);
    expect(() => parseThemeFile({ name: 'Bad Name', type: 'dark' }, 'x.json')).toThrow(/^x\.json: name: /);
  });
});

describe('glyphs ([S03] §5)', () => {
  it('ASCII fallback and spinner frames honour asciiOnly, reducedMotion and plain', () => {
    expect(glyphsFor({ asciiOnly: true })).toBe(ASCII_GLYPHS);
    expect(glyphsFor({}).brand).toBe('■');
    expect(glyphsFor({}).logo).toBe('{■}');
    expect(glyphsFor({ asciiOnly: true }).logo).toBe('{#}');
    expect(spinnerFrames({})).toHaveLength(10);
    expect(spinnerFrames({ asciiOnly: true })).toEqual(['|', '/', '-', '\\']);
    expect(spinnerFrames({ reducedMotion: true })).toBe(SPINNER_STATIC);
    expect(spinnerFrames({ plain: true, asciiOnly: true })).toEqual(['...']);
  });
});
