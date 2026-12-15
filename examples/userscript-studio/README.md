# Userscript Studio

Investigate a website, prototype a change with a Tampermonkey script and plan how to implement it in the website source. This plugin needs a Core build with the SDK 1.14.0 AI operation bridge and userscript review handlers from [issue #58](https://github.com/anikitenko/fdo/issues/58).

## Set up a workspace

1. Open **Create a plugin**, choose this folder, and review the requested capabilities before enabling the plugin.
2. In **Manage plugins**, enable Host AI access, assistant listing and AI requests. For local versions also grant JSON storage. Both Copy buttons use the built-in host handler. They require the optional `system.clipboard.write` and `system.host.write` grants. Review the broader host permission before enabling it.
3. Select an assistant by name, provider and model. **Prompt only** works without a browser. Include the target site in your request. Refresh the list after changing assistant settings.

## Investigate and prototype a change

1. In **Investigate**, describe the question in your own words or edit a starter. Try “Make the primary action easier to find on mobile. Explain the likely trade-offs and how I could test the change.” Connect a page for evidence. **Prompt only** gives advice based on your brief alone.
2. Choose **Investigate** for a read-only report. The assistant receives filtered structure, approved control labels and available counts. Isolated browsers also report heading counts, image alternatives, title and description lengths and the presence of selected metadata. Page text, screenshots and full addresses are excluded from automatic evidence. Check the report against the page.
3. Choose **Propose userscript** to ask for a prototype based on the report. Alternatively, use **Userscript** to import, write or generate a draft. Return to **Investigate** and opt into **Include draft in AI review** to ask about that code. Remove secrets first. Review the proposed diff and choose **Apply to draft** or **Discard**. Applying changes only the editor.
4. Connect a read-only Firefox or WebKit session. Choose **Preview on copy** and review the address and entire draft in the host dialog. This action works without sending the draft to AI. FDO loads the approved address again in a fresh profile, allows client rendering, takes the copy offline and executes the approved JavaScript once. The original session stays untouched. The initial page load makes real network requests. Use a test site for sensitive workflows.
5. Compare the 960 × 540 screenshots, DOM counts, errors and blocked requests. The fresh copy has no login. Apps requiring writes, service workers, sockets, frames or delayed data can look different. The preview runs after load without Tampermonkey grants or metadata matching. Dynamic content can change the images independently of the draft. Review the screenshots yourself.
6. For implementation guidance, enable **Include draft in AI review**, choose **Move to source**, add framework or component details to the editable brief and choose **Investigate**. The request includes the current draft and preview metrics. Screenshots stay local. Use **Copy report** to take the plan to your repository, implement the change and verify it with your usual tests and CI. Studio does not edit the repository, install scripts or deploy changes.

## Inspect an existing browser tab

Use **Google Chrome**, **Microsoft Edge** or **Chromium** on macOS, Windows or Linux. Use a standard desktop installation with the [Playwright extension](https://github.com/microsoft/playwright/tree/main/packages/extension) in the profile you want to share. For Firefox or WebKit use the isolated workflow below.

1. Configure a signed-in native Codex coding assistant with its matching code-mode helper.
2. In **Settings → AI Extensions → MCP Tools**, add a trusted Playwright MCP command using stdio. For example, use `npx` with the separate arguments `-y`, `@playwright/mcp@0.0.87` and `--extension`. Core manages the extension URL and temporary output. Leave other browser flags and Playwright environment overrides empty.
   - For an existing server, expand **Tools and settings**. Select **Browser** and then **Browser profile**. Older servers retain their Chrome profile. FDO checks profiles only for the selected browser. If one has Playwright installed, FDO suggests it. Confirm with **Save MCP permissions**. Changing browsers or profiles clears the previous token.
   - If access is blocked, choose **Allow browser profile access** and approve the browser data folder in the system dialog. FDO rescans automatically. If access remains blocked, check privacy settings for FDO or the app launching it, restart and refresh AI Extensions.
   - Leave **Playwright extension token** empty for manual connection. A saved token enables automatic connection for regular Codex use. FDO encrypts the token with the other AI credentials and never displays it again. Playwright passes it to the browser in the extension launch URL. Only use a trusted command. For Studio and tool discovery FDO omits the token so the extension can show the picker.
   - **Check connection** verifies MCP tool discovery only. To test browser access, follow the steps below. If Playwright reports a missing extension, check the profile selection and ensure the extension is installed and enabled there. After changing settings, disconnect any existing selection and refresh Studio.
3. Discover the tools and assign exactly one enabled extension server to that Codex assistant. Enable `browser_snapshot`. Grant **Inspect a browser tab** in Manage plugins. Select Codex and check **Inspect tab · Read only**.
4. Select **Choose tab**, approve the FDO dialog and choose a non-sensitive HTTP or HTTPS tab from Playwright’s list in the selected browser. Studio displays the selected origin. **Change tab** opens the list again. **Disconnect** releases the selection. The connection stays open across idle time, revisions and cancelled requests until you disconnect, switch tabs or close Studio. Disconnect before changing the assistant or access mode. If permissions are revoked, the assistant configuration changes or the connection is lost, select the tab again. Selection uses a local snapshot and sends no prompt to the assistant.
5. Confirm the site. Choose **Investigate** for a read-only report. To generate a script, switch to **Userscript**, describe the change and choose **Generate script**. Command + Enter on macOS or Ctrl + Enter on Windows or Linux submits the active brief. The host checks the exact origin again before passing a fresh, filtered snapshot to Codex. Keep it open. If you want to click a button, separately enable `browser_click`, grant **Interact with a browser tab**, and choose the interactive mode. Every click requires confirmation. A button can submit data or change the site.
6. Wait for a verified snapshot count. Cancel to discard an unfinished request. Paths, queries and fragments can change on the same origin. A different origin, multiple tabs reported by the server, an unsupported snapshot or missing evidence stops inspection. A matching URL and reference cannot prove the identity of a tab that has been replaced at the same address.

The assistant receives the request, site origin, available page metrics, structural roles and a limited set of short control labels. Labels can contain private information. Avoid sensitive pages and remove secrets from drafts. The assigned MCP server itself sees page data. Only use a server you trust. Core does not forward raw page snapshots, console logs, page text, field values or URL queries to the model. Provider retention policies still apply.

### Desktop locations

FDO checks each browser’s standard local data directory. Custom installations and sandboxed packages using different locations may require additional support.

| Platform | Google Chrome | Microsoft Edge | Chromium |
| --- | --- | --- | --- |
| macOS, under `~/Library/Application Support` | `Google/Chrome` | `Microsoft Edge` | `Chromium` |
| Windows, under `%LOCALAPPDATA%` | `Google/Chrome/User Data` | `Microsoft/Edge/User Data` | `Chromium/User Data` |
| Linux, under `$XDG_CONFIG_HOME` or `~/.config` | `google-chrome` | `microsoft-edge` | `chromium` |

For Chromium, FDO uses the desktop executable in Applications on macOS, Chromium's Application directory under Local AppData or Program Files on Windows, or `/usr/bin/chromium` or `/usr/bin/chromium-browser` on Linux.

## Launch an isolated browser

Select a Codex coding assistant. Enable **Launch isolated browser** in **Manage plugins**. This includes inspection and AI requests. Enable **Interact with a browser tab** only for separately approved button clicks. Existing tab access alone cannot launch a browser.

Core includes the Playwright runtime. Install the matching browser binaries under the same OS account that runs FDO. The following commands install both engines. Omit either name to install only one.

| System | Shell | Command |
| --- | --- | --- |
| macOS | Terminal | `npx playwright@1.64.1 install firefox webkit` |
| Windows | PowerShell | `npx playwright@1.64.1 install firefox webkit` |
| Linux | Terminal in a desktop session | `npx playwright@1.64.1 install --with-deps firefox webkit` |

Linux system dependency installation may prompt for administrator approval. Refresh Studio after installing browsers. If an engine reported missing system dependencies, restart FDO after installing them.

1. In **Browser session**, choose **Firefox · Isolated** or **WebKit · Isolated**. Each shows its availability. WebKit runs separately from Safari. Neither engine needs the Playwright extension, an extension token or a personal profile.
2. Choose the access mode and select **Launch**. Enter the HTTP or HTTPS address in FDO's approval window. Verify the site, assistant and access before approving. Use the final destination for sites that redirect to another origin.
3. Verify the origin in Studio. Choose **Investigate** for a report or **Userscript** to generate a draft. The assistant can receive the site origin, filtered roles and short control labels. Treat the draft as untrusted code. Generation never executes the draft.
4. Cancelling generation keeps the browser available. **Disconnect** or close Studio to release it and its temporary data. Changing origin, losing permission or closing the browser ends the session.

### Manual checks on each system

Test each engine with a disposable site. Check the missing engine state before installing. Cancel approval and verify no window opens. Approve, verify same-origin navigation, and request a cross-origin navigation to confirm the session ends. In read-only mode verify clicks are unavailable. In interaction mode deny one button request and approve another. Check that disconnect, revoking launch and closing Studio all close the window. Relaunch and verify cookies and local storage from the previous session are absent. Check that an existing shared tab is unaffected.

## Compare browsers

1. In **Userscript**, generate a draft, import a userscript or write one in the editor. Enable **Launch isolated browser** for Studio. The comparison runner uses separate Playwright installations, independently of any tab or browser selected in Compose.
2. Install the test engines you need with `npx playwright@1.64.1 install chromium firefox webkit` in Terminal on macOS or PowerShell on Windows. On desktop Linux use `npx playwright@1.64.1 install --with-deps chromium firefox webkit`. Reopen **Compare browsers** after installing. Unavailable engines are disabled.
3. Choose one or more installed engines. Use the built-in sample table or **Load HTML** to supply a representative local file up to 200 KB. The sample has a button, a heading and table headers. Try a script that adds an event listener to the button and reveals a new element. Set the click selector to `button` and the expected visible selector to the new element, for example `#details`.
4. Check the name of the assistant for automatic compatibility review. Turn the checkbox off to run entirely local checks. **Review and run** opens FDO's confirmation window with the exact source, engines and optional click. Cancelling leaves the draft unchanged.
5. Compare the cards for execution status, error category, detected blocks, element counts and visibility. Toggle **Show before** or **Show after** and enlarge a screenshot to inspect details. Each engine starts clean. A failed check in one engine does not prevent later tests.
6. When enabled, AI review sends the source and per-engine measurements through a separate text request. Screenshots, fixture contents, selectors and raw browser errors are excluded from that request. Compare the suggested changes and review the complete proposal before applying. Discard it or apply it to the editor. Applying never installs or runs code. Select **Review and run** again to verify the proposed change.

The test page uses an intercepted example.org address at 960 × 540. Fixture JavaScript, external resources and network access are blocked. No signed-in profile or existing tab is used. The runner executes the draft directly after the page loads, without implementing Tampermonkey grants, URL matching or injection timing. A click requires one matching element. The check observes the page for 600 ms after execution or the optional click. A pass means the observed checks succeeded. Verify longer workflows and extension-specific behavior separately. Screenshots over 220 KB are omitted.

## Review a script

- Import a JavaScript file or edit the draft directly. Follow-up requests include the current script. Save a version before generating a revision if you want to keep the previous draft.
- **Save version** stores up to 12 scripts locally in plugin JSON storage. The history view compares a saved script with the draft and asks before restoring or clearing. Prompts and snapshots are excluded.
- Check the metadata warnings and review the code yourself. **Test script** requests separate confirmation and runs the script for a short smoke test in a fresh sandboxed Electron page containing a heading, button and table. It has no FDO preload, shared browser profile or Tampermonkey APIs. External requests and page navigation are blocked. This checks basic execution only.
- Choose **Copy** or **Export .user.js**. Installation is manual. Use **Preview on copy** for a local check before testing with Tampermonkey.

## Verification

Set `FDO_TEST_COMPARISON=1` for the Electron suite to exercise generation, approval denial, a three-engine test with a Firefox-specific failure, local assistant review, applying a proposal and a fresh successful run. Use `FDO_TEST_MANAGED_BROWSERS=1` with `npm run test:unit -- --runInBand tests/unit/userscript-comparison.test.js` for real-engine checks.

Set `FDO_TEST_MANAGED_BROWSERS=1` when running `npm run test:unit -- --runInBand tests/unit/plugin-browser-sessions.test.js` and the Electron suite below to test installed Firefox and WebKit against local fixtures. These checks use no live AI by default. Add `FDO_LIVE_INVESTIGATION=1` only when you want to send one synthetic brief and filtered Firefox evidence to a signed-in Codex assistant. The WebKit preview and implementation brief are checked locally.

From a built Core checkout, run the Electron CLI with `--cli validate`, `--cli test` and `--cli compile` against `examples/userscript-studio`. Run `npm run test:e2e -- tests/e2e/userscript-studio.spec.js --workers=1 --retries=0` for the isolated direct-provider flow. Set `FDO_TEST_CHROME=1` for the optional Chrome case in `tests/unit/plugin-ai-operations.test.js`. Set `FDO_STUDIO_PICKER_TEST=1` for the synthetic Chrome tab selection and disconnection test without inference. The separate opt-in Electron case with `FDO_LIVE_STUDIO=1` uses one live Codex request. It substitutes a synthetic tab for the extension picker and a test approval for the native confirmation. It requires installed Google Chrome.
