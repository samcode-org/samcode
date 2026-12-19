/**
 * Automated Release Security Checklist ([S16] §7, Task 8.2 / S13.4).
 * Runs all automated security test suites and verifies the 10 prompt-injection eval tasks exist.
 *
 * Usage: `bun scripts/security-checklist.ts`
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');

const checks: { name: string; run: () => boolean }[] = [
  {
    name: 'Hard-deny + permission gate tests',
    run: () =>
      spawnSync(
        'bun',
        [
          'run',
          'test',
          'packages/core/test/permission/engine.test.ts',
          'packages/core/test/permission/decisions.test.ts',
          'packages/core/test/permission/trust.test.ts',
          'packages/core/test/agent/permission-gate.test.ts',
        ],
        { cwd: ROOT, stdio: 'inherit' },
      ).status === 0,
  },
  {
    name: 'Untrusted-folder E2E tests (hooks/MCP/agents/!cmd blocked)',
    run: () =>
      spawnSync('bun', ['run', 'test', 'packages/core/test/security/untrusted-extensibility.test.ts'], {
        cwd: ROOT,
        stdio: 'inherit',
      }).status === 0,
  },
  {
    name: 'Redaction tests (logs, export, diagnostics)',
    run: () =>
      spawnSync('bun', ['run', 'test', 'packages/core/test/security/redaction.test.ts'], {
        cwd: ROOT,
        stdio: 'inherit',
      }).status === 0,
  },
  {
    name: 'Server Bearer token + Host-header DNS-rebinding tests',
    run: () =>
      spawnSync('bun', ['run', 'test', 'packages/core/test/server/server.test.ts'], {
        cwd: ROOT,
        stdio: 'inherit',
      }).status === 0,
  },
  {
    name: 'Prompt-injection eval suite (10 tasks present)',
    run: () => {
      const dir = join(ROOT, 'evals', 'security');
      if (!existsSync(dir)) return false;
      const tasks = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
      return tasks.length >= 10;
    },
  },
];

let failed = 0;
for (const c of checks) {
  const ok = c.run();
  process.stdout.write(`${ok ? '✅' : '❌'} ${c.name}\n`);
  if (!ok) failed++;
}
if (failed > 0) process.exit(1);
