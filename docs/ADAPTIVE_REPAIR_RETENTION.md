# Can FDO transfer a workspace convention after a delay?

This extension to the [hard benchmark](ADAPTIVE_REPAIR_HARD_BENCHMARK.md) measures two separate outcomes. Did FDO retrieve a previously verified decision? Did the solver use it correctly when repairing a different surface?

## Blinded histories

Each [family](../benchmarks/hard/conventions.cjs) has two synthetic workspaces with incompatible local policies. A training issue A spells out the policy. The solver must repair both the input binding and the operation, then pass strict compilation and private behavior checks. Only a passing A can create a reviewed decision. As in the original benchmark, the simulated reviewer combines public descriptions of the successful operation and field. No model writes a lesson and no human supplies hints during a run.

Task B moves the repair to a nested caller with different identifiers, operation order and vocabulary. The public code, issue, available bindings and observations for B are identical across the two histories. The hidden tests demand different repairs. Each history therefore represents a possible workspace behind the same prompt. A no-memory solver has to guess local policy. Its score here measures that ambiguity and should never be generalized to ordinary repair accuracy.

| Family | Workspace policies | Verification |
| --- | --- | --- |
| 0 · Dispatch journal | Preserve the earliest container position or refresh the most recent parcel | Repeated events, order, unrelated entries and returned values |
| 1 · Exchange tokens | Use URI escaping of an alternate designation or form escaping of a primary designation | Spaces and literal plus, slash and hash characters |
| 2 · Replication lanes | Route from the authoring site by cell or the mirror site by domain | Placement across two unrelated site combinations |
| 3 · Registry labels | Substitute an edition key or leave a missing channel blank | Strict lookup, a present empty entry and a missing entry |

**Both histories correct** counts a family only if the strategy passed B under both policies. A fixed guess cannot pass both. Stochastic guesses can, so report results for Context only, Adaptive recovery, Recovery with learning and After forgetting. The primary comparison is within each checkpoint. Repeated observations of one family are correlated.

## Frozen design

- The [plan](../benchmarks/hard/retention.json) sets a two-request training cap and **one request per B**. Transport failures count. Failed training stays in every denominator. All arms see the same public input. Only learning gets any retrieved decision. A one-call cap leaves no opportunity for adaptive retries.
- Train once per workspace. Reconstruct that history in an isolated SQLite database at each checkpoint. Interleave the first 0, 10 or 32 distinct display repairs. A local deterministic solver verifies them once per batch, then replays the successful edits into each history. Their calls are counted separately. B never trains a later probe.
- Advance only the database retention clock by 0, 30 or 91 simulated days after replay. Close and reopen SQLite and instantiate a fresh memory service. Retrieve through FDO's normal policy, reject any unrelated guidance, clear the store, restart again and verify zero entries and empty recall. This measures persisted retrieval and expiration, without waiting months or restarting the entire application.
- The normal 32-entry limit is preserved. A verified A plus 31 intervening decisions fills the workspace. The last distraction still runs and its refused write is counted. The offline matrix separately varies gap and time, with day 91 as an expiry control for the 90-day default.
- The live pilot freezes families 0 and 1 at immediate recall and 32 intervening tasks plus 30 simulated days. Reverse checkpoint order for the second workspace and rotate the strategy order. These families were held out from the prior benchmark and first dispatched after the protocol was frozen. Future runs on published examples are repeats. Reserve fresh families for release evidence.

## Reproduce

Use the [original benchmark setup](ADAPTIVE_REPAIR_HARD_BENCHMARK.md#run-from-the-repository-root) and locked Node dependencies. The integrity command exercises both suites. The offline run uses no provider credentials.

```sh
npm run test:repair-hard
node benchmarks/hard/retention.cjs > offline.json
ID=$(node benchmarks/hard/retention.cjs --fingerprint)
```

Live dispatch is explicit and requires the matching fingerprint. Each family costs at most 20 provider requests per route. Use the approved OpenRouter Keychain entry on macOS or the repository's test credential environment on other systems. Keep diagnostics on standard error.

```sh
for family in 0 1; do
  node benchmarks/hard/retention.cjs --codex "$family" "$ID" > "codex-$family.json"
  FDO_MEMORY_KEYCHAIN=1 node benchmarks/hard/retention.cjs --openrouter "$family" "$ID" > "openrouter-$family.json"
done
node benchmarks/hard/retention-report.cjs offline.json codex-0.json codex-1.json openrouter-0.json openrouter-1.json > results.json
```

The aggregate verifies the implementation fingerprint, coverage of histories, matched public digests, request accounting and submitted outcomes. It omits raw provider responses. Compare per-arm success, paired wins and losses, the count of families passing both policies and actual recall. Keep transport failures and unlearned workspaces visible.

## First frozen run · 22 December 2026

Both routes passed all four training tasks in one call each. FDO retrieved the expected decision in all four workspaces immediately and in all four after the delay on each route. The [primary record](assets/adaptive-repair/hard-retention.json) contains 36 calls per route, including training. There was no manual guidance.

| Route | Checkpoint | Context only | Adaptive recovery | Recovery with learning | After forgetting | Families where learning passed both policies |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | Immediate | 0/4 | 0/4 | 3/4 | 0/4 | 1/2 |
| Codex gpt-6.1-sol | 32 tasks and 30 simulated days | 0/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| openrouter/free | Immediate | 0/4 | 0/4 | 1/4 | 0/4 | 0/2 |
| openrouter/free | 32 tasks and 30 simulated days | 0/4 | 0/4 | 2/4 | 0/4 | 0/2 |

The immediate checkpoint includes three requests that spanned a user-requested pause of approximately one hour. The affected calls were Codex journal learning, OpenRouter journal adaptive recovery and OpenRouter encoding learning. They remain transport failures in the table. **Do not interpret higher delayed scores as improvement over time.**

For the [three interrupted requests](assets/adaptive-repair/retention-interruptions.json), a separate diagnostic reconstructed the original verified history, checked the public input digest and recall state, and allowed one fresh call without feedback. Codex passed. OpenRouter returned an unusable proposal for the journal and failed the output contract for encoding. These three additional requests are excluded from the primary scores and request totals.

OpenRouter had eight length-limited completions, eight body timeouts and two other transport failures across all 32 B calls. Of its eight learning calls, three passed, two ended in transport failure, one hit the length limit and two selected incompatible bindings. For the delayed journal case, it kept the correct order rule but used the shipment lot instead of the crate identifier. For the delayed encoding case, it used form escaping and the translated name where the earlier decision required URI escaping and the secondary name. A recalled lesson can still be applied incorrectly.

Offline, all eight decisions survived the 30-day checkpoints, including under capacity pressure. None survived the 91-day expiry control. The deterministic lexical solver passed 2/8 in each arm at every checkpoint. The original hard suite retained 264/576 successes and unchanged metrics. The separate [Rose Calculator control](assets/adaptive-repair/rose-retention.json) passed with one provider call per route, automatic verification, close, reopen and workspace restoration. OpenRouter used local decimal-coefficient synthesis and gained five checks.

This pilot shows that Codex could follow both incompatible policies after recall. It cannot establish a general release gain. The controls lack local policy by design, there are only two live families, and transport interruptions affect comparisons. Keep #147 and #136 open. Test unseen convention changes and stale guidance next, alongside the [SDK example proposal](SDK_EXAMPLE_BENCHMARK_PROPOSAL.md).

## Verified knowledge application · protocol 2

The new question is whether the next repair uses an appropriate operation **and** binds the correct input. The request caps, paired histories, public input and timing schedule are unchanged. Only Recovery with learning can receive an application hint.

After a successful training repair, FDO saves a digest of the public operation's return values and state transitions with the reviewed decision. On recall, it repeats the same probes against the new public operations. A unique, stable match identifies a possible operation. A tie, incomplete trace or unstable result supplies no preference. The solver still has to match the reviewed input role to the current field declarations. Neither reference edits nor private test cases enter this comparison. The saved digest stays local. The [record](assets/adaptive-repair/hard-application.json) separates technique matches from verified outcomes. A correct operation on the wrong input still fails.

### What this means in FDO

In the editor, open **Review → Validated proposal → Reviewed knowledge** to compare the technique with the current checks. The AI Gateway recognizes reviewed decimal and text normalization techniques in exported functions. It checks permission at dispatch, the lesson's validity, contract revision and exact workspace and candidate snapshots before attributing an outcome. A retry can use a short explanation of the failure after fresh authorization. Neither an algorithm match nor an earlier success can approve a patch. A different implementation can still pass.

The synthetic study has a trusted sampler for its public clients. The editor uses static recognition and the existing independent verifier. It does not run arbitrary workspace operations to collect signatures. The [Rose control](assets/adaptive-repair/rose-application.json) used fresh profiles with no reviewed lesson. Both routes verified, applied, closed, reopened and restored in one repair request each without manual guidance. OpenRouter used local decimal-coefficient synthesis, gaining four checks. This covers the repair path separately from knowledge transfer.

### Repeated live comparison · 22 December 2026

Both routes learned all four training policies and recalled all four at both checkpoints. Codex used 36 requests. OpenRouter used 38, including two training retries after timeouts. Every follow-up had exactly one request. No manual hints or post-run retries were used.

| Route | Checkpoint | Context only | Adaptive recovery | Recovery with learning | After forgetting | Families where learning passed both policies |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | Immediate | 0/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| Codex gpt-6.1-sol | 32 tasks and 30 simulated days | 0/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| openrouter/free | Immediate | 0/4 | 1/4 | 1/4 | 0/4 | 0/2 |
| openrouter/free | 32 tasks and 30 simulated days | 0/4 | 0/4 | 2/4 | 0/4 | 1/2 |

Codex matched the technique and passed all eight learning probes. OpenRouter matched the operation in all six completed learning proposals. Three passed. On both journal probes for the earliest-position policy it used the shipment lot instead of the crate identifier. On the immediate form-encoding probe it used the secondary name instead of the official name. Adaptive recovery passed that same case. The two learning calls under the other journal policy timed out. Across all 32 OpenRouter follow-ups, five timed out and seven reached the output limit.

For OpenRouter, learning had three paired wins, one loss and four ties against adaptive recovery. It had three wins, zero losses and five ties against forgetting. Both checkpoints reuse the same four histories. The earlier protocol scored 7/8 for Codex and 3/8 for OpenRouter with learning, including interruptions. The repeats cannot isolate the causal effect of application hints. In particular, OpenRouter's overall learning score was unchanged.

Offline, the lexical solver still passed 2/8 per arm at every checkpoint. All eight lessons survived day 30 and none survived day 91. The original hard suite retained 264/576 successes. The separate 400-group offline study recorded zero unsafe outcomes and missed its adoption threshold. Keep #147 and #136 open. Next, test field-role evidence from public callers on unseen policies, including stale and contradictory examples. Report uncertainty when the available declarations cannot resolve the choice.

## Field-role inference and verification · protocol 3

A field can be wired correctly in TypeScript and still represent the wrong entity. FDO treats these as separate questions.

1. **What role is intended?** Compare the requirement or reviewed role with declaration terms, including identifier splitting and common abbreviations. Intersect distinguishing terms. Report conflicting evidence if the terms or peer callers disagree. Repeated names, uncertain wording and equally plausible candidates cannot establish a unique match.
2. **What reaches the call?** In an eligible editor repair, trace a typed parameter through direct property reads, immutable local aliases and named imports to a function argument. Compare callers only for the same resolved type, operation and argument position. A changed declaration can invalidate the previous advice. Compact repair, tests, computed reads and unresolved flows get no such suggestion. A failed public run can trigger generic retry advice based on the staged files. No hidden case, comment or identifier is included in that retry advice.
3. **What drives behavior?** In the trusted synthetic benchmark, replay the submitted two-file patch with one field changed at a time. Observe output and state across two fresh baselines and repeated calls. Unstable, insensitive and coupled results remain unknown. The editor does not execute arbitrary workspace code to perform this probe. Neither a matching static hint nor confirmed influence earns verification credit. The original independent behavior tests determine success.

The [protocol 3 report](assets/adaptive-repair/hard-field-role.json) records the inference status (`role`), observed input influence (`flow`) and agreement with a unique suggestion (`alignment`). The reporter replays recorded submissions and checks these measurements. The solver never receives the audit results. An unknown alignment can coexist with a passing repair.

The live comparison repeats the two prior families using the same blinded inputs and budgets. There are no typed peers in the synthetic transfer problem and the role descriptions use disjoint vocabulary. FDO abstains from picking a field locally. The learning arm receives the approved role and instructions for comparing each description with the role. No task-specific synonym list, private field mapping or extra provider request is available. This tests semantic selection under ambiguity. It cannot establish accuracy for editor tasks where peer callers resolve that ambiguity.

The [Rose Calculator regression](assets/adaptive-repair/rose-field-role.json) passed on both routes in one request each with automatic guide preflight, independent checks, Apply, close, reopen and restoration. OpenRouter's draft used a host-synthesized decimal algorithm that gained eight checks. Neither route received manual repair feedback.

### Live results · 22 December 2026

All four training repairs succeeded on both routes. Each route retrieved all four reviewed decisions at both checkpoints. Codex used 36 requests. OpenRouter used 37 including one retry after a training timeout. The single-request cap for each follow-up includes incomplete responses.

| Route | Checkpoint | Context only | Adaptive recovery | Recovery with learning | After forgetting | Families where learning passed both policies |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | Immediate | 0/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| Codex gpt-6.1-sol | 32 tasks and 30 simulated days | 0/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| openrouter/free | Immediate | 0/4 | 0/4 | 3/4 | 1/4 | 1/2 |
| openrouter/free | 32 tasks and 30 simulated days | 0/4 | 0/4 | 2/4 | 0/4 | 0/2 |

OpenRouter learning recorded five wins and three ties against adaptive recovery, and four wins and four ties against forgetting. All five submitted learning bindings passed. Two other requests timed out and one reached the output limit. Both journal repairs that previously used the shipment lot now used the crate identifier. Both form encoding repairs used the official name. FDO confirmed the selected field drove behavior in all 13 completed learning proposals across the two providers.

Across all 32 OpenRouter follow-ups, seven responses timed out and twelve hit the output limit. These failures were uneven across strategies. The change from 3/8 to 5/8 for learning is descriptive. The same two published families and four histories recur, and routes can vary. There is no causal estimate of the change or evidence of retention decay from these counts.

The offline lexical control remained at 2/8 per arm at each checkpoint. The 91-day expiry control recalled zero lessons. All 576 results from the original hard benchmark were reproduced exactly. The 400-group offline release study had zero unsafe outcomes and did not meet the gain threshold. Keep #147 and #136 open pending a qualifying result on fresh cases. See also the [SDK pilot](SDK_EXAMPLE_BENCHMARK_PROPOSAL.md#first-live-comparison--22-december-2026).

## Completion reliability · protocols 4 and 5

The [shared completion policy](../src/utils/ai/gateway/completionPolicy.cjs) estimates how much output to leave for a usable answer. At most a quarter of the spare tokens are suggested for deliberation, falling to an eighth on recovery. The split is advisory. The provider limit and task budget stay fixed. For structured coding requests, an output limit or a reasoning-only empty response can trigger one fresh attempt from the original input when replay is allowed. FDO discards the fragment. Cancellation, a refusal or exhausted capacity stops recovery.

The two benchmark adapters ask for low effort and compact JSON. OpenRouter streams a single answer and must explicitly finish it. A length cutoff invalidates even a parseable prefix. Only nonblank answer text received before expiry can extend a running deadline, subject to the time left after reserving pending work and verification. The isolated Codex benchmark receives its answer at process completion. An interruption consumes a request. Training has room for at most two requests and each follow-up still has only one. The [SDK comparison](SDK_EXAMPLE_BENCHMARK_PROPOSAL.md) measures retry behavior separately.

Both routes passed the [Rose Calculator regression](assets/adaptive-repair/rose-completion.json) in one request with automatic SDK preflight and no manual coding guidance. FDO selected a local decimal-coefficient candidate for OpenRouter that gained one public check. Each passed all 17 public tests, independent verification and the signed grids, applied the change, closed and reopened the issue and restored the workspace. No protected file changed.

The original hard suite reproduced all 576 outcomes, including 264 passes. The 400-group offline release study had zero unsafe outcomes and missed its gain threshold. The repeated live families cannot substitute for a fresh release cohort.

### Interrupted comparison

The [protocol 4 report](assets/adaptive-repair/hard-completion-interrupted.json) is retained separately. Codex passed 8/8 learning trials, 0/8 context, 0/8 adaptive and 1/8 forgotten. All 37 OpenRouter dispatches ended without an accepted answer, including training. No decision was available to learn from. The breakdown was 22 transport failures, 12 body timeouts and three length limits. These results cannot measure learning on that route.

One separate diagnostic request with a fixed JSON response revealed a valid terminal event followed by an empty usage frame repeating the same stop. The original reader rejected this sequence. Protocol 5 accepts the empty usage frame with an identical finish reason. Extra text, errors, contradictory endings and truncated answers remain ineligible. This explains a failure mode, not every interruption. The new fingerprint requires fresh training and probes on both routes. No earlier row is pooled with the repeat.

### Corrected live repeat · protocol 5

Both routes solved four training tasks, retrieved four decisions at each checkpoint and used 36 calls each. The [matched report](assets/adaptive-repair/hard-completion.json) retains all interruptions. The one-request follow-ups have identical first and final scores.

| Route | Checkpoint | Context only | Adaptive recovery | Recovery with learning | After forgetting | Families passing both policies with learning |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | Immediate | 1/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| Codex gpt-6.1-sol | 32 tasks and 30 simulated days | 0/4 | 0/4 | 4/4 | 0/4 | 2/2 |
| openrouter/free | Immediate | 0/4 | 0/4 | 3/4 | 0/4 | 1/2 |
| openrouter/free | 32 tasks and 30 simulated days | 0/4 | 0/4 | 3/4 | 0/4 | 1/2 |

Against each of adaptive recovery and forgetting, learning won eight matched trials on Codex and six on OpenRouter, with zero losses. OpenRouter's immediate journal miss used the intended operation with the wrong field. Its delayed miss ended without a usable answer. Across all 32 OpenRouter follow-ups, eight hit output limits, three timed out during the body and one had a transport error. Five were context-only trials, two adaptive, one learning and four forgotten. Codex had no interruptions in the repeat.

The earlier protocol 3 had 19 interrupted OpenRouter follow-ups and a learning score of 5/8. This repeat had 12 and 6/8. Router choices and timing can vary. The cohorts are small, repeated and deliberately ambiguous. These differences cannot establish how much the policy helped or predict general coding performance. The offline control stayed at 2/8 per arm at every checkpoint and recalled zero decisions at day 91. Keep #147 and #136 open.
