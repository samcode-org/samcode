/**
 * Backend detection and entry point for bash command sandboxing ([S04] S5.6, [S08] §5, [S16] T1).
 */
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DEFAULT_SANDBOX_DOCKER_IMAGE, wrapDockerSandbox } from './docker.js';
import { wrapLinuxSandbox } from './linux.js';
import { buildMacosProfile, wrapMacosSandbox } from './macos.js';
import type { SandboxBackend, SandboxConfig, SandboxWrapResult } from './types.js';

export { DEFAULT_SANDBOX_DOCKER_IMAGE, buildMacosProfile, wrapDockerSandbox, wrapLinuxSandbox, wrapMacosSandbox };
export type { SandboxBackend, SandboxConfig, SandboxWrapResult };

export interface SandboxDetectOptions {
  platform?: NodeJS.Platform;
  hasCommand?: (name: string) => boolean;
  tmpDir?: string;
}

function defaultHasCommand(name: string): boolean {
  const isWin = process.platform === 'win32';
  const pathEnv = process.env.PATH ?? process.env.Path ?? '';
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of pathEnv.split(isWin ? ';' : delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      if (existsSync(join(dir, name + ext))) return true;
    }
  }
  return false;
}

export function detectSandboxBackend(opts: SandboxDetectOptions = {}): SandboxBackend {
  const platform = opts.platform ?? process.platform;
  const has = opts.hasCommand ?? defaultHasCommand;

  if (platform === 'darwin') {
    if (has('sandbox-exec')) return 'macos';
    if (has('docker')) return 'docker';
    return 'none';
  }
  if (platform === 'linux') {
    if (has('bwrap')) return 'linux';
    if (has('docker')) return 'docker';
    return 'none';
  }
  if (has('docker')) return 'docker';
  return 'none';
}

export function wrapCommandInSandbox(
  command: string,
  args: string[],
  cfg: SandboxConfig,
  cwd: string,
  opts: SandboxDetectOptions = {},
): SandboxWrapResult {
  if (!cfg.enabled) {
    return { command, args, backend: 'none' };
  }

  const platform = opts.platform ?? process.platform;
  const backend = detectSandboxBackend(opts);
  const tmpDir = opts.tmpDir ?? tmpdir();

  switch (backend) {
    case 'macos':
      return wrapMacosSandbox(command, args, cfg, cwd, tmpDir);
    case 'linux':
      return wrapLinuxSandbox(command, args, cfg, cwd, tmpDir);
    case 'docker':
      return wrapDockerSandbox(command, args, cfg, cwd);
    case 'none':
      return {
        command,
        args,
        backend: 'none',
        warning: `Sandbox unavailable: no supported backend found for platform "${platform}".`,
      };
  }
}
