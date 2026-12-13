# Scoped process sessions

Revision: 1. Status: approved by the maintainer for implementation.
Tracking issue: [fdo#51](https://github.com/anikitenko/fdo/issues/51).
Contract proposal: [issue discussion](https://github.com/anikitenko/fdo/issues/51#issuecomment-7651719776).

## Summary and ownership

Add backend-only Start and Stop helpers for plugin-owned foreground processes.
The trusted host owns spawning, authorization, output capture and termination.
The plugin decides application readiness from output, not from Start success.
Keep `requestScopedProcessExec` unchanged, including authorization, completion,
results, errors and its current transport.

- **anikitenko/fdo:** process broker, permission catalog, worker IPC adapter,
  scope checks, approval, runtime cleanup and paired integration tests.
- **anikitenko/fdo-sdk:** exported helpers/types, bounded event delivery,
  UTF-8 decoding, lifecycle integration, documentation and a harmless example.
- Reuse this Core branch/PR for implementation. Open one linked SDK PR.
  Both PRs reference the tracking issue and each other.

## Public behavior

- `requestScopedProcessStart(scopeId, payload, options?)` returns
  `Promise<PrivilegedActionResponse<ScopedProcessSession>>`.
  The payload accepts the existing command, args, cwd, env, timeoutMs, input and
  reason fields. Input is UTF-8. Start has no dry-run or output-encoding option.
  Options contain `output?: boolean` (default false) and `correlationId?: string`.
- A successful session exposes `sessionId: string`,
  `exited: Promise<ScopedProcessTerminal>`, optional
  `events: AsyncIterable<ScopedProcessEvent>`, and
  `unsubscribe(): Promise<void>`. The handle stays in the SDK; IPC carries records,
  never promises, iterators, process objects or callable handles.
- Start resolves successfully only after the child's `spawn` event.
  Policy denial, declined approval or spawn failure returns a structured error
  and no successful handle. Never retry a Start automatically after a lost reply.
- `requestScopedProcessStop(sessionId)` returns
  `Promise<PrivilegedActionResponse<ScopedProcessTerminal>>`.
  Stop resolves successfully only after termination is confirmed. Concurrent
  calls share termination work. Stop after a recorded exit returns that outcome.
- A terminal result contains `sessionId`, `reason`, `exitCode: number | null`
  and `signal: string | null`. Reasons are `exited`, `stopped`, `unloaded` and
  `timeout`. An independent exit, including code zero, is `exited`; nonzero
  exits are terminal data, not launch failures.
- The first host-observed exit or accepted termination request fixes the reason.
  Finalize once on child close after stdout/stderr finish. Stop racing with an
  already-observed exit cannot relabel it. One terminal event and the `exited`
  promise expose the same outcome, not two independent completions.
- Unsubscribe ends output delivery and clears queued output, not the process or
  `exited`. Iterator return has the same effect. A new iterator cannot resubscribe.
  Backend handlers may project connection state to iframe UI; direct iframe
  Start/Stop and serialized SDK handles are unsupported.

## Authorization, lifetime and privacy

- Start requires all three grants: `system.process.start`,
  `system.process.exec` and `system.process.scope.<scopeId>`.
  Declare and present the new grant in both SDK and host permission tooling.
  Existing grants do not imply it.
- Bind the broker endpoint to the actual worker object and its runtime epoch.
  Do not accept plugin identity or epoch from the request body. Check endpoint
  validity after asynchronous approval and immediately before spawning.
  A second plugin or reloaded instance receives the same `SESSION_NOT_FOUND`
  error as an unknown ID for Stop, output and exit observation.
- Reuse executable allowlists, argument validation, cwd roots, environment
  allowlists, scope lookup and confirmation policy. Spawn with `shell: false`.
  Keep Start approval caching separate from Exec and bound to the worker epoch.
  Stop and unsubscribe need ownership, not another approval or still-current
  Start grants. Grant revocation must not prevent host cleanup.
- Preserve current timeout defaults and `timeoutCeilingMs`, including the
  existing effective-timeout calculation. Start does not disable the ceiling.
  A longer connection requires a host-configured scope with a higher limit.
  Start the execution timer at spawn, not while approval is pending.
- On Stop, timeout, unload, disable, worker/bridge loss or host shutdown, send
  TERM, then force-kill after one second if needed. Wait at most one further
  second for termination confirmation; otherwise return `PROCESS_STOP_FAILED`.
  Never report a successful stop or invent an exit code on kill failure.
  Invalidate owner access immediately on unload, before awaiting plugin disposal.
- Host cleanup does not depend on disposal code, iframe presence or terminal
  delivery acknowledgement. Release subscriptions and transport waiters on
  owner loss; remove process listeners and timers on close. A failed kill retains
  only bounded host reaping state until close, with no plugin control restored.
- Session metadata contains opaque IDs and lifecycle fields, not command
  arguments, environment, stdin or raw output. New approval previews show only
  host-generated scope/executable labels and limits. Do not interpolate plugin
  reasons or arguments into previews. New audit/error paths use safe codes and
  lifecycle counts; they never persist raw output or secret-bearing requests.

## Output and IPC

- Capture opt-in stdout/stderr before acknowledging Start, including immediate
  output. Send bytes as base64 in the private worker bridge. Queue raw bytes in
  the SDK and decode during iteration with a separate incremental UTF-8 decoder
  per stream. Output events carry `type: "output"`, `sessionId`, `stream`,
  monotonic per-stream sequence and text `data`. Chunks are not lines; malformed
  UTF-8 uses replacement characters.
- Preserve each stream's order without promising stdout/stderr interleaving.
  Limit each data packet to 32 KiB of source bytes. Keep at most 256 KiB of
  queued output per session: 128 KiB in the host and 128 KiB in the SDK, plus
  one in-flight packet. Each queue also holds at most 256 data records, two
  coalesced stream-gap records and one reserved terminal record. Discard empty
  source chunks so metadata cannot form an unbounded queue.
- A slow consumer drops the oldest queued data. Coalesce explicit `type: "gap"`
  events with `sessionId`, stream, lost sequence range and dropped byte count.
  Reset the affected decoder on a gap; never join bytes across missing data.
  Flush remaining decoder tails before yielding the terminal event.
- Use one host read in flight per session and a bounded SDK pump, not an
  unbounded queue or prefetch. Queue final output/gaps before a reserved
  `type: "terminal"` event. The pump resolves `exited` after accepting that
  terminal event, independently of application iterator consumption. Thus
  iterating events preserves output/gap-before-terminal order without requiring
  the application to drain output before awaiting `exited`.
- Without output, or after unsubscribe, use the host's retained terminal state
  for `exited`. Register observation before exposing the handle. Polling waits
  return a pending marker within 25 seconds; renew them without retrying Start.
  No existing 30-second UI bridge timeout limits a session.
- Extend the private worker protocol with `process.start`, `process.next`,
  `process.exited`, `process.unsubscribe`, `process.ack` and `process.stop`
  operations.
  Validate request IDs, payloads and ownership for every operation. Keep these
  operations independent of the secrets database and SSH authorization.
  Install an optional `PluginRegistry.configureScopedProcesses` adapter before
  plugin initialization; clearing the registry invalidates SDK resources.
- Proposed bounded-resource assumptions for this revision: allow eight opening,
  running, stopping or unobserved-terminal sessions per instance and 64
  host-wide; reject excess Starts with `SESSION_LIMIT` before launch. Do not
  expire an unobserved terminal outcome while its owner is alive. The SDK sends
  idempotent `process.ack` only after storing the outcome locally. Then cache at
  most 128 acknowledged outcomes per instance for five minutes, evicting oldest
  first. Repeated Stop during retention returns the same result; after eviction
  return `SESSION_NOT_FOUND` without side effects. Existing SDK handles retain
  their resolved outcome. Unload releases all records belonging to that epoch.

## Implementation references and decisions

- Reuse policy construction and checks in
  `src/utils/plugins/security/hostPrivilegedActions.js:629-650,794-851,1343-1550`;
  do not turn `runProcessExecution` into a session API or change its callers.
- Add a dedicated session broker beside the privileged-action implementation.
  Bind it in `src/utils/plugins/runtime/PluginManager.js` at worker creation
  and invalidate it in both exit/error cleanup and `unLoadPlugin`.
- Extend `src/utils/hostServices/workerBridge.cjs`,
  `src/utils/hostServices/workerLiveSource.js` and the bootstrap in
  `src/utils/plugins/security/pluginRuntimeSecurity.js`. Use the established
  private adapter pattern without routing output through communicator logging.
- Add SDK session helpers and types through public root exports.
  Follow `fdo-sdk/src/utils/hostServices.ts` and `fdo-sdk/src/PluginScope.ts` for
  adapter invalidation and resource cleanup, but keep process policy host-owned.
- Maintainer-selected decisions: backend-only rather than duplicate iframe
  transports; an explicit Start grant rather than widening existing grants;
  current scope ceilings rather than a new lifetime-policy surface; this short
  spec on a draft Core PR, with approval before code; proposal defaults approved.
- Out of scope: PTYs, interactive stdin, shell execution, daemonization,
  process-tree containment, provider-specific readiness rules, new credential
  facilities, a separate lifetime settings UI, Exec refactors and releases.
  A session controls the spawned foreground child, not detached descendants.

## Compatibility and rollout

- New helpers on a host without the optional adapter return
  `{ok: false, code: "HOST_UNSUPPORTED", correlationId, error}` with safe text.
  Never fall back to raw spawning or Exec. Old SDK/host Exec behavior remains.
  A lost active bridge fails pending SDK operations with `UNAVAILABLE`;
  it is not a fabricated process terminal outcome.
- Pair the built SDK tarball with the Core branch for integration before
  publication. Do not commit local package paths, tarballs or temporary locks.
- Maintainer order: approve this revision; implement and review both linked PRs;
  merge/publish the additive SDK; pin that published version in Core and repeat
  paired checks; merge/release Core; then enable session-using plugins.
  Version selection, merges and publication remain maintainer actions.

## Validation criteria

- Preserve existing Exec coverage with
  `npm run test:unit -- tests/unit/host-privileged-actions.test.js --runInBand`
  in Core and `npm test -- tests/utils/operatorTooling.test.ts tests/utils/privilegedTransport.test.ts`
  in the SDK.
- Add Core `tests/unit/scoped-process-sessions.test.js` and SDK
  `tests/utils/scopedProcesses.test.ts`. Run each through its repository's test
  command. Assert Start returns while alive; Stop waits for close; immediate,
  independent and nonzero exits; Stop/exit races; repeated Stop; retention
  eviction; timeout; and a fresh Start after termination.
- In those suites, synchronize on fixture output, not sleeps. Reassemble one
  readiness line written in two pieces and change plugin state once before
  exit; keep stderr separate. Cover immediate output, split UTF-8, final output,
  both queue overflows and exact gaps, unsubscribe, and terminal ordering.
- Add Core `tests/unit/scoped-process-worker-integration.test.js` using the
  built SDK and real harmless local children. Cover denied launch with no child,
  copied IDs, reloaded instances, pending approval during unload, explicit
  disposal, forced unload, bridge/worker loss and absent renderer. Assert
  children terminate and subscriptions, waiters, listeners and timers release.
  Test limits, kill failure reporting, and secret markers absent from audit,
  error text, metadata and approval previews. Use no sudo, endpoints or secrets.
- With the paired SDK installed temporarily, run those Core suites, SDK
  `npm test -- tests/utils/scopedProcesses.test.ts`, `npm run test:examples`,
  `npm run verify:docs`, `npm run build`, `npm run verify:types:local`, and Core
  `npm run check:host-contract` plus `npm run build`. Document actual results,
  OS coverage and unverified paths on both PRs; Core's lint script is a
  placeholder. If a rendered readiness demo is added, capture its state flow
  with computer use and attach visual proof to the PR, never to source control.

## Native elevation (issue #54)

The Start option `{ elevated: true }` additionally requires
`system.process.start.elevated`. The host checks Start, Exec, and the exact
executable scope before requesting administrator approval. Hosts without a
native session supervisor return `HOST_UNSUPPORTED`.
