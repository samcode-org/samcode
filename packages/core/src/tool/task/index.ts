/**
 * `task` tool ([S04] S10.4, [S07] §7, [S08] §2, [S16] T9):
 * Delegate a self-contained task to a sub-agent via an injected `TaskRunner`.
 * Sub-agent permission modes are clamped so they can never escalate beyond the parent session.
 */
import { z } from 'zod';
import type { SessionPermissionMode } from '../../session/session.js';
import { defineTool, type ToolDef, type ToolResult } from '../types.js';

export interface TaskResult {
  output: string;
  tokens?: { input: number; output: number };
  costUsd?: number;
  sessionId?: string;
  isError?: boolean;
}

export interface TaskRequest {
  agent: string;
  description: string;
  prompt: string;
  parentSessionId: string;
  parentPermissionMode: SessionPermissionMode;
  signal: AbortSignal;
}

export type TaskRunner = (req: TaskRequest) => Promise<TaskResult>;

const MODE_RANK: Record<SessionPermissionMode, number> = {
  plan: 0,
  default: 1,
  acceptEdits: 2,
  auto: 3,
};

/**
 * Privilege escalation guard ([S16] T9): sub-agent permissions must be <= parent's.
 * Order: `plan < default < acceptEdits < auto`.
 */
export function clampSubAgentMode(
  parentMode: SessionPermissionMode,
  requestedMode: SessionPermissionMode,
): SessionPermissionMode {
  return MODE_RANK[requestedMode] <= MODE_RANK[parentMode] ? requestedMode : parentMode;
}

export function createTaskTool(runner?: TaskRunner): ToolDef {
  return defineTool({
    name: 'task',
    description:
      'Delegate a self-contained task to a sub-agent and return its output. The sub-agent cannot exceed the current session permission mode.',
    input: z.object({
      agent: z.string().min(1).describe('Sub-agent name to invoke.'),
      description: z.string().min(1).describe('Short description of the delegated task.'),
      prompt: z.string().min(1).describe('Self-contained prompt for the sub-agent.'),
    }),
    category: 'meta',
    readOnly: false,
    permissionKey: (i) => ({ tool: 'read', value: `task:${i.agent}` }),
    render: (i, r) => ({
      keyArg: `${i.agent}: ${i.description}`,
      ...(r?.isError ? { summary: 'error' } : {}),
    }),
    async execute(i, ctx): Promise<ToolResult> {
      if (!runner) {
        return { output: 'Sub-agent runner is not configured.', isError: true };
      }
      if (ctx.signal.aborted) {
        return { output: 'Sub-agent task was aborted.', isError: true };
      }
      const result = await runner({
        agent: i.agent,
        description: i.description,
        prompt: i.prompt,
        parentSessionId: ctx.session.id,
        parentPermissionMode: ctx.session.permissionMode,
        signal: ctx.signal,
      });
      const meta: Record<string, unknown> = {};
      if (result.tokens !== undefined) meta.tokens = result.tokens;
      if (result.costUsd !== undefined) meta.costUsd = result.costUsd;
      if (result.sessionId !== undefined) meta.sessionId = result.sessionId;
      return {
        output: result.output,
        ...(Object.keys(meta).length > 0 ? { meta } : {}),
        ...(result.isError ? { isError: true } : {}),
      };
    },
  });
}
