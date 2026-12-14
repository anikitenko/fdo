# Userscript Studio

Draft and revise Tampermonkey scripts using a configured FDO assistant. This plugin needs a Core build with the SDK 1.13.0 AI operation bridge and userscript review handlers from [issue #58](https://github.com/anikitenko/fdo/issues/58).

## Set up a workspace

1. Open **Create a plugin**, choose this folder, and review the requested capabilities before enabling the plugin.
2. In **Manage plugins**, enable Host AI access, assistant listing and AI requests. For local versions also grant JSON storage. Clipboard write is optional.
3. Select an assistant by name, provider and model. **Prompt only** works without a browser. Include the target site in your request. Refresh the list after changing assistant settings.

## Inspect an existing browser tab

Use **Google Chrome**, **Microsoft Edge** or **Chromium** on macOS, Windows or Linux. Use a standard desktop installation with the [Playwright extension](https://github.com/microsoft/playwright/tree/main/packages/extension) in the profile you want to share. Firefox and WebKit require [separately launched sessions](https://github.com/anikitenko/fdo/issues/60).

1. Configure a signed-in native Codex coding assistant with its matching code-mode helper.
2. In **Settings → AI Extensions → MCP Tools**, add a trusted Playwright MCP command using stdio. For example, use `npx` with the separate arguments `-y`, `@playwright/mcp@0.0.87` and `--extension`. Core manages the extension URL and temporary output. Leave other browser flags and Playwright environment overrides empty.
   - For an existing server, expand **Tools and settings**. Select **Browser** and then **Browser profile**. Older servers retain their Chrome profile. FDO checks profiles only for the selected browser. If one has Playwright installed, FDO suggests it. Confirm with **Save MCP permissions**. Changing browsers or profiles clears the previous token.
   - If access is blocked, choose **Allow browser profile access** and approve the browser data folder in the system dialog. FDO rescans automatically. If access remains blocked, check privacy settings for FDO or the app launching it, restart and refresh AI Extensions.
   - Leave **Playwright extension token** empty for manual connection. A saved token enables automatic connection for regular Codex use. FDO encrypts the token with the other AI credentials and never displays it again. Playwright passes it to the browser in the extension launch URL. Only use a trusted command. For Studio and tool discovery FDO omits the token so the extension can show the picker.
   - **Check connection** verifies MCP tool discovery only. To test browser access, follow the steps below. If Playwright reports a missing extension, check the profile selection and ensure the extension is installed and enabled there. After changing settings, disconnect any existing selection and refresh Studio.
3. Discover the tools and assign exactly one enabled extension server to that Codex assistant. Enable `browser_snapshot`. Grant **Inspect a browser tab** in Manage plugins. Select Codex and check **Inspect tab · Read only**.
4. Select **Choose tab**, approve the FDO dialog and choose a non-sensitive HTTP or HTTPS tab from Playwright’s list in the selected browser. Studio displays the selected origin. **Change tab** opens the list again. **Disconnect** releases the selection. The connection stays open across idle time, revisions and cancelled requests until you disconnect, switch tabs or close Studio. Disconnect before changing the assistant or access mode. If permissions are revoked, the assistant configuration changes or the connection is lost, select the tab again. Selection uses a local snapshot and sends no prompt to the assistant.
5. Confirm the site, describe the change and choose **Generate script** or press Command + Enter on macOS or Ctrl + Enter on Windows or Linux. The host checks the exact origin again before passing a fresh, filtered snapshot to Codex. Keep it open. If you want to click a button, separately enable `browser_click`, grant **Interact with a browser tab**, and choose the interactive mode. Every click requires confirmation. A button can submit data or change the site.
6. Wait for a verified snapshot count. Cancel to discard an unfinished request. Paths, queries and fragments can change on the same origin. A different origin, multiple tabs reported by the server, an unsupported snapshot or missing evidence stops inspection. A matching URL and reference cannot prove the identity of a tab that has been replaced at the same address.

The assistant receives the request, current draft, site origin, structural roles and a limited set of short control labels. Labels can contain private information. Avoid sensitive pages and remove secrets from drafts. The assigned MCP server itself sees page data. Only use a server you trust. Core does not forward raw page snapshots, console logs, page text, field values or URL queries to the model. Provider retention policies still apply.

### Desktop locations

FDO checks each browser’s standard local data directory. Custom installations and sandboxed packages using different locations may require additional support.

| Platform | Google Chrome | Microsoft Edge | Chromium |
| --- | --- | --- | --- |
| macOS, under `~/Library/Application Support` | `Google/Chrome` | `Microsoft Edge` | `Chromium` |
| Windows, under `%LOCALAPPDATA%` | `Google/Chrome/User Data` | `Microsoft/Edge/User Data` | `Chromium/User Data` |
| Linux, under `$XDG_CONFIG_HOME` or `~/.config` | `google-chrome` | `microsoft-edge` | `chromium` |

For Chromium, FDO uses the desktop executable in Applications on macOS, Chromium's Application directory under Local AppData or Program Files on Windows, or `/usr/bin/chromium` or `/usr/bin/chromium-browser` on Linux.

## Review a script

- Import a JavaScript file or edit the draft directly. Follow-up requests include the current script. Save a version before generating a revision if you want to keep the previous draft.
- **Save version** stores up to 12 scripts locally in plugin JSON storage. The history view compares a saved script with the draft and asks before restoring or clearing. Prompts and snapshots are excluded.
- Check the metadata warnings and review the code yourself. **Test script** requests separate confirmation and runs the script for a short smoke test in a fresh sandboxed Electron page containing a heading, button and table. It has no FDO preload, shared browser profile or Tampermonkey APIs. External requests and page navigation are blocked. This checks basic execution only.
- Choose **Copy** or **Export .user.js**. Installation and testing on the target site are manual.

## Verification

From a built Core checkout, run the Electron CLI with `--cli validate`, `--cli test` and `--cli compile` against `examples/userscript-studio`. Run `npm run test:e2e -- tests/e2e/userscript-studio.spec.js --workers=1 --retries=0` for the isolated direct-provider flow. Set `FDO_TEST_CHROME=1` for the optional Chrome case in `tests/unit/plugin-ai-operations.test.js`. Set `FDO_STUDIO_PICKER_TEST=1` for the synthetic Chrome tab selection and disconnection test without inference. The separate opt-in Electron case with `FDO_LIVE_STUDIO=1` uses one live Codex request. It substitutes a synthetic tab for the extension picker and a test approval for the native confirmation. It requires installed Google Chrome.
