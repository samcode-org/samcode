# Error codes

Every user-facing error is a `SamCodeError` with a stable **code**, a **message** and a **hint**.
The catalogue lives in `packages/core/src/util/errors.ts`; this page documents it. A test (`packages/core/test/util/errors.test.ts`) fails if a code is missing here.

```ts
import { SamCodeError } from '@samcode-code/core';
throw new SamCodeError('AUTH_FAILED', 'OpenRouter rejected the key', { hint: 'Run `samcode auth login openrouter`.', cause: err });
```

The message and hint are optional; if you leave them out, the catalogue's summary and default hint are used.

| Code | When it happens | Default hint |
|---|---|---|
| `PROVIDER_UNKNOWN` | The model ref names a provider SamCode does not know. | Check the provider prefix in `provider/model-id`, or add a custom provider in your config. |
| `AUTH_FAILED` | The provider rejected the credentials (missing, invalid or expired key/token). | Run `samcode auth login <provider>` or set the provider API key environment variable. |
| `CONFIG_INVALID` | A config file failed validation; the last valid config is used. | Fix the reported file and line, or run `samcode config edit`. |
| `CONFIG_LOCKED` | The setting is fixed by managed (organisation) settings and cannot be changed here. | Ask your administrator, or change another setting. |
| `TOOL_INPUT_INVALID` | A tool was called with input that does not match its schema. | The model will be told what was wrong and can retry with corrected input. |
| `FILE_STALE` | A file changed on disk after it was last read, so editing it could lose changes. | Read the file again, then retry the edit. |
| `PERMISSION_DENIED` | A permission rule or the user denied this action. | Change the permission rules in settings, or approve the action when asked. |
| `BUDGET_EXCEEDED` | A token, cost or step budget for the session or turn was reached. | Raise the limit in settings (`limits.*`) or start a new session. |
| `PROVIDER_ERROR` | The model provider failed and retries (and fallback models, if configured) did not help. | Try again in a moment, switch model with `/model`, or set `fallbackModels` in your config. |
| `PROVIDER_NETWORK` | SamCode could not reach the model provider: no internet connection, or the connection dropped. | Check your internet connection (and any proxy or VPN), then send your message again. |
| `PROVIDER_RETRY` | A temporary provider error (rate limit, overload, network); SamCode is retrying. | No action needed. SamCode retries up to 4 times before giving up. |
| `CONTEXT_TOO_LONG` | The conversation no longer fits in the model's context window. | Run `/compact`, start a new session with `/new`, or switch to a model with a larger context. |
| `INIT_INCOMPLETE` | `/init` stopped before its draft of AGENTS.md was finished, so nothing was written. | Run `/init` again; if it ran out of steps, raise `maxSteps` in your config. |
| `TURN_IN_PROGRESS` | A prompt was sent while the session was still running a turn. | Wait for the turn to finish, or interrupt it (Esc) first. |
| `SESSION_NOT_FOUND` | No session with that id exists in this project. | Run `samcode sessions` to list this project's sessions. |
| `REQUEST_NOT_FOUND` | The permission or question request was already answered, cancelled or never existed. | Answer the request shown now; a cancelled turn drops its pending requests. |
| `AUTO_MODE_REFUSED` | Auto mode (--yolo) was asked for in a folder that is not trusted. | Trust the folder first, or turn the sandbox on, or use acceptEdits mode. |
| `CHECKPOINT_FAILED` | SamCode could not snapshot the files before a change, so it cannot be undone. | Check free disk space and that git works (`git --version`); the change itself still ran. |
| `NOT_IMPLEMENTED` | This feature is not built yet in this version of SamCode. | Check the release notes for when it arrives, or use another command for now. |
| `INTERNAL` | SamCode reached a state that should be impossible (a bug). | Please report it at https://github.com/Samboy2022/samcode/issues with the steps that led to it. |

## Adding a code

1. Add it to `ERROR_CODES` in `errors.ts` with a `summary` and a `hint` written for users (plain words, say what to do).
2. Add a row to the table above.
3. Use `SCREAMING_SNAKE_CASE`, and never rename or reuse a code: scripts and the server API depend on them.
