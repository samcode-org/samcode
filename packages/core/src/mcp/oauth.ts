/**
 * MCP OAuth 2.1 with PKCE, dynamic client registration, `iss` validation (mix-up protection),
 * and per-server token storage ([S12] §1.3, [S16] T10, [S04] S11.2 / Task 9.10).
 * Tokens are stored via a keychain-backed store (never sent to the model or logged).
 */
import { createHash, randomBytes } from 'node:crypto';
import { SamCodeError } from '../util/errors.js';

export interface OAuthMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
}

export interface OAuthClientRegistration {
  client_id: string;
  client_secret?: string;
}

export interface McpOAuthToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  issuer: string;
  scope?: string;
}

export interface McpTokenStore {
  get(serverName: string): Promise<McpOAuthToken | undefined>;
  set(serverName: string, token: McpOAuthToken): Promise<void>;
  delete(serverName: string): Promise<void>;
}

/** In-memory token store (useful for tests or ephemeral sessions). */
export class MemoryMcpTokenStore implements McpTokenStore {
  readonly #tokens = new Map<string, McpOAuthToken>();
  async get(serverName: string): Promise<McpOAuthToken | undefined> {
    return this.#tokens.get(serverName);
  }
  async set(serverName: string, token: McpOAuthToken): Promise<void> {
    this.#tokens.set(serverName, token);
  }
  async delete(serverName: string): Promise<void> {
    this.#tokens.delete(serverName);
  }
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
  state: string;
}

/** Generate a PKCE S256 verifier/challenge pair and random state. */
export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');
  return { verifier, challenge, method: 'S256', state };
}

/** Normalise issuer URL for strict comparison (RFC 9207 mix-up protection). */
function normalizeIssuer(iss: string): string {
  return iss.replace(/\/+$/, '');
}

/**
 * Validate the `iss` parameter from an OAuth authorization response (RFC 9207 / [S16] T10).
 * Prevents OAuth authorization-server mix-up attacks.
 */
export function validateIssuer(returnedIss: string | undefined, expectedIss: string): void {
  if (!returnedIss) {
    throw new SamCodeError('AUTH_FAILED', 'OAuth callback is missing required "iss" parameter.', {
      hint: 'Ensure the MCP authorization server includes "iss" (RFC 9207) to prevent mix-up attacks.',
    });
  }
  if (normalizeIssuer(returnedIss) !== normalizeIssuer(expectedIss)) {
    throw new SamCodeError('AUTH_FAILED', `OAuth issuer mismatch: expected "${expectedIss}", got "${returnedIss}".`, {
      hint: 'Possible OAuth mix-up attack; aborting login.',
    });
  }
}

/** Discover OAuth authorization server metadata from the MCP server origin. */
export async function discoverOAuthMetadata(
  serverUrl: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<OAuthMetadata> {
  const origin = new URL(serverUrl).origin;
  const wellKnown = `${origin}/.well-known/oauth-authorization-server`;
  const res = await fetchFn(wellKnown, { headers: { accept: 'application/json' } });
  if (!res.ok) {
    throw new SamCodeError('AUTH_FAILED', `OAuth metadata discovery failed (HTTP ${res.status}) at ${wellKnown}.`, {
      hint: 'Check that the remote MCP server supports OAuth 2.1 metadata discovery.',
    });
  }
  const data = (await res.json()) as Partial<OAuthMetadata>;
  if (!data.issuer || !data.authorization_endpoint || !data.token_endpoint) {
    throw new SamCodeError('AUTH_FAILED', 'OAuth metadata is missing issuer or required endpoints.');
  }
  return {
    issuer: data.issuer,
    authorization_endpoint: data.authorization_endpoint,
    token_endpoint: data.token_endpoint,
    ...(data.registration_endpoint ? { registration_endpoint: data.registration_endpoint } : {}),
  };
}

/** Dynamically register a public PKCE client when supported (RFC 7591). */
export async function registerDynamicClient(
  metadata: OAuthMetadata,
  redirectUri: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<OAuthClientRegistration> {
  if (!metadata.registration_endpoint) {
    throw new SamCodeError('AUTH_FAILED', 'MCP authorization server does not advertise dynamic client registration.', {
      hint: 'Provide a static clientId in your MCP configuration.',
    });
  }
  const res = await fetchFn(metadata.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'SamCode CLI',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (!res.ok) {
    throw new SamCodeError('AUTH_FAILED', `Dynamic client registration failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as Partial<OAuthClientRegistration>;
  if (!data.client_id) {
    throw new SamCodeError('AUTH_FAILED', 'Dynamic client registration response missing client_id.');
  }
  return { client_id: data.client_id, ...(data.client_secret ? { client_secret: data.client_secret } : {}) };
}

/** Build the authorization URL with PKCE S256 and state. */
export function buildAuthorizationUrl(opts: {
  metadata: OAuthMetadata;
  clientId: string;
  redirectUri: string;
  pkce: PkcePair;
  scope?: string;
}): string {
  const url = new URL(opts.metadata.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', opts.clientId);
  url.searchParams.set('redirect_uri', opts.redirectUri);
  url.searchParams.set('code_challenge', opts.pkce.challenge);
  url.searchParams.set('code_challenge_method', opts.pkce.method);
  url.searchParams.set('state', opts.pkce.state);
  if (opts.scope) url.searchParams.set('scope', opts.scope);
  return url.toString();
}

/** Validate callback params (`state` + `iss`) and exchange the authorization code for tokens. */
export async function exchangeAuthorizationCode(opts: {
  metadata: OAuthMetadata;
  clientId: string;
  redirectUri: string;
  code: string;
  returnedState: string | undefined;
  returnedIss: string | undefined;
  pkce: PkcePair;
  fetchFn?: typeof globalThis.fetch;
}): Promise<McpOAuthToken> {
  if (!opts.returnedState || opts.returnedState !== opts.pkce.state) {
    throw new SamCodeError('AUTH_FAILED', 'OAuth state mismatch; aborting login.');
  }
  validateIssuer(opts.returnedIss, opts.metadata.issuer);

  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: opts.code,
    redirect_uri: opts.redirectUri,
    client_id: opts.clientId,
    code_verifier: opts.pkce.verifier,
  });
  const res = await fetchFn(opts.metadata.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new SamCodeError('AUTH_FAILED', `OAuth token exchange failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new SamCodeError('AUTH_FAILED', 'OAuth token response missing access_token.');
  }
  return {
    accessToken: data.access_token,
    ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
    ...(typeof data.expires_in === 'number' ? { expiresAt: Date.now() + data.expires_in * 1000 } : {}),
    issuer: opts.metadata.issuer,
    ...(data.scope ? { scope: data.scope } : {}),
  };
}
