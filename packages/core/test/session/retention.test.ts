import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pruneSessions } from '../../src/session/retention.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-19T12:00:00Z');

const tempDirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'samcode-retention-'));
  tempDirs.push(dir);
  return dir;
}

function writeSession(dir: string, id: string, ageDays: number, content = '{"v":1,"kind":"header"}\n'): number {
  const filePath = join(dir, `${id}.jsonl`);
  writeFileSync(filePath, content, 'utf8');
  const mtime = new Date(NOW - ageDays * MS_PER_DAY);
  utimesSync(filePath, mtime, mtime);
  return Buffer.byteLength(content, 'utf8');
}

function writeIndex(dir: string, ids: string[]): void {
  const sessions: Record<string, { id: string; title: string }> = {};
  for (const id of ids) sessions[id] = { id, title: `Session ${id}` };
  writeFileSync(join(dir, 'index.json'), `${JSON.stringify({ v: 1, sessions }, null, 1)}\n`, 'utf8');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('pruneSessions', () => {
  it('returns zeros when sessions directory does not exist', () => {
    const missing = join(makeDir(), 'does-not-exist');
    expect(pruneSessions(missing, { now: NOW })).toEqual({ deleted: [], kept: 0, reclaimedBytes: 0 });
  });

  it('prunes sessions older than default 90 days and skips non-JSONL files', () => {
    const dir = makeDir();
    const oldBytes = writeSession(dir, 'ses_old', 91, 'old-session-payload\n');
    writeSession(dir, 'ses_edge', 90, 'edge-session-payload\n');
    writeSession(dir, 'ses_new', 5, 'new-session-payload\n');
    writeFileSync(join(dir, 'notes.txt'), 'keep me\n', 'utf8');
    mkdirSync(join(dir, 'subdir.jsonl'));
    writeIndex(dir, ['ses_old', 'ses_edge', 'ses_new']);

    const result = pruneSessions(dir, { now: NOW });

    expect(result).toEqual({ deleted: ['ses_old'], kept: 2, reclaimedBytes: oldBytes });
    expect(existsSync(join(dir, 'ses_old.jsonl'))).toBe(false);
    expect(existsSync(join(dir, 'ses_edge.jsonl'))).toBe(true);
    expect(existsSync(join(dir, 'ses_new.jsonl'))).toBe(true);
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
    expect(existsSync(join(dir, 'subdir.jsonl'))).toBe(true);

    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as {
      v: number;
      sessions: Record<string, unknown>;
    };
    expect(Object.keys(index.sessions)).toEqual(['ses_edge', 'ses_new']);
  });

  it('supports custom retentionDays and Date instance for now', () => {
    const dir = makeDir();
    const bytes = writeSession(dir, 'ses_10d', 10, '1234567890');
    writeSession(dir, 'ses_3d', 3, 'abcdef');

    const result = pruneSessions(dir, { retentionDays: 7, now: new Date(NOW) });

    expect(result).toEqual({ deleted: ['ses_10d'], kept: 1, reclaimedBytes: bytes });
    expect(existsSync(join(dir, 'ses_10d.jsonl'))).toBe(false);
    expect(existsSync(join(dir, 'ses_3d.jsonl'))).toBe(true);
  });

  it('enforces maxSessions cap by removing oldest remaining sessions first', () => {
    const dir = makeDir();
    const b1 = writeSession(dir, 'ses_a', 50, 'aaa');
    const b2 = writeSession(dir, 'ses_b', 30, 'bbbb');
    writeSession(dir, 'ses_c', 10, 'cc');
    writeSession(dir, 'ses_d', 1, 'd');
    writeIndex(dir, ['ses_a', 'ses_b', 'ses_c', 'ses_d']);

    const result = pruneSessions(dir, { retentionDays: 90, maxSessions: 2, now: NOW });

    expect(result).toEqual({ deleted: ['ses_a', 'ses_b'], kept: 2, reclaimedBytes: b1 + b2 });
    expect(existsSync(join(dir, 'ses_a.jsonl'))).toBe(false);
    expect(existsSync(join(dir, 'ses_b.jsonl'))).toBe(false);
    expect(existsSync(join(dir, 'ses_c.jsonl'))).toBe(true);
    expect(existsSync(join(dir, 'ses_d.jsonl'))).toBe(true);

    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as {
      sessions: Record<string, unknown>;
    };
    expect(Object.keys(index.sessions).sort()).toEqual(['ses_c', 'ses_d']);
  });

  it('reports deletions without removing files or editing index.json in dryRun mode', () => {
    const dir = makeDir();
    const oldBytes = writeSession(dir, 'ses_old', 120, 'expired-content');
    writeSession(dir, 'ses_recent', 2, 'fresh-content');
    writeIndex(dir, ['ses_old', 'ses_recent']);
    const indexBefore = readFileSync(join(dir, 'index.json'), 'utf8');

    const result = pruneSessions(dir, { retentionDays: 30, dryRun: true, now: NOW });

    expect(result).toEqual({ deleted: ['ses_old'], kept: 1, reclaimedBytes: oldBytes });
    expect(existsSync(join(dir, 'ses_old.jsonl'))).toBe(true);
    expect(existsSync(join(dir, 'ses_recent.jsonl'))).toBe(true);
    expect(readFileSync(join(dir, 'index.json'), 'utf8')).toBe(indexBefore);
  });

  it('disables age pruning when retentionDays is 0 or negative', () => {
    const dir = makeDir();
    writeSession(dir, 'ses_ancient', 500, 'ancient');
    writeSession(dir, 'ses_old', 200, 'old');
    writeSession(dir, 'ses_new', 1, 'new');

    expect(pruneSessions(dir, { retentionDays: 0, now: NOW })).toEqual({
      deleted: [],
      kept: 3,
      reclaimedBytes: 0,
    });
    expect(pruneSessions(dir, { retentionDays: -10, now: NOW })).toEqual({
      deleted: [],
      kept: 3,
      reclaimedBytes: 0,
    });

    // maxSessions still applies even when age pruning is disabled
    const capResult = pruneSessions(dir, { retentionDays: 0, maxSessions: 1, now: NOW });
    expect(capResult.deleted).toEqual(['ses_ancient', 'ses_old']);
    expect(capResult.kept).toBe(1);
    expect(existsSync(join(dir, 'ses_new.jsonl'))).toBe(true);
  });
});
