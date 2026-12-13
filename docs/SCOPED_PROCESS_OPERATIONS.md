# Scoped process operations in Core

Core uses SDK 1.12.0 for foreground services, tunnels and other work that may outlast a UI request. Existing plugins using `requestScopedProcessStart` keep their previous session behavior. To share approval and let Core own teardown, move the complete plan into a single `requestScopedProcessOperationStart` call in the backend. Core cannot combine independent legacy commands after the fact.

## Configure permissions

1. Declare and grant `system.process.exec`, `system.process.start`, and `system.process.scope.<id>` for each command. Configure the exact executable, allowed working directories and narrow argument rules in the host scope.
2. For administrator commands, grant `system.process.start.elevated` and set `elevated: true` on each such command. Provide a short, non-sensitive `elevationMessage` explaining why access is needed.
3. For one approval per connection, declare `system.process.session.elevated` in the plugin and start it. In Manage Plugins → Capabilities, enable **Reuse administrator approval for one operation** and save. Restart the plugin if the running worker still has the old permissions.
4. In Manage Plugins or Settings → Shared Process Scopes, edit **each** elevated scope and select **Reuse administrator approval for this connection**. This defaults to off. The plan must also set `reuseElevation: true`.
5. Review the executable paths, scopes, allowed argument names, hidden argument counts, cleanup conditions and lifetime before approving. No administrator password is saved. Reconnect requires another review.

If the plugin-specific checkbox is disabled, read the explanation below it. Core checks the running SDK version (1.12.0 or later), the plugin’s declared reuse capability and both saved and running permissions. A saved scope preference alone cannot combine separate process requests. You can clear an earlier preference while reuse is unavailable. Shared scopes apply across plugins, so each plugin still needs its own declaration, permission and operation plan.

The macOS and Linux implementations launch a supervised helper via the native administrator dialog or polkit. They need the system Perl runtime and a working desktop authorization agent. A helper accepts only the preapproved command slots, each once. An unsupported reuse request fails with `HOST_UNSUPPORTED`. Windows supports per-command UAC. Ask the user before submitting a separate plan without reuse. A scope or grant denial needs review and must never trigger automatic fallback.

## Backend lifecycle

- Submit a primary command with literal arguments and an absolute allowed working directory. Omit its `timeoutMs` for unlimited runtime. An optional `readyWhen` literal can appear anywhere in a complete stdout or stderr line. Setup starts once, even when output delivery is disabled.
- Return the accepted operation ID immediately. An optional output session belongs in the backend. Keep credentials, command arguments and unredacted output out of UI messages and logs.
- Use `getScopedProcessOperationStatus(id)` to follow progress. Acknowledge disconnect with `requestScopedProcessOperationStop(id)` or cancel pending approval with `cancelScopedProcessOperation(id)`. Wait for a terminal status before treating cleanup as complete.
- Pair each resource removal with `ifSetupSucceeded` using its zero-based setup index. Use `ignoreNonzeroExit` only where a normal nonzero cleanup exit is acceptable. Later eligible finalizers still run if an earlier command fails. Revoked or changed permissions block further affected commands.
- After a timeout or reload, call `listScopedProcessOperations()` before retrying. A lost start receipt can be looked up by its correlation ID. Keep one poll in flight, ignore older revisions, back off on errors and stop polling terminal operations. Permit a retry only after a terminal result with `retrySafe: true`. Never infer that the service stopped from a transport timeout.

The worker control deadline is 5 seconds and the default UI deadline is 15 seconds. Host defaults are 90 seconds for approval, 15 for launch, 60 for readiness, 90 for setup, 5 for stop, 60 for cleanup and 5 for release. Each requested stage budget must be between 1 and 300,000 ms. Command limits begin at spawn and must fit the scope ceiling.

On macOS and Linux the supervisor unblocks SIGTERM before launching the tool. When stopping the default operation, Core allows four seconds for the foreground process to shut down on SIGTERM. If it is still running, Core reserves the last second for forced termination and exit confirmation. Shorter budgets reserve at most half for that fallback. The lifecycle trace records the inherited signal mask flag and each stop signal attempted. The terminal result reports the observed exit code or signal.

On release, the helper confirms that it has reaped all children and discarded the approved commands. Core waits for this acknowledgement and the end of the control stream. A missing acknowledgement fails release, even if the authorization launcher exits successfully.

## Recovery and verification

Manage Plugins → **Process operations** shows the operation ID, phase, authorization, timings, exit status and teardown results. Refresh status before retrying an interrupted request. Recent outcomes are held in memory for up to five minutes, subject to the history limit of 64 per installation. Unconfirmed termination remains visible and blocks a new operation on that primary scope. A replacement worker can inspect its installation’s outcomes without inheriting approval. A hard host crash can interrupt cleanup. Check external resources after a crash.

Run the isolated regression without a VPN, network changes or administrator access.

```sh
npm run test:unit -- --runInBand tests/unit/process-operations.test.js tests/unit/scoped-process-worker-integration.test.js
```

The POSIX test substitutes the authorization launcher and runs the supervisor as the test user. It checks one primary, four setup and four cleanup slots, including a tolerated exit and both finalizers. A second operation requires fresh approval. These tests do not validate OS dialog behavior.
