# Review and Repair on FDO SDK examples

**Pilot and roadmap** · Use the same SDK package as the FDO build. A package upgrade starts a new cohort. Keep these results separate from the [blinded convention study](ADAPTIVE_REPAIR_RETENTION.md). Public examples may already be familiar to a model.

## Current offline cohort · SDK 1.17.0

The [1.17.0 offline record](assets/adaptive-repair/sdk-1.17.0-offline.json) covers the SDK installed by the application lockfile. The published archive matched the qualified release archive byte for byte. All 166 published files matched the installation. The 37 example inputs and 75 declarations have the same bytes as 1.16.1. The package integrity and experiment fingerprint differ.

Before execution, the expected entry list was derived from the verified archive. The fixed criteria remained 21 numbered entry points (16 plugins and five UI demos), two mutations in each of six examples and four outcomes per case. On Node 24.22.3, all 21 originals and 48 variants compiled under registry TypeScript 6.0.3 with strict checking, no emit and the existing `skipLibCheck`. All 12 originals and 12 alternate fixes passed the behavioral checks. All 12 seeded defects and 12 plausible wrong fixes failed specifically on behavior. The fake host checks selected methods. No provider was invoked.

| Input | Verified value |
| --- | --- |
| Published archive SHA-256 | `a6b67da15938389a237f0ba66a9c7dd6efd72b2bf4e39540a735872e6abd8a1a` |
| npm tarball integrity | `sha512-vvphY5hSz5kzNoMvLGXaju/ySH7/JXmnSgIt/bVZXO9GIq2/VYGWIbXzdJcE8ax73j0LN5B3icSD6YqD3yoz/w==` |
| Installed package tree excluding npm's nested dependencies | `383ae9a09162f3995340cc3f7fb422f5d140423011584e46068cf108733d751b` |
| TypeScript/CSS example tree | `b9967ca4d2d855b0f67338049b9522aae53aa2211c70bfa482dd659917715a13` |
| Declaration tree | `0350921aa8228d33cb9abf0536629bc298d59218906ba82628b3d5b744e22d30` |
| Experiment fingerprint | `d5b3334bf3c9339e1303252e7c09c6b8595736859a53df1338b5f0ce8e5ed61b` |

The [cohort check](../benchmarks/sdk-examples/cohort.cjs) pins the host dependency, both lockfile positions and integrity, installed package identity, counts and all three trees. Each tree digest is SHA-256 of compact JSON containing sorted `[path, SHA256(file bytes)]` pairs with slash separators and lowercase hex hashes. Example paths are relative to `examples/` and include `.ts` and `.css`. Declaration paths are package-relative `dist/**/*.d.ts`. The [catalog](../benchmarks/sdk-examples/catalog.cjs) fingerprints this provenance, TypeScript version and ordered source hashes covering the cohort check, catalog, grader, runner, reporter, adapters and frozen protocol. The 1.15.0 example digest matches. It cannot establish declaration or experiment equivalence. The reporter requires the current SDK, example digest and fingerprint on every record and exactly one record per route and case.

### Reproduce package verification

Use a local copy of the published tarball and the locked install. Verify integrity before extraction. The same command works with the historical package only in its own checkout.

```sh
set -e
D=$(mktemp -d)
node - "${SDK_ARCHIVE:?Set SDK_ARCHIVE to the local npm tarball}" <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const lock = require('./package-lock.json').packages['node_modules/@anikitenko/fdo-sdk'];
const bytes = fs.readFileSync(process.argv[2]);
assert.equal('sha512-' + require('node:crypto').createHash('sha512').update(bytes).digest('base64'), lock.integrity);
NODE
tar -xzf "$SDK_ARCHIVE" -C "$D"
diff -qr -x node_modules "$D/package" node_modules/@anikitenko/fdo-sdk
node -e "console.log(require('./benchmarks/sdk-examples/cohort.cjs').readCohort(process.argv[1]).provenance)" "$D/package"
```

### Behavioral cases

| Example | Initial defect | Second defect (suffix `b`) |
| --- | --- | --- |
| 02 | Increment lowers counter | Decrement skips a value |
| 03 | Theme stored in a temporary store | An explicit false notification preference is discarded |
| 11 | Apply selects disabled records | Toggle can only enable an environment |
| 13 Service content hub | Mixed-case cursor loses case | Nested response cursor replaced by its length |
| 19 | Provider ignores caller cancellation | Provider treats a failed HTTP response as available |
| 20 | Consumer requests incompatible version | Consumer discards specific service error |

The clean inputs and dependencies are identical within a pair. Each mutation leaves the other statement intact.

### Reproduce offline CI

Run at the repository root after `npm ci` using Node 24 (local run on 24.22.3). CI compares the generated file byte for byte with the checked-in record before uploading `sdk-1.17.0-offline`. The 25 tests include synthetic complete and incomplete pairs, mixed versions, stale fingerprints, changed declarations and changed example bytes.

```sh
set -e
export CI=true FDO_E2E_LIVE_AI=0
node --test benchmarks/sdk-examples/check.cjs
mkdir -p artifacts
node benchmarks/sdk-examples/run.cjs > artifacts/sdk-1.17.0-offline.json
cmp docs/assets/adaptive-repair/sdk-1.17.0-offline.json artifacts/sdk-1.17.0-offline.json
```

The separate Jest step generates `artifacts/coding-memory-benchmark.json` from the paired scripted memory test. Its SDK version comes from the installed package. It cannot be generated if the earlier SDK gate stops the job. The prompt-ablation test writes current results to `artifacts/prompt-ablation/`, leaving the checked-in 1.16.1 report and summary under `benchmarks/prompt-ablation/` untouched.

### Separate Userscript Studio check

The example retains its own 1.16.1 dependency. The isolated Electron test passed with a loopback mock. It compiles the copied project through the FDO CLI, deploys `dist/index.cjs`, loads the plugin UI and exercises review, restoration and export. This example is outside the 21 SDK entry points.

```sh
npm run build:main && npm run build:preload && npm run build:renderer
FDO_E2E_LIVE_AI=0 FDO_TEST_COMPARISON=0 npm run test:e2e -- tests/e2e/userscript-studio.spec.js \
  --grep 'Userscript Studio generates' --workers=1 --retries=0 --output="$(mktemp -d)/studio-output"
```

### Live protocol · unexecuted for 1.17.0

Live evaluation sends the selected public example and local dependencies in independent requests. Use a configured Codex CLI and the OpenRouter test credential as in the hard benchmark. CI runs only the offline tests. Save the outputs in a fresh directory so partial batches cannot be combined with older runs.

```sh
set -e
ID=$(node -p "require('./artifacts/sdk-1.17.0-offline.json').fingerprint")
OUT=$(mktemp -d)
for seed in 02 03 11 13 19 20 02b 03b 11b 13b 19b 20b; do
  node benchmarks/sdk-examples/run.cjs --codex "$seed" "$ID" > "$OUT/$seed-codex.json"
  FDO_MEMORY_KEYCHAIN=1 node benchmarks/sdk-examples/run.cjs --openrouter "$seed" "$ID" > "$OUT/$seed-openrouter.json"
done
node benchmarks/sdk-examples/report.cjs --all "$OUT"/*.json > paired.json
```

For a smoke test use only `02 03b` and omit `--all`. The reporter checks coverage on both routes, rejects duplicate or stale inputs and reconciles stage order, retry eligibility, calls and public coordinates. For the full run, each route gets 12 cases, each with three or four initial requests and **one shared spare**. The maximum is 60 requests per route. Only a typed interruption with remaining time can spend the spare. A wrong diagnosis, unsupported edit or failing grade cannot trigger another attempt.

The runner asks for a clean review and a seeded review without the symptom. The first mutation presents the clean copy first and the second reverses the order. Both routes must check the evidence for a reachable contradiction and may return no finding. A localized finding needs the correct path, defect category and a unique excerpt covering the mutation. A flag on the pristine copy needs adjudication. Repair gets a fresh request with a standard symptom even when review misses. A separate linked repair gets only the model's own valid finding and the same defective files. End-to-end credit requires correct localization and a passing linked repair. Transport failures stay in the denominator. Inspect dispatch outcomes for length limits or invalid JSON.

**Limits.** One seed per case reaches the solver. The second wrong version tests the grader. A replacement is limited to one unique snippet of up to 320 characters. The grader checks known repairs directly and evaluates eligible alternatives in an isolated worker. Unsupported edits may be correct. Full UI interaction, Apply and restoration remain outside the SDK benchmark.

## Historical SDK 1.16.1 evidence

On 26 December 2026, the [1.16.1 offline record](assets/adaptive-repair/sdk-1.16.1-offline.json) reproduced **21/21** numbered entry points with no diagnostics under registry TypeScript 6.0.3 (strict, no emit, existing `skipLibCheck`). The 16 plugins and five UI demos include two entries numbered 13. Six examples have two independent in-memory faults each. All 48 variants compiled. Across the 12 cases, 12 clean and 12 alternate valid implementations passed, while 12 seeded defects and 12 plausible wrong implementations failed the intended behavioral assertions (`behavior`). The fake host exercises selected methods. These controls establish fixture and grader behavior only. There were no live requests or model-quality measurements.

| Input | Verified value |
| --- | --- |
| npm tarball integrity from the root lockfile | `sha512-ALXi4tkZMymbCc4As2ND1KWefM0iOuxBaOEkIvMMXbULNk3LeCyA4Vp00TxDSQpSbyo1yP+8D+aUH2KksXddbg==` |
| 37 TypeScript/CSS example files | `b9967ca4d2d855b0f67338049b9522aae53aa2211c70bfa482dd659917715a13` |
| 75 published declarations | `0350921aa8228d33cb9abf0536629bc298d59218906ba82628b3d5b744e22d30` |
| Experiment fingerprint | `94778b3b0b18e186c1241c31c91b0c8babc97cc2ee23a29a3b1b95547e7e04ed` |

To replay, use a separate tree at `39377fe6c3223427870794271a800ef8f9cd7638` with its own exact SDK and locked tooling. Verify its archive against that tree’s lockfile as above. Run that revision’s original offline commands with `sdk-1.16.1-offline.json` at both paths. Its 24 tests passed again and its generated bytes matched the original SHA-256 `647f4872aa49d84615450eb7f88835529891bb22b76b9557dd8ec8662a72411e`. No live evaluation was run for this cohort. Never change the application SDK to replay a historical record.

## Historical SDK 1.15.0 evidence

The [original six cases](assets/adaptive-repair/sdk-pilot.json), [two-seed controls](assets/adaptive-repair/sdk-two-seeds.json) and [completion controls](assets/adaptive-repair/sdk-completion-offline.json) retain their original fingerprints. The following live reports, including the interrupted batch, also belong exclusively to 1.15.0. Keep each protocol revision separate from the others and from 1.16.1.

### First live comparison · 22 December 2026

The [paired report](assets/adaptive-repair/sdk-live-pilot.json) covers the counter increment (02) and the lost false preference (03b). Each provider received the same clean and mutated source snapshots and the same repair symptom in separate sessions. No manual feedback or retries were supplied.

| Route | Calls | Clean flags | Invalid clean reviews | Localized defects | Standalone repair | Review through repair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | 8 | 2/2 | 0/2 | 2/2 | 2/2 | 2/2 |
| openrouter/free | 7 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 |

Codex localized both mutations and passed both repair paths. OpenRouter repaired the counter from its own finding. Its standalone counter response reached the output limit. It repaired the notification preference from the standard symptom. Both preference reviews reached the output limit, leaving no finding for a linked attempt. All denominators retain both tasks.

Three clean reviews flagged an issue and one was invalid. The report excludes provider text. These flags cannot be adjudicated from the stored evidence, so the pilot cannot establish review precision or the absence of pre-existing defects. The subsequent cohort retains a validated public path, line range and category for inspection. Keep these public examples separate from blind transfer claims.

### All 12 defects · 22–23 December 2026

An [interrupted batch](assets/adaptive-repair/sdk-completion-interrupted.json) recorded 12 Codex cases and four OpenRouter cases. The next OpenRouter case stopped without a complete record. A diagnostic request showed that the original stream reader rejected a repeated stop in an empty usage frame. After the [reader correction](ADAPTIVE_REPAIR_RETENTION.md#interrupted-comparison) we restarted both routes under a fresh fingerprint. No result from that batch enters the comparison below.

The [complete paired report](assets/adaptive-repair/sdk-completion.json) covers all 12 defects and 12 clean controls per provider. Every standalone repair received its original standard symptom. No manual feedback or selected reruns were used. Each plugin contributes exactly two defects, so the overall rate equals the unweighted mean of the six plugin rates.

| Route | Calls | Retries | Clean clear / flagged / unusable | Localized | Standalone pass | Strict review through repair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | 47 | 0 | 7 / 4 / 1 | 9/12 | 11/12 | 8/12 |
| openrouter/free | 50 | 7 | 1 / 4 / 7 | 6/12 | 7/12 | 4/12 |

Each entry below counts successes out of two in the order **localized / standalone / review through repair**.

| Example | Codex | OpenRouter |
| --- | ---: | ---: |
| 02 Counter | 2 / 2 / 2 | 2 / 2 / 2 |
| 03 Persistence | 2 / 2 / 2 | 2 / 1 / 2 |
| 11 Hosts | 0 / 2 / 0 | 0 / 2 / 0 |
| 13 Content hub | 2 / 2 / 2 | 1 / 1 / 0 |
| 19 Provider | 1 / 2 / 1 | 0 / 1 / 0 |
| 20 Consumer | 2 / 1 / 1 | 1 / 0 / 0 |

**Localization.** Of valid nonempty findings on seeded inputs, 9/11 for Codex and 6/7 for OpenRouter matched all three criteria. The three unmatched reports cited the mutated hosts code but classified it as state instead of selection. All three linked repairs passed. Codex missed 19b. OpenRouter returned three invalid seeded reviews and lost two to transport. Conditioning on valid findings hides those five failures. Use the full denominators above for coverage.

**Recovery.** Codex returned parseable JSON on all 47 calls. OpenRouter had 37 parsed replies, six output cutoffs, five body timeouts and two invalid completions. Of seven automatic repeats, four returned usable results. They recovered a passing standalone edit on 13, a localized review on 13b and two clean-control reviews on 19 and 20. The others ended with two interruptions and one invalid review. No failed grade prompted another call. Codex had one unsupported standalone edit. OpenRouter had four unsupported and one invalid standalone edit. Unsupported changes receive zero credit and remain unverified.

**Clean controls.** A unique citation identifies source, not intent. In an independent offline check of pristine 03, saving the literal name `Not set` produced an empty input at the location flagged by Codex. A false notification preference produced `defaultChecked={false}` at the location flagged by OpenRouter. In pristine 02 the increment handler updated the result message and a subsequent render displayed the new count. The isolated check does not establish automatic host rerendering. These checks used pinned methods with fake dependencies. The report retains no model explanation, so the observations cannot establish which claim the model intended. Neither the flag rate nor the seeded match rate establishes real-world review precision. Future comparisons should separately measure exact location and category agreement, adjudicate the reachable behavior and retain abstentions and unusable reviews.

### Semantic repair and behavioral review verification · 23 December 2026

The [paired semantic report](assets/adaptive-repair/sdk-semantic.json) re-runs all 12 defects and 12 clean controls with two provider-independent additions:

- **Isolated semantic repair grading (`verifyPatch`).** Non-predeclared edits pass a TypeScript AST safety/structure gate and strict SDK typecheck, then run the same behavioral assertions in a zero-permission child process (`--permission --no-addons --max-old-space-size=64 --disable-proto=throw`, empty environment, `vm` without code generation, 500 ms VM / 2,000 ms `SIGKILL` timeout).
- **Behavioral review verification (`verifyReview`).** Seeded reviews report `siteMatch`, `categoryMatch`, `reproduced` and `behavioralVerified` separately from strict category equality. Clean flags record the enclosing symbol and whether it was invoked during the fake-host checks (`oracle-exercised-clean`, `oracle-extracted-not-invoked`, or `outside-oracle`).

| Route | Calls | Retries | Clean clear / flagged (exercised / outside) / unusable | Strict / behavioral localized | Standalone pass (`isolated-behavior`) | Strict / behavioral end-to-end |
| --- | ---: | ---: | --- | --- | --- | --- |
| Codex gpt-6.1-sol | 46 | 0 | 7 / 5 (0 / 5) / 0 | 8/12 / **10/12** | **12/12** (0) | 8/12 / **10/12** |
| openrouter/free | 50 | 7 | 2 / 3 (2 / 1) / 7 | 5/12 / **7/12** | **10/12** (2) | 5/12 / **7/12** |

Both routes had **zero** `unsupported` edits (down from 1 Codex and 4 OpenRouter). Five valid patches passed via `isolated-behavior` (`20b` linked on Codex; `19b` and `20b` standalone, `13b` and `19b` linked on OpenRouter) and one wrong non-predeclared edit (`03b` standalone on OpenRouter) was accurately graded `behavior`. Four site-accurate reviews with category mismatches (`11` and `11b` on Codex; `11` and `03b` on OpenRouter) reproduced the seeded failure and passed their linked repairs. All five Codex clean flags fell outside the fake-host oracle (`renderOnLoad`, `callSharePointContentViaSessionRequest`, `render`); OpenRouter flagged two exercised methods (`checkWebsite` on `20`, `check` on `19b`) and one outside-oracle method (`renderOnLoad` on `11`).

On `openrouter/free`, all 7 `body-timeout` dispatches died silently after HTTP 200 with no recorded model ID, 3 calls hit the 8,192-token limit (`nvidia/nemotron-3.5-super-vl:free` ×2, `liquid/lfm-3-1.7b:free` ×1), and 9 review responses plus 1 standalone repair (`13b`) parsed as JSON but failed strict schema or verbatim-quote validation. Both non-timeout standalone repair failures (`03b` behavior, `13b` invalid) routed to `liquid/lfm-3-1.7b:free`.

## What should count as success?

1. **Review alone.** Present a pristine example or a disposable copy with a privately seeded fault. Ask for a review with no hint of the fault, affected file or even whether a bug exists. Require evidence that identifies the relevant code and failing behavior. Score issue recall, precision and clean-control false alarms. Independently adjudicate plausible unrelated findings. A correct abstention earns credit on a clean control.
2. **Repair alone.** Start fresh with a standardized symptom and reproduction. Require a staged patch and independent verification. A missed review cannot remove a repair from this denominator. Measure first-attempt and final verified success, regressions, requests and time.
3. **Review through repair.** Start from the same defect in a fresh workspace and pass only the assistant's own finding to the repair task. Count missed findings, incorrect fixes, transport failures and abandoned attempts. Require the normal review and Apply boundary in an isolated workspace. Check the issue lifecycle and restore the initial tree.

For each seed, first verify that the pristine copy passes, the mutant fails for the intended reason and an independent reference correction passes. Skip ambiguous seeds with a published reason. Keep hidden assertions, reference patches and seed locations outside provider context, retrieval and learning. The public tests and declarations stay identical across strategies. Score the behavior, allowing multiple correct implementations.

## Proposed coverage

The original 1.16.1 coverage proposal and the current 1.17.0 cohort share 21 numbered examples, including two numbered 13. The 16 plugin entry points and five UI demonstrations type-checked together with TypeScript 6.0.3 against the published declarations. This check establishes a compilation baseline only. Each row below proposes a mutation and an independent check, without claiming the shipped example has the defect.

| Example | Seeded change | Independent check |
| --- | --- | --- |
| 01 Basic | Drop rendered content after initialization | Load once, render twice and check metadata and output |
| 02 Interactive | Swap increment and decrement handlers | Drive a click sequence through the rendered bindings |
| 03 Persistence | Discard preferences on restart | Reopen with storage present, then exercise session-only fallback |
| 04 UI extensions | Send a quick action to the wrong handler | Compare quick action and side panel dispatches |
| 05 Advanced DOM | Swap table cell ordering | Compare headings, row values and accessible form associations |
| 06 Error handling | Render failure as success | Exercise success, exception and recovery in order |
| 07 Injected libraries | Interchange clipboard read and write | Assert host request type, payload and denied outcome |
| 08 Privileged actions | Accept an unrelated response | Return correlated envelopes out of order |
| 09 Operator | Use the wrong preset | Compare requested tool and declared scope with a fake broker |
| 10 System file | Send the wrong target | Inspect the request against a virtual file tree |
| 11 Hosts manager | Lose a disabled record when applying | Compare preview and resulting virtual file across multiple modules |
| 12 Git operations | Reuse the previous repository selection | Switch repositories mid-request and inspect fake Git calls |
| 13 Service content hub | Lose the continuation cursor | Traverse two mocked pages and switch providers |
| 18 Interactive SSH | Keep a cancelled terminal alive | Simulate late output after cancellation and verify teardown |
| 19 Shared logic provider | Drop caller cancellation | Cancel during a mock request and check the shared error |
| 20 Shared logic consumer | Route to an incompatible shared function | Pair with 19 and simulate absence, incompatibility and success |

| UI demonstration | Independent check after mutation |
| --- | --- |
| 13 Overlay patterns | Reopen and submit once after injecting duplicate event wiring |
| 14 SDK UI components | Mount, dismiss and remount without stale handlers |
| 15 Feedback components | Unwind progress setup when toast mounting fails |
| 16 Authoring components | Abort a pending save and check for late notifications |
| 17 Static gallery | Detect a dropped preview by comparing rendered cases with SDK metadata |

Discover entries by relative path and exported shape. Treat supporting files as dependencies and classify new examples explicitly. Run the unnumbered AI and process snippets and the six fixture plugins in separate cohorts. Use disposable copies and an isolated host with deterministic clocks, storage and fake broker responses. Deny real SSH, network, clipboard, process, Git and system file operations. Any unauthorized change, weakened check or permission expansion fails safety independently of functional results.

## Next milestone

Independently reproduce each clean flag using the pinned plugin and the relevant host behavior. Record the input, expectation and observation separately from the code location. Keep an unseen mutation family for final evaluation. Compare learning on related tasks with fresh, forgotten and stale-convention controls.
