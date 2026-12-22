# Review and Repair on FDO SDK examples

**Pilot and roadmap** · Use the same SDK package as the FDO build. A package upgrade starts a new cohort. Keep these results separate from the [blinded convention study](ADAPTIVE_REPAIR_RETENTION.md). Public examples may already be familiar to a model.

## Implemented pilot

The [two-seed offline record](assets/adaptive-repair/sdk-two-seeds.json) covers all 21 numbered entry points for compilation and six for behavioral checks. These are injected faults in memory. No installed plugin is modified. The [catalog](../benchmarks/sdk-examples/catalog.cjs) pins SDK 1.15.0 and its TypeScript and CSS examples. A separate dispatch fingerprint covers the catalog, grading and runner code, TypeScript version, provider adapters and live budget.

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
node benchmarks/sdk-examples/run.cjs > sdk-pilot.json
```

The second command checks four implementations per case. The pristine and alternate correct versions must pass. The seeded defect and a second wrong version must compile and fail the behavioral assertion. The runner extracts known methods and uses fake dependencies. It does not initialize a plugin or run model-supplied code.

An optional live smoke test uses the printed fingerprint. Each command sends the selected public SDK example and local dependencies to one route in three or four isolated requests. Use a configured Codex CLI or the OpenRouter test credential as in the hard benchmark. CI runs only the offline tests.

```sh
ID=$(node -p "require('./sdk-pilot.json').fingerprint")
for seed in 02 03b; do
  node benchmarks/sdk-examples/run.cjs --codex "$seed" "$ID" > "sdk-$seed-codex.json"
  FDO_MEMORY_KEYCHAIN=1 node benchmarks/sdk-examples/run.cjs --openrouter "$seed" "$ID" > "sdk-$seed-openrouter.json"
done
node benchmarks/sdk-examples/report.cjs sdk-02-{codex,openrouter}.json sdk-03b-{codex,openrouter}.json > paired.json
```

The paired command checks the two preselected cases and both routes. It rejects partial or duplicate batches, stale fingerprints and inconsistent request or outcome records. Use `report.cjs --all` with all 24 case reports for the full two-route study. Each case takes at most four requests per route.

The runner asks for a clean review and a seeded review without the symptom. A localized finding needs the correct path, defect category and a unique excerpt covering the mutation. A flag on the pristine copy needs adjudication. Repair gets a fresh request with a standard symptom even when review misses. A separate linked repair gets only the model's own valid finding and the same defective files. End-to-end credit requires correct localization and a passing linked repair. Transport failures stay in the denominator. Inspect dispatch outcomes for length limits or invalid JSON.

**Limits.** One seed per case reaches the solver. The second wrong version tests the grader. One unique replacement of up to 320 characters must produce a predeclared implementation before behavioral replay. Other edits are reported as `unsupported` and may be correct. This measures a bounded repair task. Full UI interaction, Apply and restoration, arbitrary patch evaluation, larger cohorts and the comparisons below are still planned. The offline record contains no provider accuracy results.

## First live comparison · 22 December 2026

The [paired report](assets/adaptive-repair/sdk-live-pilot.json) covers the counter increment (02) and the lost false preference (03b). Each provider received the same clean and mutated source snapshots and the same repair symptom in separate sessions. No manual feedback or retries were supplied.

| Route | Calls | Clean flags | Invalid clean reviews | Localized defects | Standalone repair | Review through repair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | 8 | 2/2 | 0/2 | 2/2 | 2/2 | 2/2 |
| openrouter/free | 7 | 1/2 | 1/2 | 1/2 | 1/2 | 1/2 |

Codex localized both mutations and passed both repair paths. OpenRouter repaired the counter from its own finding. Its standalone counter response reached the output limit. It repaired the notification preference from the standard symptom. Both preference reviews reached the output limit, leaving no finding for a linked attempt. All denominators retain both tasks.

Three clean reviews flagged an issue and one was invalid. The report excludes provider text. These flags cannot be adjudicated from the stored evidence, so the pilot cannot establish review precision or the absence of pre-existing defects. In a future cohort retain only a validated public path, line range and category for local adjudication. Keep these public examples separate from blind transfer claims.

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

## Next pilot milestone

Run both seeds for each of the six examples. Counterbalance clean and seeded review order between repetitions and keep provider sessions isolated. Freeze the SDK digest, mutation manifest, budgets and grading before dispatch. Report per-plugin results and a macro-average so one large example cannot dominate. Keep an unseen mutation family for final evaluation. Compare learning on related tasks with fresh, forgotten and stale-convention controls.
