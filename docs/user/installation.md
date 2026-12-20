# Installing SamCode

SamCode runs on **macOS**, **Linux** and **Windows** (64-bit Intel/AMD or ARM).

> **Status: public beta (`v0.1.0-beta.2`).** You can install SamCode right now via
> **npm** or a **prebuilt standalone binary** (macOS, Linux, Windows). You can also
> [build from source](#install-from-source-works-today).

## Quick install (`v0.1.0-beta.2`)

**npm** (Node.js 22+):

```bash
npm install -g @samcode-code/cli@beta
# or run without installing:
npx @samcode-code/cli@beta
```

**macOS / Linux** (standalone binary, SHA-256 verified):

```bash
curl -fsSL https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install | SAMCODE_VERSION=v0.1.0-beta.2 bash
```

**Windows** (PowerShell, standalone binary, SHA-256 verified):

```powershell
$env:SAMCODE_VERSION='v0.1.0-beta.2'; irm https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install.ps1 | iex
```

**Direct download:** grab the archive for your OS/architecture and `SHA256SUMS` from
[GitHub Releases](https://github.com/samcode-org/samcode/releases/tag/v0.1.0-beta.2).

## Requirements

| | Minimum |
|---|---|
| Operating system | macOS 13+, Linux with glibc 2.31+ or musl (Alpine), Windows 10/11 |
| CPU | x64 or ARM64 |
| Terminal | Any terminal with UTF-8 and 256 colours. Recommended: iTerm2, Ghostty, WezTerm, Kitty, GNOME Terminal, Windows Terminal |
| Git | 2.30+ (used for project detection, checkpoints and undo) |
| A model | An API key for any supported provider ([providers](providers.md)), or a local model server such as Ollama or LM Studio. OpenRouter has free models. |

You don't need ripgrep: if `rg` isn't installed, SamCode downloads a checked copy the first time
it searches, or uses a built-in fallback.

---

## Install from source (works today)

### 1. Install the tools

You need **Git** and **Bun 1.4.2 or newer**. Bun builds SamCode; the finished binary doesn't need it.

**macOS**

```bash
xcode-select --install                     # Git (skip if `git --version` works)
curl -fsSL https://bun.sh/install | bash   # Bun
```

**Linux** (Debian/Ubuntu shown; use your package manager elsewhere)

```bash
sudo apt update && sudo apt install -y git curl unzip
curl -fsSL https://bun.sh/install | bash
```

**Windows** (PowerShell)

```powershell
winget install --id Git.Git -e
powershell -c "irm bun.sh/install.ps1 | iex"
```

Close and reopen the terminal, then check both:

```bash
git --version
bun --version
```

### 2. Build SamCode

```bash
git clone https://github.com/samcode-org/samcode.git
cd samcode
bun install
bun run build
```

`bun run build` creates a standalone binary for your system in `dist/bin/`, for example
`samcode-darwin-arm64`, `samcode-linux-x64` or `samcode-windows-x64.exe`.

### 3. Put `samcode` on your PATH

**macOS / Linux**

```bash
os=$(uname -s | tr '[:upper:]' '[:lower:]')                 # darwin or linux
arch=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')      # x64 or arm64
mkdir -p ~/.local/bin
cp "dist/bin/samcode-$os-$arch" ~/.local/bin/samcode
chmod +x ~/.local/bin/samcode
```

If `~/.local/bin` isn't on your PATH yet, add it to `~/.zshrc` (macOS) or `~/.bashrc` (Linux):

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc   # or ~/.bashrc
```

On Alpine and other musl systems, use the `linux-x64-musl` or `linux-arm64-musl` binary instead:
build it with `bun scripts/build-binaries.ts --targets linux-x64-musl`.

**Windows** (PowerShell)

```powershell
$dir = "$env:LOCALAPPDATA\samcode\bin"
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item dist\bin\samcode-windows-x64.exe "$dir\samcode.exe"   # ARM: samcode-windows-arm64.exe
[Environment]::SetEnvironmentVariable('Path', "$dir;" + [Environment]::GetEnvironmentVariable('Path', 'User'), 'User')
```

Open a new terminal afterwards.

**Alternative: install with Node.js instead of a binary.** If you have Node.js 22 or newer,
`bun run build` also creates an npm package in `dist/npm/`, which you can install globally on any OS:

```bash
npm install -g ./dist/npm
```

### 4. Check it works

```bash
samcode --version
samcode --help
```

---

## First run

Open a terminal **in your project folder** and run:

```bash
cd path/to/your/project
samcode
```

1. **Trust the folder.** SamCode asks whether you trust the files in this folder before reading
   project settings or running anything. Say yes for your own projects.
2. **Choose a provider and model.** The setup wizard opens on first run. Paste an API key; it's
   checked once and saved in your OS keychain. OpenRouter also offers browser login and free models.
3. **Ask something.** For example: `explain how this project is structured`.

You can change your choices later: `/model` switches models, `/login` adds keys, and `/settings`
opens all settings. Type `/` to see every command. More: [authentication](authentication.md),
[models](models.md), [configuration](configuration.md).

### Using an environment variable instead

Instead of `/login`, you can set the provider's key in your shell, for example:

```bash
export OPENROUTER_API_KEY=sk-or-...        # macOS / Linux
```

```powershell
setx OPENROUTER_API_KEY "sk-or-..."        # Windows (new terminals)
```

---

## Where SamCode keeps its files

| | macOS / Linux | Windows |
|---|---|---|
| Settings | `~/.config/samcode/` | `%APPDATA%\samcode\` |
| Sessions and data | `~/.local/share/samcode/` | `%LOCALAPPDATA%\samcode\` |
| API keys | OS keychain (Linux without a keyring: an encrypted file in the data folder) | Windows Credential Manager |

`XDG_CONFIG_HOME` and `XDG_DATA_HOME` are respected. `SAMCODE_CONFIG_DIR` and `SAMCODE_DATA_DIR`
override both.

## Updating

Check for a new version, then update the same way you installed:

```bash
samcode upgrade --channel beta     # tells you if an update is available and the command to run
```

**npm:**

```bash
npm install -g @samcode-code/cli@beta
```

**macOS / Linux binary:** run the install script again; it replaces the old binary.

```bash
curl -fsSL https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install | SAMCODE_VERSION=v0.1.0-beta.2 bash
```

**Windows binary** (PowerShell):

```powershell
$env:SAMCODE_VERSION='v0.1.0-beta.2'; irm https://raw.githubusercontent.com/samcode-org/samcode/main/apps/web/public/install.ps1 | iex
```

Check the version with `samcode --version`. SamCode also shows a notice once a day when a new
version is out.

## Updating (from source)

```bash
cd samcode
git pull
bun install
bun run build
```

Then copy the new binary over the old one, as in step 3.

## Uninstalling

1. Delete the binary: `~/.local/bin/samcode`, or `%LOCALAPPDATA%\samcode\bin\samcode.exe` on Windows.
   If you used npm instead: `npm uninstall -g @samcode-code/cli`.
2. Optional: delete your settings and sessions (the folders in the table above).
3. Optional: remove saved keys first with `samcode auth logout <provider>`.

---

## After the first release

These channels are planned for version 1.0 and **don't work yet**:

| Platform | Command |
|---|---|
| macOS / Linux (script) | `curl -fsSL https://samcode.dev/install \| bash` |
| Windows (script) | `irm https://samcode.dev/install.ps1 \| iex` |
| Any OS with Node.js 22+ | `npm install -g @samcode-code/cli` (or `pnpm add -g`, `bun add -g`) |
| macOS / Linux (Homebrew) | `brew install samcode-code/tap/samcode` |
| Windows (Scoop) | `scoop bucket add samcode https://github.com/samcode-code/scoop-bucket` then `scoop install samcode` |
| Windows (winget) | `winget install SamCode.SamCode` |

Release binaries will also be attached to each
[GitHub release](https://github.com/samcode-org/samcode/releases), with a `SHA256SUMS` file.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `samcode: command not found` | The binary's folder isn't on your PATH (step 3). Open a new terminal after changing PATH. |
| macOS: "cannot be opened because the developer cannot be verified" | Binaries you build yourself aren't affected. For a downloaded one: `xattr -d com.apple.quarantine ~/.local/bin/samcode`. |
| `bun run build` fails | Check `bun --version` is 1.4.2 or newer, then run `bun install` again. |
| Boxes, question marks or broken lines instead of symbols | Use a UTF-8 terminal with a modern font, or turn on `/settings` → Appearance → ASCII only. |
| Colours look wrong | Pick another theme with `/theme`. Set `NO_COLOR=1` to turn colours off. |
| Linux: warning about the keychain | Install a keyring (e.g. `gnome-keyring`) so keys go to the system keychain, or use environment variables. |
| A key is rejected | Run `samcode auth list` to see which key is used and where it comes from. |
| Anything else | Open a [bug report](https://github.com/samcode-org/samcode/issues/new/choose) with your OS, terminal, `samcode --version` and what you saw. Run with `--debug` for detailed logs. |
