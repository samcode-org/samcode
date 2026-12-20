# Troubleshooting

| Symptom | Fix |
|---|---|
| **macOS "cannot be opened because the developer cannot be verified"** | Re-download an official notarised release from GitHub Releases, or clear the quarantine attribute with `xattr -d com.apple.quarantine ~/.samcode/bin/samcode`. |
| **Windows SmartScreen warning** | Expected while signing reputation builds; verify the archive against `SHA256SUMS` before running. |
| **Garbled boxes or glyphs** | Set `"ui": { "asciiOnly": true }` in your config (`samcode config set ui.asciiOnly true`) or install a Unicode / Nerd Font. |
| **Wrong terminal colours** | Ensure `COLORTERM=truecolor` is set, or switch to the 16-colour palette with `samcode config set theme ansi`. |
| **Keychain errors on headless Linux** | Install `gnome-keyring` / `libsecret`, or let SamCode fall back to its encrypted credentials file. |
| **"Network problem: can't reach …"** | SamCode could not reach the model provider, or the connection went silent for 3 minutes. It retries up to 4 times on its own. Check your internet connection, VPN or proxy, then send the message again. `SAMCODE_STALL_TIMEOUT_MS` changes how long a silent connection is allowed (default 180000). |
| **"not logged in · /login" in the status bar** | No provider has an API key, or the current model's provider has none. Run `/login` (browser login for OpenRouter, or paste a key), or `samcode auth login <provider>`. |
| **A command seems stuck** | Commands are killed after 2 minutes by default (the agent can ask for up to 10). Press Esc to stop the turn at any time; the command and everything it started are stopped. |
| **Input box scrolls away / I want native scrollback** | Fullscreen (input pinned at the bottom) is the default. For the inline view: `samcode config set ui.fullscreen false`. In fullscreen, scroll with the mouse wheel or PgUp/PgDn; hold Shift (Option in iTerm2) to select text. |
| **Corporate HTTPS proxy / custom CA** | Set `HTTPS_PROXY` and `NODE_EXTRA_CA_CERTS` in your shell environment. |

Run `samcode doctor` at any time to print a redacted diagnostic summary of your environment.
