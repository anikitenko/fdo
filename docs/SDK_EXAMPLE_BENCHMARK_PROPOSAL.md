# Review and Repair on FDO SDK examples

**Pilot and roadmap** · Use the same SDK package as the FDO build. A package upgrade starts a new cohort. Keep these results separate from the [blinded convention study](ADAPTIVE_REPAIR_RETENTION.md). Public examples may already be familiar to a model.

## Implemented pilot

The [current offline record](assets/adaptive-repair/sdk-completion-offline.json) covers all 21 numbered entry points for compilation and six for behavioral checks. These are injected faults in memory. No installed plugin is modified. The [catalog](../benchmarks/sdk-examples/catalog.cjs) pins SDK 1.15.0 and its TypeScript and CSS examples. A separate dispatch fingerprint covers the catalog, grading and runner code, TypeScript version, provider adapters and live budget.

| Example | Initial defect | Second defect (suffix `b`) |
| --- | --- | --- |
| 02 | Increment lowers counter | Decrement skips a value |
| 03 | Theme stored in a temporary store | An explicit false notification preference is discarded |
| 11 | Apply selects disabled records | Toggle can only enable an environment |
| 13 Service content hub | Mixed-case cursor loses case | Nested response cursor replaced by its length |
| 19 | Provider ignores caller cancellation | Provider treats a failed HTTP response as available |
| 20 | Consumer requests incompatible version | Consumer discards specific service error |

Each of the six [original cases](assets/adaptive-repair/sdk-pilot.json) now has a second, independently selectable mutation. The clean inputs and dependencies are identical within a pair. Each mutation leaves the other statement intact.

Run from the repository root with the same setup as the [hard benchmark](ADAPTIVE_REPAIR_HARD_BENCHMARK.md#run-from-the-repository-root). Both commands are offline.

```sh
node --test benchmarks/sdk-examples/check.cjs
node benchmarks/sdk-examples/run.cjs > sdk-offline.json
```

The second command checks four implementations per case. The pristine and alternate correct versions must pass. The seeded defect and a second wrong version must compile and fail the behavioral assertion. The runner extracts known methods and uses fake dependencies. It does not initialize a plugin or run model-supplied code.

Live evaluation sends the selected public example and local dependencies in independent requests. Use a configured Codex CLI and the OpenRouter test credential as in the hard benchmark. CI runs only the offline tests. Save the outputs in a fresh directory so partial batches cannot be combined with older runs.

```sh
set -e
ID=$(node -p "require('./sdk-offline.json').fingerprint")
OUT=$(mktemp -d)
for seed in 02 03 11 13 19 20 02b 03b 11b 13b 19b 20b; do
  node benchmarks/sdk-examples/run.cjs --codex "$seed" "$ID" > "$OUT/$seed-codex.json"
  FDO_MEMORY_KEYCHAIN=1 node benchmarks/sdk-examples/run.cjs --openrouter "$seed" "$ID" > "$OUT/$seed-openrouter.json"
done
node benchmarks/sdk-examples/report.cjs --all "$OUT"/*.json > paired.json
```

For a smoke test use only `02 03b` and omit `--all`. The reporter checks coverage on both routes, rejects duplicate or stale inputs and reconciles stage order, retry eligibility, calls and public coordinates. For the full run, each route gets 12 cases, each with three or four initial requests and **one shared spare**. The maximum is 60 requests per route. Only a typed interruption with remaining time can spend the spare. A wrong diagnosis, unsupported edit or failing grade cannot trigger another attempt.

The runner asks for a clean review and a seeded review without the symptom. The first mutation presents the clean copy first and the second reverses the order. Both routes must check the evidence for a reachable contradiction and may return no finding. A localized finding needs the correct path, defect category and a unique excerpt covering the mutation. A flag on the pristine copy needs adjudication. Repair gets a fresh request with a standard symptom even when review misses. A separate linked repair gets only the model's own valid finding and the same defective files. End-to-end credit requires correct localization and a passing linked repair. Transport failures stay in the denominator. Inspect dispatch outcomes for length limits or invalid JSON.

**Limits.** One seed per case reaches the solver. The second wrong version tests the grader. One unique replacement of up to 320 characters must produce a predeclared implementation before behavioral replay. Other edits are reported as `unsupported` and may be correct. This measures a bounded repair task. Full UI interaction, Apply and restoration, arbitrary patch evaluation, larger cohorts and the comparisons below are still planned. The offline record contains no provider accuracy results.

## First live comparison · 22 December 2026

The [paired report](assets/adaptive-repair/sdk-live-pilot.json) covers the counter increment (02) and the lost false preference (03b). Each provider received the same clean and mutated source snapshots and the same repair symptom in separate sessions. No manual feedback or retries were supplied.

| Route | Calls | Clean flags | Invalid clean reviews | Localized defects | Standalone repair | Review through repair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | 8 | 2/2 | 0/2 | 2/2 | 2/2 | 2/2 |
| openrouter/free | 7 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 |

Codex localized both mutations and passed both repair paths. OpenRouter repaired the counter from its own finding. Its standalone counter response reached the output limit. It repaired the notification preference from the standard symptom. Both preference reviews reached the output limit, leaving no finding for a linked attempt. All denominators retain both tasks.

Three clean reviews flagged an issue and one was invalid. The report excludes provider text. These flags cannot be adjudicated from the stored evidence, so the pilot cannot establish review precision or the absence of pre-existing defects. The subsequent cohort retains a validated public path, line range and category for inspection. Keep these public examples separate from blind transfer claims.

## All 12 defects · 22–23 December 2026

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

## Semantic repair and behavioral review verification · 23 December 2026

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

The installed `@anikitenko/fdo-sdk@1.15.0` package has 21 numbered examples, including two numbered 13. The 16 plugin entry points and five UI demonstrations type-checked together with TypeScript 6.0.3 against the published declarations. This check establishes a compilation baseline only. Each row below proposes a mutation and an independent check, without claiming the shipped example has the defect.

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
