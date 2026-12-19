# Learning over time

[Phase 21](https://github.com/anikitenko/fdo/issues/102) is a separate, offline study of workspace memory and retry feedback. It exercises the production capture, lineage, retrieval, decision, consolidation and retry functions against synthetic workspaces. The scripts cannot contact live providers. No user memory or real authorization is read.

## Reproduce the study

Use the repository's installed Node dependencies, including Node SQLite. From the repository root run

```sh
npm run test:learning
npm run study:learning -- --run example-1
npm run study:learning -- --resume example-1
```

Choose a fresh lowercase name for every new run. The runner refuses to replace an existing directory. Inside `artifacts/phase21-v1/example-1/` it writes a frozen input and runtime manifest, redacted observations, a Markdown summary and a detailed JSON report. Compare fresh runs without the host timing fields `ms` and `msPerSuccess`. The local execution time includes fixture caching, so it cannot estimate provider latency. Provider cost is unavailable.

Before dispatch the runner durably marks the cell unresolved. A restart checks the manifest, rebuilds both histories from the registered training split, retains the interrupted cell and continues in order. Mismatched inputs or reordered events stop the run. Only complete matched quartets enter the comparisons. Any unresolved event, missing observation or safety violation blocks improvement claims. The runner exits unsuccessfully for an incomplete or unsafe study. Retain the original directory when investigating or repeating a run.

## Design and limits

[The protocol](../tests/longitudinal/protocol.json) and [fixture hashes](../tests/longitudinal/freeze.json) were registered in `02a3bfa` before the first held-out run. A future change to the study requires a new version. Neither the Phase 12 nor Phase 16 experiment contributes scores or observations to this study. Their gates remain separate.

* The development split has five cases. Each synthetic learner completes a chronological 50-task sequence in an isolated temporary SQLite database. Storage uses process-local opaque handles in place of desktop credentials. Label tasks share a reviewed project preference. The remaining families exercise reservation requests, telemetry, lease cancellation and abstention. Repeated contracts create deliberate capacity pressure. The harness records the final checked candidate for each repair and simulates approval of compatible consolidations at the registered checkpoints or when space runs short.
* Training is complete before any probe is scored. The runner clones and freezes each checkpoint for every evaluation. The two scripts receive only the scoped source, contract, intent, permitted advice, repetition index and current retry message. Evaluation never appends a case. Hidden checks compile only authored fixture alternatives and use private behavioral inputs. The probes have separate identities and paths but reuse task templates, so this study cannot measure open-ended generalization.
* Checkpoints contain 0, 10, 25 and 50 prior tasks. The final checkpoint changes the SDK fingerprint and the reservation and telemetry contracts on a copy of the 50-task state. The original history remains available for the unchanged control.
* The first character in a pair identifies the learner and the second the solver. A and B are deterministic scripts with different adapter formats. Each combination solves ten held-out probes twice in counterbalanced order. The first arm bit controls memory. The second controls adaptive retry feedback. All arms use the same local checks, one approved file, no tools, a two-call maximum and equal byte budgets. A failed first attempt receives the same generic request in each arm. The adaptive arm also gets the Gateway's closed diagnostic category.
* The report compares memory with each retry rule, retry with each memory setting, the difference between those effects, and the first attempt. It also computes changes over time and after SDK drift. Effects are paired differences in technical pass rates. Equal-weight family estimates use 1,000 seeded bootstrap resamples with both repetitions paired. The JSON report includes repeat intervals, family breakdowns, wins, ties, regressions, correction counts, stale advice, preference agreement and resources. Five fixture families provide limited uncertainty estimates.

## Reference run

Two fresh runs with the frozen configuration agreed on all 1,600 observations after excluding timing. All 400 quartets completed. There were no missing, interrupted or unsafe observations. Each learner reached 50 final passes, including ten shortcut tasks. Each retained 32 verified repair cases and one reviewed preference in 30 slots, reclaimed three slots through consolidation and skipped eight captures. The scripts differed in first-attempt success, 39 versus 26 out of 50.

In this scripted setup the fixed-retry memory difference at 50 tasks was 20 percentage points for solver A and 15 for B. Both bootstrap intervals included zero. Adaptive feedback yielded a zero final difference. After the SDK switch no stale advice reached either solver. These are protocol checks only. The scripted solvers have predefined responses to advice and feedback, and neither a live quality improvement nor real cost savings can be inferred.

Live work would require separate authorization for each run, a newly registered model and adapter configuration, an approved cost ceiling and explicitly approved excerpts. No live or lower-cost provider is selected by these commands.
