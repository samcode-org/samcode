/**
 * `apply_patch` tool ([S08] §2, [S04] S4.3 / Task 9.1):
 * Multi-file atomic patch application supporting unified diffs and `*** Begin Patch`.
 */
import { rm, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { z } from 'zod';
import { diffSummary, unifiedDiff } from '../edit/diff.js';
import { atomicWrite, loadForEdit, recordWritten } from '../shared/file-state.js';
import { defineTool } from '../types.js';
import { applyHunks } from './apply.js';
import { extractPatchPaths, parsePatch } from './parse.js';

const BOM = '\ufeff';

type PlannedOp =
  | {
      kind: 'write';
      shown: string;
      abs: string;
      before: string;
      after: string;
      bytes: Buffer;
      mode?: number;
      deleteAbs?: string;
    }
  | {
      kind: 'delete';
      shown: string;
      abs: string;
      before: string;
    };

function detectEol(text: string): '\r\n' | '\n' {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  return crlf > lf ? '\r\n' : '\n';
}

function encodeWithMeta(lines: readonly string[], hadBom: boolean, eol: '\r\n' | '\n', hadTrailingNewline: boolean) {
  const joined = lines.join(eol) + (hadTrailingNewline && lines.length > 0 ? eol : '');
  const full = hadBom ? BOM + joined : joined;
  return { text: full, bytes: Buffer.from(full, 'utf8') };
}

async function planPatch(
  patchText: string,
  ctx: { cwd: string; session: Parameters<typeof loadForEdit>[0]['session']; signal?: AbortSignal },
): Promise<
  { ok: true; plans: PlannedOp[]; diffs: string[]; added: number; removed: number } | { ok: false; error: string }
> {
  const parsed = parsePatch(patchText);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const plans: PlannedOp[] = [];
  const diffs: string[] = [];
  let added = 0;
  let removed = 0;

  for (const op of parsed.ops) {
    const abs = resolve(ctx.cwd, op.path);
    const shown = relative(ctx.cwd, abs) || op.path;

    if (op.kind === 'add') {
      const exists = await stat(abs).then(
        () => true,
        () => false,
      );
      if (exists) return { ok: false, error: `Cannot add ${shown}: file already exists.` };
      const after = op.content.endsWith('\n') || op.content === '' ? op.content : `${op.content}\n`;
      const d = unifiedDiff(shown, '', after);
      diffs.push(d.diff);
      added += d.added;
      removed += d.removed;
      plans.push({ kind: 'write', shown, abs, before: '', after, bytes: Buffer.from(after, 'utf8') });
      continue;
    }

    if (op.kind === 'delete') {
      const loaded = await loadForEdit(ctx, abs, shown);
      if (!loaded.ok) return { ok: false, error: loaded.error };
      const before = loaded.bytes.toString('utf8');
      const d = unifiedDiff(shown, before, '');
      diffs.push(d.diff);
      added += d.added;
      removed += d.removed;
      plans.push({ kind: 'delete', shown, abs, before });
      continue;
    }

    // op.kind === 'update'
    const loaded = await loadForEdit(ctx, abs, shown);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const raw = loaded.bytes.toString('utf8');
    const hadBom = raw.startsWith(BOM);
    const withoutBom = hadBom ? raw.slice(1) : raw;
    const eol = detectEol(withoutBom);
    const hadTrailingNewline = withoutBom.endsWith('\n');

    const applied = applyHunks(withoutBom, op.hunks, shown);
    if (!applied.ok) return { ok: false, error: applied.error };

    const encoded = encodeWithMeta(applied.lines, hadBom, eol, hadTrailingNewline);
    const targetAbs = op.moveTo ? resolve(ctx.cwd, op.moveTo) : abs;
    const targetShown = op.moveTo ? relative(ctx.cwd, targetAbs) || op.moveTo : shown;
    const d = unifiedDiff(targetShown, raw, encoded.text);
    diffs.push(d.diff);
    added += d.added;
    removed += d.removed;
    plans.push({
      kind: 'write',
      shown: targetShown,
      abs: targetAbs,
      before: raw,
      after: encoded.text,
      bytes: encoded.bytes,
      mode: loaded.mode,
      ...(op.moveTo && targetAbs !== abs ? { deleteAbs: abs } : {}),
    });
  }

  return { ok: true, plans, diffs, added, removed };
}

export const applyPatchTool = defineTool({
  name: 'apply_patch',
  description: [
    'Apply a multi-file patch atomically using either standard unified diff format (`--- a/path`, `+++ b/path`, `@@ ... @@`)',
    'or OpenAI patch format (`*** Begin Patch` / `*** Update File:` / `*** Add File:` / `*** Delete File:` / `*** End Patch`).',
    'Hunks allow up to ±3 lines of context drift. If any file or hunk fails, no files are changed. Read existing files first.',
  ].join(' '),
  input: z.object({
    patch: z.string().min(1).describe('Unified diff or *** Begin Patch text to apply.'),
  }),
  category: 'edit',
  readOnly: false,
  permissionKey(i) {
    const paths = extractPatchPaths(i.patch);
    return { tool: 'edit', value: paths.length === 1 ? (paths[0] ?? '*') : '*' };
  },
  affectedPaths: (i) => extractPatchPaths(i.patch),
  render(i, r) {
    const paths = extractPatchPaths(i.patch);
    const keyArg = paths.length === 1 ? (paths[0] ?? 'patch') : `${paths.length} files`;
    const added = typeof r?.meta?.added === 'number' ? r.meta.added : undefined;
    const removed = typeof r?.meta?.removed === 'number' ? r.meta.removed : undefined;
    const summary = added !== undefined && removed !== undefined ? `(+${added} −${removed})` : undefined;
    return { keyArg, ...(summary ? { summary } : {}) };
  },
  async preview(i, ctx) {
    const planned = await planPatch(i.patch, ctx);
    return planned.ok ? planned.diffs.join('\n') : undefined;
  },
  async execute(i, ctx) {
    const planned = await planPatch(i.patch, ctx);
    if (!planned.ok) return { output: planned.error, isError: true };

    for (const p of planned.plans) {
      if (p.kind === 'delete') {
        await rm(p.abs, { force: true });
      } else {
        await atomicWrite(p.abs, p.bytes, p.mode);
        await recordWritten(ctx, p.abs, p.bytes);
        if (p.deleteAbs) await rm(p.deleteAbs, { force: true });
      }
    }

    const files = planned.plans.map((p) => p.shown);
    const combinedDiff = planned.diffs.join('\n');
    return {
      output: `Applied patch to ${files.length} file${files.length === 1 ? '' : 's'} (${files.join(', ')}): ${diffSummary({ added: planned.added, removed: planned.removed })} lines.`,
      meta: { diff: combinedDiff, added: planned.added, removed: planned.removed, files },
    };
  },
});
