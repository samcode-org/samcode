/**
 * Login state for the welcome box, the status bar and the startup warning: is there a provider
 * SamCode can actually call? Local and cloud-credential providers count as ready (they need no
 * key); an API-key provider is ready once a key is found (env, config, keychain or file).
 */
import { useEffect, useRef, useState } from 'react';
import type { AuthBridge, AuthProviderRow } from '../auth/bridge.js';
import { t } from '../i18n/en.js';

export type AuthState =
  /** At least one provider has a key, and the current model's provider (if any) is ready. */
  | { kind: 'ok'; providers: string[] }
  /** No provider has a key, and the current model (if any) needs one. */
  | { kind: 'none' }
  /** The current model's provider has no key, but other providers do. */
  | { kind: 'model-provider'; provider: string; providers: string[] };

const hasKey = (r: AuthProviderRow) => r.configured && r.source !== undefined;

export function authState(rows: readonly AuthProviderRow[], model?: string): AuthState {
  const keyed = rows.filter(hasKey).map((r) => r.name);
  const providerId = model?.split('/')[0];
  const current = providerId ? rows.find((r) => r.id === providerId) : undefined;
  if (current) {
    if (current.configured) return { kind: 'ok', providers: keyed.length ? keyed : [current.name] };
    return keyed.length ? { kind: 'model-provider', provider: current.name, providers: keyed } : { kind: 'none' };
  }
  // A model from a provider this list doesn't know (a test model, a plugin): no judgement.
  if (providerId) return { kind: 'ok', providers: keyed.length ? keyed : [providerId] };
  return keyed.length ? { kind: 'ok', providers: keyed } : { kind: 'none' };
}

/** Reads the login state now and whenever `refresh` changes (a dialog or the setup wizard closed). */
export function useAuthState(auth: AuthBridge | undefined, model: string | undefined, refresh: unknown) {
  const [state, setState] = useState<AuthState | undefined>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `refresh` is the trigger to read again
  useEffect(() => {
    if (!auth) return;
    let live = true;
    auth
      .providers()
      .then((rows) => {
        if (live) setState(authState(rows, model));
      })
      .catch(() => {
        // Unknown login state: show nothing rather than a wrong warning.
      });
    return () => {
      live = false;
    };
  }, [auth, model, refresh]);
  return state;
}

/** The warning text for a state that is not ok. */
export function authWarning(state: AuthState | undefined): string | undefined {
  if (!state || state.kind === 'ok') return undefined;
  return state.kind === 'none' ? t('auth.none') : t('auth.modelProvider', { provider: state.provider });
}

/**
 * Posts the not-logged-in warning in the conversation once per change of state, when nothing else
 * (the setup wizard, a dialog) is on screen.
 */
export function useAuthWarning(
  state: AuthState | undefined,
  quiet: boolean,
  note: (text: string, tone: 'warning') => void,
): void {
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    const text = authWarning(state);
    if (quiet || text === undefined || shown.current === text) return;
    shown.current = text;
    note(text, 'warning');
  }, [state, quiet, note]);
}

/** Login state plus the one-time warning: `busy` is true while the wizard or a dialog is open. */
export function useLogin(
  auth: AuthBridge | undefined,
  model: string | undefined,
  busy: { dialog?: string | undefined; wizard: boolean },
  note: (text: string, tone: 'warning') => void,
): AuthState | undefined {
  const state = useAuthState(auth, model, `${busy.dialog ?? ''}|${busy.wizard ? 1 : 0}`);
  useAuthWarning(state, busy.wizard || busy.dialog !== undefined, note);
  return state;
}
