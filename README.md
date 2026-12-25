# Haired

A free, open-source **stealth pair-programming and interview AI assistant** for macOS and Windows.

<p align="center">
  <a href="https://haired.seifelmoulouk.com/">
    <img src="apps/web/public/assets/haired-tab-preview.jpg" alt="Haired tab capture demo with an answer explaining a failing JavaScript sort test" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://haired.seifelmoulouk.com/#downloads">Download</a> ·
  <a href="https://haired.seifelmoulouk.com/">Website</a> ·
  <a href="docs/browser-tab-capture.md">Chrome &amp; Edge setup</a> ·
  <a href="#features">Features</a> ·
  <a href="#providers">Providers</a>
</p>

## What is Haired?

Select a screen region or the visible part of a Chrome or Edge tab. Haired
streams an answer from your chosen AI provider into an always-on-top desktop
overlay. You can ask follow-ups, copy code, or export the answer as Markdown.
No Haired account is required.

- **Stealth pair programming** — ask about code, errors, tests, or diagrams without leaving your editor.
- **Interview Mode** — structured reasoning, plan, complete code, trade-offs, edge cases, complexity, and validation.
- **Fast / Deep & per-CLI reasoning** — concise fixes or thorough step-by-step analysis, plus per-CLI model and reasoning effort controls (Low, Medium, High, Extra high, Maximum).
- **Google Antigravity (ACP) support** — connect `agy acp` with in-app CLI install/update, Google OAuth sign-in/sign-out, dynamic model & thinking-level discovery, and separate isolated Google account profiles.
- **Flexible answer overlays** — pin up to 3 answers simultaneously, toggle **Code only** vs **Full reply**, stack long answers horizontally into paginated columns (**Stack right**) or continuous scroll, move the active window with `Cmd/Ctrl+Alt + Arrows`, and inspect dense code with the hover **magnifying-glass cursor**.
- **8 contrast-safe color themes & custom default prompt** — Blue, Green, Red, Yellow, Orange, Gray, Black, and Purple themes with opacity control and an editable default instruction.
- **Browser tab capture** — pair the Chrome/Edge companion extension, press a shortcut, then click a tab to answer its visible page viewport.
- **Your models, your keys** — local LM Studio / Ollama, an existing Codex, Claude, or Antigravity CLI login, or your own provider API key.
- **Encrypted local history** — AES-256-GCM encrypted screenshots, prompts, and answers protected by Keychain/DPAPI, with full-text search, **Run again**, Markdown export, and configurable auto-retention (30, 90, or 365 days).
- **Screen-share aware** — on supported Windows capture paths, Haired asks the OS to exclude its windows from Microsoft Teams, Zoom, and Google Meet shares.

> [!IMPORTANT]
> Use Haired only for content you are permitted to capture and send to your
> chosen provider. Screen-share protection is platform-dependent; always verify
> the live meeting preview before sharing sensitive content.

## Features

### Capture a browser tab

[Haired v0.1.5](docs/releases/v0.1.5.md) includes **Google Antigravity (ACP)**
and **Haired Tab Capture** for Chrome 120+ and compatible Edge versions in both
signed Mac downloads and the unsigned Windows x64 preview. The extension is
optional. There is no separate store install.

1. Open **Settings → Shortcuts → Browser tab capture → Open extension folder**.
2. Visit `chrome://extensions` or `edge://extensions`, enable **Developer mode**
   and choose **Load unpacked**. Select the folder containing `manifest.json`.
3. In Haired, choose **Copy pairing code**. Click the extension icon, paste the
   code, select **Connect and enable tab capture**, and review the permission
   prompt. Check for **Extension connected** in Haired.
4. With a permitted web page ready, press **Cmd+Option+Shift+T** on Mac or
   **Ctrl+Alt+Shift+T** on Windows. Click the current tab or another tab within
   30 seconds. Press **Esc** before refocusing the browser to cancel.

![Browser tab capture controls in Settings → Shortcuts](apps/web/public/assets/haired-tab-setup.png)

Only the visible page is captured. The address bar, tab strip, other windows,
and content below the fold are excluded. Tab capture uses your default
instruction and answer settings, including Interview Mode.

[Illustrated setup and troubleshooting](docs/browser-tab-capture.md) ·
[Extension source and development](apps/desktop/browser-extension/) ·
[Website walkthrough](https://haired.seifelmoulouk.com/#extension)

### Connect your own providers

No Haired account, no hosted proxy, no usage credits. Connect Codex, Claude Code, or **Google Antigravity (`agy acp`)**—with in-app CLI install/update, Google sign-in, model & thinking-level discovery, and separate isolated account profiles—or use local LM Studio / Ollama models and BYOK APIs.

<p align="center">
  <img src="apps/web/public/assets/haired-providers.jpg" alt="Haired AI providers settings showing Codex, Claude Code, Antigravity ACP, LM Studio, Ollama, and BYOK APIs" width="90%" />
</p>

### Customize the overlay

Pick from 8 contrast-safe color themes, tune overlay opacity, toggle **Code only** vs **Full reply**, enable **Interview Mode**, turn on the hover **magnifying-glass cursor**, customize your default instruction, and configure automatic history retention. On the overlay itself, pin up to 3 answers at once and switch between multi-column **Stack right** pagination and continuous scroll.

<p align="center">
  <img src="apps/web/public/assets/haired-appearance.jpg" alt="Haired appearance and behavior settings" width="90%" />
</p>

### Keyboard-first

Global shortcuts for capture, ask, settings, and moving answer windows. Record your own in the app.

<p align="center">
  <img src="apps/web/public/assets/haired-shortcuts.jpg" alt="Haired shortcut settings" width="90%" />
</p>

### Privacy check

See your platform's capture-protection status and run a local diagnostic before you share your screen.

<p align="center">
  <img src="apps/web/public/assets/haired-privacy.jpg" alt="Haired privacy check settings" width="90%" />
</p>

## Providers

| Kind | Providers |
|---|---|
| Local CLI (reuse existing login) | OpenAI Codex CLI, Claude Code CLI, Google Antigravity CLI (`agy`) |
| Local runtime | LM Studio, Ollama |
| Bring-your-own-key | OpenAI, Anthropic, Google Gemini, Mistral, OpenAI-compatible |

API keys are encrypted with the OS secure storage (macOS Keychain / Windows DPAPI) and never returned to the renderer. Local models run on your machine; requests to BYOK providers go directly from the app to the provider.

On macOS, Haired also checks common user CLI installation folders when launched
from Finder, including `~/.vite-plus/bin`, `~/.local/bin`, `~/.npm-global/bin`,
`/opt/homebrew/bin`, and `/usr/local/bin`. A configured executable path takes
precedence. If a selected provider is unavailable, Settings labels it
**Selected**; **In use** means the selected provider is ready.

## Quick start

1. **Install Haired** from the [download page](https://haired.seifelmoulouk.com/#downloads):
   macOS v0.1.5 for Apple silicon or Intel, or the unsigned Windows 10/11 x64 v0.1.5 preview.
2. **Pick a provider** in Settings → AI providers:
   - Run `codex login`, `claude auth login`, or install and sign in to Antigravity (`agy`) directly from Settings for CLI providers.
   - Start LM Studio's local server or `ollama serve` for local models.
   - Or paste an API key for OpenAI, Anthropic, Gemini, Mistral, or a compatible endpoint.
3. **Select a screen region** with `Cmd/Ctrl+Shift+Space` (answer) or `Cmd/Ctrl+Shift+Enter` (ask).
4. **Read the answer** in the overlay, copy code, ask follow-ups, or save it to encrypted history.

For a full browser viewport, [pair the extension](docs/browser-tab-capture.md) once and use **Select tab & answer**.

| Action | Default shortcut |
|---|---|
| Select & answer | `Cmd/Ctrl+Shift+Space` |
| Select & ask | `Cmd/Ctrl+Shift+Enter` |
| Select tab & answer | `Cmd+Option+Shift+T` / `Ctrl+Alt+Shift+T` |
| Open settings | `Cmd/Ctrl+Shift+H` |
| Move answer window | Hold `Cmd/Ctrl+Alt` + arrow keys |

> [!NOTE]
> The macOS v0.1.5 packages are signed with an Apple Developer ID certificate,
> notarized by Apple, and distributed with stapled notarization tickets. Choose
> the Apple silicon or Intel DMG on the release page and optionally verify its
> published SHA-256 checksum before installing.

> The Windows v0.1.5 installer is an **unsigned preview**. A Windows signing
> certificate or configured Azure Trusted Signing identity is not available for
> this publication. Its published SHA-256 checksum verifies the downloaded file.

## Development

Use Node.js 22.12 or newer and pnpm 11.10.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

| Area | Source |
|---|---|
| Electron desktop app | [Main process](apps/desktop/src/main/) and [renderer](apps/desktop/src/renderer/src/) |
| Chrome and Edge | [Unpacked MV3 extension](apps/desktop/browser-extension/) and [desktop bridge](apps/desktop/src/main/browser-tab-bridge.ts) |
| Settings and shared types | [Contracts](packages/contracts/src/) |
| Public site | [React app](apps/web/src/) and [screenshots](apps/web/public/assets/) |

Run `pnpm check` for lint, TypeScript checks, tests, and builds. Use
`pnpm dev:web` for the website and `pnpm --filter @haired/desktop dist` to
build desktop installers with the production configuration. Desktop packages
bundle the companion extension as an unpacked folder; it has no separate build
step. Production publication follows the [release gates](docs/release-gates.md).

Signed macOS packages can also be built, notarized, and verified locally with
`APPLE_KEYCHAIN_PROFILE=your-profile pnpm release:mac`. Publish the verified
artifacts through `gh release`, then run `pnpm publish:pages` to build the
website locally and push its static files to the Pages branch. See
[local publication](docs/local-publication.md) for the complete commands and
deployment verification.

## License

MIT — see [LICENSE](LICENSE).
