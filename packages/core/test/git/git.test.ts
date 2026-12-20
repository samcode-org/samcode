import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { draftCommitMessage, getGitStatus, getStagedOrWorkingDiff } from '../../src/git/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'samcode-git-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
    },
  });
}

function initRepo(dir: string): void {
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test User');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(join(dir, 'README.md'), '# Test Repo\n', 'utf8');
  git(dir, 'add', 'README.md');
  git(dir, 'commit', '-m', 'chore: init');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('getGitStatus', () => {
  it('returns non-repo fallback without throwing', async () => {
    const dir = makeTempDir('samcode-nonrepo-');
    const status = await getGitStatus(dir);
    expect(status).toEqual({
      isRepo: false,
      dirty: false,
      stagedCount: 0,
      modifiedCount: 0,
      untrackedCount: 0,
    });
  });

  it('returns clean status for a fresh committed repo', async () => {
    const dir = makeTempDir();
    initRepo(dir);

    const status = await getGitStatus(dir);
    expect(status).toEqual({
      isRepo: true,
      branch: 'main',
      dirty: false,
      stagedCount: 0,
      modifiedCount: 0,
      untrackedCount: 0,
    });
  });

  it('handles an unborn repo (no commits yet) without throwing', async () => {
    const dir = makeTempDir();
    git(dir, 'init');

    const status = await getGitStatus(dir);
    expect(status.isRepo).toBe(true);
    expect(status.dirty).toBe(false);
    expect(status.stagedCount).toBe(0);
    expect(status.modifiedCount).toBe(0);
    expect(status.untrackedCount).toBe(0);
  });

  it('counts staged, modified, and untracked files accurately', async () => {
    const dir = makeTempDir();
    initRepo(dir);

    // Stage a new file
    writeFileSync(join(dir, 'staged.ts'), 'export const a = 1;\n', 'utf8');
    git(dir, 'add', 'staged.ts');

    // Modify a tracked file without staging
    writeFileSync(join(dir, 'README.md'), '# Updated\n', 'utf8');

    // Add an untracked file
    writeFileSync(join(dir, 'untracked.txt'), 'hello\n', 'utf8');

    const status = await getGitStatus(dir);
    expect(status.isRepo).toBe(true);
    expect(status.branch).toBe('main');
    expect(status.dirty).toBe(true);
    expect(status.stagedCount).toBe(1);
    expect(status.modifiedCount).toBe(1);
    expect(status.untrackedCount).toBe(1);
  });

  it('counts a file that is both staged and modified in both buckets', async () => {
    const dir = makeTempDir();
    initRepo(dir);

    writeFileSync(join(dir, 'README.md'), '# Staged version\n', 'utf8');
    git(dir, 'add', 'README.md');
    writeFileSync(join(dir, 'README.md'), '# Working version\n', 'utf8');

    const status = await getGitStatus(dir);
    expect(status.dirty).toBe(true);
    expect(status.stagedCount).toBe(1);
    expect(status.modifiedCount).toBe(1);
    expect(status.untrackedCount).toBe(0);
  });
});

describe('getStagedOrWorkingDiff', () => {
  it('returns empty string for non-repo and clean repo', async () => {
    const nonRepo = makeTempDir('samcode-nonrepo-diff-');
    expect(await getStagedOrWorkingDiff(nonRepo)).toBe('');

    const repo = makeTempDir();
    initRepo(repo);
    expect(await getStagedOrWorkingDiff(repo)).toBe('');
  });

  it('returns working-tree diff when nothing is staged', async () => {
    const dir = makeTempDir();
    initRepo(dir);
    writeFileSync(join(dir, 'README.md'), '# Working tree edit\n', 'utf8');

    const diff = await getStagedOrWorkingDiff(dir);
    expect(diff).toContain('Working tree edit');
  });

  it('prefers staged diff over working-tree diff when staged is non-empty', async () => {
    const dir = makeTempDir();
    initRepo(dir);

    writeFileSync(join(dir, 'README.md'), '# Staged edit\n', 'utf8');
    git(dir, 'add', 'README.md');
    writeFileSync(join(dir, 'README.md'), '# Unstaged follow-up\n', 'utf8');

    const diff = await getStagedOrWorkingDiff(dir);
    expect(diff).toContain('Staged edit');
    expect(diff).not.toContain('Unstaged follow-up');
  });

  it('caps returned diff to maxChars', async () => {
    const dir = makeTempDir();
    initRepo(dir);

    writeFileSync(join(dir, 'big.txt'), 'x'.repeat(500), 'utf8');
    git(dir, 'add', 'big.txt');

    const diff = await getStagedOrWorkingDiff(dir, 50);
    expect(diff.length).toBe(50);
    expect(await getStagedOrWorkingDiff(dir, 0)).toBe('');
  });
});

describe('draftCommitMessage', () => {
  it('detects test type from test paths (including Windows separators)', () => {
    const msg = draftCommitMessage('', ['packages\\core\\test\\git\\git.test.ts']);
    expect(msg.startsWith('test: ')).toBe(true);
    expect(msg.length).toBeLessThanOrEqual(72);
  });

  it('detects docs type from documentation paths', () => {
    const msg = draftCommitMessage('', ['README.md', 'docs/guide.md']);
    expect(msg.startsWith('docs: ')).toBe(true);
    expect(msg.length).toBeLessThanOrEqual(72);
  });

  it('detects chore type from config paths and empty input', () => {
    expect(draftCommitMessage('', ['package.json', 'tsconfig.json']).startsWith('chore: ')).toBe(true);
    expect(draftCommitMessage('').startsWith('chore: ')).toBe(true);
  });

  it('detects fix type from diff content', () => {
    const diff = [
      'diff --git a/src/parser.ts b/src/parser.ts',
      '--- a/src/parser.ts',
      '+++ b/src/parser.ts',
      '@@ -1,2 +1,2 @@',
      '-// broken check',
      '+// fix crash when input is empty',
    ].join('\n');
    const msg = draftCommitMessage(diff);
    expect(msg.startsWith('fix: ')).toBe(true);
    expect(msg).toContain('parser.ts');
  });

  it('detects refactor type from diff content', () => {
    const diff = [
      'diff --git a/src/service.ts b/src/service.ts',
      '--- a/src/service.ts',
      '+++ b/src/service.ts',
      '@@ -1,2 +1,2 @@',
      '-function oldHelper() {}',
      '+// refactor: rename helper to clarify intent',
    ].join('\n');
    const msg = draftCommitMessage(diff);
    expect(msg.startsWith('refactor: ')).toBe(true);
  });

  it('detects feat type for new exported functions', () => {
    const diff = [
      'diff --git a/src/git/index.ts b/src/git/index.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/git/index.ts',
      '@@ -0,0 +1,3 @@',
      '+export function getGitStatus() {',
      '+  return { isRepo: false };',
      '+}',
    ].join('\n');
    const msg = draftCommitMessage(diff);
    expect(msg.startsWith('feat: ')).toBe(true);
  });

  it('never exceeds 72 characters', () => {
    const longName = `packages/core/src/${'very-long-segment-'.repeat(8)}file.ts`;
    const msg = draftCommitMessage('', [longName]);
    expect(msg.length).toBeLessThanOrEqual(72);
    expect(msg.endsWith('...')).toBe(true);
  });
});
