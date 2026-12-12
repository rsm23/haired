# Capture a Chrome or Edge tab

Use **Select tab & answer** to send one screenshot of the visible web page to
your chosen AI provider. The tab strip, address bar, other windows, and content
outside the viewport are excluded. For just a few lines or a custom question,
use **Select & ask** to draw a region instead. Region capture works without
the extension.

## Install and pair once

[Download Haired v0.1.4](https://haired.seifelmoulouk.com/#downloads) for
Apple silicon, Intel Mac, or Windows 10/11 x64 (unsigned preview). All three
include **Haired Tab Capture 0.1.0**. Use Chrome 120+ or a compatible Edge
version on the same computer. There is no separate Chrome Web Store install.

### 1. Find the extension in Haired

Keep Haired running. In **Settings → AI providers**, choose a provider that
accepts images and check for **In use**. Open **Shortcuts**, scroll below
**Global actions** to **Browser tab capture**, then click **Open extension folder**.

![Browser tab capture panel before pairing, with Open extension folder and Copy pairing code](../apps/web/public/assets/haired-tab-setup.png)

### 2. Load it in your browser

Type the address for your browser into the address bar and press Enter.

| Browser | Address |
|---|---|
| Chrome | `chrome://extensions` |
| Edge | `edge://extensions` |

Enable **Developer mode**, choose **Load unpacked**, and select the opened
`browser-extension` folder containing `manifest.json`. Keep the folder in place.
For development, [load the folder in your checkout](../apps/desktop/browser-extension/).

### 3. Connect the two

In Haired, click **Copy pairing code**. In the browser's Extensions menu, click
**Haired Tab Capture** to open its options. Paste the code into **Pairing code**,
choose **Connect and enable tab capture**, and review the [requested permissions](#permissions-and-data-flow).

![Extension options showing the empty pairing field and connect and disconnect buttons](../apps/web/public/assets/haired-tab-options.png)

After granting access, wait for **Extension connected** in Haired. The
**Select tab** button becomes available. Pin the extension to see its badge.

## Try a capture

Open a non-sensitive HTTP or HTTPS page and scroll the material you want to
share into view. Check the entire visible area before starting.

| Platform | Default **Select tab & answer** shortcut |
|---|---|
| macOS | `Cmd+Option+Shift+T` |
| Windows | `Ctrl+Alt+Shift+T` |

1. Press the shortcut or click **Select tab** in Haired. There is no visible
   desktop prompt. The pinned extension shows a temporary `TAB` badge.
2. Within **30 seconds**, click your current tab or another tab. Keep it active
   until the screenshot finishes. While a request is pending, the toolbar
   button can also capture the active tab.
3. Read the answer in the overlay. Haired uses the default instruction, Fast
   or Deep mode, and Interview Mode settings from **Appearance**. A completed
   answer and its screenshot are saved to encrypted local history.

**To cancel, press Esc before returning focus to the browser.** Haired briefly
takes focus so selecting the already active tab works. Simply bringing a paired
browser window back into focus can trigger capture. A new tab shortcut replaces
the pending request, region capture cancels it, and unused requests expire silently.

## Permissions and data flow

| Permission | Purpose |
|---|---|
| `storage` | Store the pairing code locally in this browser profile. |
| `alarms` | Retry the connection to Haired. |
| `tabs` | Check the URL and title and confirm the same tab is active before and after capture. |
| `http://127.0.0.1:43187/*` | Communicate with the desktop app on this computer. |
| Optional `<all_urls>` | Allow viewport capture across sites because the tab you choose can belong to a different site. Required for tab capture. |

The extension has no content scripts. It sends a PNG and tab title over the
authenticated loopback connection. Haired uses the image and your instruction
for the answer. The current desktop handler ignores the title. A remote model
receives the submitted content even when you launch it through a local CLI.
Choose a local vision model on a local endpoint if the image must stay on the
computer. Only capture material you have permission to share.

The desktop pairing code is encrypted with OS storage. **Copy pairing code**
copies the existing credential to the clipboard. Keep it out of screenshots,
logs, and support messages. **Disconnect** removes the code and optional site
access for that profile. It leaves the desktop code, other paired profiles,
and saved answers intact. Manage past captures separately in **History**.

Screen-share protection depends on the OS and recording path. On macOS it is
best effort. Browser badges and focus changes may be visible. Check the live
share preview with a second participant before relying on protection.

## Troubleshooting

| Symptom | What to check |
|---|---|
| Extension not connected | Keep Haired open and check that the extension is enabled in the right profile. Allow a reconnect cycle (about 30 seconds), then copy the code from the running app and retry pairing. |
| Permission denied | Reopen options, choose **Connect and enable tab capture**, and review the site-access prompt. If your browser policy prevents this, use region capture. |
| No prompt or no answer | Look for `TAB`, try **Select tab** in Shortcuts, and confirm the provider is **In use** and supports images. Rebind a reserved shortcut in **Global actions**. |
| Capture fails or a `!` appears | Try an ordinary HTTP(S) page. Browser settings, extension pages, and local files are unsupported. Avoid switching tabs during capture. For a very large viewport, reduce the window size and retry. |
| Local bridge error | Check the error in Shortcuts. A second Haired instance or another process may be using loopback port `43187`. Resolve the conflict and restart Haired. |
| Extension missing after updating or moving Haired | Open the folder from the updated app. Reload the extension if the path is unchanged. If it moved, remove the old entry, load the new folder, and pair again. |

To uninstall, **Disconnect** in extension options and remove **Haired Tab Capture**
from the browser's Extensions page. For development checks, see the
[extension README](../apps/desktop/browser-extension/) and
[browser test matrix](release-gates.md#browser-tab-capture-gates).
