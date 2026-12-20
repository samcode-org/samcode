import { describe, expect, it, vi } from 'vitest';
import {
  createWebFetchTool,
  createWebSearchTool,
  htmlToMarkdown,
  MAX_WEB_BYTES,
  type WebSearchBackend,
  webFetchTool,
  webSearchTool,
} from '../../../src/tool/web/index.js';
import { toolEnv } from '../ctx.js';

describe('htmlToMarkdown', () => {
  it('strips script, style, noscript, svg, and comments', () => {
    const html = `
      <html>
        <head>
          <style>body { color: red; }</style>
          <script>alert('hi')</script>
        </head>
        <body>
          <!-- secret comment -->
          <noscript>Enable JS</noscript>
          <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>
          <p>Visible content</p>
        </body>
      </html>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toBe('Visible content');
    expect(md).not.toContain('alert');
    expect(md).not.toContain('color: red');
    expect(md).not.toContain('Enable JS');
    expect(md).not.toContain('circle');
    expect(md).not.toContain('secret comment');
  });

  it('converts headings, paragraphs, links, emphasis, lists, and code blocks', () => {
    const html = `
      <h1>Main Title</h1>
      <p>Read the <a href="https://example.com/docs">docs</a> for <strong>more</strong> <em>info</em>.</p>
      <h2>Steps</h2>
      <ul>
        <li>First item</li>
        <li>Second item with <code>npm test</code></li>
      </ul>
      <pre><code class="language-ts">const x = 1;
if (x &lt; 2 &amp;&amp; x &gt; 0) {
  console.log(&quot;ok&quot;);
}</code></pre>
      <blockquote>Quoted line</blockquote>
      <hr />
      <p>Line one<br>Line two</p>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toContain('# Main Title');
    expect(md).toContain('Read the [docs](https://example.com/docs) for **more** *info*.');
    expect(md).toContain('## Steps');
    expect(md).toContain('- First item');
    expect(md).toContain('- Second item with `npm test`');
    expect(md).toContain('```ts\nconst x = 1;\nif (x < 2 && x > 0) {\n  console.log("ok");\n}\n```');
    expect(md).toContain('> Quoted line');
    expect(md).toContain('---');
    expect(md).toContain('Line one\nLine two');
  });

  it('decodes named, decimal, and hex HTML entities', () => {
    const html = '<p>A &amp; B &lt; C &gt; D &quot;E&quot; &#39;F&#39; &nbsp; &#65; &#x42; &mdash; &hellip;</p>';
    const md = htmlToMarkdown(html);
    expect(md).toBe('A & B < C > D "E" \'F\' A B — …');
  });
});

describe('web_fetch', () => {
  it('has expected metadata and per-domain permission key', () => {
    expect(webFetchTool.name).toBe('web_fetch');
    expect(webFetchTool.category).toBe('network');
    expect(webFetchTool.readOnly).toBe(true);
    expect(webFetchTool.permissionKey({ url: 'https://docs.example.com/path?a=1' })).toEqual({
      tool: 'web_fetch',
      value: 'docs.example.com',
    });
    expect(webFetchTool.permissionKey({ url: 'http://localhost:3000/api' })).toEqual({
      tool: 'web_fetch',
      value: 'localhost',
    });
  });

  it('refuses non-http(s) URL schemes without calling fetch', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>();
    const tool = createWebFetchTool({ fetch: mockFetch });
    const { ctx } = toolEnv();

    for (const url of ['file:///etc/passwd', 'data:text/plain,hello', 'ftp://example.com/file']) {
      const res = await tool.execute({ url }, ctx);
      expect(res.isError).toBe(true);
      expect(res.output).toMatch(/Only http: and https: URLs are allowed/);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('fetches HTML and converts it to Markdown', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>(async () => {
      return new Response('<h1>Hello</h1><p>Visit <a href="https://samcode.dev">SamCode</a></p>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    });
    const tool = createWebFetchTool({ fetch: mockFetch });
    const { ctx } = toolEnv();

    const res = await tool.execute({ url: 'https://samcode.dev', prompt: 'Find the title' }, ctx);
    expect(res.isError).toBeUndefined();
    expect(res.output).toBe('# Hello\n\nVisit [SamCode](https://samcode.dev)');
    expect(res.meta?.truncated).toBe(false);
    expect(res.meta?.status).toBe(200);
    expect(res.meta?.prompt).toBe('Find the title');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]?.[1]?.signal).toBe(ctx.signal);
  });

  it('returns plain text, JSON, and Markdown directly', async () => {
    const payloads = [
      { contentType: 'text/plain', body: 'hello plain text\nline 2' },
      { contentType: 'application/json', body: '{"ok":true,"items":[1,2,3]}' },
      { contentType: 'text/markdown', body: '# Heading\n\nSome **markdown**' },
    ];

    for (const { contentType, body } of payloads) {
      const tool = createWebFetchTool({
        fetch: async () => new Response(body, { status: 200, headers: { 'content-type': contentType } }),
      });
      const { ctx } = toolEnv();
      const res = await tool.execute({ url: 'https://example.com/data' }, ctx);
      expect(res.isError).toBeUndefined();
      expect(res.output).toBe(body);
      expect(res.meta?.truncated).toBe(false);
    }
  });

  it('caps responses at 100 KB with a clear truncation note', async () => {
    expect(MAX_WEB_BYTES).toBe(100 * 1024);
    const largeBody = 'A'.repeat(MAX_WEB_BYTES + 20_000);
    const tool = createWebFetchTool({
      fetch: async () =>
        new Response(largeBody, {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        }),
    });
    const { ctx } = toolEnv();

    const res = await tool.execute({ url: 'https://example.com/big.txt' }, ctx);
    expect(res.isError).toBeUndefined();
    expect(res.meta?.truncated).toBe(true);
    expect(res.meta?.bytes).toBe(MAX_WEB_BYTES);
    expect(res.output).toContain('truncated');
    expect(res.output).toContain(`${MAX_WEB_BYTES} bytes`);
    expect(res.output.startsWith('A'.repeat(100))).toBe(true);
    expect(res.output.length).toBeLessThan(largeBody.length);
  });

  it('returns isError on HTTP errors and network failures', async () => {
    const httpErrTool = createWebFetchTool({
      fetch: async () =>
        new Response('Not found here', {
          status: 404,
          statusText: 'Not Found',
          headers: { 'content-type': 'text/plain' },
        }),
    });
    const { ctx } = toolEnv();
    const res404 = await httpErrTool.execute({ url: 'https://example.com/missing' }, ctx);
    expect(res404.isError).toBe(true);
    expect(res404.output).toContain('HTTP 404 Not Found');

    const netErrTool = createWebFetchTool({
      fetch: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const resNet = await netErrTool.execute({ url: 'https://example.com/down' }, ctx);
    expect(resNet.isError).toBe(true);
    expect(resNet.output).toContain('ECONNREFUSED');
  });
});

describe('web_search', () => {
  it('has expected metadata and permission key', () => {
    expect(webSearchTool.name).toBe('web_search');
    expect(webSearchTool.category).toBe('network');
    expect(webSearchTool.readOnly).toBe(true);
    expect(webSearchTool.permissionKey({ query: 'samcode' })).toEqual({
      tool: 'web_fetch',
      value: 'search',
    });
  });

  it('returns a clear error when no backend is configured', async () => {
    const { ctx } = toolEnv();
    const res = await webSearchTool.execute({ query: 'samcode' }, ctx);
    expect(res).toEqual({
      output: 'No web search backend is configured.',
      isError: true,
    });
  });

  it('calls the configured backend and formats results', async () => {
    const backend: WebSearchBackend = {
      search: vi.fn(async () => [
        {
          title: 'SamCode Repo',
          url: 'https://github.com/samcode-org/samcode',
          snippet: 'An MIT-licensed terminal coding agent.',
        },
        {
          title: 'TypeScript Docs',
          url: 'https://www.typescriptlang.org/docs/',
        },
      ]),
    };
    const tool = createWebSearchTool({ backend });
    const { ctx } = toolEnv();

    const res = await tool.execute({ query: 'samcode typescript' }, ctx);
    expect(res.isError).toBeUndefined();
    expect(backend.search).toHaveBeenCalledWith('samcode typescript', ctx.signal);
    expect(res.output).toContain('1. [SamCode Repo](https://github.com/samcode-org/samcode)');
    expect(res.output).toContain('An MIT-licensed terminal coding agent.');
    expect(res.output).toContain('2. [TypeScript Docs](https://www.typescriptlang.org/docs/)');
    expect(res.meta).toEqual({ query: 'samcode typescript', count: 2 });
  });

  it('handles empty results and backend errors', async () => {
    const emptyTool = createWebSearchTool({
      backend: { search: async () => [] },
    });
    const { ctx } = toolEnv();
    const emptyRes = await emptyTool.execute({ query: 'nothing-here' }, ctx);
    expect(emptyRes.isError).toBeUndefined();
    expect(emptyRes.output).toBe('No results found for "nothing-here".');

    const failTool = createWebSearchTool({
      backend: {
        search: async () => {
          throw new Error('backend timeout');
        },
      },
    });
    const failRes = await failTool.execute({ query: 'oops' }, ctx);
    expect(failRes.isError).toBe(true);
    expect(failRes.output).toContain('backend timeout');
  });
});
