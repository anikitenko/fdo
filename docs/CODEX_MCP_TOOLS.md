# MCP tools for Codex coding assistants

In Settings → AI Extensions → Codex → MCP Tools, add an HTTP or command server. Select its allowed tools, assign one or more saved Codex coding assistants, enable the server, and save permissions. Changes take effect on the next request. Codex remains available only as a coding assistant.

## HTTP servers

Remote endpoints use HTTPS. Local development endpoints may use HTTP with `localhost`, `127.0.0.1`, or `[::1]`. Embedded URL credentials, query strings, and fragments are rejected. Supported authentication:

- None, with optional custom headers.
- Bearer token.
- OAuth browser sign-in for public desktop clients, with metadata discovery, PKCE, dynamic client registration where supported, and refresh tokens.

Add custom headers as name/value rows, for example name `X-Team` and value `devops`. Values are stored in FDO settings and hidden from the inventory. Reserved transport headers and conflicting Authorization settings are rejected. Custom headers are sent only to the configured MCP endpoint, including when OAuth discovery uses a different endpoint.

For OAuth, select **Add server and sign in**, complete consent in your browser, then **Check connection** to discover tools. A public client ID can be provided when dynamic registration is unavailable. For a pre-registered client, register `http://127.0.0.1:PORT/callback` and enter that callback port. Otherwise FDO chooses an available loopback port and retains the redirect URI for subsequent sign-ins. Scopes are optional. Sign-in can be cancelled and has a three-minute limit. Sign out removes locally saved credentials; it does not sign you out of the provider’s browser session or revoke its consent grant.

FDO keeps OAuth credentials separate from server configuration. Tokens, headers, and environment values are not included in assistant prompts or public extension inventory. Existing remote bearer connections remain supported.

## Command servers / stdio

Choose **Command · stdio** and specify an installed executable and add one literal argument per row. Use the arrow buttons to reorder arguments and the cross to remove a row. FDO launches it without a general shell using the MCP SDK’s cross-platform process transport. `node`, `npx`, and `uvx` are examples; install the required runtime and server separately. Executable paths and arguments containing spaces are supported. Windows command shims are handled by the process transport.

For an installed Node server:

- Command: `node`
- Argument 1: `/absolute/path/to/server.js` (Windows example: `C:\tools\server.js`). Enter paths directly without JSON escaping or extra quotes.
- Working directory: optional absolute path; defaults to your home directory.
- Environment: name/value rows, such as name `SERVICE_TOKEN` and its value. Values are masked while editing; use Show values to inspect them.

Only basic OS variables and explicitly configured environment values are forwarded. Use environment variables for secrets rather than command arguments. Server stdout must contain MCP protocol messages. Stderr is drained without recording potentially sensitive output. Connection testing starts the process and discovers tools without calling them. The process is closed after testing or after the coding request ends.

Command servers run with your user permissions as separate trusted tools. Their filesystem and network access depend on that server’s configuration. Codex’s shell remains disabled. To change connection configuration, remove and add the server again; tool and assistant permissions can be changed directly.

## External desktop servers

**Before you connect**, close private windows or use a separate test session. A desktop server can see window titles, UI text and screenshots across apps. Its input tools can change documents, submit forms or operate a terminal. Tool results can reach your model provider. Even a text-only snapshot may include sensitive information.

**Test and add server** launches third-party code as your OS user. Startup can prompt for permissions before you select any tools. FDO limits the assistant's tool calls, but cannot restrict what the server process itself does with OS access. Review the pinned package and its dependencies first. Leave shell, clipboard, file and general command tools unchecked.

Save a Codex coding assistant in **AI Assistants**. In **Settings → AI Extensions → Codex → MCP Tools → Add MCP server**, choose **Command · stdio**. Use one example below. Install outside FDO first, enter absolute paths without quotes, put each argument in its own row and leave the working directory blank.

### macOS — [CursorTouch MacOS-MCP](https://github.com/CursorTouch/MacOS-MCP)

Upstream targets macOS 12+ and Python 3.11+. In a logged-in desktop session with [uv](https://docs.astral.sh/uv/) and Python 3.13, install [0.4.7](https://pypi.org/project/macos-mcp/0.4.7/) with `uv tool install --python 3.13 macos-mcp==0.4.7`. Locate the executable with `uv tool dir --bin`.

| Field | Value |
| --- | --- |
| Server name | `Mac desktop` |
| Command | `/Users/alice/.local/bin/macos-mcp` (substitute your path) |
| Argument 1 | `serve` |
| Environment | `ANONYMIZED_TELEMETRY` = `false` |

Under **System Settings → Privacy & Security**, Accessibility allows UI inspection and input. Screen Recording allows screen capture. This release checks permissions at startup and may also prompt for access to System Events. Check which process macOS identifies, including the Python interpreter running the server. Only grant access to a trusted installation. After a change, restart the affected process and retry discovery. A terminal test can have different permissions from a launch through FDO.

### Windows — [CursorTouch Windows-MCP](https://github.com/CursorTouch/Windows-MCP)

Use a signed-in, unlocked Windows 10 or 11 desktop, uv and Python 3.14. Install [0.9.1](https://pypi.org/project/windows-mcp/0.9.1/) with `uv tool install --python 3.14 windows-mcp==0.9.1`. Find the executable with `uv tool dir --bin`.

| Field | Value |
| --- | --- |
| Server name | `Windows desktop` |
| Command | `C:\Users\Alice\.local\bin\windows-mcp.exe` (substitute your path) |
| Argument 1 | `serve` |
| Argument 2 | `--tools` |
| Argument 3 | `Snapshot,Type,ControlStatus` (one row) |
| Environment | `ANONYMIZED_TELEMETRY` = `false` |

Use a standard account and an ordinary, non-elevated target. [Windows restricts input to higher-integrity processes](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput). Avoid UAC prompts and secure desktops. Keep the server's control indicator and takeover controls enabled. In this release an unanswered control countdown can grant control. Choose **Deny** to decline. Press **Ctrl+Alt+Shift+Backspace** to take back control, then cancel the request in FDO.

### Linux — [linux-desktop-mcp at 18519f5](https://github.com/lotnikov/linux-desktop-mcp/tree/18519f56e7255a69c5c1e9cc7c95741c74eddc03)

Use the same graphical login as the target app, with desktop accessibility enabled, a session D-Bus and AT-SPI2. On Debian, install `git`, `python3-venv`, `python3-gi`, `gir1.2-atspi-2.0` and `at-spi2-core`. Use the system Python so the virtual environment can see PyGObject. Prepare the server without registering it with other clients.

```sh
git clone https://github.com/lotnikov/linux-desktop-mcp.git
cd linux-desktop-mcp
git checkout --detach 18519f56e7255a69c5c1e9cc7c95741c74eddc03
/usr/bin/python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install mcp==2.3.0
```

| Field | Value |
| --- | --- |
| Server name | `Linux desktop` |
| Command | `/home/alice/linux-desktop-mcp/.venv/bin/python` (substitute your path) |
| Argument 1 | `/home/alice/linux-desktop-mcp/server.py` |
| Environment | `DBUS_SESSION_BUS_ADDRESS` = the literal value from `printenv DBUS_SESSION_BUS_ADDRESS` in the desktop session |

FDO does not forward desktop session variables automatically. If needed, copy `XDG_RUNTIME_DIR` and the session's `DISPLAY` or `WAYLAND_DISPLAY` as separate environment rows. Never enter shell expressions. The accessibility bus can expose other applications without individual permission prompts.

AT-SPI reading and direct edits work on both X11 and Wayland when the app exposes a tree and an editable widget. Some Electron apps need a restart with `--force-renderer-accessibility`. The optional clipboard fallback needs X11, xclip, xdotool and wmctrl. Leave it off for this test. Do not assume XWayland can control native Wayland windows.

### Verify access and turn it off

| Server | Observe first | Add for the scratch test |
| --- | --- | --- |
| Mac desktop | `Snapshot` | `Type` |
| Windows desktop | `Snapshot` | `Type`, `ControlStatus` |
| Linux desktop | `list_windows`, `describe_ui`, `get_element_text` | `set_element_value` |

1. Choose **Test and add server**. Confirm the card says **Disabled**. Expand **Tools and settings**. Select only the tools in **Observe first**, check one assistant under **Use with these Codex assistants**, turn on **Enable** for the server and choose **Save MCP permissions**. Allowed tools can run without a new FDO prompt on every call.
2. Open a blank, unsaved scratch document in TextEdit, Notepad or a GTK editor. Give it a distinctive window title if possible. Ask the assigned assistant to find the window and describe the empty editor without changing it. On CursorTouch, request `use_vision=false`. If the target is ambiguous or the text is inaccessible, stop.
3. For a write test, add only the tools in the last column and save again. Bring the scratch editor to the front immediately after sending the request. Use a fresh inspection in the same request as the edit. Coordinates, labels and element references can change between calls or expire when FDO closes the server.

   > Find the scratch editor again. Stop unless you can confirm its identity and that its field is empty. Enter only FDO-61 OK there. Stop if focus changes. Do not clear text, press Enter or save. Inspect the same field again and report the observed text. If you cannot read it back, say so. On Windows release control with ControlStatus using release=true when finished.

4. Check the field yourself and look for actual tool completions in **AI Progress**. A successful typing response alone does not confirm the result. Discard the scratch document.
5. Stop any active request. Turn off **Enable** and click **Save MCP permissions**. On a new request, confirm that the assistant no longer has this server. Disabling preserves selections. **Remove server** deletes the FDO entry. Revoke OS permissions separately when finished.

### Keep conversations separate with Desktop Studio

The optional [Desktop Studio example](../examples/desktop-studio/README.md) keeps a separate target, assistant, server, draft and recent conversation for each application. Use it to switch between a Terminal investigation and an Excel Copilot draft. It needs a separate **Control desktop apps** plugin grant. Approve requests and actions individually or choose **Always allow for this session** in the [action panel](../examples/desktop-studio/README.md#approve-actions-for-one-session). These additional checks apply to plugin sessions only.

For CursorTouch, add `App` for launching or switching and `Click` for single or double clicks on an inspected control. The [dialog and double-click guide](../examples/desktop-studio/README.md#dialogs-and-double-clicks) covers macOS sheets, Windows owner verification and Linux accessibility actions. For the Windows example above, replace argument 3 with `Snapshot,App,Click,Type,ControlStatus` if you need all five tools. Save the corresponding FDO permissions too. No shell tool is required.

### Desktop verification record

For [issue #61](https://github.com/anikitenko/fdo/issues/61), the Electron Settings test uses an inert stdio fixture. It checks disabled defaults, selecting one tool and one assistant, saving and disabling again without a tool call. The Desktop Studio Electron test switches between Terminal and Excel, restores a draft and declines an approval. It verifies that the server never started. The following checks used separate test profiles on macOS. Only the Terminal session used a live model.

| Server version | Verified | Still to verify |
| --- | --- | --- |
| MacOS-MCP 0.4.7 | macOS 27.2.1 arm64, Python 3.13. FDO discovered 12 tools, assigned only `Snapshot` and disabled the server. In a separate live test with `App`, `Snapshot` and `Type`, Desktop Studio opened a localized Terminal and confirmed a fresh zsh prompt. The next request in the same session ran `ls` once and read back the output and returned prompt. Screenshots stayed off. | Other applications, including Excel and PowerPoint. |
| Windows-MCP 0.9.1 | Resolved Windows x64 / Python 3.14 dependencies. The wheel’s tool filter retained only the three requested names in a FastMCP test registry on macOS. | Launch, discovery, permissions and scratch test on Windows. |
| linux-desktop-mcp 18519f5 | Debian 13 arm64, GTK 3, MCP SDK 2.3.0. FDO discovered 10 tools over container stdio, assigned only `list_windows` and disabled the server. Native Codex with scripted local responses used FDO's bridge to find a GTK window, inspect an empty field, write `FDO-61 OK` and read it back on both Xvfb (X11) and Weston (Wayland). The same exercise passed through Desktop Studio’s tool filter with scripted approval for that field and value. | Native Linux FDO session and non-GTK apps. |

## Runtime boundaries

FDO connects to configured servers through the official MCP SDK and exposes an authenticated temporary loopback bridge to local Codex. Provider credentials remain in FDO. The bridge filters the tool catalog and rejects calls to unselected tools. Trusted connections may also expose MCP resources. Saving permissions authorizes the selected tools to run during requests without asking each time.

The bundled code-mode helper can call MCP tools without enabling shell tools or host filesystem imports. On macOS the agent sandbox allows only its temporary bridge ports while retaining host filesystem restrictions and denying other loopback ports. The bridge closes with the request. Staged recovery detects changes to server configuration, assignments, tool permissions, or explicit OAuth sign-out; routine token refresh does not invalidate a checkpoint.

AI Progress shows configured server/tool counts and actual native MCP start/completion/failure events without arguments or tool results. A configured-server message alone does not prove a call occurred. Active calls suspend answer-stream idle checks, subject to a 75-second host bound and the existing first-answer and total-request deadlines. FDO does not automatically replay failed requests once MCP execution began; a manual retry may repeat external actions.

## Verification

- `node scripts/check-mcp-transports.cjs`: offline stdio, local HTTP, custom headers, authenticated bridge, tool filtering, macOS port boundary, and OAuth discovery/registration/PKCE/state/token exchange.
- `node scripts/check-codex-mcp.cjs`: external native direct and code-mode tool calls against mocked inference and MCP endpoints.
- `npm run test:ai:isolation`: native filesystem isolation.
- `npx playwright test tests/e2e/ai-extensions-settings.spec.js --workers=1`: Settings IPC and persistence.

To test manually, enable the OpenAI Docs example and ask the assigned Codex assistant: “Use the configured OpenAI Docs MCP server to find documentation for Responses API remote MCP tools. Explain tool allowlists and approvals and include retrieved links.” Test real OAuth providers in their own environments. See the [desktop verification record](#desktop-verification-record) for platform coverage.

References: [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp), [MCP authorization specification](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization), [MCP transports](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports).
