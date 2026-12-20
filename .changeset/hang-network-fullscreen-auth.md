---
"@samcode-code/core": patch
"@samcode-code/tui": patch
"@samcode-code/cli": patch
---

Long commands no longer freeze the agent: `bash` sends live output to the UI at most every 100 ms, finishes 2 s after the command exits even if a background child keeps its output pipe open, and force-finishes after a timeout or Esc. Network problems are shown: a model stream that is silent for 3 minutes (`SAMCODE_STALL_TIMEOUT_MS`) is treated as a dropped connection and retried, retries say "Network problem: can't reach <provider>", and a final failure is the new `PROVIDER_NETWORK` error with a check-your-connection hint. The fullscreen view (input and status bar pinned at the bottom) is now the default in a terminal; set `ui.fullscreen` to `false` for the inline view. When no provider is logged in, the welcome box, the status bar and a message in the conversation say so, with `/login`.
