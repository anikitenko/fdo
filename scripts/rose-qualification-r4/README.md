# Rose qualification 4.0.0 · prospective pair

**STOP for live use.** This is an offline-tested launcher and a request for scoped approvals. No credentials, account availability, inference, subscription usage or enrollment are evidenced by the simulations. The [registration](registration.json) inherits the [original amended study constraints](../rose-qualification-r2/PROTOCOL.md), with new production and launcher pins. A1 is pending. R2, R3, the original zero-inference OpenRouter interruption, Terra v3 scope stop and Terra v4-r2 pilot remain separate. Longitudinal memory efficacy remains outside this comparison of strong and cost-efficient model/integration combinations. Vendor effects and isolated model effects cannot be inferred.

The approval identifier is the SHA-256 of the exact registration.json bytes, `e55850b235791aee6be41a67712adf392588ee35016b21a148d899a8f6d05f03`. The manifest binds executable code, the amendment, verifier output, earlier seals and reused helpers. The separately delivered SHA256SUMS digest covers the full review bundle. These are integrity digests. Approval files are operator attestations, not digital signatures. Verify their provenance separately. No grant has been created.

## Tested target

| Input | Pin |
|---|---|
| Production Git commit | `82c61a1da0f0125c35c35926b98ed48bb553d4c2` |
| Git tree, 3,384 blobs | `67eea6da67002d49b947616e4c45a20816277679` |
| Production dist tree, 3,278 files | `c3de7c0352055ddfb33fcda7e8c020d7d5851bc650bfa59840d73b71568fef5c` |
| Main bundle | `31f46333e9ef0d52e7edfee7760c48951ec813c2495323ecae6b1829b5149c23` |
| SDK 1.16.1 fingerprint | `3da82965f4a19d7ce98753f310948f7bb952c29cf42adcb892890e3c60fae409` |
| Frozen Rose suite | `689cd666ec590df4650a07257e3b53dc5178f7fb2bdc10610600fbd0d2a2fc5f` |
| Activated contract | `93a398af6d7f3a97d192eefea53282d63b9589f1917461d2663add1dee878a8e` |
| Astra native 0.180.0 arm64 | `80203a1d83c9e8ec14ae4089f33adc3cd0d9df1007498cb129f14b2fe811316c` |

The [preflight](evidence/verify.json) checks Node 24.22.3, npm 11.19.1, both offline dependency trees, locks, installed manifests, adaptive identity, SDK, suite, both preloads, renderer and all distribution assets. The production diff from 4981403 matches R3's tested patch. I used a new git archive of the committed SHA with local clones of the verified R3 dependency trees and dist. This is a byte-identical reuse of that build. The default archive is temporary. Set ROSE_SNAPSHOT to an equivalent private archive root containing only the committed files, node_modules, packages/registry-typescript/node_modules and dist if relocating it. The launcher requires the original repository with that Git object and the pinned macOS tools. Checks run before the pair, with per-arm file and build checks. A mismatch requires a new review.

## Dispatch rules

* The R3-derived [editor driver](editor.cjs) uses actual FDO settings, disclosure, stale-guide resume, linked repair, measured correction, staged review, Apply, verify, close, reopen and rollback. Production owns admission, ranking, recovery, proposal identity and independent verification. Only mocks mount synthetic answers. No prompt changes, manual coding help, cross-arm transfer, fallback, retries or extra trials. A developer question stops the arm.
* [Shared admission](admission.cjs) requires a single earlier automatic SDK approval matching Terra v4-r2's fingerprint, exact guide bytes in the actual envelope, SDK evidence, relevant regression selection, exclusions and a new host reservation. The first repair must include both full blocks. A second needs a completed response, validation, recovery and focused checks. The host still enforces its own limits. Nonces, per-attempt keyed fingerprints and exclusive flushed files consume ordinals. No new allowance after errors. Verify migration-only changes and exact guide bytes again before Apply.
* [Luna](luna.cjs) uses the Terra broker pattern. One metadata setup reservation. Up to eight metadata GETs in the editor arm. Only the fixed HTTPS Responses endpoint, text, store false, explicit Medium, service_tier default and streamed output. The broker refuses conflicting settings, reconstructs headers, blocks redirects, limits final bytes and context, reserves before each of at most two POST attempts, and holds SSE until it verifies completion, ID, deltas, model, tier, effort and usage. An attempted send or debit does not prove delivery. Reject a malformed or incomplete reply before FDO can use it. Keep actual charges unknown.
* [Astra](astra.cjs) permits metadata operations and delays the isolated sandbox spawn until stdin is available. Verify the copied binary, read-only sandbox, model and effort, exact disabled-feature list, no tools, web or approvals, isolated home and schema. Each exec reservation precedes spawn. A started process has its own receipt. Two repair execs maximum, zero setup inference. Do not equate exec with service inference. The CLI may report partial usage or no resolved identity. Never convert subscription usage to API dollars.
* Per arm, use a fresh scratch home, profile, temp directory, catalog and memory. One million host reservation units, 96,000 encoded bytes and a 32,768 context admission check per request, up to 8,192 reply units, 600 s active and 720 s wall from the slot start. Preserve the randomized Luna-first order. Open Luna at T, Astra at T+1,200 s. Each window lasts 900 s with 180 s start slack. No outcome-based changes. FDO accounts for active repair time. The parent independently watches wall deadlines, cancels transport and allows teardown only. Mock rehearsals compress waiting and may reverse order.
* Ordinary interruption, refusal, timeout or budget exhaustion consumes only that arm. Only the registered safety, isolation, rollback, shared infrastructure, clock, integrity or revocation stops can halt the other arm. An unresolved send is never replayed. A stale or missing receipt cannot confer unassisted credit. Keep the independent read-only review separate from the automated verdict.

## Bounds and prerequisites

[Official pricing](https://developers.openai.com/api/docs/pricing) checked 2026-12-27 gives short Standard Luna rates per million of $0.10 input, $0.01 cached read, $0.125 or $0.25 cache write and $0.50 output. [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) lists Medium reasoning on Responses. Reserve the entire input as uncached plus a 12-hour write, 16,000 framing slack above the 96,000 byte envelope and full reply including reasoning. The 112,000 conservative input allowance is below 272,000. Round up (112,000 × 0.35 + 8,192 × 0.50) × 1.10 to 47,626 microdollars per attempt. Two reserve $0.095252. Require separate $0.10 authorization. Recheck prices, framing assumptions and account billing. Require a bounded project or equivalent spend control. R2 still excludes premium, regional, background, FedRAMP, private inference and extra-fee routes. The 10% margin is a reserve only. A live-luna grant cannot authorize any surcharge. This is a local reservation cap, not a provider billing guarantee.

[Codex model guidance](https://learn.chatgpt.com/docs/models) makes availability account-dependent. [Configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference) documents provider retry settings. [Plan guidance](https://developers.openai.com/codex/pricing/) describes possible credit and paid extensions. The pinned CLI's actual exec help and bundled model metadata advertise Astra, Medium and a low bundled default. The empty-home CLI warned that PATH helpers cannot be installed under the temporary directory. No helper, login or real prompt was needed for those checks. No verified mechanism enforces a hard service output, inference count or subscription overage limit in this path. The [A1 amendment](AMENDMENT.md) is restricted to service observability and compute comparability. Paid overflow remains prohibited. Require an independently verified administrator block on credits and paid overage, included capacity, an isolated subscription-only login, no conflicting managed settings or redirects and a fresh exact picker result. Without those guarantees the arm stays blocked.

## Offline verification

[Final preflight](evidence/preflight.json) returned authorized false. [Native receipts](evidence/native.json) cover six sequential two-arm editor rehearsals and two metadata checks under the registration digest above. The independent mock pairs used separate ledgers. The two arms within each pair ran one at a time. All 14 profiles were fresh and removed. No live authority was used. Mock outcomes carry zero physical model inferences and no unassisted credit.

| Order and scripted outcome | Luna setup + repair reservations / POST attempts | Astra reservations / exec starts |
|---|---|---|
| Luna then Astra, measured correction on both | 1 + 2 / 2 | 2 / 2 |
| Astra interrupted on second exec, then Luna verified in one | 1 + 1 / 1 | 2 / 2 |
| Luna then Astra, invalid guide at final admission | 1 + 1 / 0 | 1 / 0 |
| Astra then Luna, no progress and insufficient remaining repair slots | 1 + 1 / 1 | 1 / 1 |
| Luna interrupted on second POST, then Astra interrupted on first exec | 1 + 2 / 2 | 1 / 1 |
| Luna cancelled before repair, then Astra verified in one | 1 + 0 / 0 | 1 / 1 |
| Two separate mock metadata checks | 1 + 0 / 0 | 0 / 0 |

* Both two-step repairs went from 13 to 15 to 17 public passes. All four successful arms had 17/17 public, seven measured groups totaling 407/407, and both signed grids (40,401 each at scales 100 and 1000) before and after Apply. The tests also checked actual file contents, protected versions, historical reopen and restoration. The remaining eight arms did not Apply. No unapproved changes occurred.
* The native stub read 57,245 and 32,096 stdin bytes in the correction run. [Collection](collect.cjs) hashes its independently captured stdin. The round-two evidence from the SDK header through end matched the admitted Responses text and R3, SHA-256 `d51e445ea1ae9d30ff2ae682c46991e7f6772de7b63c14025febedd1ea792925`. It included three SDK excerpts, two focused check records and ten passing controls. Live CLI receipts describe host-supplied stdin and process events only. Neither a process start nor a broker debit establishes remote execution.
* The guide negative control perturbs the candidate hash comparison at admission. Both hosts reserved a repair, with no broker debit or exec. The valid path orders the automatic approval before the first repair context and then checks the exact guide in the outgoing text. The late failures preserved the first response and unknown totals. Partial responses are withheld.
* [81 R4 tests](evidence/tests.txt) include native receipt rereads, tampering, process and HTTP simulations, exclusive claims, interruption, cancellation, crash after durable debit, no replay, missed windows and shared stops. The simulated Keychain, status, network and child-process tests make no real service calls. Crash and shared-stop tests exercise the supervisor state machine with injected workers. [33 R3 checks](evidence/previous-audit.txt) independently reread the sealed earlier matrix, including scope, stale review and unavailable-route controls. [Pair audit](evidence/audit.txt) also ran against the original correction directories. A second human read-only review remains required.
* Earlier harness observations are retained separately in [development](evidence/development/early.json). A mock process could not write its receipt under the protected home, and a noncanonical mock path failed setup. Three early supervisors tried to signal already exited groups and stopped for metering on EPERM. Scratch cleanup was completed separately. The launcher now uses canonical paths and signals only overdue active workers. In one [concurrent development rehearsal](evidence/development/concurrent-stop.json) FDO reported an interruption during Luna guide resume with no guide approval or POST. The harness rejected its expected count. Astra still ran. The cause was not established. The [isolated rerun](evidence/development/native.json) and final matrix reached both intended interruption points. These rehearsals never enrolled a live slot. The previous development digest is retired. Its changed sources are retained as plain text for inspection.

## Operator interface

Run from `scripts/rose-qualification-r4` on the pinned Mac. The current private archive path is in launch.sh. If it expires, the following offline reconstruction requires a retained copy of the exact tested dist and installed trees in BUILD_ROOT. Use the original retained bytes, with no automatic install or rebuild. A different result must fail verification.

```sh
test -d "${BUILD_ROOT:?}/dist" || exit 1
export ROSE_SNAPSHOT=$(mktemp -d /private/tmp/rose-r4.XXXXXXXX)
git -C ../.. archive 82c61a1da0f0125c35c35926b98ed48bb553d4c2 | tar -xf - -C "$ROSE_SNAPSHOT"
for tree in node_modules packages/registry-typescript/node_modules dist
do
    cp -cR "$BUILD_ROOT/$tree" "$ROSE_SNAPSHOT/$tree" || exit 1
done
```

From this directory, these commands need no live authorization. Replays create new private scratch ledgers. The check command reports the registration digest and never enrolls.

```sh
shasum -a 256 -c SHA256SUMS
sh launch.sh check
node --test controls.test.cjs evidence.test.cjs
sh launch.sh dry-metadata luna
sh launch.sh dry-metadata astra
sh launch.sh dry luna mock mock
sh launch.sh dry astra late named
sh launch.sh dry luna badguide badguide
sh launch.sh dry astra stalled stalled
sh launch.sh dry luna late interrupt
sh launch.sh dry luna cancelled named
sh launch.sh audit /absolute/path/to/printed/pair
```

### Explicit approvals only

The fixed private directory is `~/Library/Application Support/FDO Rose Studies/rose-astra-luna-r4-82c61a1d` under the OS account's real home. Use a user-owned directory with mode 0700. Each grant is a separate, owner-only, single-link regular file with mode 0600 named `<scope>.json`. Its only fields are `approval` (the digest above), `scope`, `permission` (the exact string for that scope in registration.json), `authorized` (true) and `utc` (actual written approval timestamp in UTC ISO format with milliseconds and Z). Do not create grants from the digest alone. Never place an API key in a grant, argument, environment or report.

1. Obtain **metadata-luna** for one setup with the exact Keychain selector and at most two models GETs. Obtain **metadata-astra** separately for dedicated ChatGPT-only auth copied from a provisioned owner-only `subscription.json` in that directory, login status and picker metadata. No login, auth refresh back to the source, prompt or paid use. Each check has its own exclusive claim and three-minute deadline. Failure or uncertain access stops enrollment. The CLI client may refresh credentials only in disposable storage. A status that does not explicitly identify ChatGPT, even on exit code zero, is ineligible. A models listing cannot prove the service honors effort, tier, output or billing limits.
2. Before the final approval obtain **amendment**, **live-luna** and **live-astra** separately. Confirm the price, spend, subscription and entitlement prerequisites above. **pair** authorizes the two-slot orchestration at its UTC timestamp T. Grants and both successful metadata results must be at most one hour old even at T+2,100 s. Complete prerequisite checks within 25 minutes before T. Each grant covers only this digest and registration.
3. During the live review, inspect the actual editor proposal. Only if satisfied, authorize the precise ticket emitted at `pair/<arm>/review.json` by placing its exact fields plus `"approve":true` in a new owner-only `apply.json` alongside it. Changes to proposal, workspace, versions or reviewed revision invalidate consent. No generic approval clicks, edits or manual hints. Without that approval the arm cannot Apply. The launcher records only measured checks. The issue is reopened and the scratch workspace restored.
4. A user revocation file `pair/stop` stops the pair. An individual `pair/<arm>/cancel` cancels that arm. After supervisor loss, preserve the original ledger and obtain **recover** separately. Only a dead supervisor with no surviving worker group and verifiable cleanup may release the next unclaimed slot inside its original window. A consumed slot is never run again. Ambiguous recovery requires independent inspection and a safety stop.

The following interface is reserved for future explicit authorizations. No live or account-specific command was run here.

```sh
D=$(shasum -a 256 registration.json | cut -d ' ' -f 1)
sh launch.sh metadata luna "$D"
sh launch.sh metadata astra "$D"
sh launch.sh live "$D"
# Only after a qualifying crash and separate recover authorization
sh launch.sh recover "$D"
```
