/**
 * One model step ([S07] §1): a single `streamText` call (no automatic multi-step, `maxRetries: 0`).
 * Stream parts become session parts and `message.part.delta` / `tool.requested` events. Parts stay
 * in memory until the step succeeds; then each completed part is persisted once.
 */
import type { LanguageModel, ModelMessage, SystemModelMessage, ToolSet } from 'ai';
import type { ModelRef, ToolCallPart, Usage } from '../api/types.js';
import type { EventBus } from '../bus/bus.js';
import type { ProviderOptions } from '../provider/reasoning.js';
import type { Session } from '../session/session.js';
import type { ToolRegistry } from '../tool/registry.js';
import { toModelMessages } from './history.js';

export interface StepRequest {
  session: Session;
  messageId: string;
  model: LanguageModel;
  modelRef: ModelRef;
  instructions: string | SystemModelMessage | SystemModelMessage[];
  /** Pre-built model messages (from `ContextBuilder`); falls back to `toModelMessages(session.messages)`. */
  messages?: ModelMessage[];
  tools: ToolRegistry;
  providerOptions: ProviderOptions;
  signal: AbortSignal;
  bus?: EventBus;
  /** The model accepts images (tool image attachments are sent only then). */
  vision?: boolean;
  /** Adds the assistant message to the session if it is not there yet (first content, or step end). */
  ensureMessage: () => void;
  /** Abort the attempt as a network failure when the stream is silent this long. Default `STALL_TIMEOUT_MS`. */
  stallTimeoutMs?: number;
}

/**
 * A stream that goes silent this long is treated as a dropped connection: the attempt is aborted
 * with a retryable network error instead of waiting forever (Wi-Fi drops and sleeping laptops
 * often leave the socket open with nothing coming through). Long enough for slow reasoning models.
 * `SAMCODE_STALL_TIMEOUT_MS` overrides it.
 */
export const STALL_TIMEOUT_MS = 180_000;

export class StreamStallError extends Error {
  override name = 'StreamStallError';
  readonly code = 'ETIMEDOUT';
  constructor(ms: number) {
    super(`No data from the provider for ${Math.round(ms / 1000)} s; the connection seems to have dropped.`);
  }
}

function stallTimeout(req: StepRequest): number {
  const env = Number(process.env.SAMCODE_STALL_TIMEOUT_MS);
  return req.stallTimeoutMs ?? (Number.isFinite(env) && env > 0 ? env : STALL_TIMEOUT_MS);
}

export interface StepResult {
  calls: { callId: string; tool: string; input: unknown; invalid?: string; index: number }[];
  usage: Usage;
  finish: 'stop' | 'length' | 'content-filter' | 'tool-calls' | 'error' | 'other';
}

interface SdkUsage {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
  outputTokenDetails?: { reasoningTokens?: number };
}

export function toUsage(u: SdkUsage | undefined): Usage {
  return {
    input: u?.inputTokens ?? 0,
    output: u?.outputTokens ?? 0,
    cacheRead: u?.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheWrite: u?.inputTokenDetails?.cacheWriteTokens ?? 0,
    reasoning: u?.outputTokenDetails?.reasoningTokens ?? 0,
    costUsd: 0,
  };
}

async function sdkTools(tools: ToolRegistry, ref: ModelRef): Promise<ToolSet> {
  const { jsonSchema, tool } = await import('ai');
  const set: ToolSet = {};
  for (const t of tools.modelTools(ref)) {
    // No `execute`: the SDK only reports calls; SamCode validates, asks permission and runs them.
    set[t.name] = tool({ description: t.description, inputSchema: jsonSchema(t.inputSchema as never) });
  }
  return set;
}

/** Interrupted mid-stream: keep the text so far; tool calls that never ran are cancelled ([S04] S3.3). */
function keepPartial(
  req: StepRequest,
  open: Map<string, { index: number; kind: 'text' | 'reasoning'; text: string }>,
  calls: StepResult['calls'],
): void {
  for (const cur of open.values()) {
    req.session.setPart(req.messageId, cur.index, { type: cur.kind, text: cur.text }, { persist: true });
  }
  for (const c of calls) {
    const part: ToolCallPart = {
      type: 'tool_call',
      callId: c.callId,
      tool: c.tool,
      input: c.input,
      state: 'cancelled',
      output: 'Cancelled by the user.',
    };
    req.session.setPart(req.messageId, c.index, part, { persist: true });
  }
}

export async function runStep(req: StepRequest): Promise<StepResult> {
  const { streamText } = await import('ai');
  const { session, messageId, bus } = req;
  const emit = bus ? bus.emit.bind(bus) : () => {};
  const start = session.message(messageId)?.parts.length ?? 0;
  // Watchdog: our own controller, aborted by the user's signal or by a silent stream.
  const stallMs = stallTimeout(req);
  const watch = new AbortController();
  let stalled: StreamStallError | undefined;
  const onUserAbort = () => watch.abort(req.signal.reason);
  if (req.signal.aborted) watch.abort(req.signal.reason);
  else req.signal.addEventListener('abort', onUserAbort, { once: true });
  let idle: NodeJS.Timeout | undefined;
  const kick = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      stalled = new StreamStallError(stallMs);
      watch.abort(stalled);
    }, stallMs);
    idle.unref?.();
  };
  kick();
  const result = streamText({
    model: req.model,
    instructions: req.instructions,
    messages:
      req.messages ??
      toModelMessages(
        session.messages.filter((m) => m.id !== messageId),
        { vision: req.vision ?? false },
      ),
    tools: await sdkTools(req.tools, req.modelRef),
    providerOptions: req.providerOptions as never,
    abortSignal: watch.signal,
    maxRetries: 0,
    // Errors reach us as stream parts and are handled below; the SDK default would console.error
    // them over the TUI (golden rule 7: no console output from library code).
    onError: () => undefined,
  });

  const open = new Map<string, { index: number; kind: 'text' | 'reasoning'; text: string }>();
  const calls: StepResult['calls'] = [];
  let usage: Usage = toUsage(undefined);
  let finish: StepResult['finish'] = 'other';
  let next = start;

  try {
    for await (const part of result.stream) {
      kick();
      switch (part.type) {
        case 'text-delta':
        case 'reasoning-delta': {
          const kind = part.type === 'text-delta' ? 'text' : 'reasoning';
          const key = `${kind}:${part.id}`;
          let cur = open.get(key);
          if (cur === undefined) {
            req.ensureMessage();
            cur = { index: next++, kind, text: '' };
            open.set(key, cur);
          }
          cur.text += part.text;
          session.setPart(messageId, cur.index, { type: kind, text: cur.text }, { persist: false });
          emit('message.part.delta', { messageId, index: cur.index, kind, text: part.text }, { sessionId: session.id });
          break;
        }
        case 'tool-call': {
          req.ensureMessage();
          const index = next++;
          const invalid =
            'invalid' in part && part.invalid
              ? String((part as { error?: unknown }).error ?? 'invalid input')
              : undefined;
          const toolPart: ToolCallPart = {
            type: 'tool_call',
            callId: part.toolCallId,
            tool: part.toolName,
            input: part.input,
            state: 'requested',
          };
          session.setPart(messageId, index, toolPart, { persist: false });
          emit('tool.requested', { messageId, part: structuredClone(toolPart) }, { sessionId: session.id });
          calls.push({
            callId: part.toolCallId,
            tool: part.toolName,
            input: part.input,
            index,
            ...(invalid ? { invalid } : {}),
          });
          break;
        }
        case 'finish-step':
          usage = toUsage(part.usage as SdkUsage);
          finish = (part.finishReason as StepResult['finish']) ?? 'other';
          break;
        case 'error':
          throw stalled ?? part.error;
        case 'abort':
          throw stalled ?? req.signal.reason ?? new DOMException('Aborted', 'AbortError');
        default:
          break;
      }
    }
  } catch (err) {
    if (req.signal.aborted) keepPartial(req, open, calls);
    else session.discardParts(messageId, start);
    throw stalled ?? err;
  } finally {
    clearTimeout(idle);
    req.signal.removeEventListener('abort', onUserAbort);
  }
  if (req.signal.aborted) {
    keepPartial(req, open, calls);
    throw req.signal.reason;
  }
  req.ensureMessage();
  // Persist text and reasoning now; tool-call parts are persisted when they complete.
  for (const cur of open.values()) {
    session.setPart(messageId, cur.index, { type: cur.kind, text: cur.text }, { persist: true });
  }
  return { calls, usage, finish };
}
