/**
 * In-memory multi-file hunk applicator for `apply_patch` ([S08] §2, [S04] S4.3).
 * Fuzzy hunk matching allows up to ±3 lines of context drift.
 */
import type { PatchHunk } from './parse.js';

export const MAX_CONTEXT_DRIFT = 3;

export type HunkApplyResult = { ok: true; lines: string[] } | { ok: false; error: string };

function matchesAt(fileLines: readonly string[], start: number, expected: readonly string[]): boolean {
  if (start < 0 || start + expected.length > fileLines.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (fileLines[start + i] !== expected[i]) return false;
  }
  return true;
}

function findHunkStart(
  fileLines: readonly string[],
  expected: readonly string[],
  preferred: number,
  cursor: number,
  hasExplicitStart: boolean,
): number {
  if (expected.length === 0) return Math.min(Math.max(preferred, 0), fileLines.length);

  if (hasExplicitStart) {
    // Check exact position first, then drift ±1 .. ±MAX_CONTEXT_DRIFT.
    if (matchesAt(fileLines, preferred, expected)) return preferred;
    for (let drift = 1; drift <= MAX_CONTEXT_DRIFT; drift++) {
      const before = preferred - drift;
      if (before >= cursor && matchesAt(fileLines, before, expected)) return before;
      const after = preferred + drift;
      if (matchesAt(fileLines, after, expected)) return after;
    }
    return -1;
  }

  // `*** Begin Patch` hunks may omit line numbers: search forward from cursor.
  for (let pos = cursor; pos <= fileLines.length - expected.length; pos++) {
    if (matchesAt(fileLines, pos, expected)) return pos;
  }
  return -1;
}

/**
 * Apply ordered hunks to LF-normalized file text.
 * Rejects any hunk whose context does not match within ±3 lines of drift.
 */
export function applyHunks(content: string, hunks: readonly PatchHunk[], fileLabel: string): HunkApplyResult {
  const trailingNewline = content.endsWith('\n');
  const normalized = content.replace(/\r\n/g, '\n');
  const body = trailingNewline ? normalized.slice(0, -1) : normalized;
  const lines = body === '' && !trailingNewline ? [] : body.split('\n');

  let cursor = 0;
  let delta = 0;

  for (let hi = 0; hi < hunks.length; hi++) {
    const hunk = hunks[hi];
    if (!hunk) continue;
    const expected: string[] = [];
    const replacement: string[] = [];
    for (const l of hunk.lines) {
      const tag = l[0];
      const text = l.slice(1);
      if (tag === ' ') {
        expected.push(text);
        replacement.push(text);
      } else if (tag === '-') {
        expected.push(text);
      } else if (tag === '+') {
        replacement.push(text);
      }
    }

    const hasExplicitStart = hunk.oldStart > 0;
    const preferred = hasExplicitStart ? hunk.oldStart - 1 + delta : cursor;
    const at = findHunkStart(lines, expected, preferred, cursor, hasExplicitStart);
    if (at === -1) {
      const where = hasExplicitStart ? `near line ${hunk.oldStart} (±${MAX_CONTEXT_DRIFT} lines)` : 'in file';
      return {
        ok: false,
        error: `Failed to apply hunk ${hi + 1} to ${fileLabel}: context not found ${where}.`,
      };
    }

    lines.splice(at, expected.length, ...replacement);
    cursor = at + replacement.length;
    delta += replacement.length - expected.length;
  }

  return { ok: true, lines };
}
