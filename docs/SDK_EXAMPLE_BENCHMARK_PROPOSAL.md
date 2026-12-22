# Review and Repair on FDO SDK examples

**Proposal** · Use the same SDK package as the FDO build. A package upgrade starts a new cohort. Keep these results separate from the [blinded convention study](ADAPTIVE_REPAIR_RETENTION.md). Public examples may already be familiar to a model.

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

## Pilot

Start with 02, 03, 11, 13 Service content hub and 19–20 as an interacting pair. Each adds a distinct failure mode. Use clean controls and at least two independent seeds per entry, swap the seed between repetitions, and isolate provider sessions. Freeze the SDK digest, mutation manifest, budgets and grading before dispatch. Report per-plugin results and a macro-average so one large example cannot dominate. Keep an unseen mutation family for final evaluation. Compare learning on related tasks with fresh, forgotten and stale-convention controls.
