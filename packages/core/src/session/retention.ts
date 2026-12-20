/**
 * Session retention and cleanup ([S04] S9.4, [S13] §1, [S10] §2).
 * Prunes old `*.jsonl` session files by age (`retentionDays`) and/or total count (`maxSessions`),
 * and removes pruned session ids from `index.json` when present.
 */
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface RetentionOptions {
  /** Remove sessions older than this many days (default: 90). Set `<= 0` to disable age pruning. */
  retentionDays?: number;
  /** Optional maximum number of sessions to keep; oldest sessions are removed first. */
  maxSessions?: number;
  /** When true, report what would be removed without deleting files or modifying `index.json`. */
  dryRun?: boolean;
  /** Reference timestamp (`Date` or epoch ms) for deterministic age calculations. */
  now?: Date | number;
}

export interface RetentionResult {
  /** Session ids (filename without `.jsonl`) deleted, or that would be deleted in `dryRun`. */
  deleted: string[];
  /** Number of session files kept. */
  kept: number;
  /** Total bytes reclaimed, or that would be reclaimed in `dryRun`. */
  reclaimedBytes: number;
}

const DEFAULT_RETENTION_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const JSONL_EXT = '.jsonl';

interface SessionFileEntry {
  id: string;
  filePath: string;
  mtimeMs: number;
  size: number;
}

/**
 * Scan `sessionsDir` for `*.jsonl` session files, prune expired/excess sessions, and update
 * `index.json` if it exists and any files were deleted.
 */
export function pruneSessions(sessionsDir: string, options: RetentionOptions = {}): RetentionResult {
  if (!existsSync(sessionsDir)) {
    return { deleted: [], kept: 0, reclaimedBytes: 0 };
  }

  const nowMs =
    typeof options.now === 'number' ? options.now : options.now instanceof Date ? options.now.getTime() : Date.now();
  const retentionDays = options.retentionDays ?? DEFAULT_RETENTION_DAYS;
  const dryRun = options.dryRun === true;

  const entries: SessionFileEntry[] = [];
  for (const name of readdirSync(sessionsDir)) {
    if (!name.endsWith(JSONL_EXT)) continue;
    const filePath = join(sessionsDir, name);
    try {
      const st = statSync(filePath);
      if (!st.isFile()) continue;
      entries.push({
        id: name.slice(0, -JSONL_EXT.length),
        filePath,
        mtimeMs: st.mtimeMs,
        size: st.size,
      });
    } catch {
      // Skip files that vanish or cannot be statted while scanning.
    }
  }

  const toDelete: SessionFileEntry[] = [];
  let remaining: SessionFileEntry[];

  if (retentionDays > 0) {
    const cutoffMs = nowMs - retentionDays * MS_PER_DAY;
    remaining = [];
    for (const entry of entries) {
      if (entry.mtimeMs < cutoffMs) toDelete.push(entry);
      else remaining.push(entry);
    }
  } else {
    remaining = entries;
  }

  if (options.maxSessions !== undefined && options.maxSessions >= 0 && remaining.length > options.maxSessions) {
    remaining.sort((a, b) => a.mtimeMs - b.mtimeMs || a.id.localeCompare(b.id));
    const excess = remaining.length - options.maxSessions;
    toDelete.push(...remaining.slice(0, excess));
    remaining = remaining.slice(excess);
  }

  toDelete.sort((a, b) => a.mtimeMs - b.mtimeMs || a.id.localeCompare(b.id));
  const deleted = toDelete.map((e) => e.id);
  const reclaimedBytes = toDelete.reduce((sum, e) => sum + e.size, 0);

  if (!dryRun && toDelete.length > 0) {
    for (const entry of toDelete) {
      rmSync(entry.filePath, { force: true });
    }
    pruneIndex(sessionsDir, new Set(deleted));
  }

  return {
    deleted,
    kept: remaining.length,
    reclaimedBytes,
  };
}

function pruneIndex(sessionsDir: string, deletedIds: ReadonlySet<string>): void {
  const indexFile = join(sessionsDir, 'index.json');
  if (!existsSync(indexFile)) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(indexFile, 'utf8'));
  } catch {
    // Unreadable or corrupt index.json is left alone; SessionManager rebuilds it on demand.
    return;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
  const record = parsed as Record<string, unknown>;
  const sessions = record.sessions;
  if (typeof sessions !== 'object' || sessions === null || Array.isArray(sessions)) return;

  const sessionMap = sessions as Record<string, unknown>;
  let changed = false;
  for (const id of deletedIds) {
    if (Object.hasOwn(sessionMap, id)) {
      delete sessionMap[id];
      changed = true;
    }
  }

  if (!changed) return;

  const tmp = `${indexFile}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 1)}\n`, { mode: 0o600 });
  renameSync(tmp, indexFile);
}
