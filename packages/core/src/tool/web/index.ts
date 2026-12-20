/**
 * `web_fetch` and `web_search` tools ([S04] S4.5, [S08] §2, [S16] T2):
 * Read-only network tools with per-domain permission checks, http(s)-only scheme
 * enforcement, a 100 KB response body cap, and zero-dependency HTML-to-Markdown conversion.
 */
import { z } from 'zod';
import { defineTool, type ToolDef } from '../types.js';

export const MAX_WEB_BYTES = 100 * 1024;

export interface WebSearchResult {
  title: string;
  url: string;
  snippet?: string;
}

export interface WebSearchBackend {
  search(query: string, signal: AbortSignal): Promise<WebSearchResult[]>;
}

export interface WebFetchOptions {
  fetch?: typeof globalThis.fetch;
  maxBytes?: number;
}

export interface WebSearchOptions {
  backend?: WebSearchBackend;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const lower = entity.toLowerCase();
    return lower in NAMED_ENTITIES ? (NAMED_ENTITIES[lower] as string) : match;
  });
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, '');
}

/**
 * Convert HTML to clean, readable Markdown without external dependencies.
 */
export function htmlToMarkdown(html: string): string {
  const placeholders: string[] = [];
  const stash = (value: string): string => {
    const id = placeholders.length;
    placeholders.push(value);
    return `\x00SAMCODE_MD_${id}\x00`;
  };

  let out = html.replace(/\r\n?/g, '\n');

  // Remove non-content elements and HTML comments.
  out = out.replace(/<!--[\s\S]*?-->/g, '');
  out = out.replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // Preserve fenced code blocks before collapsing whitespace.
  out = out.replace(
    /<pre\b[^>]*>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    (_m, attrs: string, body: string) => {
      const langMatch = /class=["'][^"']*language-([a-zA-Z0-9_+-]+)/i.exec(attrs);
      const lang = langMatch ? langMatch[1] : '';
      const code = decodeEntities(stripTags(body)).replace(/\n+$/, '');
      return `\n\n${stash(`\`\`\`${lang}\n${code}\n\`\`\``)}\n\n`;
    },
  );
  out = out.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, body: string) => {
    const code = decodeEntities(stripTags(body)).replace(/\n+$/, '');
    return `\n\n${stash(`\`\`\`\n${code}\n\`\`\``)}\n\n`;
  });

  // Inline code.
  out = out.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, body: string) => {
    const code = decodeEntities(stripTags(body)).replace(/\s+/g, ' ').trim();
    return code ? stash(`\`${code}\``) : '';
  });

  // Headings h1-h6.
  out = out.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, body: string) => {
    const hashes = '#'.repeat(Number.parseInt(level, 10));
    const text = stripTags(body).replace(/\s+/g, ' ').trim();
    return text ? `\n\n${hashes} ${text}\n\n` : '\n\n';
  });

  // Links.
  out = out.replace(
    /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi,
    (_m, dQuote: string | undefined, sQuote: string | undefined, unquoted: string | undefined, body: string) => {
      const href = (dQuote ?? sQuote ?? unquoted ?? '').trim();
      const text = stripTags(body).replace(/\s+/g, ' ').trim();
      if (!href) return text;
      if (!text) return href;
      return `[${text}](${href})`;
    },
  );

  // Basic inline emphasis.
  out = out.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t: string, body: string) => {
    const text = body.replace(/\s+/g, ' ').trim();
    return text ? `**${text}**` : '';
  });
  out = out.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t: string, body: string) => {
    const text = body.replace(/\s+/g, ' ').trim();
    return text ? `*${text}*` : '';
  });

  // Lists, breaks, horizontal rules, blockquotes, and block containers.
  out = out.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, body: string) => {
    const text = body.replace(/\s+/g, ' ').trim();
    return text ? `\n- ${text}` : '';
  });
  out = out.replace(/<li\b[^>]*>/gi, '\n- ');
  out = out.replace(/<br\s*\/?>/gi, '\n');
  out = out.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');
  out = out.replace(/<blockquote\b[^>]*>/gi, '\n\n> ');
  out = out.replace(/<\/(p|div|section|article|header|footer|main|nav|blockquote|ul|ol|table|dl)>/gi, '\n\n');
  out = out.replace(/<(p|div|section|article|header|footer|main|nav|ul|ol|table|dl)\b[^>]*>/gi, '\n\n');
  out = out.replace(/<\/tr>/gi, '\n');
  out = out.replace(/<\/(td|th)>/gi, ' | ');

  // Remove remaining HTML tags.
  out = stripTags(out);

  // Decode HTML entities.
  out = decodeEntities(out);

  // Normalize whitespace outside code blocks.
  out = out
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Restore code blocks.
  out = out.replace(/\x00SAMCODE_MD_(\d+)\x00/g, (_m, idx: string) => placeholders[Number.parseInt(idx, 10)] ?? '');

  return out;
}

async function readBodyCapped(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; bytes: number; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await response.arrayBuffer());
    const truncated = buf.byteLength > maxBytes;
    const slice = truncated ? buf.subarray(0, maxBytes) : buf;
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(slice),
      bytes: buf.byteLength,
      truncated,
    };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    text: new TextDecoder('utf-8', { fatal: false }).decode(combined),
    bytes: total,
    truncated,
  };
}

function isHtmlContent(contentType: string, body: string): boolean {
  const lower = contentType.toLowerCase();
  if (lower.includes('text/html') || lower.includes('application/xhtml+xml')) {
    return true;
  }
  if (!lower) {
    const head = body.trimStart().slice(0, 64).toLowerCase();
    return head.startsWith('<!doctype html') || head.startsWith('<html');
  }
  return false;
}

const webFetchInput = z.object({
  url: z.string().url().describe('The HTTP or HTTPS URL to fetch.'),
  prompt: z.string().optional().describe('Optional note describing what information to extract from the page.'),
});

export function createWebFetchTool(options: WebFetchOptions = {}): ToolDef<typeof webFetchInput> {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const maxBytes = options.maxBytes ?? MAX_WEB_BYTES;

  return defineTool({
    name: 'web_fetch',
    description:
      'Fetch the content of an HTTP or HTTPS URL. HTML pages are converted to clean Markdown; plain text, JSON, and Markdown are returned directly. Responses are capped at 100 KB.',
    category: 'network',
    readOnly: true,
    input: webFetchInput,
    permissionKey: (input) => {
      try {
        return { tool: 'web_fetch', value: new URL(input.url).hostname };
      } catch {
        return { tool: 'web_fetch', value: input.url };
      }
    },
    render: (input) => ({ keyArg: input.url }),
    execute: async (input, ctx) => {
      let parsed: URL;
      try {
        parsed = new URL(input.url);
      } catch {
        return {
          output: `Invalid URL: ${input.url}`,
          isError: true,
        };
      }

      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
          output: `Refused URL scheme "${parsed.protocol}". Only http: and https: URLs are allowed.`,
          isError: true,
        };
      }

      let response: Response;
      try {
        response = await fetchFn(parsed.toString(), {
          method: 'GET',
          signal: ctx.signal,
          headers: {
            Accept: 'text/markdown, text/html, text/plain, application/json;q=0.9, */*;q=0.5',
          },
        });
      } catch (err) {
        return {
          output: `Failed to fetch ${parsed.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }

      const contentType = response.headers.get('content-type') ?? '';
      let body: { text: string; bytes: number; truncated: boolean };
      try {
        body = await readBodyCapped(response, maxBytes);
      } catch (err) {
        return {
          output: `Failed to read response from ${parsed.toString()}: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }

      let output = isHtmlContent(contentType, body.text) ? htmlToMarkdown(body.text) : body.text;
      if (body.truncated) {
        output += `\n\n[… response truncated at ${maxBytes} bytes (${Math.round(maxBytes / 1024)} KB limit) …]`;
      }

      const meta: Record<string, unknown> = {
        url: parsed.toString(),
        status: response.status,
        contentType,
        bytes: body.bytes,
        truncated: body.truncated,
        ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
      };

      if (!response.ok) {
        return {
          output: `HTTP ${response.status} ${response.statusText} fetching ${parsed.toString()}${output ? `\n\n${output}` : ''}`,
          isError: true,
          meta,
        };
      }

      return { output, meta };
    },
  });
}

const webSearchInput = z.object({
  query: z.string().min(1).describe('The search query to execute.'),
});

export function createWebSearchTool(options: WebSearchOptions = {}): ToolDef<typeof webSearchInput> {
  const { backend } = options;

  return defineTool({
    name: 'web_search',
    description: 'Search the web for current information using the configured search backend.',
    category: 'network',
    readOnly: true,
    input: webSearchInput,
    permissionKey: () => ({ tool: 'web_fetch', value: 'search' }),
    render: (input) => ({ keyArg: input.query }),
    execute: async (input, ctx) => {
      if (!backend) {
        return {
          output: 'No web search backend is configured.',
          isError: true,
        };
      }

      let results: WebSearchResult[];
      try {
        results = await backend.search(input.query, ctx.signal);
      } catch (err) {
        return {
          output: `Web search failed: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }

      if (results.length === 0) {
        return {
          output: `No results found for "${input.query}".`,
          meta: { query: input.query, count: 0 },
        };
      }

      const formatted = results
        .map((r, i) => {
          const heading = `${i + 1}. [${r.title}](${r.url})`;
          return r.snippet ? `${heading}\n   ${r.snippet}` : heading;
        })
        .join('\n\n');

      return {
        output: formatted,
        meta: { query: input.query, count: results.length },
      };
    },
  });
}

export const webFetchTool = createWebFetchTool();
export const webSearchTool = createWebSearchTool();
