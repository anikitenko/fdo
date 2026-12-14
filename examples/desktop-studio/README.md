# Desktop Studio

Use a separate conversation for each application. For example, keep a Terminal investigation open while you draft a prompt for Copilot in Excel. Switching conversations restores the draft and history. It does not switch OS focus. The server works on the real desktop.

## Set up

1. Use an FDO build containing the [issue #61 desktop bridge](https://github.com/anikitenko/fdo/issues/61) with SDK 1.15.0 or later, host API 1.2 and the `aiDesktopSessions` feature. Use a signed-in native Codex **coding** assistant with its matching code-mode helper.
2. Follow the [desktop server guide](../../docs/CODEX_MCP_TOOLS.md#external-desktop-servers) to install a trusted server. Select only the tools needed below. Assign the assistant, enable the server and save MCP permissions. On Windows, also update the server's `--tools` argument if it filters these tools. For the Terminal and Excel examples use the single argument `Snapshot,App,Click,Type,ControlStatus` after `--tools`.
3. Choose **Create a plugin**, import this folder and review its permissions. In **Manage plugins**, grant **Control desktop apps**. This includes Host AI access, assistant listing and AI requests. No plugin shell, network, clipboard, file or storage grant is needed.
4. Open Desktop Studio and select **Refresh**. Choose an app or enter its exact name, then check the assistant, model, server and allowed tools. **Start session** creates an empty conversation. It does not launch an application. Type your full request, including multiple numbered steps, and press Send. Starter buttons are optional drafts.

| Server | Enabled tools | Limits |
| --- | --- | --- |
| CursorTouch | `Snapshot` for inspection, `App` to open or switch, `Click` for a single or double left click, `Type` for text with optional Enter. Allow `ControlStatus` on Windows for release. | Requires a recognizable focused window and a control with coordinates in the text snapshot. On macOS, Desktop Studio checks the focused window against the application's bundle identifier and looks up its localized name. On Windows the focused title, app suffix or verified dialog owner must match. |
| linux-desktop-mcp | `list_windows` and `describe_ui` for inspection. Optionally allow `get_element_text`, `set_element_value` and `invoke_element_action`. | Open the app yourself and enter a unique accessible title. AT-SPI can replace editable values and invoke supported controls. It cannot launch apps or reliably type into terminal emulators. |

## Choose an application

Type part of a name in **App name or window title**. Suggestions come from the application list and open sessions. For example, type “writer” to find LibreOffice Writer. Use the arrow keys and Enter, click a result, or press Tab to accept a single match. Escape dismisses suggestions and keeps your text. You can enter a custom app or window title. Suggestions do not require a desktop connection or a scan of installed applications.

Terminal, Microsoft Excel and Microsoft PowerPoint have quick picks. The same dialog and double-click rules apply to every target.

For PowerPoint, open a presentation and try **Review slide**. **Draft a prompt** asks Codex to enter a request in Copilot and leave it unsent.

## Try two sessions

- **Terminal**. Use the Terminal quick pick even on localized Macs, or enter a different app name such as iTerm2. Send “Open Terminal and confirm it is ready.” Then send “Run the command ls here.” Check the active window, click location, text and Enter flag before approving. Next try “Debug my DNS using read-only diagnostics. Explain each result before proposing a change.” Commands run with the terminal's current privileges. Use a disposable, non-elevated shell with a clear prompt.
- **Excel**. Choose **New session**, enter Microsoft Excel or the matching title and open a disposable workbook. Ask “Find and click Copilot.” Then “Enter this prompt in Copilot without submitting it: Summarize the visible rows.” Review the typed text and leave Enter off. The Copilot button depends on the installation and account. Sending content to Copilot is a separate disclosure.
- Return to Terminal in **Sessions**. Ask “What did we learn?” The host sends up to eight recent turns from that session, including up to 4,000 characters of each answer. If an approved request fails, a follow-up like “спробуй ще раз” can refer to the original request. The assistant receives the failure code and activity counts. A request declined before sharing stays out of this history. Commands, paths and results can appear in that context. The UI retains the last 32 messages. Close a session to discard it. There are at most 12 sessions per plugin instance.

## Dialogs and double-clicks

Ask to open a folder in a file picker, or to double-click a named control in any app. The server must expose the control. Review the target and action before choosing **Allow once**.

- **macOS** checks the focused application, window and attached dialog against the MCP snapshot.
- **Windows** checks the window title and handle. For a dialog such as “Save As” without an application name, FDO uses a fixed read-only Windows PowerShell query for the foreground and owner window handles. FDO matches the owner to the session app before and after approval. If the check is unavailable or ambiguous, input stops.
- **Linux** selects a unique AT-SPI dialog in the chosen application and rechecks the window and element after approval. A literal double-click requires the element to expose that action. When the goal is simply to open an item, an advertised Activate action can do that in one request. FDO never simulates a double-click with two separate clicks.

## Read the result

Assistant replies support Markdown headings, emphasis, lists, quotes, simple pipe tables, inline code and fenced code blocks. Model-supplied HTML, images and links remain inert. The line below each reply reports what the desktop server returned. A text inspection is not a screenshot. Ask “Take a screenshot” or “Зроби скріншот” to select **Share full-screen images and attach the final screenshot**, or select it manually before sending. Review the checkbox and make sure the entire display is safe to share. The desktop server must support Snapshot with images. Click the attached thumbnail to enlarge it, use **Actual size** to inspect details and press Escape to close. A server may annotate its images.

FDO attaches only the latest confirmed capture after the last action. If the server returned only text or the target changed, no earlier image is substituted. Images are kept in memory until the session closes or an older image is evicted to stay within 32 captures and 64 MiB across sessions. No screenshot file is saved by FDO.

## When an app rejects input

Desktop Studio asks the agent to inspect the message and acknowledge a clearly informational error only when it can verify the dismiss button. It should then inspect the field again and correct just the rejected entry. If Excel reports a formula error, the agent checks the formula against the workbook’s locale and keeps literal text, formulas, numbers and dates distinct. If the same error returns or the dialog is ambiguous, it should stop and explain what needs attention.

## Approve actions for one session

Choose **Always allow for this session** on the first sharing prompt or on an action panel. FDO will share later requests and desktop text and run allowed actions without further prompts for this conversation, app, assistant and server. This includes launching, switching, clicking, editing and typing with Enter. These actions can run commands, send data or modify files. Approve the session before opening a menu so later steps can proceed without moving the pointer. FDO still checks the target and control before input.

A text-only grant does not cover screenshots. If you request full-screen images later, choose **Continue** for that request or **Always allow for this session** to include images on future requests where you enable them.

**Reset approval** clears the grant and disconnects the server while keeping the conversation. **Cancel**, a failed request, closing the session, losing access or unloading the plugin also clears approval. Other sessions need their own approval, even for the same app.

## Approve an action with the keyboard

The initial **Continue** dialog asks to share desktop context. After that, each **Allow once** panel supports keyboard approval, including app launch and switch requests. Press the displayed shortcut instead of clicking the button.

For an open menu, keep the pointer where it is and review the exact action in the FDO panel. Use the keyboard shortcut **shown in that panel**. The first choice is **⌘ Shift Y** on macOS or **Ctrl + Shift + Y** on Windows and Linux. If that shortcut is busy, FDO tries K instead of Y. The shortcut is active only while the panel is visible and approves one action. FDO checks the menu item again without switching apps. If it disappeared or changed, input stops. Some desktops block global shortcuts. Clicking the panel can dismiss a menu, so check the result before retrying.

## Follow a request

The progress bar above the conversation shows the current step, time spent on that step and total elapsed time including approvals. Expand it to see each step and its duration. The sequence depends on the request. Codex can inspect a window several times before and after input. When an action needs review, **Allow once** appears in a separate panel that leaves keyboard focus with the target. The panel closes before FDO checks the window and control again. Moving the pointer to the panel does not change the approved coordinates. A double-click uses at most one approval and one input request, in addition to the read-only checks.

Each session keeps the step history for its latest request in memory until you start another request or close the session. A stopped request shows the last step reached. Check the app before retrying because an action might already have taken effect.

## Privacy and limitations

FDO starts the MCP server after the first approved request and keeps its connection open for that session. Later requests use the same approval only if you chose session access. Each gets a separate Codex process, temporary bridge and fresh window or element checks. A connection is never shared between sessions. When Codex launches or switches to an app, FDO returns the fresh window inspection with that action so Codex can skip a separate request. The server process can retain its own state while idle. **Close session** disconnects it.

FDO checks the connection before reuse. If it has dropped, FDO reconnects before sending any tool calls. On macOS, FDO reconnects to verify focus if a switch leaves the wrong window in front or the app cannot be explicitly refocused after approval. FDO does not automatically replay clicks, commands or typing. Cancelling or failing a request, closing the plugin or losing access disconnects the server.

With session approval, later requests can share desktop content automatically. Desktop text can include other window titles or private fields. Only opt into full-screen images when the entire display is safe to share and the model accepts images. Tool output and screenshots go to the assistant. The plugin receives the answer, activity counts and an expiring local reference to the final screenshot when enabled. Keep private data and credentials out of requests. Provider retention policies apply.

FDO limits the tools offered to this plugin's requests. Regular Codex requests outside this plugin still have their saved MCP permissions. Never grant a server broader access than you trust. Only choose session approval for a task you trust. After approval the server can refocus the named app if permitted. A focus and control check reduces mistakes but does not lock a window or guarantee the identity of the document. Close other windows of the same app, especially when switching terminals or workbooks. Avoid touching the desktop during execution. A changed target, missing text coordinates, an inaccessible editor or a conflicting app title can prevent interaction. Images alone do not authorize arbitrary clicks.

One Desktop Studio request runs at a time. **Cancel** stops further work, without rolling back actions. Inspect the app before retrying. If you change the assistant, connection or grants, start a fresh session. Disable the server in **AI Extensions** or revoke the plugin permission to stop future use. Closing a session does not close the application.
