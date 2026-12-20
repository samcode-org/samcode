import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../../src/theme/color.js';
import { ThemeProvider, themeContextValue } from '../../src/theme/context.js';
import { contrastFailures } from '../../src/theme/contrast.js';
import { BUILTIN_THEMES, createTheme, resolveTheme, themeNames } from '../../src/theme/engine.js';
import { ThemePreview } from '../../src/theme/preview.js';
import { TOKEN_NAMES } from '../../src/theme/tokens.js';

const NAMES = [...BUILTIN_THEMES.keys()];

describe('S7.1 AC1 — built-in themes', () => {
  it('ships the 13 themes of [S03] §3', () => {
    expect(NAMES).toEqual([
      'samcode-dark',
      'samcode-light',
      'high-contrast-dark',
      'high-contrast-light',
      'tokyo-night',
      'catppuccin-mocha',
      'catppuccin-latte',
      'dracula',
      'gruvbox-dark',
      'nord',
      'one-dark',
      'solarized-light',
      'ansi',
    ]);
    expect(themeNames()[0]).toBe('system');
  });

  it.each(NAMES)('%s defines every token itself', (name) => {
    expect(Object.keys(BUILTIN_THEMES.get(name)?.tokens ?? {}).sort()).toEqual([...TOKEN_NAMES].sort());
  });

  it.each(NAMES)('%s: painted text/background pairs meet WCAG AA', (name) => {
    expect(contrastFailures(resolveTheme(name))).toEqual([]);
  });

  it('samcode-dark and samcode-light use the [S03] §2.1 values', () => {
    expect(resolveTheme('samcode-dark').tokens).toMatchObject({
      bg: '#16181D',
      primary: '#1FAF6B',
      accent: '#E8C07D',
      diffDelBg: '#3A1618',
      'agent.review': '#C084FC',
    });
    expect(resolveTheme('samcode-light').tokens).toMatchObject({
      bg: '#FBFAF7',
      bgPanel: '#F6F5F0',
      primary: '#13804D',
      success: '#116329',
      info: '#3A4BC2',
    });
    expect(resolveTheme('high-contrast-dark').tokens.borderFocus).toBe('#FFD400');
  });
});

const BACKGROUNDS = new Set(['bg', 'bgPanel', 'bgSelected', 'border', 'diffAddBg', 'diffDelBg', 'md.codeBg']);

describe('SamCode brand themes (brand guide: colour and contrast)', () => {
  it.each(['samcode-dark', 'samcode-light'])('%s: every text colour reaches 4.5:1 on bg and bgPanel', (name) => {
    const tokens = resolveTheme(name).tokens;
    const failures = Object.entries(tokens)
      .filter(([k]) => !BACKGROUNDS.has(k))
      .flatMap(([k, v]) =>
        (['bg', 'bgPanel'] as const)
          .map((b) => ({ fg: k, bg: b, ratio: Math.round(contrastRatio(v, tokens[b]) * 100) / 100 }))
          .filter((r) => r.ratio < 4.5),
      );
    expect(failures).toEqual([]);
  });

  it.each(['samcode-dark', 'samcode-light'])('%s: the brand green is not also the success green', (name) => {
    const tokens = resolveTheme(name).tokens;
    expect(tokens.success).not.toBe(tokens.primary);
    expect(tokens.diffAdd).not.toBe(tokens.primary);
  });
});

describe('S7.1 AC1 — theme snapshots (80×24 and 140×40)', () => {
  for (const name of NAMES) {
    for (const [w, h] of [
      [80, 24],
      [140, 40],
    ] as const) {
      it(`${name} at ${w}×${h}`, () => {
        const value = themeContextValue(createTheme(resolveTheme(name), 'truecolor'));
        const { lastFrame, unmount } = render(
          <ThemeProvider value={value}>
            <ThemePreview width={w} height={h} />
          </ThemeProvider>,
        );
        const frame = lastFrame() ?? '';
        unmount();
        expect(frame).toMatchSnapshot();
        if (name !== 'ansi') expect(frame).toContain('\u001b[38;2;'); // truecolor codes kept
      });
    }
  }
});
