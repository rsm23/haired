# Haired Tab Capture

This folder is the unpacked Manifest V3 companion for Chrome 120+ and compatible
Edge versions. Extension **0.1.0** ships with desktop **v0.1.5** (introduced in
v0.1.4) for macOS and the Windows x64 preview. It needs Haired running on the
same computer.

## Pair this folder

1. Open `chrome://extensions` or `edge://extensions`. Enable **Developer mode**,
   choose **Load unpacked**, and select the folder containing this README and
   `manifest.json`. Keep that folder in place.
2. In Haired, open **Settings → Shortcuts → Browser tab capture**. Click
   **Copy pairing code**. Keep the code private.
3. Click **Haired Tab Capture** in the browser's Extensions menu. Paste the code
   into the options page, choose **Connect and enable tab capture**, and accept
   the requested site access if you agree. Look for **Extension connected**
   in Haired.
4. Open a permitted HTTP or HTTPS page. Press **Cmd+Option+Shift+T** on Mac or
   **Ctrl+Alt+Shift+T** on Windows, then click the desired tab within 30 seconds.
   Refocusing the browser can capture the active tab. Press **Esc** first to cancel.

Use **Disconnect** in options to clear this browser profile's code and optional
capture permission. See the [illustrated guide](https://github.com/rsm23/haired/blob/main/docs/browser-tab-capture.md)
for data handling, limitations, updates, and troubleshooting.

## Working on the extension

Run the desktop app with `pnpm dev` from the repository root after installing
dependencies. Load `apps/desktop/browser-extension` directly. No build or
bundler is needed. After an edit, reload the extension on the browser's
Extensions page and reopen its options. Electron Builder copies this folder
to `resources/browser-extension` for desktop distribution.

| File | Responsibility |
|---|---|
| [manifest.json](manifest.json) | Browser compatibility, service worker, action, options page, permissions |
| [options.html](options.html) and [options.js](options.js) | Request optional site access, validate the code against the running app, save it locally, disconnect |
| [background.js](background.js) | Poll for selections, react to tab activation and window focus, check the active tab before and after the screenshot, update the badge |

The [desktop bridge](https://github.com/rsm23/haired/blob/main/apps/desktop/src/main/browser-tab-bridge.ts)
listens on `127.0.0.1:43187`. Requests use bearer authentication. Pairing checks
`GET /status`. The worker long-polls `GET /poll` for a single-use request ID
and deadline, then posts the ID with a PNG data URL and title to
`POST /capture`, or reports `POST /failure`. Only the desktop app arms a request.

From the repository root, run these checks after changes.

```sh
node --check apps/desktop/browser-extension/background.js
node --check apps/desktop/browser-extension/options.js
pnpm --filter @haired/contracts build
pnpm --filter @haired/desktop test browser-tab-bridge settings-store
```

Also exercise the [browser release checks](https://github.com/rsm23/haired/blob/main/docs/release-gates.md#browser-tab-capture-gates)
with a non-sensitive test page. The bridge tests use synthetic requests and
cannot confirm the browser's permission prompt, focus behavior, or screenshots.
