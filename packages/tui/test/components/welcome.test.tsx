import { renderToString } from 'ink';
import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';
import { Welcome } from '../../src/components/Welcome.js';
import { LOGO_HEIGHT, logo } from '../../src/components/wordmark.js';
import { ThemeProvider, themeContextValue } from '../../src/theme/context.js';
import { createTheme, loadTheme, resolveTheme } from '../../src/theme/engine.js';
import { plain } from '../helpers.js';

const INFO = {
  version: '0.4.0',
  model: 'openrouter/deepseek/deepseek-v4-flash',
  modelName: 'DeepSeek V4 Flash',
  provider: 'OpenRouter',
  effort: 'high',
};

function draw(width: number, ui: { asciiOnly?: boolean; plain?: boolean } = {}, info: object = INFO) {
  const { theme } = loadTheme('samcode-dark', { depth: 'none', background: 'dark' });
  return plain(
    renderToString(
      <ThemeProvider value={themeContextValue(theme, ui)}>
        <Welcome info={info} project="samcode" branch="main" cwd="/work/samcode" agent="build" width={width} />
      </ThemeProvider>,
      { columns: width },
    ),
  );
}

describe('welcome box', () => {
  it('draws the 3-row { ■ } SamCode logo in a box with the session summary', () => {
    const out = draw(80);
    const lines = out.split('\n');
    expect(lines[0]).toMatch(/^╭─+╮$/);
    const rows = lines.filter((l) => /[█▀▄]/.test(l));
    expect(rows).toHaveLength(3);
    // The symbol: braces on rows 1 and 3, the braces' points and the centre block on row 2.
    expect(rows[0]).toMatch(/│\s+ ██ {4}██ {4}/);
    expect(rows[1]).toMatch(/│\s+██ {2}██ {2}██ {3}/);
    for (const s of [
      'v0.4.0',
      'the open-source coding agent',
      'DeepSeek V4 Flash',
      'openrouter/deepseek/deepseek-v4-flash',
      'OpenRouter',
      'high',
      'build',
      'samcode · main',
      '/ for commands',
    ])
      expect(out).toContain(s);
    expect(lines.filter((l) => l.trim()).at(-1)).toMatch(/^╰─+╯$/);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(80);
  });

  it('falls back to the one-line wordmark when narrow, and to # in ASCII mode', () => {
    const narrow = draw(40);
    expect(narrow).not.toMatch(/[█▀▄]/);
    expect(narrow).toContain('{■} samcode');
    const ascii = draw(80, { asciiOnly: true });
    expect(ascii).toContain('####');
    expect(ascii).not.toMatch(/[█▀▄]/);
  });

  it('shows defaults when no model or effort is set', () => {
    const out = draw(80, {}, { version: '0.4.0' });
    expect(out).toMatch(/Effort\s+default/);
    expect(out).toContain('no model');
  });

  it('logo rows have equal width and the symbol is mirror-symmetric', () => {
    const m = logo();
    expect(m.symbol).toHaveLength(LOGO_HEIGHT);
    expect(m.word).toHaveLength(LOGO_HEIGHT);
    expect(new Set(m.symbol.map((r) => r.length)).size).toBe(1);
    expect(new Set(m.word.map((r) => r.length)).size).toBe(1);
    for (const r of m.symbol) expect([...r].reverse().join('')).toBe(r);
    expect(m.symbol[0]).toBe(m.symbol[2]);
    expect(m.width).toBe((m.symbol[0] ?? '').length + m.gap + (m.word[0] ?? '').length);
  });

  it('paints the symbol in brand green and the wordmark in the text colour, never amber', () => {
    const theme = createTheme(resolveTheme('samcode-dark'), 'truecolor');
    const { lastFrame, unmount } = render(
      <ThemeProvider value={themeContextValue(theme, {})}>
        <Welcome info={INFO} project="samcode" cwd="/w" agent="build" width={80} />
      </ThemeProvider>,
    );
    const raw = lastFrame() ?? '';
    unmount();
    const logoRows = raw.split('\n').filter((l) => /[█▀▄]/.test(l));
    for (const l of logoRows) {
      expect(l).toContain('\u001b[38;2;31;175;107m'); // #1FAF6B
      expect(l).toContain('\u001b[38;2;230;232;238m'); // #E6E8EE
      expect(l).not.toContain('\u001b[38;2;232;192;125m'); // #E8C07D amber
    }
  });
});
