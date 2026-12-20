import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBashTool } from '../../src/tool/bash/index.js';
import { stripAnsi } from '../../src/tool/bash/process.js';
import { commandEnv, resolveShell } from '../../src/tool/bash/shell.js';
import { bashKillTool } from '../../src/tool/bash_kill/index.js';
import { bashOutputTool } from '../../src/tool/bash_output/index.js';
import { harness } from '../agent/harness.js';
import { tempProject } from '../fixtures.js';
import { text, toolCall } from '../mock-model.js';
import { toolEnv } from './ctx.js';

const posixOnly = process.platform === 'win32' ? it.skip : it;
const bash = createBashTool({ shell: { unix: '/bin/sh' } });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitFor = async (cond: () => boolean, ms = 5_000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  return cond();
};

describe('S4.4 AC1 — streaming, ANSI, truncation', () => {
  posixOnly('streams chunks while running; the model copy has no ANSI codes', async () => {
    const env = toolEnv();
    const seen: { chunk: string; at: number }[] = [];
    env.ctx.onOutput = (chunk) => seen.push({ chunk, at: Date.now() });
    const started = Date.now();
    const r = await bash.execute({ command: "printf '\\033[31mred\\033[0m\\n'; sleep 0.4; echo done" }, env.ctx);
    expect(r).toEqual({ output: 'red\ndone', isError: false, meta: { exitCode: 0 } });
    expect(seen[0]?.chunk).toBe('\u001b[31mred\u001b[0m\n');
    expect((seen[0]?.at ?? 0) - started).toBeLessThan(350);
    expect(stripAnsi('50%\r100%\r\nok\u001b[2K')).toBe('100%\nok');
  });

  posixOnly('non-interactive env; stdin is empty; exit codes kept', async () => {
    const env = toolEnv();
    const r = await bash.execute(
      { command: 'echo $CI $GIT_PAGER $PAGER $GIT_EDITOR $npm_config_yes; cat; echo end' },
      env.ctx,
    );
    expect(r.output).toBe('1 cat cat true true\nend');
    expect(await bash.execute({ command: 'false' }, env.ctx)).toEqual({
      output: '(no output)\n(exit code 1)',
      isError: true,
      meta: { exitCode: 1 },
    });
    expect((await bash.execute({ command: 'echo x; exit 7' }, env.ctx)).meta).toEqual({ exitCode: 7 });
    expect(commandEnv({ A: '1' })).toEqual({
      A: '1',
      CI: '1',
      GIT_PAGER: 'cat',
      PAGER: 'cat',
      GIT_EDITOR: 'true',
      npm_config_yes: 'true',
      GIT_TERMINAL_PROMPT: '0',
    });
  });

  posixOnly('long output reaches the model cut to head/tail with the full log saved (dispatch)', async () => {
    const h = harness([toolCall('bash', { command: 'seq 1 20000' }), text('ok')]);
    await h.run('go');
    const part = h.session.messages.flatMap((m) => m.parts).find((p) => p.type === 'tool_call');
    expect(part?.type === 'tool_call' && part.meta?.truncatedPath).toBeTruthy();
    expect(part?.type === 'tool_call' && part.output?.length).toBeLessThan(31_000);
  });
});

describe('S4.4 AC2 — cd persists within a session', () => {
  posixOnly('cd carries to the next call; a deleted folder falls back to the project', async () => {
    const env = toolEnv({ 'sub/inner/x.txt': '' });
    const root = realpathSync(env.project.dir);
    const first = await bash.execute({ command: 'cd sub && echo moved' }, env.ctx);
    expect(first.output).toBe(`moved\n(working folder: ${join(env.project.dir, 'sub')})`);
    expect((await bash.execute({ command: 'pwd -P' }, env.ctx)).output.split('\n')[0]).toBe(join(root, 'sub'));
    await bash.execute({ command: 'cd inner' }, env.ctx);
    rmSync(env.project.path('sub'), { recursive: true });
    const after = await bash.execute({ command: 'pwd -P' }, env.ctx);
    expect(after.output.split('\n')).toEqual([
      `(The previous working folder ${join(env.project.dir, 'sub', 'inner')} no longer exists; ran in the project folder.)`,
      root,
    ]);
    // Another session keeps its own folder.
    const other = toolEnv();
    expect((await bash.execute({ command: 'pwd -P' }, other.ctx)).output).toBe(realpathSync(other.project.dir));
  });
});

describe('S4.4 AC3 — timeout kills the process group', () => {
  posixOnly('the result says it timed out and child processes are gone', async () => {
    const env = toolEnv();
    const t0 = Date.now();
    const r = await bash.execute({ command: 'sleep 30 & echo $! > child.pid; wait', timeout_ms: 300 }, env.ctx);
    expect(Date.now() - t0).toBeLessThan(2_500);
    expect(r.isError).toBe(true);
    expect(r.output).toMatch(/\(timed out after 300 ms; the command and its child processes were killed\)$/);
    const pid = Number(env.project.read('child.pid'));
    expect(await waitFor(() => !alive(pid))).toBe(true);
  });

  posixOnly(
    'a process that ignores SIGTERM gets SIGKILL after 3 s',
    async () => {
      const env = toolEnv();
      const r = await bash.execute(
        { command: "trap '' TERM; echo $$ > me.pid; while :; do sleep 0.1; done", timeout_ms: 200 },
        env.ctx,
      );
      expect(r.output).toMatch(/timed out/);
      const pid = Number(env.project.read('me.pid'));
      expect(await waitFor(() => !alive(pid), 6_000)).toBe(true);
    },
    10_000,
  );

  posixOnly('an interrupt (abort signal) kills the command', async () => {
    const env = toolEnv();
    const ac = new AbortController();
    env.ctx.signal = ac.signal;
    setTimeout(() => ac.abort(), 200);
    const r = await bash.execute({ command: 'sleep 30' }, env.ctx);
    expect(r.output).toBe('(no output)\n(interrupted by the user; the command was killed)');
  });
});

describe('S4.4 AC4 — background commands', () => {
  posixOnly(
    'returns an id; bash_output gives new output; bash_kill stops it; session close kills the rest',
    async () => {
      const env = toolEnv();
      const started = await bash.execute(
        { command: 'echo first; sleep 0.3; echo second; sleep 30', background: true },
        env.ctx,
      );
      expect(started.output).toMatch(/^Started bash_1 \(pid \d+\) in the background: echo first/);
      expect(started.meta).toEqual({ id: 'bash_1' });
      await new Promise((r) => setTimeout(r, 150));
      expect((await bashOutputTool.execute({ id: 'bash_1' }, env.ctx)).output).toBe('first\n(bash_1 is still running)');
      await new Promise((r) => setTimeout(r, 400));
      expect((await bashOutputTool.execute({ id: 'bash_1' }, env.ctx)).output).toBe(
        'second\n(bash_1 is still running)',
      );
      expect((await bashOutputTool.execute({ id: 'bash_1' }, env.ctx)).output).toBe(
        '(no new output)\n(bash_1 is still running)',
      );
      expect(await bashKillTool.execute({ id: 'bash_1' }, env.ctx)).toEqual({ output: 'Stopped bash_1.' });
      expect((await bashOutputTool.execute({ id: 'bash_1' }, env.ctx)).output).toMatch(
        /^\(no new output\)\n\(bash_1 is exited with code/,
      );
      expect((await bashOutputTool.execute({ id: 'nope' }, env.ctx)).output).toBe(
        'No background command "nope". Known: bash_1.',
      );

      await bash.execute({ command: 'echo $$ > bg.pid; sleep 30', background: true }, env.ctx);
      expect(
        await waitFor(() => existsSync(env.project.path('bg.pid')) && env.project.read('bg.pid').trim() !== ''),
      ).toBe(true);
      const pid = Number(env.project.read('bg.pid'));
      expect(alive(pid)).toBe(true);
      env.session.close();
      expect(await waitFor(() => !alive(pid))).toBe(true);
    },
  );
});

describe('shell resolution ([S10] §2 shell)', () => {
  it('unix: $SHELL when POSIX-compatible, else bash/sh; explicit path wins', () => {
    expect(resolveShell({}, { SHELL: '/bin/sh' }, 'darwin').file).toBe('/bin/sh');
    expect(resolveShell({}, { SHELL: '/opt/homebrew/bin/fish' }, 'linux').file).toMatch(/^\/bin\/(ba)?sh$/);
    expect(resolveShell({ unix: '/bin/sh' }, { SHELL: '/bin/zsh' }, 'linux').file).toBe('/bin/sh');
    expect(resolveShell({}, {}, 'linux').args('x')).toEqual(['-c', 'x']);
  });

  it('windows: pwsh on PATH → powershell; git-bash; cmd', () => {
    const p = tempProject();
    mkdirSync(p.path('bin'));
    writeFileSync(p.path('bin/pwsh.exe'), '');
    chmodSync(p.path('bin/pwsh.exe'), 0o755);
    const env = { PATH: p.path('bin'), ProgramFiles: p.path('pf') };
    expect(resolveShell({}, env, 'win32')).toMatchObject({ kind: 'pwsh', file: join(p.path('bin'), 'pwsh.exe') });
    expect(resolveShell({ windows: 'pwsh' }, { PATH: '' }, 'win32').file).toBe('powershell.exe');
    expect(resolveShell({ windows: 'powershell' }, env, 'win32').file).toBe('powershell.exe');
    mkdirSync(p.path('pf/Git/bin'), { recursive: true });
    writeFileSync(p.path('pf/Git/bin/bash.exe'), '');
    expect(resolveShell({ windows: 'git-bash' }, env, 'win32')).toMatchObject({
      kind: 'git-bash',
      file: join(p.path('pf'), 'Git', 'bin', 'bash.exe'),
    });
    expect(resolveShell({ windows: 'cmd' }, { ComSpec: 'C:\\Windows\\cmd.exe' }, 'win32')).toMatchObject({
      kind: 'cmd',
      verbatim: true,
    });
  });
});

describe('long or noisy commands never hang the turn', () => {
  posixOnly('finishes soon after exit even if a child keeps the output pipe open', async () => {
    const env = toolEnv();
    const started = Date.now();
    // The backgrounded sleep inherits stdout, so the pipe would stay open for 30 s.
    const r = await bash.execute({ command: '(sleep 30 &); echo scanned' }, env.ctx);
    expect(r.output.split('\n')[0]).toBe('scanned');
    expect(r.isError).toBe(false);
    expect(Date.now() - started).toBeLessThan(6_000);
  });

  posixOnly('batches a flood of output into a few UI updates', async () => {
    const env = toolEnv();
    let calls = 0;
    let chars = 0;
    env.ctx.onOutput = (chunk) => {
      calls++;
      chars += chunk.length;
    };
    const r = await bash.execute(
      { command: 'i=0; while [ $i -lt 20000 ]; do echo "file $i"; i=$((i+1)); done' },
      env.ctx,
    );
    expect(r.isError).toBe(false);
    expect(r.output.split('\n').at(-1)).toBe('file 19999');
    expect(chars).toBeGreaterThan(0);
    expect(calls).toBeLessThan(200);
  });
});
