/**
 * Docker fallback sandbox wrapper ([S04] S5.6, [S08] §5).
 */
import type { SandboxConfig, SandboxWrapResult } from './types.js';

export const DEFAULT_SANDBOX_DOCKER_IMAGE = 'alpine:latest';

export function wrapDockerSandbox(cmd: string, args: string[], cfg: SandboxConfig, cwd: string): SandboxWrapResult {
  const dockerArgs: string[] = ['run', '--rm', '-i', '-v', `${cwd}:/work`, '-w', '/work'];

  if (cfg.network === 'deny') {
    dockerArgs.push('--network', 'none');
  }

  for (const p of cfg.writablePaths ?? []) {
    if (!p || p === cwd) continue;
    dockerArgs.push('-v', `${p}:${p}`);
  }

  dockerArgs.push(cfg.dockerImage ?? DEFAULT_SANDBOX_DOCKER_IMAGE, cmd, ...args);

  return {
    command: 'docker',
    args: dockerArgs,
    backend: 'docker',
  };
}
