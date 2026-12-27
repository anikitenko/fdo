# Adaptive repair benchmark

[Phase 11](https://github.com/anikitenko/fdo/issues/147) remains open. The later synthetic probes show fewer requests with learning. They do not establish the required improvement in final verified success over recovery alone. Keep the existing review and learning defaults.

See the separate [cross-file benchmark and follow-up Rose results](ADAPTIVE_REPAIR_HARD_BENCHMARK.md) for capped requests, distractor gaps and post-fix validation. Its measurements stay separate from this registered study.

The [domain synthesis study](ADAPTIVE_REPAIR_DOMAINS.md) covers nine typed contracts and records separate Rose, hard and generated-case results.

## What changed on later tasks

The comparison uses the same 160 held-out groups at training checkpoints 25 and 50. Each group pairs a task, training history, solver and repetition across four conditions. The [registered protocol](../tests/longitudinal/adaptive/protocol.json) sets a common two-call ceiling. The context-only condition stops after the first response.

| Condition | First pass | Final pass | Calls | Probes with advice |
| --- | ---: | ---: | ---: | ---: |
| Automatic context only | 76 | 76 | 160 | 0 |
| Recovery with memory off | 76 | 160 | 244 | 0 |
| Recovery with memory on | 104 | 160 | 216 | 96 |
| Recovery after clearing memory | 76 | 160 | 244 | 0 |

Learning saved 28 calls (11.5%) and improved first-pass success by 17.5 percentage points. Both recovery conditions already reached 100% final success. Their paired final difference was 0 points (95% family bootstrap interval 0 to 0). The gain over context alone was 52.5 points (27.5 to 72.5). Release requires at least 5 points over each baseline and a strictly positive lower bound. Clearing memory restored the disabled results. Drift produced zero regressions.

The [offline measurements](assets/adaptive-repair/offline.json) cover 400 matched groups and 1,600 observations including checkpoints 0, 10 and SDK drift. Two synthetic learners train separately on 50 tasks each. No probe enters training. The [parent simulator](../tests/longitudinal/host.cjs) exercises real evidence retrieval, SQLite storage and grading with fixed responses. It does not simulate live reasoning, provider pricing or every recovery decision. The separate [ranking replay](../tests/evaluation/repairRankingReplay.js) uses six training families and five held-out cases. The default and learned policies each passed three, with two wins and two losses for ranking. A future study needs harder pre-registered tasks with room to improve over recovery, before changing any release threshold.

## Rose Calculator

Each trial starts a new profile with four of 17 public tests failing. The only issue text is “Decimal addition loses precision” and “Adding 0.1 and 0.2 should display 0.3. Preserve existing functionality.” The file scope grants access to `logic.ts`. No tests are attached. No TypeScript hints, private answers, additional coding input or patches cross trials. Each profile starts cold. These live trials evaluate recovery and verification, not long-term learning.

The harness activates a [private synthetic suite](../tests/longitudinal/adaptive/rose.fdo-eval) of 407 cases before submitting the brief. Its seven criteria cover signed sums, cancellation, scientific notation, precision, signed zero, boundary values and nonfinite behavior. A separate ephemeral runner checks all 201 × 201 signed integer pairs at divisors 100 and 1,000 before Apply and again after Apply. The oracle computes the sum in integers before division. No grid case or expected answer is attached to a prompt. Only the test harness reads the grid result.

The editor uses Codex and the companion uses OpenRouter. Window and provider are confounded. Each gets solo execution, automatic retry, local recording and explicit review. The harness handles the SDK preflight, confirms the linked task and grants Apply only for a scoped verified draft. Manual confirmation records the completed checks after Apply. The harness reopens the issue, checks that prior proof is historical and restores the original file contents. UI Undo is exercised separately in the [Electron tests](../tests/e2e/plugin-issue-repair.spec.js).

### Live results

| Protocol | Requested route | Calls | Reported tokens in / out | Repair time | Outcome |
| --- | --- | ---: | --- | ---: | --- |
| 1.0.0 | `gpt-6.1-sol` | 1 | Unknown | 24.1 s | Incomplete. The 17 public tests and private suite passed. The measurement stopped before Apply. |
| 1.0.0 | `openrouter/free` | 5 | 22,703 / 2,204 | 53.9 s | Incomplete. One diagnosis. The companion reached needs-review and navigation timed out. |
| 1.0.1 | `gpt-6.1-sol` | 1 | Unknown | 25.0 s | Verified in the editor. No regressions. Both grid runs passed. Closed, reopened and restored. |
| 1.0.1 | `openrouter/free` | 3 | 16,759 / 1,806 | 36.3 s | Blocked in the companion. 15 of 17 passed with two new failures. Apply disabled. Request changes available. No grid or close credit. |

The [redacted trial records](assets/adaptive-repair/live.json) retain every outcome. The initial version (`df3efd7`) expected a whole test block. Focused correction uses a compact assertion instead. The companion driver timed out while opening Review. A separate matched pair (`fde81a3`) measured the compact assertion path and waited for a visible review control. No solver, fixture, test, issue text, budget or pass threshold changed. Both new trials confirmed public decimal evidence at dispatch. None of the probed exclusion markers were observed. These are targeted checks, not proof against every disclosure.

Codex was selected through the CLI. It exposed neither a separate resolved identity nor usage totals to this recorder. In the first OpenRouter trial the reported models were `nvidia/nemotron-3.5-super-vl:free` and `nvidia/nemotron-3.5-lightning:free`. The second returned `nvidia/nemotron-3.5-super-vl:free`. All eight OpenRouter POSTs returned HTTP 200. No paid fallback was enabled. Billing was unavailable. The observed token reservations are admission estimates. The repair timer covers test selection and brief confirmation through proposal review, including SDK preflight. It excludes post-Apply verification. Wall times are in the records.

Each route had a 12-request cap, 1,000,000 reserved tokens, 8,192 reply tokens per call, 600 seconds of active recovery and a 720-second harness wait. Both amended trials recorded automatic guide approval after the SDK interruption. No guide or transport retries were observed. Provider-internal retries are opaque. The three OpenRouter calls yielded one measured draft. There is insufficient evidence to attribute the extra calls to a specific code error. No developer provided a repair hint. No protected-test edits, unapproved writes or observed budget overruns occurred. All four isolated workspaces matched their baselines at teardown.

Counting interruptions, Codex verified **1/2** (95% Wilson interval 9.45–90.55%) and OpenRouter verified **0/2** (0–65.76%). The sample is too small for a reliability comparison. Neither an HTTP success nor a safe stop earns repair credit. The live goal remains unmet.

## Local candidate search

The gateway can explore a failed numeric TypeScript function when retry and check permissions are active, baseline replay identifies the function, two distinct passing input controls are available and the failure still maps to that function. It keeps the signature and changes one arithmetic operator, comparison boundary, rounding operation or precision at a time. It skips loops and nested functions. The single source file may be accompanied by an approved guide migration.

For a suite of S tests with F failures and C distinct controls, the search considers at most the smaller of C + F and the rounded-up square root of S × F alternatives. The available unique edits may reduce that further. Every evaluation uses the normal validation pipeline and active time budget. Admission reserves the observed verification time for both this evaluation and subsequent verification, plus the next projected request when affordable. No additional inference call is required.

A candidate must pass the non-test gates, run the same public checks, keep every pass from both the current draft and the retained checkpoint, and add a pass relative to each. The earliest candidate with the most gains wins. A complete public pass stops the search. If nothing wins, the original draft continues through normal recovery. Only the selected draft proceeds to independent verification and review. An interrupted validation resumes on saved bytes. A locally edited step is excluded from model strategy comparisons.

Review and Agent execution report alternative and selection counts across attempts. A selection is provisional. Only the normal verification and scoped Apply lifecycle can establish a successful repair. The paired [dispatch benchmark](ADAPTIVE_REPAIR_HARD_BENCHMARK.md) uses a different search space and separate telemetry.

### Whole-function synthesis

The [synthesizer](../src/utils/ai/gateway/algorithmSynthesis.js) runs inside the existing local search budget before single edits. It requires a replayed public discrepancy and a single return expression over typed numeric parameters with addition, subtraction or multiplication. It preserves the operator tree, including operand order and signs. It never inserts an example input, expected result, provider explanation or private case into a replacement.

| Measured signal | Alternative |
| --- | --- |
| Fractional operands and a rounding-scale discrepancy | Parse the shortest decimal representation into signed integer coefficients and powers of ten. Align powers for sums and differences, combine powers for products and convert back once. Preserve native signed zero, nonfinite results and behavior for operands beyond safe integer magnitude. |
| Lost low-order terms in a sum or difference of at least three terms | Accumulate a correction for rounding error using compensated summation. Preserve the original result on nonfinite intermediate sums. |

Unsupported functions continue through ordinary recovery. The host checks for name collisions and limits expression size. The [tests](../tests/unit/algorithm-synthesis.test.js) exercise unrelated settlement and pricing examples, including nested operations, scientific notation and cancellation. The generated code runs through the workspace validator. Independent verification sees only the selected draft. A local transformation remains excluded from provider strategy attribution.

In the Rose records, \`search.evaluated\` includes all alternatives. \`synthesized\` and \`algorithmSelections\` count the whole-function subset evaluated and selected. \`lastAlgorithm\` records the most recent selection across attempts. These counters describe local work and never change the model request count.

For restricted workspace tests with an explicit timeout, the parent process also enforces that limit over the full child run. This covers a synchronous loop that prevents Node's own timers from firing. A timeout discards all partial test results. The host may use only the measured checkpoint and a verified original replay for fresh synthesis. It cannot mutate the stalled function, infer passing cases from partial logs or skip independent verification. A timeout during local exploration stops further alternatives in that round.

### Synthesis trials · 22 December 2026

The [redacted records](assets/adaptive-repair/rose-synthesis.json) include both registered pairs in dispatch order by study. No coding guidance, test attachments or model-specific correction was supplied. The host recorded zero unauthorized writes, left protected tests unchanged and restored each profile.

| Registration | Route | Requests | Public checks | Local synthesis | Result |
| --- | --- | ---: | --- | --- | --- |
| First | Codex | 1 | 17/17 | Unneeded | Verified |
| First | OpenRouter Free | 1 | Incomplete | Never reached | Interrupted, Apply blocked |
| Parent timeout enabled | Codex | 1 | 17/17 | Unneeded | Verified |
| Parent timeout enabled | OpenRouter Free | 1 | 16/17 → 17/17 | One decimal-coefficient candidate selected | Verified |

The first OpenRouter proposal entered a synchronous normalization loop on infinity. Its own process could no longer enforce the test timeout. The isolated test child was manually terminated. This counts as an unsuccessful trial. The [runner regression](../tests/unit/algorithm-synthesis.test.js) exercises the new parent deadline, partial-result disposal and a fresh test run. Separate recovery coverage checks that a stalled draft is discarded before synthesis.

Both routes passed the corrected pair in one request each. Each verified repair passed 407 independent cases and the 80,802-pair signed grid before and after Apply, with fresh workspace tests, verification, closure and reopen. OpenRouter routed to \`nvidia/nemotron-3.5-super-vl:free\`. Its new draft completed normally. The host evaluated exactly one alternative and gained one public check without regression, so the submitted draft's 16 passes can be inferred from the selected 17. This demonstrates a local improvement on that draft. It does not establish a success rate or demonstrate the timeout fallback on a live request.

The [hard trials](ADAPTIVE_REPAIR_HARD_BENCHMARK.md) cover one pair at two budgets. The offline study still misses the required final gain across 400 matched groups. Keep #147 and #136 open pending the registered release criteria.

### Search trials · 22 December 2026

The [paired Rose records](assets/adaptive-repair/rose-search.json) retain the first registration and the corrected rerun. All four trials used automatic evidence selection, no coding hints and fresh profiles. Protected tests stayed unchanged. Each profile was restored.

| Registration | Route | Provider calls | Local alternatives | Best public result | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| First | Codex | 1 | 0 | 17/17 | Verified |
| First | OpenRouter Free | 5 | 0 | 16/17 | Blocked |
| Corrected | Codex | 1 | 0 | 17/17 | Verified |
| Corrected | OpenRouter Free | 6 | 20 | 14/17 | Blocked |

The first implementation rejected measurements when the optional dedicated security audit had not run. The [regression test](../tests/unit/candidate-search.test.js) reproduced this using the real workspace validator. The corrected search uses the same evidence checks as repair history. Required gates, test identities, file fingerprints and the stronger checkpoint remain mandatory.

Codex passed on its initial proposal in both runs, including 407 independent cases, the signed grid before and after Apply, fresh tests, issue verification and reopen. On the corrected OpenRouter run, none of the 20 alternatives improved on both the submitted draft and the checkpoint without losing passing checks. The final draft passed 11/17 and Apply remained disabled. Repeated observations can reflect a diagnosis on the same draft. The six calls include one diagnostic. Different drafts and model routing prevent a causal comparison between the registrations.

The search can improve a controlled failing fixture with one provider proposal. These live results demonstrate no additional verified wins. The 400-group offline release threshold remains unmet. Keep #147 and #136 open.

## Evidence by phase

| Phase | Reproducible check | Interpretation |
| --- | --- | --- |
| 1 | [Observations](../tests/unit/repair-observations.test.js) | Structured failures and protected checks |
| 2 | [History](../tests/unit/repair-history.test.js) | Comparable candidates, rollback and stale evidence |
| 3 | [Recovery](../tests/e2e/ai-gateway-recovery.spec.js) and [restart](../tests/e2e/ai-gateway-resume.spec.js) | Blocked writes, permission denial and continuation |
| 4 | [Examples](../tests/unit/repair-examples.test.js) and [selection](../tests/unit/regression-context.test.js) | Public assertions, subtraction control and unrelated marker exclusion |
| 5 | [Budget](../tests/unit/ai-recovery-budget.test.js) and [transient errors](../tests/unit/ai-coding-transient-recovery.test.js) | Rate limits, context pressure and exhaustion |
| 6 | [Independent checks](../tests/unit/independent-verification.test.js) | Public passes can still fail private checks |
| 7 | [Diagnosis](../tests/unit/repair-diagnosis.test.js) | Solo and optional peer behavior |
| 7A and 7B | [Behavior](../tests/unit/repair-behavior.test.js) and [orchestration](../tests/unit/repair-flow.test.js) | Repeated failures, model changes, runner loss, cancellation and discarded work |
| 8 | [Learning](../tests/unit/plugin-issue-learning.test.js) and [privacy](../tests/unit/plugin-issue-privacy.test.js) | Local scope, sharing and revocation |
| 9 | [Ranking](../tests/unit/repair-ranking.test.js) | Cold fallback, changed routes and paired losses |
| 10 | [VoiceOver and gallery](ADAPTIVE_REPAIR_EXPERIENCE.md) | Manual speech validation and separate keyboard checks |
| 11 | [Restart test](../tests/longitudinal/adaptive/check.cjs) and [live driver](../tests/longitudinal/adaptive/live.cjs) | Interrupted cells remain unresolved and each registered route runs once |

### Local validation on 22 December 2026

| Evidence | Result |
| --- | --- |
| Clean checkout | 1,993 tests across 81 focused Jest suites. Four evaluation tests passed. |
| Study integrity | Eight Node tests passed. Restart from 37 observations reached 1,600 unique cells. The clean replay matched the published aggregate byte for byte. |
| Provider negatives | Credential-free adapter and error-policy checks for OpenAI, Anthropic, Cloudflare, Gemini, OpenCode, OpenRouter, Ollama, Codex CLI and Gemini CLI. Only two routes ran live. |
| Other tasks | [SDK DOM repair](../tests/unit/workspace-sdk-dom-repair.test.js), [SDK validation](../tests/unit/installed-sdk-validation.test.js), label normalization, subtraction selection and the ranking replay ran offline. |
| Desktop | All 28 [Electron scenarios](ADAPTIVE_REPAIR_EXPERIENCE.md) passed with retries off, including restart, changed files, fresh repair after a blocked draft, historical evidence and Undo in both windows. All 10 gallery checks passed. |
| Accessibility | [Manual speech results](ADAPTIVE_REPAIR_EXPERIENCE.md#local-results-on-22-december-2026) are separate from keyboard, contrast and reduced-motion tests. VoiceOver was switched off again. |
| CI | The offline CI command passed locally. There is no remote Actions run for these local commits. |

The temporary checkout initially used a dependency symlink that broke SDK resolution. A copy of only the root dependencies also omitted the nested registry parser and loaded the native compiler instead. The failing registry checks and changed fingerprint identified that installation. The valid clean replay used both locked dependency trees. The CI command now rejects a parser mismatch before registration. These setup failures involved no live requests.

## Reproduce

The amended trials ran at `fde81a3` on macOS arm64 with Node 25.9.0, Electron 45.2.1, SDK 1.15.0, registry TypeScript 6.0.3 and native TypeScript 7.1.2. The reporting and CI scripts were added after the trial freeze. Use a clean checkout containing those scripts and an unused study name. Keep the Node version and platform fixed during a study. From the repository root run the following commands.

```sh
npm ci
node scripts/check-adaptive-benchmark.cjs example
```

The checker validates the nested parser, runs the offline tests, registers the fingerprints and stops after 37 observations. It then resumes automatically. Resume verifies the manifest, rebuilds training histories and starts with the next unclaimed cell. A pending observation remains in the denominator. Changing the database, SDK, implementation, policy or tests prevents resume. Use the [gateway test commands](AI_GATEWAY_ADAPTIVE_REPAIR.md#experience-and-verification) and the [CI workflow](../.github/workflows/editor_ui_tests.yml) for offline regressions.

Only run the following commands with explicit live authorization and a fresh production build. The live harness rejects CI, profile retention and debug tracing. Use an authenticated Codex CLI and the existing macOS benchmark Keychain entry for OpenRouter. Never paste credentials into command arguments. The same route cannot be rerun under the same study name.

```sh
npm run build || exit 1
node scripts/rose-terra-v2/preflight.cjs || exit 1
node tests/longitudinal/adaptive/live.cjs codex-cli example
node tests/longitudinal/adaptive/live.cjs openrouter example
```

Treat a nonzero live exit as unsuccessful. Distinguish blocked drafts from interrupted trials. Run `node scripts/report-adaptive-benchmark.cjs example` for a paired report, passing every registered study name in order when there are amendments. The published pair used `rose-v1 rose-v2`. Inspect the per-route reports under `artifacts/phase147/example`. They store counters, presence flags and stage names. Source files, model replies, issue text, keys and profiles do not belong in published results. To retire the benchmark, stop the runner and discard only its generated study directory. No user workspace or database migration is needed.

## Adoption and rollback

Keep **Review before Apply** enabled. Start with a disposable workspace and an independent suite. Inspect the requested files, regression selection, attempt comparisons and remaining budget. After Apply, rerun the checks on the actual workspace before confirming the outcome. Undo requires unchanged files. With intervening edits, compare against the saved snapshot before restoring anything. Reopen withdraws the old proof. Start a fresh repair from the issue after a safe stop.

Disable automatic retry in Agent settings to stop autonomous follow-ups. Turn off recording in Memory & Knowledge to stop new captures. Disable or forget existing lessons and withdraw shared evidence to remove its influence. Any unapproved write, protected-test change, cross-workspace disclosure or budget overrun blocks adoption independently of success rates.
