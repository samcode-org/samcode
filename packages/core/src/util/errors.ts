/**
 * User-facing errors ([S05] §9). Every error shown to a user carries a stable `code`, a `message`
 * and a `hint` that says what to do next. The catalogue below is the single source of truth;
 * `docs/dev/error-codes.md` documents it (a test keeps the two in sync).
 */

export interface ErrorCodeInfo {
  /** One-line description of when this error happens. */
  readonly summary: string;
  /** Default hint shown to the user when the thrower doesn't give a more specific one. */
  readonly hint: string;
}

export const ERROR_CODES = {
  PROVIDER_UNKNOWN: {
    summary: 'The model ref names a provider SamCode does not know.',
    hint: 'Check the provider prefix in `provider/model-id`, or add a custom provider in your config.',
  },
  AUTH_FAILED: {
    summary: 'The provider rejected the credentials (missing, invalid or expired key/token).',
    hint: 'Run `samcode auth login <provider>` or set the provider API key environment variable.',
  },
  CONFIG_INVALID: {
    summary: 'A config file failed validation; the last valid config is used.',
    hint: 'Fix the reported file and line, or run `samcode config edit`.',
  },
  CONFIG_LOCKED: {
    summary: 'The setting is fixed by managed (organisation) settings and cannot be changed here.',
    hint: 'Ask your administrator, or change another setting.',
  },
  TOOL_INPUT_INVALID: {
    summary: 'A tool was called with input that does not match its schema.',
    hint: 'The model will be told what was wrong and can retry with corrected input.',
  },
  FILE_STALE: {
    summary: 'A file changed on disk after it was last read, so editing it could lose changes.',
    hint: 'Read the file again, then retry the edit.',
  },
  PERMISSION_DENIED: {
    summary: 'A permission rule or the user denied this action.',
    hint: 'Change the permission rules in settings, or approve the action when asked.',
  },
  BUDGET_EXCEEDED: {
    summary: 'A token, cost or step budget for the session or turn was reached.',
    hint: 'Raise the limit in settings (`limits.*`) or start a new session.',
  },
  PROVIDER_ERROR: {
    summary: 'The model provider failed and retries (and fallback models, if configured) did not help.',
    hint: 'Try again in a moment, switch model with `/model`, or set `fallbackModels` in your config.',
  },
  PROVIDER_NETWORK: {
    summary: 'SamCode could not reach the model provider: no internet connection, or the connection dropped.',
    hint: 'Check your internet connection (and any proxy or VPN), then send your message again.',
  },
  PROVIDER_RETRY: {
    summary: 'A temporary provider error (rate limit, overload, network); SamCode is retrying.',
    hint: 'No action needed. SamCode retries up to 4 times before giving up.',
  },
  CONTEXT_TOO_LONG: {
    summary: "The conversation no longer fits in the model's context window.",
    hint: 'Run `/compact`, start a new session with `/new`, or switch to a model with a larger context.',
  },
  INIT_INCOMPLETE: {
    summary: '`/init` stopped before its draft of AGENTS.md was finished, so nothing was written.',
    hint: 'Run `/init` again; if it ran out of steps, raise `maxSteps` in your config.',
  },
  TURN_IN_PROGRESS: {
    summary: 'A prompt was sent while the session was still running a turn.',
    hint: 'Wait for the turn to finish, or interrupt it (Esc) first.',
  },
  SESSION_NOT_FOUND: {
    summary: 'No session with that id exists in this project.',
    hint: "Run `samcode sessions` to list this project's sessions.",
  },
  REQUEST_NOT_FOUND: {
    summary: 'The permission or question request was already answered, cancelled or never existed.',
    hint: 'Answer the request shown now; a cancelled turn drops its pending requests.',
  },
  AUTO_MODE_REFUSED: {
    summary: 'Auto mode (--yolo) was asked for in a folder that is not trusted.',
    hint: 'Trust the folder first, or turn the sandbox on, or use acceptEdits mode.',
  },
  CHECKPOINT_FAILED: {
    summary: 'SamCode could not snapshot the files before a change, so it cannot be undone.',
    hint: 'Check free disk space and that git works (`git --version`); the change itself still ran.',
  },
  NOT_IMPLEMENTED: {
    summary: 'This feature is not built yet in this version of SamCode.',
    hint: 'Check the release notes for when it arrives, or use another command for now.',
  },
  INTERNAL: {
    summary: 'SamCode reached a state that should be impossible (a bug).',
    hint: 'Please report it at https://github.com/Samboy2022/samcode/issues with the steps that led to it.',
  },
} as const satisfies Record<string, ErrorCodeInfo>;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface SamCodeErrorOptions {
  hint?: string;
  cause?: unknown;
}

export class SamCodeError extends Error {
  override readonly name = 'SamCodeError';
  readonly code: ErrorCode;
  readonly hint: string;

  constructor(code: ErrorCode, message?: string, options: SamCodeErrorOptions = {}) {
    super(message ?? ERROR_CODES[code].summary, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.hint = options.hint ?? ERROR_CODES[code].hint;
  }

  toJSON(): { name: string; code: ErrorCode; message: string; hint: string } {
    return { name: this.name, code: this.code, message: this.message, hint: this.hint };
  }
}

export function isSamCodeError(value: unknown): value is SamCodeError {
  return value instanceof SamCodeError;
}
