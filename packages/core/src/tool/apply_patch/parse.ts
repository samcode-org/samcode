/**
 * Parser for `apply_patch` ([S08] §2, [S04] S4.3).
 * Supports both unified diffs (`--- a/...`, `+++ b/...`, `@@ ... @@`) and
 * OpenAI's `*** Begin Patch` / `*** End Patch` format.
 */

export interface PatchHunk {
  /** 1-based start line in the old file (0 when omitted, e.g. `*** Begin Patch`). */
  oldStart: number;
  /** Lines with leading ` `, `-`, or `+`. */
  lines: string[];
}

export type PatchFileOp =
  | { kind: 'add'; path: string; content: string }
  | { kind: 'delete'; path: string }
  | { kind: 'update'; path: string; moveTo?: string; hunks: PatchHunk[] };

export type ParseResult = { ok: true; ops: PatchFileOp[] } | { ok: false; error: string };

const stripPrefix = (raw: string): string => {
  const trimmed =
    raw
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .split('\t')[0] ?? '';
  return trimmed.replace(/^[ab]\//, '');
};

const isBeginPatch = (text: string): boolean => text.trimStart().startsWith('*** Begin Patch');

function parseCodexPatch(text: string): ParseResult {
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < rawLines.length && rawLines[i]?.trim() === '') i++;
  if (rawLines[i]?.trim() !== '*** Begin Patch') {
    return { ok: false, error: 'Patch must start with "*** Begin Patch".' };
  }
  i++;

  const ops: PatchFileOp[] = [];
  while (i < rawLines.length) {
    const line = rawLines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed === '*** End Patch')
      return ops.length > 0 ? { ok: true, ops } : { ok: false, error: 'Patch is empty.' };
    if (trimmed === '') {
      i++;
      continue;
    }

    if (trimmed.startsWith('*** Add File:')) {
      const path = trimmed.slice('*** Add File:'.length).trim();
      if (!path) return { ok: false, error: `Line ${i + 1}: missing path in "*** Add File:".` };
      i++;
      const added: string[] = [];
      while (i < rawLines.length && !(rawLines[i]?.startsWith('*** ') ?? false)) {
        const l = rawLines[i] ?? '';
        if (l.startsWith('+')) added.push(l.slice(1));
        else if (l === '') added.push('');
        else return { ok: false, error: `Line ${i + 1}: expected "+" line in added file ${path}.` };
        i++;
      }
      ops.push({ kind: 'add', path, content: added.join('\n') });
      continue;
    }

    if (trimmed.startsWith('*** Delete File:')) {
      const path = trimmed.slice('*** Delete File:'.length).trim();
      if (!path) return { ok: false, error: `Line ${i + 1}: missing path in "*** Delete File:".` };
      i++;
      ops.push({ kind: 'delete', path });
      continue;
    }

    if (trimmed.startsWith('*** Update File:')) {
      const path = trimmed.slice('*** Update File:'.length).trim();
      if (!path) return { ok: false, error: `Line ${i + 1}: missing path in "*** Update File:".` };
      i++;
      let moveTo: string | undefined;
      if (rawLines[i]?.trim().startsWith('*** Move to:')) {
        moveTo = rawLines[i]?.trim().slice('*** Move to:'.length).trim() || undefined;
        i++;
      }
      const hunks: PatchHunk[] = [];
      let current: PatchHunk | undefined;
      while (i < rawLines.length) {
        const l = rawLines[i] ?? '';
        if (l.startsWith('*** ')) break;
        if (l.startsWith('@@')) {
          const match = /^-(\d+)/.exec(l.slice(2).trim());
          current = { oldStart: match ? Number(match[1]) : 0, lines: [] };
          hunks.push(current);
          i++;
          continue;
        }
        if (l.startsWith(' ') || l.startsWith('-') || l.startsWith('+')) {
          if (!current) {
            current = { oldStart: 0, lines: [] };
            hunks.push(current);
          }
          current.lines.push(l);
          i++;
          continue;
        }
        if (l === '') {
          i++;
          continue;
        }
        return { ok: false, error: `Line ${i + 1}: unexpected line in update for ${path}: ${l}` };
      }
      if (hunks.length === 0) return { ok: false, error: `Update for ${path} has no hunks.` };
      ops.push({ kind: 'update', path, ...(moveTo ? { moveTo } : {}), hunks });
      continue;
    }

    return { ok: false, error: `Line ${i + 1}: unrecognized patch directive: ${trimmed}` };
  }

  return { ok: false, error: 'Patch is missing "*** End Patch".' };
}

function parseUnifiedDiff(text: string): ParseResult {
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const ops: PatchFileOp[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i] ?? '';
    if (!line.startsWith('--- ')) {
      i++;
      continue;
    }
    const oldRaw = line.slice(4);
    const next = rawLines[i + 1] ?? '';
    if (!next.startsWith('+++ ')) {
      return { ok: false, error: `Line ${i + 1}: expected "+++ " after "--- ".` };
    }
    const newRaw = next.slice(4);
    i += 2;

    const isAdd = oldRaw.trim().startsWith('/dev/null');
    const isDelete = newRaw.trim().startsWith('/dev/null');
    const oldPath = isAdd ? '' : stripPrefix(oldRaw);
    const newPath = isDelete ? '' : stripPrefix(newRaw);
    const hunks: PatchHunk[] = [];

    while (i < rawLines.length) {
      const h = rawLines[i] ?? '';
      if (h.startsWith('diff --git ') || h.startsWith('--- ')) break;
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(h);
      if (!m) {
        if (h.trim() === '') {
          i++;
          continue;
        }
        return { ok: false, error: `Line ${i + 1}: expected hunk header "@@ -x,y +a,b @@", got: ${h}` };
      }
      const oldStart = Number(m[1]);
      i++;
      const lines: string[] = [];
      while (i < rawLines.length) {
        const l = rawLines[i] ?? '';
        if (l.startsWith('@@') || l.startsWith('diff --git ') || l.startsWith('--- ')) break;
        if (l.startsWith('\\ No newline at end of file')) {
          i++;
          continue;
        }
        if (l.startsWith(' ') || l.startsWith('-') || l.startsWith('+')) {
          lines.push(l);
          i++;
          continue;
        }
        if (l === '') {
          i++;
          continue;
        }
        return { ok: false, error: `Line ${i + 1}: unexpected diff line: ${l}` };
      }
      hunks.push({ oldStart, lines });
    }

    if (isAdd) {
      if (!newPath) return { ok: false, error: 'Added file is missing destination path.' };
      const content = hunks
        .flatMap((hk) => hk.lines.filter((l) => l.startsWith('+')).map((l) => l.slice(1)))
        .join('\n');
      ops.push({ kind: 'add', path: newPath, content });
    } else if (isDelete) {
      if (!oldPath) return { ok: false, error: 'Deleted file is missing source path.' };
      ops.push({ kind: 'delete', path: oldPath });
    } else {
      if (!oldPath && !newPath) return { ok: false, error: 'Update hunk is missing file path.' };
      if (hunks.length === 0) return { ok: false, error: `Update for ${newPath || oldPath} has no hunks.` };
      ops.push({
        kind: 'update',
        path: oldPath || newPath,
        ...(newPath && newPath !== oldPath ? { moveTo: newPath } : {}),
        hunks,
      });
    }
  }

  return ops.length > 0 ? { ok: true, ops } : { ok: false, error: 'No valid patch hunks found.' };
}

/** Parse either OpenAI `*** Begin Patch` or standard unified diff text. */
export function parsePatch(text: string): ParseResult {
  if (!text.trim()) return { ok: false, error: 'Patch is empty.' };
  return isBeginPatch(text) ? parseCodexPatch(text) : parseUnifiedDiff(text);
}

/** Best-effort list of every file path touched by a patch (for permissions & checkpoints). */
export function extractPatchPaths(text: string): string[] {
  const parsed = parsePatch(text);
  if (!parsed.ok) return [];
  const seen = new Set<string>();
  for (const op of parsed.ops) {
    seen.add(op.path);
    if (op.kind === 'update' && op.moveTo) seen.add(op.moveTo);
  }
  return [...seen];
}
