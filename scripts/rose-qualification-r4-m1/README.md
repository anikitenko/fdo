# Rose R4 metadata successor M1

**Offline checks passed. No account check or pair is authorized.** The two R4 metadata claims remain consumed and interrupted. No enrolled trial, replacement or account-readiness credit follows from this investigation. M1 is a new registration for metadata only. It exposes no repair, recovery or pair command.

## What the original receipts establish

The [redacted index](evidence/consumed.json) binds the two original R4 claim, entry, result and cleanup receipts by SHA-256, plus Luna's report and refusal. Both claim digests bind the R4 approval and the entry attempt matched its claim. The report digest matched Luna's result. Only those named receipts were read. Their digests and projections matched on reread. Both cleanups succeeded. The original [R4 registration](../rose-qualification-r4/registration.json) remains immutable at `e55850b235791aee6be41a67712adf392588ee35016b21a148d899a8f6d05f03`.

**Luna.** [R4 editor line 659](../rose-qualification-r4/editor.cjs#L659) is the renderer call site. [Settings](../../src/ipc/settings.js#L595) reserves one host setup slot before [verifyConnection](../../src/utils/ai/providers/aiProviderClient.js#L249) retrieves the exact model. Capability discovery lists models later. The refusal, meter and result all say interrupted. This establishes entry into the broker's protected request path. An ordinary Settings input rejection alone would leave no broker refusal.

The [R4 broker](../rose-qualification-r4/luna.cjs#L253) checks the signal, synchronously invokes the Keychain subprocess when needed, checks the signal and gate again, then appends a GET row **before** calling the transport. The generic catch at line 306 erases exceptions without a more specific denial. There were zero GET rows, zero POSTs and zero repair dispatches. The stop was before the first GET was recorded, so there is no evidence of an HTTP status, model denial or provider response. A nonzero subprocess exit reproduces this signature. So does a pre-lookup abort. A malformed value after successful lookup would normally record credential. An HTTP failure would retain at least one GET. The interval from entry to refusal was 12,660 ms, shorter than the 15,000 ms Keychain timeout. The timeout control demonstrates classification, not evidence of that timeout in the original run. No recorded exit status identifies whether the lookup ran or why it might have failed.

**Astra.** The last confirmed boundary is [entry at worker line 30](../rose-qualification-r4/worker.cjs#L30). There is no first [editor report](../rose-qualification-r4/editor.cjs#L638). The interval from entry to result was 685 ms. It includes possible grant recheck, file ownership/read, parsing, ChatGPT-only schema, isolated copy, native resolution, binary identity, status process, strict status classification, module load and early editor preflight. Even an editor startup or persistence failure fits. The worker collapses exceptions to exit 71, and [the supervisor](../rose-qualification-r4/supervise.cjs) drops exit detail for a missing report. The actual exit code, whether a status process ran, and the failing substage are unknown. No picker or repair activity is established by these receipts. Timings cannot determine which credential or runtime state was present.

## Reproduction and diagnostic contract

* [Boundary tests](boundaries.test.cjs) execute the original sealed worker source and live Luna broker in memory with injected dependencies. Different grant, auth, resolver, status and early editor failures reproduce the worker's common exit. Two distinct faults reproduce Luna's zero-GET interruption. Tests exercise the R4 metadata denial of POST, login and repair exec and M1's independent grant and replay controls.
* [Native Astra](evidence/astra.jsonl) and [Luna parts one](evidence/luna-1.jsonl) and [two](evidence/luna-2.jsonl) contain 27 fresh synthetic checks, including two positive controls. The [metadata driver](editor.cjs) uses R4's production bridge smoke and setup sequence, real FDO Settings IPC, R4 admission and actual adapters with live mode and metadata true. The dry arm supplies a native R3-derived picker/status fixture with no repair implementation, or an injected Keychain function and in-memory HTTP responses. The production resolver handles the fixture. No real status check, Keychain access or network transport occurs. Dry-run success is not account evidence.
* [Journal](journal.cjs) writes exclusive, flushed stage receipts before risky operations. The first failure wins across worker, Electron and parent. Later wrappers cannot replace it. Status is an integer when observed. Only enumerated stages and codes cross the diagnostic boundary. Sequence numbers are per process. The parent rereads the records and records teardown. A missing meter means the meter was unavailable. Abrupt loss may leave only a last-started stage. Preserve the claim even then.
* [47 tests](evidence/tests.txt) passed. [Receipt tests](evidence.test.cjs) check every expected stage, cleanup, distinct attempts, host and transport counts, redaction and unchanged task pins. All 25 negative checks blocked, all 27 scratch trees were removed, and each dry claim rejected duplicate creation. No repair transport was admitted. A null meter on pre-editor failures does not imply a measured count. The harness and fixture exclude inference structurally.

| Injected condition | First observable stage |
|---|---|
| Astra owner, invalid JSON, missing/wrong mode or access field, mixed API auth | auth-owner, auth-json or auth-schema |
| Incompatible native version or digest drift | resolver or binary |
| Nonzero exit, signal or unrecognized successful status | status-process or status-format |
| Astra picker missing model or Medium inside Settings | addAssistant |
| Empty API configuration | addAssistant, zero host reservations |
| Keychain exit, timeout, spawn failure, output overflow or signal | keychain with separate code and numeric exit if observed |
| Invalid returned value | key-format |
| Network, redirect, HTTP 401, malformed body or wrong catalog | retrieve or list, with attempt retained |

Astra's two simulated catalog failures both surface within Settings addAssistant. M1 does not infer a specific underlying cause from that IPC rejection. A malformed HTTP body is classified as an interrupted retrieval. M1 records no raw errors, reply bodies, auth content, command output or provider headers.

## Seal and offline commands

[Registration](registration.json) SHA-256 and approval identifier is `10cc68d34ef967f3344f1442e15d863391104ac8356bd3910ab7b606e387f84d`. It binds the operational sources, consumed receipt index and R4 seal. [Preflight](evidence/check.json) reused R4's [verification](../rose-qualification-r4/evidence/verify.json) on the private snapshot of production `82c61a1da0f0125c35c35926b98ed48bb553d4c2`, distribution `c3de7c0352055ddfb33fcda7e8c020d7d5851bc650bfa59840d73b71568fef5c`, SDK 1.16.1, frozen oracle and pinned CLI 0.180.0. Check uses an empty home and only unauthenticated version, help and bundled catalog probes. The [R4 archive instructions](../rose-qualification-r4/README.md) apply if the temporary snapshot expires. The repository HEAD is not the production target.

From this directory on the pinned Mac, run the following. Dry commands require desktop access and produce separate disposable mock profiles. Never redirect into sealed evidence.

```sh
shasum -a 256 -c SHA256SUMS
sh launch.sh check
node --test boundaries.test.cjs evidence.test.cjs
sh launch.sh dry astra all
sh launch.sh dry luna all
```

## Future independent authorizations only

1. Confirm the full bundle checksum, registration digest, earlier consumed checks and pin equivalence. Require a new independent approval for **each** metadata check. Use the fresh OS home subdirectory `Library/Application Support/FDO Rose Studies/rose-astra-luna-r4-82c61a1d-metadata-1` with mode 0700. No such authority is supplied by this bundle. Do not alter R4 or transfer its grants.
2. Each owner-only regular grant (0600, one link) is named `metadata-luna.json` or `metadata-astra.json`. The exact fields are `scope` (filename without extension), `permission` (verbatim matching arm string under registration.permissions), `approval` (M1 digest), `authorized` (true), and `utc` (actual ISO UTC timestamp with milliseconds and Z, less than one hour old, never future). These are operator attestations. Independently verify provenance.
3. Luna requires permission for the registered Keychain service fdo-sdk-openai-pilot and account openai, one setup, and at most one retrieve and one list GET. Verify selector access and exact gpt-6-luna account visibility. Metadata cannot certify Medium, Standard billing or pricing. Astra requires a separately provisioned owner-only dedicated subscription.json in the new private directory, authorized disposable copies, pinned status and picker metadata only. Independently confirm the ChatGPT-only schema, current subscription status, exact gpt-6.3-astra and Medium availability. No sign-in, repair exec, paid use or refresh propagation. Neither authorization permits the other.
4. Execute only the individually approved command below. Each check has a permanent exclusive claim and a 180-second wall bound. An interrupted result consumes that check. Review the first failure, stage sequence, meter if available, result and cleanup. Never retry a claimed slot or copy M1 results into R4.

```sh
D=10cc68d34ef967f3344f1442e15d863391104ac8356bd3910ab7b606e387f84d
sh launch.sh metadata luna "$D"
sh launch.sh metadata astra "$D"
```

No live trial is enabled. Any later pair needs a separately sealed and approved path that explicitly accepts fresh metadata results, independent review, both arm grants, pair timing and per-proposal consent. [A1](../rose-qualification-r4/AMENDMENT.md) remains pending and unchanged. Confirm hard denial of paid overflow, credits and pay-as-you-go plus sufficient included quota. CLI service-internal calls and token bounds remain unverified. Luna still requires independent Standard price and spend checks, the bounded project, two-attempt broker and separate $0.10 cap. The SDK, task, historical evidence and study interpretation do not change.
