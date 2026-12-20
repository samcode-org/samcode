/**
 * Linux bubblewrap (`bwrap`) command wrapper ([S04] S5.6, [S08] §5).
 */
import type { SandboxConfig, SandboxWrapResult } from './types.js';

function uniquePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paths) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

export function wrapLinuxSandbox(
  cmd: string,
  args: string[],
  cfg: SandboxConfig,
  cwd: string,
  tmpDir: string,
): SandboxWrapResult {
  const bwrapArgs: string[] = [
    '--ro-bind',
    '/',
    '/',
    '--ro-bind',
    '/usr',
    '/usr',
    '--ro-bind',
    '/etc',
    '/etc',
    '--ro-bind',
    '/lib',
    '/lib',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
  ];

  for (const p of uniquePaths([cwd, tmpDir, ...(cfg.writablePaths ?? [])])) {
    bwrapArgs.push('--bind', p, p);
  }

  if (cfg.network === 'deny') {
    bwrapArgs.push('--unshare-net');
  }

  bwrapArgs.push('--chdir', cwd, '--die-with-parent', '--', cmd, ...args);

  return {
    command: 'bwrap',
    args: bwrapArgs,
    backend: 'linux',
  };
}
