import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { McpManager } from '../../src/mcp/manager.js';
import {
  buildAuthorizationUrl,
  createPkcePair,
  discoverOAuthMetadata,
  exchangeAuthorizationCode,
  MemoryMcpTokenStore,
  registerDynamicClient,
  validateIssuer,
} from '../../src/mcp/oauth.js';

describe('MCP OAuth, resources, and prompts (Task 9.10 / S11.2)', () => {
  it('generates a valid PKCE S256 pair and state', () => {
    const pkce = createPkcePair();
    expect(pkce.method).toBe('S256');
    const expected = createHash('sha256').update(pkce.verifier).digest('base64url');
    expect(pkce.challenge).toBe(expected);
    expect(pkce.state.length).toBeGreaterThan(10);
  });

  it('validates OAuth issuer (RFC 9207 mix-up protection)', () => {
    expect(() => validateIssuer('https://auth.example.com', 'https://auth.example.com/')).not.toThrow();
    expect(() => validateIssuer(undefined, 'https://auth.example.com')).toThrow(/missing required "iss"/);
    expect(() => validateIssuer('https://evil.example.com', 'https://auth.example.com')).toThrow(/issuer mismatch/);
  });

  it('runs discovery → dynamic registration → auth URL → code exchange', async () => {
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/.well-known/oauth-authorization-server')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://auth.example.com',
            authorization_endpoint: 'https://auth.example.com/authorize',
            token_endpoint: 'https://auth.example.com/token',
            registration_endpoint: 'https://auth.example.com/register',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://auth.example.com/register') {
        expect(init?.method).toBe('POST');
        return new Response(JSON.stringify({ client_id: 'dyn_client_123' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://auth.example.com/token') {
        return new Response(
          JSON.stringify({ access_token: 'tok_secret_abc', refresh_token: 'ref_1', expires_in: 3600, scope: 'mcp' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const meta = await discoverOAuthMetadata('https://auth.example.com/mcp', mockFetch);
    const client = await registerDynamicClient(meta, 'http://127.0.0.1:43210/callback', mockFetch);
    expect(client.client_id).toBe('dyn_client_123');

    const pkce = createPkcePair();
    const authUrl = new URL(
      buildAuthorizationUrl({
        metadata: meta,
        clientId: client.client_id,
        redirectUri: 'http://127.0.0.1:43210/callback',
        pkce,
        scope: 'mcp',
      }),
    );
    expect(authUrl.searchParams.get('code_challenge')).toBe(pkce.challenge);
    expect(authUrl.searchParams.get('state')).toBe(pkce.state);

    const token = await exchangeAuthorizationCode({
      metadata: meta,
      clientId: client.client_id,
      redirectUri: 'http://127.0.0.1:43210/callback',
      code: 'auth_code_xyz',
      returnedState: pkce.state,
      returnedIss: 'https://auth.example.com',
      pkce,
      fetchFn: mockFetch,
    });
    expect(token.accessToken).toBe('tok_secret_abc');
    expect(token.issuer).toBe('https://auth.example.com');
  });

  it('attaches stored OAuth token and exposes MCP resources and prompts', async () => {
    const tokenStore = new MemoryMcpTokenStore();
    await tokenStore.set('docs', {
      accessToken: 'mcp_oauth_token_1',
      issuer: 'https://docs.example.com',
    });

    const seenAuthHeaders: string[] = [];
    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('authorization') ?? '');
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
        params?: { uri?: string; name?: string };
      };
      let result: unknown = {};
      if (body.method === 'initialize')
        result = { protocolVersion: '2026-07-28', capabilities: { resources: {}, prompts: {} } };
      else if (body.method === 'tools/list') result = { tools: [] };
      else if (body.method === 'resources/list') {
        result = { resources: [{ uri: 'docs://intro', name: 'Intro', description: 'Getting started' }] };
      } else if (body.method === 'resources/read') {
        result = { contents: [{ uri: body.params?.uri, text: '# Welcome to Docs' }] };
      } else if (body.method === 'prompts/list') {
        result = { prompts: [{ name: 'summarize', description: 'Summarize a doc' }] };
      } else if (body.method === 'prompts/get') {
        result = { messages: [{ role: 'user', content: { type: 'text', text: 'Summarize this.' } }] };
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const manager = new McpManager({
      servers: [
        {
          name: 'docs',
          config: { type: 'remote', url: 'https://docs.example.com/mcp', oauth: true, enabled: true },
        },
      ],
      tokenStore,
      fetch: mockFetch,
      retryDelayMs: 0,
    });

    await manager.connectAll();
    expect(seenAuthHeaders.every((h) => h === 'Bearer mcp_oauth_token_1')).toBe(true);

    const resources = manager.listResources();
    expect(resources).toEqual([
      {
        server: 'docs',
        uri: 'docs://intro',
        name: 'Intro',
        description: 'Getting started',
        mention: '@docs:docs://intro',
      },
    ]);
    const read = await manager.readResource('docs', 'docs://intro');
    expect(read.contents[0]?.text).toBe('# Welcome to Docs');

    const prompts = manager.listPrompts();
    expect(prompts).toEqual([
      { server: 'docs', name: 'summarize', description: 'Summarize a doc', command: 'mcp__docs__summarize' },
    ]);
    const prompt = await manager.getPrompt('docs', 'summarize');
    expect(prompt.messages[0]?.content.text).toBe('Summarize this.');

    await manager.closeAll();
  });
});
