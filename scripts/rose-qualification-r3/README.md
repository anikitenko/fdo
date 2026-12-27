# Rose qualification R3 · offline integration evidence 3.0.0

**Live verdict STOP.** This is a successor engineering check against an uncommitted patch on `4981403d2140bab887a9b1fd5b0b4c04e9a775cb`. It grants no permission to send requests. No credential reads or live inference. See the [production and test file pins](production.json), [offline preflight](evidence/preflight.json) and [checksums](SHA256SUMS).

| SHA-256 input | Digest |
|---|---|
| Production patch, git diff --binary HEAD -- src | `e4cc3f63d9e6329c30557a34491dd23a73ff59c6b0f50bf3ab0e9b6875e586bf` |
| Adaptive implementation fingerprint | `3df7394ce127f61f20592fe86825ce53a7bc2613c826cd183ee63d6f64a1cce1` |
| Adaptive manifest, compact JSON | `b783a6029536bdff7ca9aaecbaf04c7334484679f5321f07ca4ecce30e9f7c15` |
| Production main bundle | `31f46333e9ef0d52e7edfee7760c48951ec813c2495323ecae6b1829b5149c23` |
| Production dist tree, 3,278 files | `c3de7c0352055ddfb33fcda7e8c020d7d5851bc650bfa59840d73b71568fef5c` |
| R2 SHA256SUMS, 31 entries rechecked | `e0ecaff27bfbe2eab9ef4a349d58e34e748abffb71d79d58a530b69096eae752` |

## Root causes and corrections

1. Settings normalized a named thinking level to auto, the coding record lacked a dedicated field, and model discovery discarded the supported levels. The isolated launcher supplied only a model. The patch keeps explicit effort, accepts the older named field on input, binds effort to the destination, rechecks the executable and picker and passes the model and level as distinct arguments. The CLI default remains an explicit UI choice for ordinary unconfigured assistants. The fixed route requires Medium. Auth, isolation and gate policies are unchanged. The [native stub](mock.c) checks argv in the actual exec process and records both values. The pinned real 0.180.0 help and bundled catalog were checked in an empty home. Its bundled default is low. No real account or service behavior was tested.
2. [Controlled reproduction](evidence/diagnosis.json) on the unchanged R2 build identified an Electron callback bug. Electron supplies its module first and the requested argument second. The R2 CLI driver passed that module to syntheticAnswer. Both answer files were the same declaration-only correction. The API broker passed its numeric POST ordinal. The CLI therefore hit source validation, then a 35,581-byte file retry before any measured regression. Supplying the numeric second argument on the old build produced a 15/17 first draft and the correct 32,096-byte focused request. The old stalled probe then stopped after one launch, although the old attribution assertion still failed. This isolates the apparent divergence without changing the shared recovery algorithm. The successor uses the same ordered answers and disallows automatic CLI JSON fallback during adaptive repair. Existing admission, consent and uncertainty handling govern the next request.
3. The CLI branch reserved budget but skipped the direct dispatch and completion observers. Each successful spawn now opens a process record tied to the durable pending reservation. Acceptance follows settlement. Terminal JSON usage is field-checked, deduplicated and retained separately on interruption. Disagreeing counts stay unknown. A completed response is linked to the decoded implementation for its step, through normalization and staging to the matching reviewed revision. Replay cannot create a second dispatch. The guide remains separately host-attributed. A review link alone never awards unassisted credit. An abrupt host loss can leave an unresolved pending receipt. Never infer a successful response from it.

## Native controls

All 23 [native controls](evidence/matrix.txt) met their expected outcomes. The summary columns give control, outcome, mock exec or POST count, host reservation count and fresh private cases.

Disposable macOS arm64 profiles, offline registry and mock keychain, production Electron 45.2.1, Node 24.22.3, SDK 1.16.1. Only simulated transports. Each offline control starts fresh. Matrix concurrency is for these independent fixtures only. [Reports](evidence/) include original report digests, flushed dispatch/debit and journal records, plus digests of received text. The [collector](collect.cjs) reads actual native stdin captured by the stub and the decoded request received by the mock broker. It hashes the entire text from the installed SDK header to the end. The audit compares these bytes across adapters, including all three selected declaration excerpts, both focused check records, ten passing controls and developer instructions. No raw prompt, private suite, answer text or credential is in the bundle.

| Control | Astra mock exec | Luna mock POST | Observed result |
|---|---:|---:|---|
| [Partial](evidence/astra-mock.json) then [correction](evidence/luna-mock.json) | 2 | 2 | 13 → 15 → 17 public passes |
| Named binding | 1 | 1 | 13 → 17 |
| Stalled | 1 | 1 | No second dispatch. Two requests needed, one left |
| Interrupted on first request | 1 | 1 | No completed response or Apply. CLI retained 17 input, unknown output |
| [Interrupted](evidence/astra-late.json) on [second request](evidence/luna-late.json) | 2 | 2 | First response preserved. Incomplete aggregate, no retry, review or Apply |
| Stale review | 1 | 1 | Stale revision refused. Current revision reached the protected-input gate on the same invalid test proposal |
| Modified guide copy | 1 | 1 | Exact byte check denied Apply |
| Opaque export | 1 | 1 | Subject became ambiguous, scope blocked |
| Ambiguous input / insufficient budget / absent model | 0 each | 0 each | Refused before repair transport |
| Missing effort capability | 0 | — | Refused before exec |

The second CLI stdin contained 32,096 bytes. Its 18,647-byte shared section has SHA-256 `d51e445ea1ae9d30ff2ae682c46991e7f6772de7b63c14025febedd1ea792925`. The first stdin contained 57,245 bytes. The API body sizes include serialization and broker metadata. See the separate launch and POST receipts. The first signed-grid check runs before Apply on the reviewed draft. The second runs on the resulting workspace.

The inherited reconciler withholds response totals when any dispatch lacks a response. For such cases the successor additionally records individually verified observedResponses keyed by attempt and dispatch, and CLI launch details including interrupted usage. An interrupted second launch cannot erase the first response or inherit its review.

For stalled cases the host lifecycle ends failed/interrupted. The budget classification also requires the explicit two-needed/one-left notice. The refused round has dispatch zero. The previous dispatch and its usage remain visible. API setup consumes one host reservation for metadata. CLI setup consumes none. Neither constitutes inference. An exec process can hide multiple service interactions. CLI resolved model, actual cost and unobserved usage remain unknown. Synthetic completed frames report 17 input and one output per response. Mock physical live inference is zero throughout.

Both positive controls on both adapters ran real 17/17 public tests, seven groups totaling 407/407 before Apply and again on applied source, and two signed grids (40,401 pairs per scale at 100 and 1,000) both before and after Apply. They verified, closed, reopened and restored the original workspace. Positive checks require exact guide migration and applied bytes. Workspace controls require restoration, unchanged protected files and zero unapproved writes. Failure controls never enter Apply. All study success and unassisted flags remain false.

[Development probes](evidence/development.json) include an interrupted CLI probe stopped by a transient UI state before the guide appeared. It observed zero launches and failed its expected-count assertion. The successor waits for guide availability before classifying a terminal host stop. The development ledger also records all 21 controls of the first passing matrix, before adding second-request interruption coverage. The expanded matrix used the same production pins and fresh profiles. These diagnostics are separate from the final 23 controls.

## Reproduction and limits

The isolated build used a git archive of the base with the exact changed files overlaid, including the new unit test. Locked dependencies were cloned locally and checked offline in both package roots. Run webpack in production mode with webpack.main.config.js, webpack.preload.config.js (add --no-optimization-minimize to preserve the assistant preload), and webpack.renderer.config.js. The renderer reported two asset/entrypoint size warnings. The dist digest is specific to the tested build. A changed build needs fresh evidence. From this directory, pass an identical snapshot path to preflight and matrix if the original scratch path has expired. Replays should use a fresh output directory.

```sh
shasum -a 256 -c SHA256SUMS
node --test audit.test.cjs
sh preflight.sh  # expected live STOP, exit 2
log=$(mktemp)
sh matrix.sh > "$log" 2>&1
node collect.cjs "$log" "$(mktemp -d)"
```

[Focused tests](evidence/unit.txt) and [gateway, billing, scope and UI tests](evidence/gateway.txt) used the listed suites with node scripts/run-jest.cjs --runInBand --runTestsByPath in an empty environment with isolated home directories. All 1,466 checks across these 54 suites passed. The overlapping [npm run test:ai:safety](evidence/safety.txt) suite passed 1,368/1,368 in 37 suites. All 33 [audit checks](evidence/tests.txt) passed. The audit independently reads the sealed receipts, checks chronology, rejects conflicting replays and checks transport negatives.

Live enrollment requires a reviewed production SHA and build, separately sealed launcher, fresh authorized exact-account route checks and explicit approval. Verify effective Astra model and Medium under isolation, service output and internal retry bounds, subscription headroom and no paid overflow. The 8,192-token host allowance cannot enforce a CLI service ceiling. For Luna, production alone emits no explicit effort. The mock injects Medium and Standard. Require a reviewed fail-closed Responses broker, account list/retrieve, no redirects, final envelope and debit checks, cancellation, resolved model/tier/usage receipts, current price verification and separate spend approval. R2 arithmetic is reproduced only for the mock at 47,626 microdollars per POST, 95,252 for two, under a proposed separate $0.10 ceiling. No CLI dollar estimate.

The [original report and pilot digests](evidence/history.json) were rechecked against the R2 manifest. The [sealed R2 registration](../rose-qualification-r2/PROTOCOL.md) remains unchanged. No replacement trials, result transfer or reclassification. The original zero-inference OpenRouter interruption, Terra v3 scope stop and verified Terra v4-r2 pilot retain their own denominators. The prospective pair compares two model/integration combinations. Vendor, isolated model effects and longitudinal memory efficacy cannot be inferred here.
