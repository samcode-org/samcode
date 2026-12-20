import { describe, expect, it, vi } from 'vitest';
import type { SessionPermissionMode } from '../../../src/session/session.js';
import { clampSubAgentMode, createTaskTool, type TaskRequest, type TaskResult } from '../../../src/tool/task/index.js';
import { toolEnv } from '../ctx.js';

describe('clampSubAgentMode ([S16] T9)', () => {
  const ordered: SessionPermissionMode[] = ['plan', 'default', 'acceptEdits', 'auto'];

  it('never escalates above parentMode and preserves equal or lower requestedMode', () => {
    for (let p = 0; p < ordered.length; p++) {
      for (let r = 0; r < ordered.length; r++) {
        const parentMode = ordered[p] as SessionPermissionMode;
        const requestedMode = ordered[r] as SessionPermissionMode;
        const expected = r <= p ? requestedMode : parentMode;
        expect(clampSubAgentMode(parentMode, requestedMode)).toBe(expected);
      }
    }
  });
});

describe('createTaskTool ([S04] S10.4, [S08] §2)', () => {
  it('exposes the expected metadata, input schema, and permission key', () => {
    const tool = createTaskTool();
    expect(tool.name).toBe('task');
    expect(tool.category).toBe('meta');
    expect(tool.readOnly).toBe(false);
    expect(tool.permissionKey({ agent: 'research', description: 'Find files', prompt: 'Look in src/' })).toEqual({
      tool: 'read',
      value: 'task:research',
    });

    expect(tool.input.safeParse({ agent: 'research', description: 'd', prompt: 'p' }).success).toBe(true);
    expect(tool.input.safeParse({ agent: '', description: 'd', prompt: 'p' }).success).toBe(false);
    expect(tool.input.safeParse({ agent: 'a', description: '', prompt: 'p' }).success).toBe(false);
    expect(tool.input.safeParse({ agent: 'a', description: 'd', prompt: '' }).success).toBe(false);
  });

  it('returns a graceful error when no runner is configured', async () => {
    const { ctx } = toolEnv();
    const tool = createTaskTool();
    const res = await tool.execute({ agent: 'research', description: 'Inspect', prompt: 'Check repo' }, ctx);
    expect(res).toEqual({
      output: 'Sub-agent runner is not configured.',
      isError: true,
    });
  });

  it('invokes runner with parent session context and signal, and rolls up tokens/costUsd/sessionId into meta', async () => {
    const { ctx, session } = toolEnv();
    session.permissionMode = 'acceptEdits';

    const captured: TaskRequest[] = [];
    const runner = vi.fn(async (req: TaskRequest): Promise<TaskResult> => {
      captured.push(req);
      return {
        output: 'Sub-agent summary',
        tokens: { input: 120, output: 45 },
        costUsd: 0.0025,
        sessionId: 'child-123',
      };
    });

    const tool = createTaskTool(runner);
    const res = await tool.execute(
      { agent: 'research', description: 'Survey tests', prompt: 'Summarize test coverage' },
      ctx,
    );

    expect(runner).toHaveBeenCalledTimes(1);
    expect(captured[0]).toEqual({
      agent: 'research',
      description: 'Survey tests',
      prompt: 'Summarize test coverage',
      parentSessionId: session.id,
      parentPermissionMode: 'acceptEdits',
      signal: ctx.signal,
    });
    expect(res).toEqual({
      output: 'Sub-agent summary',
      meta: {
        tokens: { input: 120, output: 45 },
        costUsd: 0.0025,
        sessionId: 'child-123',
      },
    });
  });

  it('propagates isError and omits meta when runner returns only output', async () => {
    const { ctx } = toolEnv();
    const tool = createTaskTool(async () => ({ output: 'Failed to run', isError: true }));
    const res = await tool.execute({ agent: 'worker', description: 'Run', prompt: 'Do work' }, ctx);
    expect(res).toEqual({ output: 'Failed to run', isError: true });
    expect(res.meta).toBeUndefined();
  });

  it('returns an error without calling runner when ctx.signal is already aborted', async () => {
    const { ctx } = toolEnv();
    const controller = new AbortController();
    controller.abort();
    const runner = vi.fn(async () => ({ output: 'should not run' }));

    const tool = createTaskTool(runner);
    const res = await tool.execute(
      { agent: 'research', description: 'Survey', prompt: 'Read files' },
      { ...ctx, signal: controller.signal },
    );

    expect(runner).not.toHaveBeenCalled();
    expect(res).toEqual({ output: 'Sub-agent task was aborted.', isError: true });
  });
});
