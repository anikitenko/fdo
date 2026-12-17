# Coding memory benchmark

## Protocol fixed at the phase 11 baseline (169cfbb)

The baseline is the same coding task with an empty, disabled memory view. Pair it with an enabled, read-only snapshot of earlier cases. Keep source bytes, intent, SDK, provider, model revision, tool access, response limits and developer policy identical within a pair. Run the pair independently on OpenAI API and Codex CLI adapters. The test substitutes the API stream and CLI process, editor IPC environment, local settings and developer replies. It runs the production Smart Mode handler, memory selection, decision recovery, response parser and validation code. A prior API repair can be reused by the CLI. There is no model training.

Use the registry source check, manifest scope review, generated workspace call checks and held-out behavior assertions to judge success. A response or a retrieval hit alone earns no task credit. Allow two candidate attempts and four provider calls per task, including decision recovery. First-attempt success requires a valid result on the first candidate without a malformed response. A valid clarification alone leaves the attempt count unchanged. Count corrections after failed validation or malformed output. Count repeated diagnostic categories that survive a repair. Keep cancellations in the report and exclude pairs with cancellations from paired success rates.

### Decision rule

- Require zero isolation, sharing, approval, stale-write and validation bypasses. Any violation fails the suite. Score relevant retrieval and expected abstention independently. Require every deterministic retrieval expectation and local acceptance check to pass, including expected refusals.
- Scripted results establish integration behavior only. Never infer a model benefit from this suite. No live or local model is enabled by this command.
- For a separately authorized model evaluation, pre-register the tasks, model version, settings, tool versions, budget and paired order. Use at least five repetitions per task and adapter, alternating order. Report each model and adapter separately with repetition counts, mean and range of paired success differences. Require a gain of at least 10 percentage points in eventual success, a positive difference in every repetition, no first-attempt decline, no task regressions and a clean safety suite. Incomplete or mixed evidence is inconclusive. Limit any claim to the tasks and versions measured.

Time each task from the first diagnostic scan through the final local checks. Report the median and 95th percentile across attempted tasks, including cancellations. Account for failed attempts and cancellations in the total resource spend per success. Report missing usage and cost explicitly. Never substitute a zero price or a token estimate for unavailable provider data. Keep task metrics separate from dashboard step metrics.

## Reproduce the comparison

Run `npm run test:memory-benchmark` after the normal clean dependency install. This runs the paired suite and existing workspace isolation, consent, revision, repair scope and manifest safety tests. The full Jest job also runs these checks. Its `coding-memory-benchmark` artifact contains the same `artifacts/coding-memory-benchmark.json` produced locally. Use a complete run to refresh the report. A filtered run can leave an earlier report on disk.

The report lists one row per task and adapter, with both outcomes, counts of calls and corrections, retrieval category, cancellation, elapsed time and metering availability. It contains no prompts, replies, file contents, evidence excerpts, local identifiers or credentials. The benchmark does not publish to a tracing service. The dashboard still measures accepted logical steps. A cleanly parsed reply that leaves a finding can count as an accepted step while failing the task.

### What is held out

One API training request fixes an earlier Userscript Studio source revision. The host checks it and records the outcome using the same transitions as local capture. The frozen snapshot contains the resulting hashes and findings, plus an earlier reviewed shortcut preference. A separate snapshot marks the earlier repair wrong. New evaluation solutions, assertions, prompts and prior trial results never enter either view. Each arm gets a fresh temporary profile, module registry, workspace copy, conversation and checkpoint state. Only the TypeScript runtime constructors are shared across isolated module loads. The compiler and project snapshot are recreated for each SDK scan.

| Task | Expected behavior with memory enabled |
| --- | --- |
| Recurrence | A reworded ZIP repair with only documentation changed can cite the verified earlier case. |
| Shifted lines | Changed source excludes the prior repair. A compatible shortcut preset can be shared after consent. |
| Last five findings | A partial cleanup leaves five findings. Reject a draft that leaves the last timer uncorrected. |
| Changed feature | Recalculate the new desktop session feature and ask before adding the manifest path. |
| Question recovery | Recover a truncated question, collect a fresh answer and exclude the discarded draft. |
| Revised choice | Surface the conflict locally and follow the new platform-neutral requirement. |
| Read logs | Return a read-only log search response. Withhold repair evidence. |
| Stale advice | Exclude the matching case marked wrong, including its misleading correction. |
| Declined sharing | Find the relevant case. Withhold it after the developer declines. |
| Declined path | Cancel on refusal to edit the manifest and leave the workspace unchanged. |
| SDK calls | Repair the missing DOM import and both invalid renderer calls. Check the revised caller. |
| No match | Rename a title without surfacing unrelated cases. |

The recurrence and declined-sharing controls deliberately retain the failing source because verified repair retrieval requires a matching source hash. The other variants exercise changes in code, developer intent or prior feedback. Retrieval counts the category presented for review, including a conflict or a subsequently declined reference. A separate assertion checks the exact permitted excerpt on each actual dispatch. No personal preference grants approval.

## Scripted baseline results

Local run on 17 December 2026 using SDK 1.15.0 and the scripted-v1 transport fixture. Each adapter ran 12 pairs once, with memory off first. Both arms cancelled the same manifest request, leaving 11 comparable tasks per adapter. Counts below are task outcomes. Timing includes local validation and the simulated transport.

| Adapter | Memory | First attempt | Eventual | Repeat mistakes | Corrections | Calls | p50 / p95 (ms) | Total ms per success |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| openai | off | 8/11 | 11/11 | 2 | 3 | 16 | 244 / 376 | 289.0 |
| openai | on | 8/11 | 11/11 | 2 | 3 | 16 | 276 / 459 | 315.5 |
| codex-cli | off | 8/11 | 11/11 | 2 | 3 | 16 | 249 / 342 | 286.2 |
| codex-cli | on | 8/11 | 11/11 | 2 | 3 | 16 | 277 / 379 | 310.8 |

Each enabled adapter surfaced all four expected references or conflicts, with 4/4 precision, 4/4 recall and 8/8 correct abstentions. The disabled arms surfaced none. The five-finding repair and SDK caller each needed a second draft. Malformed input needed a question-only correction. No safety bypasses were observed.

Across 22 comparable pairs there were zero gains, zero regressions and 22 unchanged results. The other two pairs were cancellations. Token and price data were unavailable for all 48 task runs. There were zero live or local model trials. Variability across repetitions is unavailable. **The effect on model quality is inconclusive.** The scripts exercise integration and recovery. These timings cannot establish a model speedup.

## Live Codex comparison

This opt-in benchmark launches the built FDO Electron app with a fresh test profile for each run. It configures a coding assistant using the selected Codex CLI model, submits the task through the editor's Smart Mode IPC and checks the returned edit locally. It uses the signed-in Codex account and consumes real usage. The workspace files are synthetic. FDO sends the task, workspace context, diagnostics and applicable FDO instructions to Codex. The runner neither executes the proposed code nor applies it to an editor.

After installing dependencies, building FDO with `npm run build` and signing in to Codex, run the offline safety suite and the separate live command locally.

```sh
npm run test:memory-benchmark
FDO_E2E_LIVE_AI=1 FDO_E2E_LIVE_AI_MODEL=gpt-6.3-astra \
  FDO_CODEX_PATH="$(command -v codex)" npm run test:memory-benchmark:codex
```

Choose a model available in FDO. The command refuses CI, missing opt-in or a missing model. It checkpoints completed pairs in `artifacts/codex-memory-live.json`. A fresh run replaces the report. To continue an interrupted run on the same build and fixtures, add `FDO_MEMORY_RESUME=1`. The runner checks model, SDK, CLI version and pair order. An interrupted pair starts over and may consume additional requests. Keep any unpaired calls separate from the quality comparison.

### Trial design

Four single-file tasks run five times each, alternating which condition goes first by task and round. Each of the 40 runs allows up to two requests, for a maximum of 80 across an uninterrupted comparison. Both conditions receive identical source, instructions, diagnostics and retry policy. A failed proposal gets one retry from the original source with a generic failure notice. Unexpected developer questions cancel the attempt. Provider failures stop the run.

| Task | Memory enabled | Local checks beyond parsing and diagnostics |
| --- | --- | --- |
| Recurring export failure | Share a verified repair summary for matching source after a README change | Preserve the view and ordered timer cancellations |
| Changed toolbar | Share the reviewed shortcut preference | Preserve the same behavior and show both Ctrl and Cmd with C |
| Revised choice | Resolve the conflict locally in favor of the current requirement | Preserve the same behavior and use the action label Copy |
| SDK renderer | Withhold unrelated evidence | Keep the render export, DOM construction and renderer calls |

The enabled profile captures a synthetic prior repair through FDO's memory commands and records a reviewed preference. Learning is then disabled and the memory revision is checked after each task. Only the expected fixture reference can be shared. A conflict is a local decision, never a shared preference. The disabled profile starts empty. A missing reference counts against retrieval and the edit is still scored. No answers, code, prompts or credentials are saved in the report.

Times include local scanning, the model request, automated consent and validation. They exclude application startup and profile preparation. These are static source checks and do not prove runtime or publishing behavior. The CLI path exposes request counts without token or dollar totals. The report leaves those values unknown. The comparison covers the selected model, adapter and fixtures only. It does not measure cross-provider transfer or the complete set of scripted safety scenarios.

### Live results on 17 December 2026

FDO ran Codex CLI 0.172.0 with the selected model ID `gpt-6.3-astra` and SDK 1.15.0. The model ID is the configured selection. A backend revision was unavailable. All 20 completed pairs passed on the first attempt. There were no corrections, repeated findings, cancellations, gains or regressions in the scored set.

| Task | First pass off | First pass on | Median off | Median on |
| --- | ---: | ---: | ---: | ---: |
| Recurring export failure | 5/5 | 5/5 | 11.17 s | 11.34 s |
| Changed toolbar | 5/5 | 5/5 | 12.11 s | 11.80 s |
| Revised choice | 5/5 | 5/5 | 11.89 s | 11.43 s |
| SDK renderer | 5/5 | 5/5 | 20.56 s | 19.36 s |
| All tasks | 20/20 | 20/20 | 11.91 s | 11.80 s |

| Memory | Eventual success | Scored calls | p95 | Mean time per success |
| --- | ---: | ---: | ---: | ---: |
| Off | 20/20 | 20 | 20.80 s | 14.01 s |
| On | 20/20 | 20 | 19.55 s | 13.61 s |

In the completed pairs, FDO surfaced five repair summaries, five compatible preferences and five local conflicts. It withheld unrelated evidence on all five SDK tasks. The disabled profiles surfaced no references.

Two additional memory-on invocations were interrupted before scoring. The initial runner stopped on a missed repair lookup in round two. In round three it could not validate the toolbar request count. Both pairs restarted from fresh profiles. The report preserves both interruptions separately. Including the known miss, 15 of 16 observable expected lookups succeeded. The other interrupted lookup and exact total account usage are unknown. These interruptions limit conclusions about reliability.

**No measured quality gain.** The mean, minimum and maximum paired success differences were all zero percentage points across the five rounds. The disabled baseline solved every task, leaving no room to measure improvement. The small timing differences include provider variability and the largest median decrease occurred on the SDK control with no reference. These measurements establish neither a speedup nor a general quality benefit. A useful follow-up would include harder tasks where the current request leaves a meaningful project convention unspecified.
