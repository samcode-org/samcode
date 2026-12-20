/**
 * Plain / accessible line-mode rendering ([S04] S6.8, [S11] §7, [S03] §9, [S02] NFR-7).
 *
 * Pure text, screen-reader-friendly output with no ANSI escape codes, no box-drawing characters,
 * no spinners, and no cursor positioning.
 */
import type { PermissionAnswer, SamCodeEvent } from '@samcode-code/core';
import type { CoreClient } from './client/in-process.js';

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching ANSI CSI, OSC, and ESC sequences
const ANSI_PATTERN = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;

/** Remove ANSI CSI/OSC/ESC escape sequences and resolve carriage-return overwrites. */
export function stripAnsi(s: string): string {
  return s
    .replace(ANSI_PATTERN, '')
    .split('\n')
    .map((line) => {
      const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
      const cr = trimmed.lastIndexOf('\r');
      return cr === -1 ? trimmed : trimmed.slice(cr + 1);
    })
    .join('\n');
}

/** Output sink (and optional interactive line reader) for plain line mode. */
export interface PlainEventOutput {
  write: (text: string) => void;
  readLine?: (prompt: string) => Promise<string>;
}

/**
 * Format a `SamCodeEvent` as concise, screen-reader-friendly plain text without ANSI codes,
 * box-drawing glyphs, spinners, or cursor movement. Returns `null` for non-essential events.
 */
export function formatPlainEvent(event: SamCodeEvent, toolNames?: ReadonlyMap<string, string>): string | null {
  switch (event.type) {
    case 'message.part.delta': {
      if (event.data.kind !== 'text') return null;
      const clean = stripAnsi(event.data.text);
      return clean.length > 0 ? clean : null;
    }
    case 'tool.started': {
      const name = stripAnsi(toolNames?.get(event.data.callId) ?? event.data.callId);
      return `[tool] ${name} started\n`;
    }
    case 'tool.output': {
      const clean = stripAnsi(event.data.text);
      if (clean.length === 0) return null;
      return event.data.stream === 'stderr' ? `[stderr] ${clean}` : clean;
    }
    case 'tool.completed': {
      const name = stripAnsi(event.data.part.tool);
      const status = stripAnsi(event.data.part.state);
      const detail = event.data.part.error ? `: ${stripAnsi(event.data.part.error)}` : '';
      return `[tool] ${name} ${status}${detail}\n`;
    }
    case 'permission.asked': {
      const tool = stripAnsi(event.data.tool);
      const rawSubject = event.data.subject?.value ?? event.data.preview ?? '';
      const subject = stripAnsi(rawSubject).trim();
      return subject.length > 0 ? `[permission required] ${tool}: ${subject}\n` : `[permission required] ${tool}\n`;
    }
    case 'question.asked': {
      const question = stripAnsi(event.data.question);
      const options = event.data.options?.length ? ` (${event.data.options.map(stripAnsi).join(', ')})` : '';
      return `[question] ${question}${options}\n`;
    }
    case 'turn.completed': {
      return event.data.state === 'done' ? '\n[done]\n' : `\n[done] (${event.data.state})\n`;
    }
    case 'turn.failed': {
      const code = stripAnsi(event.data.error.code);
      const message = stripAnsi(event.data.error.message);
      return `\n[error] ${code}: ${message}\n`;
    }
    case 'error': {
      const code = stripAnsi(event.data.code);
      const message = stripAnsi(event.data.message);
      return `[error] ${code}: ${message}\n`;
    }
    case 'compaction.started':
      return '[compacting context]\n';
    case 'compaction.completed':
      return '[context compacted]\n';
    default:
      return null;
  }
}

function parsePermissionAnswer(raw: string): PermissionAnswer {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'y' || normalized === 'yes' || normalized === 'once') return { answer: 'once' };
  if (normalized === 'a' || normalized === 'always' || normalized === 'session') return { answer: 'session' };
  if (normalized === 'p' || normalized === 'project') return { answer: 'project' };
  return { answer: 'deny' };
}

/**
 * Subscribe to a `CoreClient` and stream plain-text lines to `output.write`.
 * When `output.readLine` is provided, permission prompts are answered interactively.
 * Returns a dispose function that unsubscribes and stops all further output.
 */
export function runPlainLineMode(client: CoreClient, output: PlainEventOutput): () => void {
  let disposed = false;
  const toolNames = new Map<string, string>();

  const unsubscribe = client.subscribe({}, (event) => {
    if (disposed) return;

    if (event.type === 'tool.requested') {
      toolNames.set(event.data.part.callId, event.data.part.tool);
    } else if (event.type === 'permission.asked') {
      toolNames.set(event.data.callId, event.data.tool);
    } else if (event.type === 'tool.completed') {
      toolNames.set(event.data.part.callId, event.data.part.tool);
    }

    const line = formatPlainEvent(event, toolNames);
    if (line !== null) {
      output.write(line);
    }

    if (event.type === 'permission.asked' && output.readLine) {
      const { requestId } = event.data;
      output
        .readLine('Allow? [y/n/a] ')
        .then((raw) => {
          if (disposed) return undefined;
          return client.answerPermission(requestId, parsePermissionAnswer(raw));
        })
        .catch(() => {
          // Swallow prompt/reply failures in line mode without logging to stdout.
        });
    }
  });

  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    toolNames.clear();
  };
}
