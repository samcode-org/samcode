import type { SamCodeEvent, SessionInfo, TurnHandle } from '@samcode-code/core';
import { describe, expect, it, vi } from 'vitest';
import { HttpCoreClient } from '../src/client/http.js';

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sseResponse(chunks: string[], opts?: { keepOpen?: boolean; signal?: AbortSignal }): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      if (opts?.keepOpen) {
        opts.signal?.addEventListener(
          'abort',
          () => {
            try {
              controller.close();
            } catch {
              // already closed
            }
          },
          { once: true },
        );
      } else {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

function formatEvent(event: SamCodeEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function deltaEvent(text: string, sessionId = 's1'): SamCodeEvent {
  return {
    type: 'message.part.delta',
    sessionId,
    at: '2026-12-19T10:00:00.000Z',
    data: { messageId: 'm1', index: 0, kind: 'text', text },
  };
}

describe('HttpCoreClient', () => {
  it('strips trailing slash and sends Bearer token on REST calls', async () => {
    const calls: RecordedCall[] = [];
    const session: SessionInfo = {
      id: 's1',
      cwd: '/repo',
      agent: 'build',
      model: 'mock/model',
      title: 'Test',
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
      status: 'idle',
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, costUsd: 0 },
    };
    const turn: TurnHandle = { sessionId: 's1', turnId: 't1' };

    const mockFetch: typeof globalThis.fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, init });
      if (url.endsWith('/sessions') && init?.method === 'POST') return makeJsonResponse(session, 201);
      if (url.includes('/sessions?')) return makeJsonResponse([session]);
      if (url.endsWith('/sessions/s1/prompt')) return makeJsonResponse(turn, 202);
      if (url.endsWith('/sessions/s1/compact')) return makeJsonResponse({ action: 'pruned' });
      if (url.endsWith('/sessions/s1/export?format=md')) return new Response('# export\n', { status: 200 });
      return new Response(null, { status: 204 });
    });

    const client = new HttpCoreClient({
      url: 'http://127.0.0.1:4321///',
      token: 'secret-tok',
      fetch: mockFetch,
    });

    const created = await client.createSession({ cwd: '/repo', agent: 'build', model: 'mock/model', title: 'Test' });
    expect(created).toEqual(session);

    const listed = await client.listSessions({ cwd: '/repo', limit: 5 });
    expect(listed).toEqual([session]);

    const handle = await client.prompt('s1', { parts: [{ type: 'text', text: 'hello' }] });
    expect(handle).toEqual(turn);

    await client.interrupt('s1');
    await client.answerPermission('req-1', { answer: 'once' });
    await client.answerQuestion('q-1', 'yes');
    await client.undo('s1');
    await client.rewind('s1', 'm1', { files: true, conversation: false });
    expect(await client.compact('s1', 'focus')).toEqual({ action: 'pruned' });
    await client.setModel('s1', 'mock/next');
    await client.setAgent('s1', 'plan');
    expect(await client.exportSession('s1', 'md')).toBe('# export\n');
    await client.updateConfig('project', { theme: 'dark' });

    for (const c of calls) {
      const headers = new Headers(c.init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer secret-tok');
      expect(c.url.startsWith('http://127.0.0.1:4321/')).toBe(true);
      expect(c.url.includes('///')).toBe(false);
    }

    expect(calls[0]?.url).toBe('http://127.0.0.1:4321/sessions');
    expect(calls[1]?.url).toBe('http://127.0.0.1:4321/sessions?cwd=%2Frepo&limit=5');
    expect(calls[2]?.url).toBe('http://127.0.0.1:4321/sessions/s1/prompt');
    expect(JSON.parse(String(calls[2]?.init?.body))).toEqual({ parts: [{ type: 'text', text: 'hello' }] });
    expect(calls[3]?.url).toBe('http://127.0.0.1:4321/sessions/s1/interrupt');
    expect(calls[4]?.url).toBe('http://127.0.0.1:4321/permissions/req-1');
    expect(calls[5]?.url).toBe('http://127.0.0.1:4321/questions/q-1');
    expect(JSON.parse(String(calls[5]?.init?.body))).toEqual({ answer: 'yes' });
    expect(calls[6]?.url).toBe('http://127.0.0.1:4321/sessions/s1/undo');
    expect(calls[7]?.url).toBe('http://127.0.0.1:4321/sessions/s1/rewind');
    expect(JSON.parse(String(calls[7]?.init?.body))).toEqual({
      messageId: 'm1',
      files: true,
      conversation: false,
    });
    expect(calls[8]?.url).toBe('http://127.0.0.1:4321/sessions/s1/compact');
    expect(calls[9]?.url).toBe('http://127.0.0.1:4321/sessions/s1/model');
    expect(calls[9]?.init?.method).toBe('PUT');
    expect(calls[10]?.url).toBe('http://127.0.0.1:4321/sessions/s1/agent');
    expect(calls[10]?.init?.method).toBe('PUT');
    expect(calls[11]?.url).toBe('http://127.0.0.1:4321/sessions/s1/export?format=md');
    expect(calls[12]?.url).toBe('http://127.0.0.1:4321/config?scope=project');
    expect(calls[12]?.init?.method).toBe('PATCH');
  });

  it('surfaces structured server errors', async () => {
    const mockFetch: typeof globalThis.fetch = vi.fn(async () =>
      makeJsonResponse({ error: { code: 'SESSION_NOT_FOUND', message: 'No such session', hint: 'Check id' } }, 404),
    );
    const client = new HttpCoreClient({ url: 'http://127.0.0.1:4321', token: 'tok', fetch: mockFetch });
    await expect(client.getSession('missing')).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
      message: 'No such session',
      hint: 'Check id',
      status: 404,
    });
  });

  it('parses SSE frames across split chunks and filters by sessionId and types', async () => {
    const received: SamCodeEvent[] = [];
    const seenUrls: string[] = [];
    const seenAuth: (string | null)[] = [];
    const e1 = deltaEvent('hello ', 's1');
    const eOtherSession = deltaEvent('ignore-me', 's2');
    const eOtherType: SamCodeEvent = {
      type: 'turn.completed',
      sessionId: 's1',
      at: '2026-12-19T10:00:01.000Z',
      data: { turnId: 't1', state: 'done' },
    };
    const e2 = deltaEvent('world', 's1');
    const raw1 = formatEvent(e1);
    const mid = Math.floor(raw1.length / 2);

    const mockFetch: typeof globalThis.fetch = vi.fn(async (input, init) => {
      seenUrls.push(typeof input === 'string' ? input : input.toString());
      seenAuth.push(new Headers(init?.headers).get('Authorization'));
      return sseResponse(
        [
          ': connected\n\n',
          raw1.slice(0, mid),
          raw1.slice(mid),
          formatEvent(eOtherSession),
          formatEvent(eOtherType),
          formatEvent(e2),
        ],
        { keepOpen: true, signal: init?.signal ?? undefined },
      );
    });

    const client = new HttpCoreClient({ url: 'http://127.0.0.1:4321', token: 'sse-tok', fetch: mockFetch });
    const unsub = client.subscribe({ sessionId: 's1', types: ['message.part.delta'] }, (e) => {
      received.push(e);
    });

    await vi.waitFor(() => {
      expect(received).toHaveLength(2);
    });
    unsub();

    expect(seenUrls[0]).toBe('http://127.0.0.1:4321/events?sessionId=s1&types=message.part.delta');
    expect(seenAuth[0]).toBe('Bearer sse-tok');
    expect(received).toEqual([e1, e2]);
  });

  it('reconnects with bounded backoff when SSE stream drops, and stops after unsubscribe', async () => {
    const received: SamCodeEvent[] = [];
    let attempts = 0;

    const mockFetch: typeof globalThis.fetch = vi.fn(async (_input, init) => {
      attempts += 1;
      if (attempts === 1) {
        return sseResponse([formatEvent(deltaEvent('first'))], { keepOpen: false });
      }
      if (attempts === 2) {
        throw new Error('connection reset');
      }
      return sseResponse([formatEvent(deltaEvent('after-reconnect'))], {
        keepOpen: true,
        signal: init?.signal ?? undefined,
      });
    });

    const client = new HttpCoreClient({
      url: 'http://127.0.0.1:4321',
      token: 'tok',
      fetch: mockFetch,
      reconnectDelayMs: 10,
      maxReconnectDelayMs: 25,
    });

    const unsub = client.subscribe({}, (e) => received.push(e));

    await vi.waitFor(() => {
      expect(received.map((e) => (e.data as { text: string }).text)).toEqual(['first', 'after-reconnect']);
    });
    expect(attempts).toBe(3);

    unsub();
    const countAfterUnsub = attempts;
    await new Promise((r) => setTimeout(r, 60));
    expect(attempts).toBe(countAfterUnsub);
  });
});
