/**
 * `AgentRunner` ([S07] §1, [S04] S3.2 + S2.6): one turn = user message, then model steps until
 * the model stops asking for tools, `maxSteps` is reached, the user interrupts or an error ends it.
 * Retries (`provider/retry.ts`), fallback models, the context-length hook and reasoning options
 * are applied per step. Drives the session's turn state machine ([S05] §7.1).
 */

import type { Message, ModelRef, Usage, UserInput } from '../api/types.js';
import { ContextBuilder, messagesAfterCompaction } from '../context/builder.js';
import { estimateActiveTokens } from '../context/compactor.js';
import { MentionResolver } from '../context/mentions.js';
import { TokenEstimator } from '../context/tokens.js';
import { budgetNote } from '../cost/budget.js';
import { parseModelRef } from '../provider/model-ref.js';
import { classifyError, isNetworkError, withRetry } from '../provider/retry.js';
import type { Session } from '../session/session.js';
import { generateSessionTitle } from '../session/title.js';
import { defaultTools, ToolRegistry } from '../tool/registry.js';
import { isSamCodeError, SamCodeError } from '../util/errors.js';
import { newId } from '../util/id.js';
import { dispatchTools } from './dispatch.js';
import { AgentRegistry, assertModelAllowedForAgent, isToolAllowedForAgent } from './registry.js';
import { RepetitionDetector, stuckMessage } from './repetition.js';
import { observedCalls, wrapAgentPermissions, zeroUsage } from './runner-helpers.js';
import { type AgentRunnerOptions, DEFAULT_MAX_STEPS, type TurnResult } from './runner-options.js';
import type { StepResult } from './step.js';
import { runAgentStep } from './step-context.js';

export { type AgentRunnerOptions, DEFAULT_MAX_STEPS, type TurnResult } from './runner-options.js';

export class AgentRunner {
  readonly #o: AgentRunnerOptions;
  readonly #tools: ToolRegistry;
  readonly #agents: AgentRegistry;
  readonly #context: ContextBuilder;
  readonly #mentions: MentionResolver;
  readonly #tokens: TokenEstimator;
  readonly #noticed = new Set<string>();
  #lastRawEstimate = 0;

  constructor(options: AgentRunnerOptions) {
    this.#o = options;
    this.#tools = options.tools ?? new ToolRegistry(defaultTools());
    this.#agents = options.agents ?? new AgentRegistry();
    this.#context =
      options.contextBuilder ??
      new ContextBuilder({
        cwd: options.cwd,
        ...(options.now ? { now: options.now } : {}),
        ...(options.shell ? { shell: options.shell } : {}),
        ...(options.ignore ? { ignore: options.ignore } : {}),
      });
    this.#mentions = new MentionResolver({
      cwd: options.cwd,
      permissions: options.permissions,
      ...(options.askPermission ? { askPermission: options.askPermission } : {}),
      ...(options.cancelAsk ? { cancelAsk: options.cancelAsk } : {}),
      ...(options.bus ? { bus: options.bus } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
    this.#tokens = options.tokens ?? new TokenEstimator();
  }

  async runTurn(
    session: Session,
    input: UserInput,
    signal: AbortSignal,
    turnId: string = newId('turn'),
  ): Promise<TurnResult> {
    const o = this.#o;
    const emit = o.bus ? o.bus.emit.bind(o.bus) : () => {};
    const sid = { sessionId: session.id };
    // The step being streamed, so an interrupt can mark its message.
    let current: { messageId: string; added: () => boolean } | undefined;
    const agent = input.agent ?? session.agent;
    const agentDef = this.#agents.get(agent);
    if (input.reasoning) session.reasoning = input.reasoning;
    const usage = zeroUsage();
    let model: ModelRef = input.model ?? agentDef?.model ?? session.model;
    assertModelAllowedForAgent(agent, o.modelInfo?.(model));
    const effectiveTools = agentDef ? this.#tools.filter((t) => isToolAllowedForAgent(agentDef, t.name)) : this.#tools;
    const effectivePermissions = wrapAgentPermissions(o.permissions, agentDef, o.cwd);
    const fallbacks = [...(o.fallbackModels ?? [])];
    let steps = 0;

    session.turn.transition('streaming');
    const addUser = async (parts: UserInput['parts']) => {
      const vision = o.modelInfo?.(model)?.capabilities.vision ?? false;
      const resolved = await this.#mentions.resolve(parts, {
        sessionId: session.id,
        mode: session.permissionMode,
        vision,
        signal,
      });
      for (const w of resolved.warnings) session.note(w, newId('msg'), agent);
      session.addMessage({
        id: newId('msg'),
        sessionId: session.id,
        role: 'user',
        createdAt: this.#now(),
        agent,
        parts: structuredClone(resolved.parts),
      });
    };
    await addUser(input.parts);
    if (o.hooks) {
      const promptText = input.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
      const hookRes = await o.hooks.run(
        'user_prompt',
        { sessionId: session.id, cwd: o.cwd, prompt: promptText },
        signal,
      );
      if (hookRes.blocked) {
        session.note(`Blocked by user_prompt hook: ${hookRes.reason ?? 'blocked'}`, newId('msg'), agent);
        session.turn.transition('done');
        emit('turn.completed', { turnId, state: 'done', usage: { ...usage } }, sid);
        session.turn.transition('idle');
        session.sync();
        return { turnId, state: 'done', usage, steps: 0 };
      }
      if (hookRes.addedContext.length > 0) {
        const last = session.messages.at(-1);
        if (last && last.role === 'user') {
          last.parts.push({ type: 'text', text: `\n[Hook context]\n${hookRes.addedContext.join('\n')}` });
        }
      }
    }
    /** Messages typed during the turn join the conversation between steps (FR-2.9, [S07] §1). */
    const drainQueuedUserMessages = async (): Promise<boolean> => {
      const queued = session.queuedInputs.splice(0);
      for (const q of queued) await addUser(q.parts);
      return queued.length > 0;
    };

    const finishTurn = (state: TurnResult['state'], error?: SamCodeError, limit?: TurnResult['limit']): TurnResult => {
      // Messages still queued were never sent; clients keep them (the TUI puts them back in the input).
      session.queuedInputs.length = 0;
      session.turn.transition(state);
      if (state === 'error' && error) {
        emit('turn.failed', { turnId, error: { code: error.code, message: error.message, hint: error.hint } }, sid);
      } else if (state !== 'error') {
        emit('turn.completed', { turnId, state, usage: { ...usage } }, sid);
      }
      session.turn.transition('idle');
      session.sync();
      if (o.hooks) {
        void o.hooks.run('stop', { sessionId: session.id, cwd: o.cwd }).catch(() => undefined);
      }
      return { turnId, state, usage, steps, ...(limit ? { limit } : {}), ...(error ? { error } : {}) };
    };

    try {
      const maxSteps = o.maxSteps ?? DEFAULT_MAX_STEPS;
      const repetition = new RepetitionDetector(maxSteps);
      /** Budget check ([S09] §8): a note at 80 %, `budget_exceeded` at 100 %. */
      const overBudget = (): boolean => {
        const status = o.budget?.check(session.id, session.cost.costUsd);
        if (status === undefined || status.state === 'ok') return false;
        session.note(budgetNote(status), newId('msg'), agent);
        return status.state === 'exceeded';
      };
      for (;;) {
        if (overBudget()) return finishTurn('budget_exceeded', undefined, 'budget');
        // Auto-compaction before the step when context usage reaches threshold ([S07] §1, §5).
        if (o.compactor) {
          const active = messagesAfterCompaction(session.messages);
          const info = o.modelInfo?.(model);
          const est = Math.ceil(
            estimateActiveTokens(active, session.prunedCallIds, info?.family) * this.#tokens.factor(model),
          );
          if (o.compactor.shouldCompact(est, model)) {
            await o.compactor.compact(session, { signal });
          }
        }
        steps++;
        // The assistant message is added on its first content, so a fallback switch (and its note)
        // comes before it and the message records the model that actually answered.
        let messageId = newId('msg');
        let added = false;
        const ensureMessage = () => {
          if (added) return;
          added = true;
          session.addMessage({
            id: messageId,
            sessionId: session.id,
            role: 'assistant',
            createdAt: this.#now(),
            agent,
            model,
            parts: [],
          });
        };
        current = { messageId, added: () => added };

        let contextRetried = false;
        let result: StepResult | undefined;
        while (result === undefined) {
          const ref = model;
          try {
            result = await withRetry(
              () =>
                runAgentStep(
                  {
                    options: o,
                    context: this.#context,
                    tokens: this.#tokens,
                    noticed: this.#noticed,
                    setRawEstimate: (n) => {
                      this.#lastRawEstimate = n;
                    },
                  },
                  session,
                  messageId,
                  ref,
                  signal,
                  ensureMessage,
                  turnId,
                  agent,
                  agentDef,
                  effectiveTools,
                ),
              {
                ...o.retry,
                signal,
                onRetry: ({ attempt, of, delayMs, error }) =>
                  emit(
                    'error',
                    {
                      code: 'PROVIDER_RETRY',
                      message: isNetworkError(error)
                        ? `Network problem: can't reach ${parseModelRef(ref)?.provider ?? ref}. Retrying (${attempt}/${of})…`
                        : `Retrying (${attempt}/${of})… ${ref}: ${(error as Error).message ?? String(error)}`,
                      hint: `Waiting ${Math.ceil(delayMs / 1000)} s before the next attempt.${isNetworkError(error) ? ' Check your internet connection.' : ''}`,
                    },
                    sid,
                  ),
              },
            );
          } catch (err) {
            if (signal.aborted) throw err;
            if (isSamCodeError(err)) throw err;
            const cls = classifyError(err);
            const provider = parseModelRef(ref)?.provider ?? ref;
            const compactor = o.compactor;
            const overflowHandler =
              o.onContextOverflow ??
              (compactor
                ? (s: Session) => compactor.compact(s, { forceSummary: true, signal }).then((r) => r.action !== 'none')
                : undefined);
            if (cls.kind === 'context-length' && !contextRetried && overflowHandler) {
              contextRetried = true;
              // Retry only if something was freed: otherwise the same request would fail again.
              if ((await overflowHandler(session)) !== false) continue;
            }
            if (cls.kind === 'auth') {
              throw new SamCodeError('AUTH_FAILED', `${provider} rejected the API key (HTTP ${cls.status}).`, {
                hint: `Run /login or \`samcode auth login ${provider}\`.`,
                cause: err,
              });
            }
            if (cls.kind === 'context-length') {
              throw new SamCodeError('CONTEXT_TOO_LONG', `The conversation is too long for ${ref}.`, { cause: err });
            }
            const next = cls.kind === 'retryable' ? fallbacks.shift() : undefined;
            if (next !== undefined) {
              model = next;
              if (added) {
                messageId = newId('msg'); // the failed model's partial message stays empty
                added = false;
                current = { messageId, added: () => added };
              }
              session.note(`Switched to fallback model ${next} (${ref} kept failing).`, newId('msg'), agent);
              continue;
            }
            if (isNetworkError(err)) {
              throw new SamCodeError(
                'PROVIDER_NETWORK',
                `Network problem: can't reach ${provider}. ${(err as Error).message ?? String(err)}`,
                {
                  hint: 'Check your internet connection (and any proxy or VPN), then send your message again.',
                  cause: err,
                },
              );
            }
            throw new SamCodeError('PROVIDER_ERROR', `${ref} failed: ${(err as Error).message ?? String(err)}`, {
              cause: err,
            });
          }
        }

        let stepUsage: Usage = result.usage;
        if (o.cost) {
          const { priced: _priced, ...priced } = o.cost.record({
            sessionId: session.id,
            turnId,
            model,
            usage: result.usage,
          });
          stepUsage = priced;
        }
        session.recordUsage(messageId, stepUsage, result.finish);
        if (stepUsage.input > 0 && this.#lastRawEstimate > 0) {
          this.#tokens.calibrate(model, this.#lastRawEstimate, stepUsage.input);
        }
        for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += stepUsage[k];
        current = undefined;

        if (result.calls.length > 0) {
          let asked = false;
          await dispatchTools(
            {
              session,
              messageId,
              turnId,
              agent,
              cwd: o.cwd,
              tools: effectiveTools,
              permissions: effectivePermissions,
              signal,
              ...(o.bus ? { bus: o.bus } : {}),
              ...(o.askPermission ? { askPermission: o.askPermission } : {}),
              ...(o.cancelAsk ? { cancelAsk: o.cancelAsk } : {}),
              ...(o.askUser ? { askUser: o.askUser } : {}),
              ...(o.cancelQuestion ? { cancelQuestion: o.cancelQuestion } : {}),
              ...(o.truncateDir ? { truncateDir: o.truncateDir } : {}),
              ...(o.now ? { now: o.now } : {}),
              ...(o.checkpoints ? { checkpoints: o.checkpoints } : {}),
              ...(o.hooks ? { hooks: o.hooks } : {}),
              onAsk: () => {
                if (!asked) session.turn.transition('tool_pending_permission');
                asked = true;
              },
            },
            result.calls,
            () => session.turn.transition('tool_running'),
          );
          // Lazy nested AGENTS.md loading when `read` reads a file inside a subfolder ([S07] §4).
          if (o.rulesLoader) {
            const msg = session.message(messageId);
            for (const p of msg?.parts ?? []) {
              if (p.type !== 'tool_call' || p.tool !== 'read' || p.state !== 'completed') continue;
              const filePath =
                p.input && typeof p.input === 'object' && 'path' in p.input && typeof p.input.path === 'string'
                  ? p.input.path
                  : undefined;
              if (!filePath) continue;
              const nested = o.rulesLoader.loadNestedFor(filePath, session.loadedRuleDirs);
              for (const entry of nested) {
                const label = entry.untrusted ? `${entry.path} (untrusted folder)` : entry.path;
                session.nestedRules.push(`### Nested Rules: ${label}\n${entry.content.trim()}`);
                session.note(`Loaded nested rules from ${label}`, newId('msg'), agent);
              }
            }
          }
        }
        emit('message.completed', { message: structuredClone(session.message(messageId) as Message) }, sid);
        emit('cost.updated', { totals: { ...session.cost } }, sid);
        session.sync();
        if (signal.aborted) throw signal.reason;
        // The model is done, but the user wrote meanwhile: answer that in the same turn.
        if (result.calls.length === 0 && !(await drainQueuedUserMessages())) {
          if (o.autoTitle && !session.title && !session.parentId) {
            void generateSessionTitle({
              session,
              models: o.models,
              ...(o.smallModel ? { smallModel: o.smallModel } : {}),
              ...(o.cost ? { cost: o.cost } : {}),
            }).catch(() => undefined);
          }
          return finishTurn('done');
        }
        const stuck = repetition.observe(steps, observedCalls(session, messageId, this.#tools));
        if (stuck !== undefined) {
          session.note(stuckMessage(stuck), newId('msg'), agent);
          return finishTurn('done', undefined, 'repetition');
        }
        if (steps >= maxSteps) {
          session.note(`Stopped after ${maxSteps} steps (maxSteps). Send a message to continue.`, newId('msg'), agent);
          return finishTurn('done', undefined, 'max_steps');
        }
        await drainQueuedUserMessages();
        // A step without tool calls (answered a queued message) never left `streaming`.
        if (session.turn.state !== 'streaming') session.turn.transition('streaming');
      }
    } catch (err) {
      if (signal.aborted) {
        // The step kept the partial text; mark its message as interrupted ([S04] S3.3 AC2).
        if (current?.added()) {
          session.recordUsage(current.messageId, zeroUsage(), 'interrupted');
          emit('message.completed', { message: structuredClone(session.message(current.messageId) as Message) }, sid);
        }
        return finishTurn('interrupted');
      }
      const error = isSamCodeError(err)
        ? err
        : new SamCodeError('INTERNAL', (err as Error).message ?? String(err), { cause: err });
      return finishTurn('error', error);
    }
  }

  #now(): string {
    return (this.#o.now?.() ?? new Date()).toISOString();
  }
}
