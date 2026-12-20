import { renderToString } from 'ink';
import { describe, expect, it } from 'vitest';
import type { AuthProviderRow } from '../../src/auth/bridge.js';
import { StatusBar } from '../../src/components/StatusBar.js';
import { Welcome } from '../../src/components/Welcome.js';
import { authState, authWarning } from '../../src/state/auth-state.js';
import { ThemeProvider, themeContextValue } from '../../src/theme/context.js';
import { loadTheme } from '../../src/theme/engine.js';
import { plain } from '../helpers.js';

const row = (id: string, o: Partial<AuthProviderRow> = {}): AuthProviderRow => ({
  id,
  name: id[0]?.toUpperCase() + id.slice(1),
  configured: false,
  loginable: true,
  browser: false,
  ...o,
});
const keyed = (id: string) => row(id, { configured: true, source: 'keychain' });
const local = (id: string) => row(id, { configured: true, loginable: false, note: 'Runs locally; no login needed.' });

describe('login state', () => {
  it('none: no provider has a key and the model needs one (or there is no model)', () => {
    expect(authState([row('openrouter'), row('anthropic'), local('ollama')])).toEqual({ kind: 'none' });
    expect(authState([row('openrouter'), local('ollama')], 'openrouter/x')).toEqual({ kind: 'none' });
    expect(authWarning({ kind: 'none' })).toMatch(/not logged in to any model provider.*\/login/);
  });

  it('ok: a keyed provider, or a local model that needs no key', () => {
    expect(authState([keyed('openrouter'), row('anthropic')], 'openrouter/x')).toEqual({
      kind: 'ok',
      providers: ['Openrouter'],
    });
    expect(authState([row('openrouter'), local('ollama')], 'ollama/llama3')).toEqual({
      kind: 'ok',
      providers: ['Ollama'],
    });
    expect(authState([keyed('anthropic')])).toEqual({ kind: 'ok', providers: ['Anthropic'] });
    // A provider the list doesn't know (test model, plugin): no warning.
    expect(authState([row('openrouter')], 'mock/m').kind).toBe('ok');
    expect(authWarning({ kind: 'ok', providers: [] })).toBeUndefined();
  });

  it('model-provider: the current model has no key but another provider does', () => {
    const s = authState([keyed('openrouter'), row('anthropic')], 'anthropic/claude');
    expect(s).toEqual({ kind: 'model-provider', provider: 'Anthropic', providers: ['Openrouter'] });
    expect(authWarning(s)).toMatch(/^Anthropic has no API key/);
  });
});

function draw(node: React.ReactElement, width = 80) {
  const { theme } = loadTheme('samcode-dark', { depth: 'none', background: 'dark' });
  return plain(
    renderToString(<ThemeProvider value={themeContextValue(theme)}>{node}</ThemeProvider>, { columns: width }),
  );
}

describe('login state on screen', () => {
  it('the welcome box shows a Login row', () => {
    const none = draw(<Welcome info={{}} project="p" cwd="/w" agent="build" width={80} login={{ kind: 'none' }} />);
    expect(none).toMatch(/Login\s+not logged in · run \/login/);
    const ok = draw(
      <Welcome
        info={{}}
        project="p"
        cwd="/w"
        agent="build"
        width={80}
        login={{ kind: 'ok', providers: ['OpenRouter'] }}
      />,
    );
    expect(ok).toMatch(/Login\s+OpenRouter/);
  });

  it('the status bar says not logged in instead of the send hint', () => {
    expect(draw(<StatusBar agent="build" width={100} loginNeeded />)).toContain('not logged in · /login');
    expect(draw(<StatusBar agent="build" width={100} />)).not.toContain('not logged in');
  });
});
