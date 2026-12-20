/**
 * Types for OS-level bash command sandboxing ([S04] S5.6, [S08] §5, [S16] T1).
 */

export type SandboxBackend = 'macos' | 'linux' | 'docker' | 'none';

export interface SandboxConfig {
  enabled?: boolean;
  network?: 'allow' | 'deny' | 'ask';
  writablePaths?: string[];
  dockerImage?: string;
}

export interface SandboxWrapResult {
  command: string;
  args: string[];
  backend: SandboxBackend;
  warning?: string;
}
