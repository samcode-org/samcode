/** `lsp_diagnostics` ([S04] S4.6 AC3, [S08] §2 & §2.1 step 6): on-demand type/diagnostic check for a file. */
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, dirname, extname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { displayPath, resolvePath } from '../shared/paths.js';
import { defineTool, type ToolDef } from '../types.js';

export const MAX_DIAGNOSTICS = 20;

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']);

export interface LspDiagnostic {
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info' | 'hint';
  code?: string;
  message: string;
}

export type LspProvider = (absPath: string, ctx: { cwd: string; signal: AbortSignal }) => Promise<LspDiagnostic[]>;

/** Format diagnostics as concise lines: `line:col [severity] code: message`. */
export function formatDiagnostics(diags: readonly LspDiagnostic[], max = MAX_DIAGNOSTICS): string {
  if (diags.length === 0) return '';
  const shown = diags.slice(0, max);
  const lines = shown.map((d) => {
    const code = d.code ? ` ${d.code}:` : ':';
    return `${d.line}:${d.column} [${d.severity}]${code} ${d.message}`;
  });
  if (diags.length > max) {
    lines.push(`… and ${diags.length - max} more`);
  }
  return lines.join('\n');
}

const TSC_LINE_RE = /^(.+?)\((\d+),(\d+)\):\s*(error|warning|info|hint|message)(?:\s+(TS\d+))?:\s*(.+)$/;

function normalizeForCompare(p: string): string {
  const resolved = resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Parse `tsc --noEmit --pretty false` output, keeping diagnostics that belong to `absPath`. */
export function parseTscOutput(output: string, absPath: string, cwd: string): LspDiagnostic[] {
  const target = normalizeForCompare(absPath);
  const diags: LspDiagnostic[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const match = TSC_LINE_RE.exec(rawLine.trim());
    if (!match) continue;
    const [, rawFile, lineStr, colStr, rawSeverity, code, message] = match;
    if (!rawFile || !lineStr || !colStr || !rawSeverity || !message) continue;
    const normalizedRaw = sep === '/' ? rawFile.replace(/\\/g, '/') : rawFile;
    const diagPath = normalizeForCompare(resolve(cwd, normalizedRaw));
    if (diagPath !== target) continue;
    const severity: LspDiagnostic['severity'] =
      rawSeverity === 'message' ? 'info' : (rawSeverity as LspDiagnostic['severity']);
    diags.push({
      line: Number(lineStr),
      column: Number(colStr),
      severity,
      ...(code ? { code } : {}),
      message: message.trim(),
    });
  }
  return diags;
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findTsc(cwd: string): Promise<string | null> {
  const candidates = process.platform === 'win32' ? ['tsc.cmd', 'tsc.exe', 'tsc'] : ['tsc'];

  let dir = resolve(cwd);
  while (true) {
    for (const name of candidates) {
      const localBin = join(dir, 'node_modules', '.bin', name);
      if (await isExecutable(localBin)) return localBin;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const pathEnv = process.env.PATH ?? '';
  for (const entry of pathEnv.split(delimiter)) {
    if (!entry) continue;
    for (const name of candidates) {
      const bin = join(entry, name);
      if (await isExecutable(bin)) return bin;
    }
  }
  return null;
}

function runTsc(bin: string, cwd: string, signal: AbortSignal): Promise<string | null> {
  return new Promise((resolvePromise) => {
    const useShell = process.platform === 'win32' && bin.toLowerCase().endsWith('.cmd');
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, ['--noEmit', '--pretty', 'false'], {
        cwd,
        signal,
        shell: useShell,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      finish(null);
      return;
    }

    const chunks: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => finish(null));
    child.on('close', () => finish(Buffer.concat(chunks).toString('utf8')));
  });
}

async function defaultLspCheck(
  absPath: string,
  ctx: { cwd: string; signal: AbortSignal },
): Promise<LspDiagnostic[] | null> {
  const ext = extname(absPath).toLowerCase();
  if (!TS_EXTENSIONS.has(ext)) return null;
  const bin = await findTsc(ctx.cwd);
  if (!bin) return null;
  const output = await runTsc(bin, ctx.cwd, ctx.signal);
  if (output === null) return null;
  return parseTscOutput(output, absPath, ctx.cwd);
}

const inputSchema = z.object({
  path: z.string().min(1).describe('File path to check, relative to the project folder (or absolute).'),
});

/** Create an `lsp_diagnostics` tool with an optional injected provider. */
export function createLspDiagnosticsTool(provider?: LspProvider): ToolDef<typeof inputSchema> {
  return defineTool({
    name: 'lsp_diagnostics',
    description: [
      'Return language-server or type-checker diagnostics (errors, warnings) for a single file.',
      `Shows at most ${MAX_DIAGNOSTICS} diagnostics per call.`,
      'Returns a non-error message when no checker is available for the file type.',
    ].join(' '),
    input: inputSchema,
    category: 'read',
    readOnly: true,
    permissionKey: (i) => ({ tool: 'read', value: i.path }),
    affectedPaths: () => [],
    render: (i, r) => ({
      keyArg: i.path,
      ...(r && !r.isError
        ? {
            summary: r.output.startsWith('No ')
              ? 'clean'
              : `${Math.min(MAX_DIAGNOSTICS, r.output.split('\n').length)} diagnostic(s)`,
          }
        : {}),
    }),
    async execute(i, ctx) {
      const absPath = resolvePath(ctx.cwd, i.path);
      const shown = displayPath(ctx.cwd, absPath);
      const diags = provider
        ? await provider(absPath, { cwd: ctx.cwd, signal: ctx.signal })
        : await defaultLspCheck(absPath, { cwd: ctx.cwd, signal: ctx.signal });

      if (diags === null) {
        return { output: `No LSP diagnostics available for ${shown}.` };
      }
      if (diags.length === 0) {
        return { output: `No diagnostics for ${shown}.` };
      }
      return {
        output: formatDiagnostics(diags, MAX_DIAGNOSTICS),
        meta: { count: diags.length, shown: Math.min(diags.length, MAX_DIAGNOSTICS) },
      };
    },
  });
}

export const lspDiagnosticsTool = createLspDiagnosticsTool();
