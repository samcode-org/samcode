import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Session } from '../../../src/session/session.js';
import { applyPatchTool } from '../../../src/tool/apply_patch/index.js';
import { sha256 } from '../../../src/tool/shared/file-state.js';
import { type TempProject, tempProject } from '../../fixtures.js';

const projects: TempProject[] = [];
const makeTemp = () => {
  const p = tempProject();
  projects.push(p);
  return p.dir;
};
afterEach(() => {
  while (projects.length > 0) projects.pop()?.cleanup();
});

function makeCtx(cwd: string) {
  const session = Session.create(
    {
      id: 'ses_apply_patch_test',
      cwd,
      createdAt: new Date().toISOString(),
      samcodeVersion: '0.1.0',
    },
    {
      model: 'openrouter/test/model',
      agent: 'build',
    },
    {},
  );
  return {
    session,
    cwd,
    signal: new AbortController().signal,
    onOutput: () => {},
    ask: async () => '',
  };
}

async function seedAndRead(ctx: ReturnType<typeof makeCtx>, rel: string, content: string) {
  const abs = join(ctx.cwd, rel);
  await mkdir(join(abs, '..'), { recursive: true });
  const bytes = Buffer.from(content, 'utf8');
  await writeFile(abs, bytes);
  const info = await stat(abs);
  ctx.session.recordRead(abs, { mtimeMs: info.mtimeMs, hash: sha256(bytes) });
  return abs;
}

describe('apply_patch tool (Task 9.1 / S4.3)', () => {
  it('applies a unified diff across multiple files (add, update, delete)', async () => {
    const cwd = makeTemp();
    const ctx = makeCtx(cwd);
    const aPath = await seedAndRead(ctx, 'a.ts', 'const x = 1;\nconst y = 2;\n');
    const oldPath = await seedAndRead(ctx, 'old.ts', 'export const gone = true;\n');

    const patch = [
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,2 +1,2 @@',
      ' const x = 1;',
      '-const y = 2;',
      '+const y = 42;',
      '--- /dev/null',
      '+++ b/new.ts',
      '@@ -0,0 +1,1 @@',
      '+export const created = true;',
      '--- a/old.ts',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-export const gone = true;',
    ].join('\n');

    const res = await applyPatchTool.execute({ patch }, ctx);
    expect(res.isError).toBeUndefined();
    expect(await readFile(aPath, 'utf8')).toBe('const x = 1;\nconst y = 42;\n');
    expect(await readFile(join(cwd, 'new.ts'), 'utf8')).toBe('export const created = true;\n');
    await expect(stat(oldPath)).rejects.toThrow();
    expect(res.meta?.added).toBe(2);
    expect(res.meta?.removed).toBe(2);
  });

  it('applies OpenAI *** Begin Patch format with update + move + add', async () => {
    const cwd = makeTemp();
    const ctx = makeCtx(cwd);
    const orig = await seedAndRead(ctx, 'src/old.ts', 'export function greet() {\n  return "hi";\n}\n');

    const patch = [
      '*** Begin Patch',
      '*** Update File: src/old.ts',
      '*** Move to: src/new.ts',
      '@@',
      ' export function greet() {',
      '-  return "hi";',
      '+  return "hello";',
      ' }',
      '*** Add File: src/extra.ts',
      '+export const extra = 1;',
      '*** End Patch',
    ].join('\n');

    const res = await applyPatchTool.execute({ patch }, ctx);
    expect(res.isError).toBeUndefined();
    expect(await readFile(join(cwd, 'src/new.ts'), 'utf8')).toBe('export function greet() {\n  return "hello";\n}\n');
    expect(await readFile(join(cwd, 'src/extra.ts'), 'utf8')).toBe('export const extra = 1;\n');
    await expect(stat(orig)).rejects.toThrow();
  });

  it('allows up to ±3 lines of context drift and rejects drift > 3 lines atomically', async () => {
    const cwd = makeTemp();
    const ctx = makeCtx(cwd);
    const f = await seedAndRead(ctx, 'drift.txt', '0\n1\n2\n3\nalpha\nbeta\ngamma\n');

    // Actual context starts at line 5, patch claims line 2 (drift = +3).
    const okPatch = [
      '--- a/drift.txt',
      '+++ b/drift.txt',
      '@@ -2,3 +2,3 @@',
      ' alpha',
      '-beta',
      '+BETA',
      ' gamma',
    ].join('\n');

    const okRes = await applyPatchTool.execute({ patch: okPatch }, ctx);
    expect(okRes.isError).toBeUndefined();
    expect(await readFile(f, 'utf8')).toBe('0\n1\n2\n3\nalpha\nBETA\ngamma\n');

    // Now claim line 1 (drift = +4 > 3) alongside a new file: neither must be applied.
    const badPatch = [
      '--- /dev/null',
      '+++ b/should-not-exist.txt',
      '@@ -0,0 +1,1 @@',
      '+nope',
      '--- a/drift.txt',
      '+++ b/drift.txt',
      '@@ -1,3 +1,3 @@',
      ' alpha',
      '-BETA',
      '+FAIL',
      ' gamma',
    ].join('\n');

    const badRes = await applyPatchTool.execute({ patch: badPatch }, ctx);
    expect(badRes.isError).toBe(true);
    expect(badRes.output).toMatch(/±3 lines/);
    expect(await readFile(f, 'utf8')).toBe('0\n1\n2\n3\nalpha\nBETA\ngamma\n');
    await expect(stat(join(cwd, 'should-not-exist.txt'))).rejects.toThrow();
  });

  it('enforces stale-read protection atomically across files', async () => {
    const cwd = makeTemp();
    const ctx = makeCtx(cwd);
    const good = await seedAndRead(ctx, 'good.txt', 'one\n');
    const unread = join(cwd, 'unread.txt');
    await writeFile(unread, 'two\n');

    const patch = [
      '--- a/good.txt',
      '+++ b/good.txt',
      '@@ -1,1 +1,1 @@',
      '-one',
      '+ONE',
      '--- a/unread.txt',
      '+++ b/unread.txt',
      '@@ -1,1 +1,1 @@',
      '-two',
      '+TWO',
    ].join('\n');

    const res = await applyPatchTool.execute({ patch }, ctx);
    expect(res.isError).toBe(true);
    expect(res.output).toMatch(/never read/i);
    expect(await readFile(good, 'utf8')).toBe('one\n');
    expect(await readFile(unread, 'utf8')).toBe('two\n');
  });

  it('preserves BOM and CRLF line endings', async () => {
    const cwd = makeTemp();
    const ctx = makeCtx(cwd);
    const f = await seedAndRead(ctx, 'win.txt', '\ufeffline1\r\nline2\r\n');

    const patch = ['--- a/win.txt', '+++ b/win.txt', '@@ -1,2 +1,2 @@', ' line1', '-line2', '+line2-edited'].join('\n');

    const res = await applyPatchTool.execute({ patch }, ctx);
    expect(res.isError).toBeUndefined();
    expect(await readFile(f, 'utf8')).toBe('\ufeffline1\r\nline2-edited\r\n');
  });
});
