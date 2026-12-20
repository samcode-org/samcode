/**
 * Git awareness and `/commit` helper ([S04] S9.3, [S13] §6, [S02] §6 rule 2).
 *
 * Read-only helpers for inspecting repository status, reading staged or
 * working-tree diffs, and drafting a deterministic Conventional Commit
 * subject line. Never commits, stages, or pushes automatically.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 5_000;
const STATUS_MAX_BUFFER = 1024 * 1024;
const DIFF_MAX_BUFFER = 10 * 1024 * 1024;
const DEFAULT_MAX_DIFF_CHARS = 30_000;
const MAX_SUBJECT_LENGTH = 72;

export type ConventionalCommitType = 'feat' | 'fix' | 'test' | 'docs' | 'chore' | 'refactor';

export interface GitStatusInfo {
  isRepo: boolean;
  branch?: string;
  dirty: boolean;
  stagedCount: number;
  modifiedCount: number;
  untrackedCount: number;
}

const NOT_A_REPO: GitStatusInfo = {
  isRepo: false,
  dirty: false,
  stagedCount: 0,
  modifiedCount: 0,
  untrackedCount: 0,
};

function gitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };
}

async function runGit(
  cwd: string,
  args: readonly string[],
  maxBuffer: number,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', [...args], {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer,
      windowsHide: true,
      env: gitEnv(),
      encoding: 'utf8',
      ...(signal ? { signal } : {}),
    });
    return stdout;
  } catch {
    return undefined;
  }
}

/**
 * Inspect git repository status without ever throwing.
 * Safe when `cwd` is not a git repo, has an unborn HEAD, or `git` is missing.
 */
export async function getGitStatus(cwd: string, signal?: AbortSignal): Promise<GitStatusInfo> {
  const statusOutput = await runGit(cwd, ['status', '--porcelain'], STATUS_MAX_BUFFER, signal);
  if (statusOutput === undefined) {
    return { ...NOT_A_REPO };
  }

  let stagedCount = 0;
  let modifiedCount = 0;
  let untrackedCount = 0;

  for (const rawLine of statusOutput.split(/\r?\n/)) {
    if (rawLine.length < 2) continue;
    const x = rawLine[0]!;
    const y = rawLine[1]!;

    if (x === '?' && y === '?') {
      untrackedCount += 1;
    } else if (x === '!' && y === '!') {
      continue;
    } else {
      if (x !== ' ' && x !== '?') stagedCount += 1;
      if (y !== ' ' && y !== '?') modifiedCount += 1;
    }
  }

  const branchOutput = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], STATUS_MAX_BUFFER, signal);
  const branch = branchOutput?.trim() || undefined;
  const dirty = stagedCount > 0 || modifiedCount > 0 || untrackedCount > 0;

  return {
    isRepo: true,
    ...(branch ? { branch } : {}),
    dirty,
    stagedCount,
    modifiedCount,
    untrackedCount,
  };
}

/**
 * Return the staged diff (`git diff --cached`) if non-empty, otherwise the
 * working-tree diff (`git diff`), capped to `maxChars`.
 * Never throws; returns an empty string on error or non-repo directories.
 */
export async function getStagedOrWorkingDiff(
  cwd: string,
  maxChars = DEFAULT_MAX_DIFF_CHARS,
  signal?: AbortSignal,
): Promise<string> {
  if (maxChars <= 0) return '';

  const maxBuffer = Math.max(DIFF_MAX_BUFFER, maxChars * 2);
  const staged = await runGit(cwd, ['diff', '--cached'], maxBuffer, signal);
  if (staged !== undefined && staged.length > 0) {
    return staged.length > maxChars ? staged.slice(0, maxChars) : staged;
  }

  const working = await runGit(cwd, ['diff'], maxBuffer, signal);
  if (working === undefined || working.length === 0) return '';
  return working.length > maxChars ? working.slice(0, maxChars) : working;
}

const TEST_PATH_RE = /(?:^|\/)(?:tests?|__tests__|specs?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const DOCS_PATH_RE =
  /\.(?:md|mdx|rst|txt)$|(?:^|\/)(?:docs?\/|(?:readme|changelog|contributing|license)(?:\.[^/]+)?$)/i;
const CHORE_PATH_RE =
  /(?:^|\/)(?:\.github\/|\.changeset\/|package\.json$|package-lock\.json$|bun\.lockb?$|yarn\.lock$|pnpm-lock\.yaml$|tsconfig[^/]*\.json$|\.eslintrc[^/]*$|eslint\.config\.[^/]+$|prettier[^/]*$|biome\.json$|dockerfile$|\.gitignore$|\.env\.example$)/i;

const FIX_DIFF_RE = /\b(?:fix(?:es|ed|ing)?|bug|hotfix|patch|crash|regression|typo|broken)\b/i;
const REFACTOR_DIFF_RE = /\b(?:refactor(?:s|ed|ing)?|rename[ds]?|extract(?:s|ed|ing)?|cleanup|simplify|reorganize)\b/i;
const FEAT_DIFF_RE = /^new file mode\b|^\+\s*export\s+(?:async\s+)?(?:function|class|const|interface|type|enum)\b/im;

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .trim();
}

function extractFilesFromDiff(diff: string): string[] {
  const seen = new Set<string>();
  const diffHeaderRe = /^diff --git a\/(.+?) b\/(.+?)$/gm;
  for (let match = diffHeaderRe.exec(diff); match !== null; match = diffHeaderRe.exec(diff)) {
    const target = normalizePath(match[2] ?? match[1] ?? '');
    if (target && target !== '/dev/null') seen.add(target);
  }
  return [...seen];
}

function detectCommitType(diff: string, files: readonly string[]): ConventionalCommitType {
  if (files.length > 0) {
    const allTest = files.every((f) => TEST_PATH_RE.test(f));
    if (allTest) return 'test';

    const allDocs = files.every((f) => DOCS_PATH_RE.test(f));
    if (allDocs) return 'docs';

    const allChore = files.every((f) => CHORE_PATH_RE.test(f));
    if (allChore) return 'chore';
  }

  const changedLines = diff
    .split(/\r?\n/)
    .filter(
      (line) => (line.startsWith('+') && !line.startsWith('+++')) || (line.startsWith('-') && !line.startsWith('---')),
    )
    .join('\n');
  const signalText = changedLines || diff;

  if (FIX_DIFF_RE.test(signalText)) return 'fix';
  if (REFACTOR_DIFF_RE.test(signalText)) return 'refactor';
  if (FEAT_DIFF_RE.test(diff)) return 'feat';

  if (files.length > 0) {
    const testCount = files.filter((f) => TEST_PATH_RE.test(f)).length;
    const docsCount = files.filter((f) => DOCS_PATH_RE.test(f)).length;
    const choreCount = files.filter((f) => CHORE_PATH_RE.test(f)).length;
    const majority = files.length / 2;
    if (testCount > majority) return 'test';
    if (docsCount > majority) return 'docs';
    if (choreCount > majority) return 'chore';
    return 'feat';
  }

  return 'chore';
}

function buildSummary(type: ConventionalCommitType, files: readonly string[]): string {
  const verb: Record<ConventionalCommitType, string> = {
    feat: 'add',
    fix: 'fix',
    test: 'update tests for',
    docs: 'update',
    chore: 'update',
    refactor: 'refactor',
  };

  if (files.length === 0) {
    return `${verb[type]} changes`;
  }

  if (files.length === 1) {
    const name = files[0]!.split('/').pop() || files[0]!;
    if (type === 'test') return `update ${name}`;
    return `${verb[type]} ${name}`;
  }

  const firstDir = files[0]!.split('/')[0] ?? '';
  const allSameDir = firstDir.length > 0 && files.every((f) => f.startsWith(`${firstDir}/`));
  if (allSameDir && files.length <= 5) {
    return `${verb[type]} ${files.length} files in ${firstDir}`;
  }
  return `${verb[type]} ${files.length} files`;
}

/**
 * Deterministic Conventional Commit fallback subject generator.
 * Always returns a concise single-line subject ≤ 72 characters.
 * Does not perform any git side effects.
 */
export function draftCommitMessage(diff: string, files?: readonly string[]): string {
  const normalizedFiles =
    files && files.length > 0
      ? [...new Set(files.map(normalizePath).filter((f) => f.length > 0))]
      : extractFilesFromDiff(diff);

  const type = detectCommitType(diff, normalizedFiles);
  const summary = buildSummary(type, normalizedFiles).replace(/\s+/g, ' ').replace(/\.+$/, '').trim();

  const subject = `${type}: ${summary}`;
  if (subject.length <= MAX_SUBJECT_LENGTH) return subject;
  return subject.slice(0, MAX_SUBJECT_LENGTH - 3).trimEnd() + '...';
}
