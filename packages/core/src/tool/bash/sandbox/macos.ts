/**
 * macOS Seatbelt (`sandbox-exec`) profile builder and command wrapper ([S04] S5.6, [S08] §5).
 */
import type { SandboxConfig, SandboxWrapResult } from './types.js';

function escapeSeatbeltString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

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

export function buildMacosProfile(cfg: SandboxConfig, cwd: string, tmpDir: string): string {
  const writable = uniquePaths([cwd, tmpDir, ...(cfg.writablePaths ?? [])]);
  const rules: string[] = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    ...writable.map((p) => `(allow file-write* (subpath "${escapeSeatbeltString(p)}"))`),
  ];

  if (cfg.network === 'deny') {
    rules.push('(deny network*)');
  }

  return rules.join('\n');
}

export function wrapMacosSandbox(
  cmd: string,
  args: string[],
  cfg: SandboxConfig,
  cwd: string,
  tmpDir: string,
): SandboxWrapResult {
  const profile = buildMacosProfile(cfg, cwd, tmpDir);
  return {
    command: 'sandbox-exec',
    args: ['-p', profile, cmd, ...args],
    backend: 'macos',
  };
}
