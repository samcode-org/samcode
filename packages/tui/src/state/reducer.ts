/**
 * UI state from core events ([S05] §6: clients rebuild the UI from events only; [S11] §1).
 *
 * Finished things go to `done` (rendered once by Ink's `<Static>`); the live region holds the
 * streaming assistant message: its parts in order (text, reasoning, tool cards). Leading parts move
 * to `done` as soon as they are finished: a text part when a later part starts, a tool card when
 * the tool ends, everything when the message completes.
 */
import type {
  CostTotals,
  ErrorData,
  Message,
  ModelRef,
  PermissionAnswer,
  SamCodeEvent,
  SamCodeEventDataMap,
  TodoItem,
  ToolCallPart,
  Usage,
} from '@samcode-code/core';
import { t } from '../i18n/en.js';
import { completedBlocksEnd } from './stream-split.js';

export type NoteTone = 'info' | 'success' | 'warning' | 'error';

export type DoneItem =
  | { kind: 'banner'; id: string }
  | { kind: 'user'; id: string; text: string }
  /** `cont`: a later paragraph of a reply already started (no `✦`). */
  | { kind: 'text'; id: string; text: string; cont?: boolean }
  | { kind: 'reasoning'; id: string; chars: number }
  | { kind: 'tool'; id: string; part: ToolCallPart; output: string; expanded?: boolean }
  | { kind: 'note'; id: string; text: string; tone: NoteTone; hint?: string };

export type LivePart =
  /** `committed`: characters of `text` already moved to `done` (finished paragraphs). */
  | { kind: 'text' | 'reasoning'; index: number; text: string; committed?: number }
  | { kind: 'tool'; callId: string; part: ToolCallPart; output: string; expanded?: boolean };

export interface LiveMessage {
  messageId: string;
  parts: LivePart[];
  /** Parts already moved to `done`. */
  flushed: number;
}

export type Dialog =
  | ({ kind: 'permission' } & SamCodeEventDataMap['permission.asked'])
  | ({ kind: 'question' } & SamCodeEventDataMap['question.asked'])
  | { kind: 'model' }
  | { kind: 'agent' }
  | { kind: 'theme' }
  | { kind: 'sessions' }
  | { kind: 'rewind' }
  | { kind: 'login'; mode: 'login' | 'logout'; provider?: string }
  | { kind: 'info'; title: string; body: string }
  | { kind: 'settings' };

export interface UiState {
  sessionId?: string;
  model?: ModelRef;
  done: DoneItem[];
  live?: LiveMessage;
  busy: boolean;
  dialogs: Dialog[];
  todos: TodoItem[];
  cost?: CostTotals;
  /** Tokens sent with the last model request (the context in use), from its `step_finish` usage. */
  contextTokens?: number;
  /** Running counter for app-made item ids. */
  seq: number;
}

export type UiAction =
  | { type: 'event'; event: SamCodeEvent }
  | { type: 'events'; events: SamCodeEvent[] }
  | { type: 'note'; text: string; tone?: NoteTone; hint?: string }
  | { type: 'submitted' }
  | { type: 'session'; sessionId: string; model?: ModelRef }
  | { type: 'model'; model: ModelRef }
  | { type: 'openDialog'; dialog: Dialog }
  | { type: 'closeDialog'; requestId?: string; kind?: Dialog['kind'] }
  | { type: 'answered'; requestId: string; answer?: PermissionAnswer }
  /** Ctrl+E: toggle the last live tool card, or print the last finished one in full. */
  | { type: 'expandLastTool' };

export function initialState(o: { model?: ModelRef; banner?: boolean } = {}): UiState {
  return {
    ...(o.model ? { model: o.model } : {}),
    done: o.banner === false ? [] : [{ kind: 'banner', id: 'banner' }],
    busy: false,
    dialogs: [],
    todos: [],
    seq: 0,
  };
}

const OUTPUT_TAIL = 4000;

/** Dialogs the user opened (not the agent): they stay open when a turn ends. */
const userDialog = (d: Dialog): boolean => d.kind !== 'permission' && d.kind !== 'question';
const FINISHED: ReadonlySet<ToolCallPart['state']> = new Set(['completed', 'failed', 'denied', 'cancelled']);

function textOf(m: Message): string {
  const text = m.parts
    .filter((p) => p.type === 'text' && !p.mention) // @mention contents are for the model, not the bubble
    .map((p) => (p as { text: string }).text)
    .join('\n');
  // Attachments as chips after the text ([S03] §6 `MessageUser`).
  let n = 0;
  const chips = m.parts
    .map((p) => (p.type === 'file' ? `[@${p.path}]` : p.type === 'image' ? `[image ${++n}]` : ''))
    .filter(Boolean)
    .join(' ');
  return [text, chips].filter(Boolean).join(' ');
}

/** Input tokens of the last step of a message (core's `input` includes cached ones): the context in use. */
export function lastRequestTokens(m: { parts: readonly { type: string; usage?: Usage }[] }): number | undefined {
  for (let i = m.parts.length - 1; i >= 0; i--) {
    const u = m.parts[i]?.usage;
    if (m.parts[i]?.type === 'step_finish' && u) return u.input;
  }
  return undefined;
}

function note(s: UiState, text: string, tone: NoteTone = 'info', hint?: string): UiState {
  const item: DoneItem = { kind: 'note', id: `note-${s.seq}`, text, tone, ...(hint ? { hint } : {}) };
  return { ...s, seq: s.seq + 1, done: [...s.done, item] };
}

function partId(live: LiveMessage, p: LivePart): string {
  return p.kind === 'tool' ? `tool-${p.callId}` : `${live.messageId}-${p.kind}-${p.index}`;
}

function toDone(live: LiveMessage, p: LivePart): DoneItem | undefined {
  if (p.kind === 'tool') return { kind: 'tool', id: partId(live, p), part: p.part, output: p.output };
  if (p.kind === 'reasoning')
    return p.text ? { kind: 'reasoning', id: partId(live, p), chars: p.text.length } : undefined;
  const from = p.committed ?? 0;
  const rest = p.text
    .slice(from)
    .replace(/^\s*\n/, '')
    .replace(/\s+$/, '');
  if (!rest.trim()) return undefined;
  return {
    kind: 'text',
    id: from > 0 ? `${partId(live, p)}-${from}` : partId(live, p),
    text: rest,
    ...(from > 0 ? { cont: true } : {}),
  };
}

/**
 * Commit the finished paragraphs of the live text part that is next in line (all parts before it
 * are already in `done`), so the live region stays short while a long reply streams.
 */
function commitParagraphs(s: UiState): UiState {
  const live = s.live;
  const p = live?.parts[live.flushed];
  if (!live || !p || p.kind !== 'text') return s;
  const from = p.committed ?? 0;
  const end = completedBlocksEnd(p.text.slice(from));
  if (end === 0) return s;
  const chunk = p.text
    .slice(from, from + end)
    .replace(/^\s*\n/, '')
    .replace(/\s+$/, '');
  const item: DoneItem | undefined = chunk.trim()
    ? {
        kind: 'text',
        id: from > 0 ? `${partId(live, p)}-${from}` : partId(live, p),
        text: chunk,
        ...(from > 0 ? { cont: true } : {}),
      }
    : undefined;
  const parts = live.parts.map((q, i) => (i === live.flushed ? { ...p, committed: from + end } : q));
  return { ...s, live: { ...live, parts }, done: item ? [...s.done, item] : s.done };
}

/** Move finished leading parts (or all, `all`) of the live message to `done`. */
function flush(s: UiState, all = false): UiState {
  const live = s.live;
  if (!live) return s;
  const moved: DoneItem[] = [];
  let i = live.flushed;
  for (; i < live.parts.length; i++) {
    const p = live.parts[i] as LivePart;
    const finished = all || (p.kind === 'tool' ? FINISHED.has(p.part.state) : i < live.parts.length - 1);
    if (!finished) break;
    const item = toDone(live, p);
    if (item) moved.push(item);
  }
  if (all) return { ...s, live: undefined, done: [...s.done, ...moved] } as UiState;
  if (i === live.flushed) return s;
  return { ...s, live: { ...live, flushed: i }, done: [...s.done, ...moved] };
}

function updateTool(s: UiState, callId: string, fn: (p: LivePart & { kind: 'tool' }) => LivePart): UiState {
  const live = s.live;
  if (!live) return s;
  const parts = live.parts.map((p) => (p.kind === 'tool' && p.callId === callId ? fn(p) : p));
  return { ...s, live: { ...live, parts } };
}

function errorNote(s: UiState, e: ErrorData): UiState {
  return note(s, e.message, 'error', e.hint || undefined);
}

const ASKS: ReadonlySet<string> = new Set([
  'permission.asked',
  'permission.answered',
  'question.asked',
  'question.answered',
]);

function onEvent(s: UiState, e: SamCodeEvent): UiState {
  // Other sessions (sub-agents, /init's explore run) are not shown in the main view, except their
  // permission and question prompts: those wait for an answer, which is routed by request id.
  if (e.sessionId !== undefined && s.sessionId !== undefined && e.sessionId !== s.sessionId && !ASKS.has(e.type))
    return s;
  switch (e.type) {
    case 'message.created': {
      const m = (e.data as SamCodeEventDataMap['message.created']).message;
      if (m.role === 'user') return { ...s, done: [...s.done, { kind: 'user', id: m.id, text: textOf(m) }] };
      if (m.role === 'system_note') return note(s, textOf(m), 'warning');
      // A compaction summary is reported by `compaction.completed`, not shown as a reply.
      if (m.parts.some((p) => p.type === 'compaction')) return s;
      return { ...flush(s, true), live: { messageId: m.id, parts: [], flushed: 0 } };
    }
    case 'message.part.delta': {
      const d = e.data as SamCodeEventDataMap['message.part.delta'];
      const live = s.live?.messageId === d.messageId ? s.live : { messageId: d.messageId, parts: [], flushed: 0 };
      const at = live.parts.findIndex((p) => p.kind !== 'tool' && p.index === d.index && p.kind === d.kind);
      const parts =
        at >= 0
          ? live.parts.map((p, i) => (i === at && p.kind !== 'tool' ? { ...p, text: p.text + d.text } : p))
          : [...live.parts, { kind: d.kind, index: d.index, text: d.text } as LivePart];
      return commitParagraphs(flush({ ...s, live: { ...live, parts } }));
    }
    case 'tool.requested': {
      const d = e.data as SamCodeEventDataMap['tool.requested'];
      const live = s.live ?? { messageId: d.messageId, parts: [], flushed: 0 };
      const part: LivePart = { kind: 'tool', callId: d.part.callId, part: d.part, output: '' };
      return flush({ ...s, live: { ...live, parts: [...live.parts, part] } });
    }
    case 'tool.started': {
      const d = e.data as SamCodeEventDataMap['tool.started'];
      return updateTool(s, d.callId, (p) => ({ ...p, part: { ...p.part, state: 'running' } }));
    }
    case 'tool.output': {
      const d = e.data as SamCodeEventDataMap['tool.output'];
      return updateTool(s, d.callId, (p) => ({ ...p, output: (p.output + d.text).slice(-OUTPUT_TAIL) }));
    }
    case 'tool.completed': {
      const d = e.data as SamCodeEventDataMap['tool.completed'];
      return flush(updateTool(s, d.part.callId, (p) => ({ ...p, part: d.part })));
    }
    case 'message.completed': {
      const flushed = flush(s, true);
      const used = lastRequestTokens((e.data as SamCodeEventDataMap['message.completed']).message);
      return used === undefined ? flushed : { ...flushed, contextTokens: used };
    }
    case 'permission.asked': {
      const d = e.data as SamCodeEventDataMap['permission.asked'];
      const asking = updateTool(s, d.callId, (p) => ({ ...p, part: { ...p.part, state: 'asking' } }));
      return { ...asking, dialogs: [...asking.dialogs, { kind: 'permission', ...d }] };
    }
    case 'permission.answered': {
      const d = e.data as SamCodeEventDataMap['permission.answered'];
      return { ...s, dialogs: s.dialogs.filter((x) => !(x.kind === 'permission' && x.requestId === d.requestId)) };
    }
    case 'question.asked': {
      const d = e.data as SamCodeEventDataMap['question.asked'];
      return { ...s, dialogs: [...s.dialogs, { kind: 'question', ...d }] };
    }
    case 'todo.updated':
      return { ...s, todos: (e.data as SamCodeEventDataMap['todo.updated']).todos };
    case 'cost.updated':
      return { ...s, cost: (e.data as SamCodeEventDataMap['cost.updated']).totals };
    case 'compaction.completed': {
      const d = e.data as SamCodeEventDataMap['compaction.completed'];
      const next = d.tokensAfter !== undefined ? { ...s, contextTokens: d.tokensAfter } : s;
      const detail =
        d.tokensBefore !== undefined && d.tokensAfter !== undefined
          ? ` (${d.tokensBefore} → ${d.tokensAfter} tokens)`
          : '';
      return note(next, `Compacted conversation${detail}.`, 'info');
    }
    case 'session.updated': {
      const info = (e.data as SamCodeEventDataMap['session.updated']).session;
      return info.id === s.sessionId && info.model !== s.model ? { ...s, model: info.model } : s;
    }
    case 'turn.completed': {
      const d = e.data as SamCodeEventDataMap['turn.completed'];
      const ended = { ...flush(s, true), busy: false, dialogs: s.dialogs.filter(userDialog) };
      if (d.state === 'interrupted') return note(ended, t('turn.interrupted'), 'warning');
      if (d.state === 'budget_exceeded') return note(ended, t('turn.budget'), 'warning');
      return ended;
    }
    case 'turn.failed': {
      const d = e.data as SamCodeEventDataMap['turn.failed'];
      return errorNote({ ...flush(s, true), busy: false, dialogs: s.dialogs.filter(userDialog) }, d.error);
    }
    case 'error': {
      const d = e.data as ErrorData;
      // Retries are progress, not failures.
      if (d.code === 'UPDATE_AVAILABLE') return note(s, d.message, 'info', d.hint || undefined);
      return d.code === 'PROVIDER_RETRY' ? note(s, d.message, 'warning', d.hint || undefined) : errorNote(s, d);
    }
    default:
      return s;
  }
}

export function reducer(s: UiState, a: UiAction): UiState {
  switch (a.type) {
    case 'event':
      return onEvent(s, a.event);
    case 'events':
      return a.events.reduce(onEvent, s);
    case 'note':
      return note(s, a.text, a.tone, a.hint);
    case 'submitted':
      return { ...s, busy: true };
    case 'session':
      return {
        ...s,
        sessionId: a.sessionId,
        ...(a.model ? { model: a.model } : {}),
        live: undefined,
        todos: [],
        busy: false,
      };
    case 'model':
      return { ...s, model: a.model };
    case 'openDialog':
      return { ...s, dialogs: [...s.dialogs, a.dialog] };
    case 'closeDialog':
      return {
        ...s,
        dialogs: s.dialogs.filter((d) =>
          a.requestId !== undefined ? !('requestId' in d && d.requestId === a.requestId) : d.kind !== a.kind,
        ),
      };
    case 'answered':
      return { ...s, dialogs: s.dialogs.filter((d) => !('requestId' in d && d.requestId === a.requestId)) };
    case 'expandLastTool':
      return expandLastTool(s);
  }
}

/**
 * Ctrl+E ([S03] §7): a tool card still in the live region toggles in place; a finished one is in
 * `<Static>` (written once), so it is printed again below, in full.
 */
function expandLastTool(s: UiState): UiState {
  const live = s.live;
  if (live) {
    for (let i = live.parts.length - 1; i >= live.flushed; i--) {
      const p = live.parts[i];
      if (p?.kind !== 'tool') continue;
      const parts = live.parts.slice();
      parts[i] = { ...p, expanded: !p.expanded };
      return { ...s, live: { ...live, parts } };
    }
  }
  for (let i = s.done.length - 1; i >= 0; i--) {
    const d = s.done[i];
    if (d?.kind !== 'tool') continue;
    return { ...s, seq: s.seq + 1, done: [...s.done, { ...d, id: `expand-${s.seq}`, expanded: true }] };
  }
  return note(s, t('tool.noneToExpand'), 'info');
}
