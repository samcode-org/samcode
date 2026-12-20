import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLspDiagnosticsTool,
  formatDiagnostics,
  type LspDiagnostic,
  lspDiagnosticsTool,
  parseTscOutput,
} from '../../../src/tool/lsp/index.js';
import { toolEnv } from '../ctx.js';

describe('lsp_diagnostics — S4.6 AC3', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('exposes canonical read-only metadata and permission key', () => {
    expect(lspDiagnosticsTool.name).toBe('lsp_diagnostics');
    expect(lspDiagnosticsTool.category).toBe('read');
    expect(lspDiagnosticsTool.readOnly).toBe(true);
    expect(lspDiagnosticsTool.permissionKey({ path: 'src/a.ts' })).toEqual({
      tool: 'read',
      value: 'src/a.ts',
    });
    expect(lspDiagnosticsTool.input.safeParse({ path: '' }).success).toBe(false);
    expect(lspDiagnosticsTool.input.safeParse({ path: 'src/a.ts' }).success).toBe(true);
  });

  it('uses an injected provider and formats diagnostics concisely', async () => {
    const env = toolEnv({ 'src/a.ts': 'const x: number = "no";\n' });
    const received: Array<{ absPath: string; cwd: string }> = [];
    const tool = createLspDiagnosticsTool(async (absPath, ctx) => {
      received.push({ absPath, cwd: ctx.cwd });
      return [
        {
          line: 1,
          column: 7,
          severity: 'error',
          code: 'TS2322',
          message: "Type 'string' is not assignable to type 'number'.",
        },
        {
          line: 3,
          column: 1,
          severity: 'warning',
          message: 'Unused expression.',
        },
      ];
    });

    const result = await tool.execute({ path: 'src/a.ts' }, env.ctx);
    expect(result.isError).toBeUndefined();
    expect(received).toEqual([{ absPath: resolve(env.project.dir, 'src/a.ts'), cwd: env.project.dir }]);
    expect(result.output).toBe(
      [
        "1:7 [error] TS2322: Type 'string' is not assignable to type 'number'.",
        '3:1 [warning]: Unused expression.',
      ].join('\n'),
    );
    expect(result.meta).toEqual({ count: 2, shown: 2 });
  });

  it('caps formatted diagnostics at 20 per [S08] §2.1 step 6', async () => {
    const diags: LspDiagnostic[] = Array.from({ length: 25 }, (_, i) => ({
      line: i + 1,
      column: 1,
      severity: 'error',
      code: `TS${1000 + i}`,
      message: `problem ${i + 1}`,
    }));

    const formatted = formatDiagnostics(diags);
    const lines = formatted.split('\n');
    expect(lines).toHaveLength(21);
    expect(lines[0]).toBe('1:1 [error] TS1000: problem 1');
    expect(lines[19]).toBe('20:1 [error] TS1019: problem 20');
    expect(lines[20]).toBe('… and 5 more');

    const env = toolEnv({ 'src/many.ts': '' });
    const tool = createLspDiagnosticsTool(async () => diags);
    const result = await tool.execute({ path: 'src/many.ts' }, env.ctx);
    expect(result.isError).toBeUndefined();
    expect(result.output).toBe(formatted);
    expect(result.meta).toEqual({ count: 25, shown: 20 });
  });

  it('returns empty message when injected provider reports no diagnostics', async () => {
    const env = toolEnv({ 'src/clean.ts': 'export const ok = 1;\n' });
    const tool = createLspDiagnosticsTool(async () => []);
    const result = await tool.execute({ path: 'src/clean.ts' }, env.ctx);
    expect(result.isError).toBeUndefined();
    expect(result.output).toBe('No diagnostics for src/clean.ts.');
  });

  it('falls back gracefully for unsupported extensions', async () => {
    const env = toolEnv({ 'README.md': '# Hello\n' });
    const result = await lspDiagnosticsTool.execute({ path: 'README.md' }, env.ctx);
    expect(result.isError).toBeUndefined();
    expect(result.output).toBe('No LSP diagnostics available for README.md.');
  });

  it('falls back gracefully when tsc is unavailable', async () => {
    vi.stubEnv('PATH', '');
    const env = toolEnv({ 'src/no-tsc.ts': 'export const x: number = "bad";\n' });
    const result = await lspDiagnosticsTool.execute({ path: 'src/no-tsc.ts' }, env.ctx);
    expect(result.isError).toBeUndefined();
    expect(result.output).toBe('No LSP diagnostics available for src/no-tsc.ts.');
  });

  it('parses tsc --noEmit --pretty false output for the requested file only', () => {
    const cwd = resolve('/project');
    const target = join(cwd, 'src', 'target.ts');
    const raw = [
      'src/other.ts(1,1): error TS2304: Cannot find name "nope".',
      "src/target.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      'src\\target.ts(14,2): warning TS6133: x is declared but never read.',
      'src/target.ts(18,1): message: See overload declaration.',
      'Some unrelated compiler banner line',
    ].join('\n');

    expect(parseTscOutput(raw, target, cwd)).toEqual([
      {
        line: 12,
        column: 5,
        severity: 'error',
        code: 'TS2322',
        message: "Type 'string' is not assignable to type 'number'.",
      },
      {
        line: 14,
        column: 2,
        severity: 'warning',
        code: 'TS6133',
        message: 'x is declared but never read.',
      },
      {
        line: 18,
        column: 1,
        severity: 'info',
        message: 'See overload declaration.',
      },
    ]);
  });

  it('returns empty string from formatDiagnostics on empty input', () => {
    expect(formatDiagnostics([])).toBe('');
  });
});
