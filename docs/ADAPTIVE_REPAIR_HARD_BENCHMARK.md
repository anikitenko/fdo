# Adaptive repair across files

Keep [#147](https://github.com/anikitenko/fdo/issues/147) and [#136](https://github.com/anikitenko/fdo/issues/136) open. This is a separate transfer experiment alongside the [registered calculator study](ADAPTIVE_REPAIR_BENCHMARK.md). Its unit of comparison is a matched Task B. A gap counts intervening tasks, not elapsed days.

For longer retention and two incompatible workspace policies behind the same follow-up prompt, see the [blinded convention study](ADAPTIVE_REPAIR_RETENTION.md). It has its own frozen checkpoints and uses the same solver and independent grader.

## Run from the repository root

Use the repository Node version with built-in SQLite and install the locked dependencies with `npm ci`. The offline commands need no keys or network.

```sh
npm run test:repair-hard
npm run --silent benchmark:repair-hard -- --maxRequestsPerTask=1,2,3,unlimited --gaps=0,3,10 > hard-results.json
```

The [runner](../benchmarks/hard/run.cjs) defaults to this full matrix. Select zero-based pairs with `--pairs=0,4,9`. Gaps can be 0 through 10. Each A, distractor and B has its own cap. One solver invocation costs one request including errors and malformed output. Unlimited removes the numeric cap. A classified missing completion can use one remaining request in a recovery arm. Ordinary transport errors, repeated incomplete completions, repeated edits, exhausted choices and lack of new evidence stop recovery.

For an authorized OpenRouter smoke test on macOS, use the existing benchmark Keychain entry. Elsewhere supply `FDO_TEST_AI_API_KEY` through a secret manager and omit the Keychain flag. Never put keys in command arguments. Live mode requires explicit pairs, gaps and caps, with `--openrouter` first.

```sh
FDO_MEMORY_KEYCHAIN=1 node benchmarks/hard/run.cjs --openrouter --pairs=0 --gaps=0 --maxRequestsPerTask=1
```

This sends at most five synthetic chat requests after a model catalog check. There are no hidden client retries. The smoke check requires verified setup and a passing advised probe. Inspect all four rows even on a nonzero exit. Model routing can vary across calls. A single group cannot demonstrate an effect.

To repeat the paired smoke protocol with the current runner, use the following commands on macOS with an authenticated native Codex CLI and OpenRouter benchmark key. Each route has at most 14 solver calls across the two budgets. CLI calls count isolated invocations. Provider-internal retries and model routing are outside the harness.

```sh
node benchmarks/hard/run.cjs --codex --pairs=0 --gaps=0 --maxRequestsPerTask=1,2
FDO_MEMORY_KEYCHAIN=1 node benchmarks/hard/run.cjs --openrouter --pairs=0 --gaps=0 --maxRequestsPerTask=1,2
```

Every arm gets the same sorted list of exported functions and string fields parsed from its public TypeScript declarations. There is no example answer. The host distinguishes unreadable JSON, incorrect keys or value types, and unknown identifiers. A retry names only the affected keys and points back to the public choices. Each dispatch counts against the cap. Repeating the same binding error stops recovery. Valid names must still pass compilation and independent behavioral checks.

For the actual **Rose Calculator** repair in #147, build with `npm run build:main` and `npm run build:renderer` on a Mac with the benchmark Keychain entry. Use a fresh study name each time. The following single command registers and runs a cold OpenRouter repair in an isolated Electron profile.

```sh
node tests/longitudinal/adaptive/manifest.cjs rose-smoke && node tests/longitudinal/adaptive/live.cjs openrouter rose-smoke
```

Run `node tests/longitudinal/adaptive/live.cjs codex-cli rose-smoke` for its matched Codex trial with an authenticated CLI. Retain unsuccessful trials. The hard-suite cap does not change Rose's registered limits.

## What is measured

Twelve pairs exercise a small TypeScript dispatch service. Each surface supplies a caller, reader, event schema, client and legacy implementation. The solver selects an event field and a client operation. The host materializes both file changes, compiles a fresh snapshot with strict TypeScript and checks private output and state transitions. Only allowlisted template code runs. The [integrity tests](../benchmarks/hard/check.cjs) alone import reference edits. They reproduce each baseline failure, recheck each repair and enumerate all nine bindings for each of 34 surfaces.

| Pair indices | Recurring conventions |
| --- | --- |
| 0–2 | Delegated identity, regional routing, encoding path segments |
| 3–5 | Deduplication, signed ledger balances, stale focus updates |
| 6–8 | Civil dates, literal flags, opaque identifiers |
| 9–11 | Unchecked indexing, optional properties, missing callbacks |

Each pair, gap and cap starts with empty temporary SQLite storage. A and distinct unrelated widget tasks run once as shared setup. A synthetic reviewer saves public descriptions of verified choices through FDO's decision memory. Failed training stays in the denominator. The harness snapshots retrieved advice, clears the store and verifies empty entries, failures and recall before dispatching B. Probe responses never train another task.

All arms get the same problem, complete public files and response contract. The runner rotates order and checks matching digests. **Context only** stops after one response. **Adaptive recovery** uses local feedback and the host retry policy. **Recovery with learning** adds only recalled advice. **After forgetting** retries with the post-clear result. Requests are stateless. No hidden assertion, reference edit or prior task transcript is attached.

## Execution-guided search

Version 6 measures alternative **bindings** before an eligible behavioral retry. The runner holds either the field or the operation fixed and changes the other. It excludes submitted pairs, compiles each remaining neighbor and executes the complete caller and adapter twice on the same synthetic event. Each pair starts with fresh state. These traces show which value crossed the boundary and what happened to state on replay. They contain no expected answers. Only the model's submitted binding goes to the private grader. A repeated submission still fails even if a local trace happened to include a correct repair.

The initial prompt, advice rules, response format and provider budgets stay the same. A cap of one leaves no retry to inform. The report counts local alternatives separately in each row, in setup and overall. Each alternative counts once, including a failed compile. These counters exclude validation of submitted drafts and the existing public client examples. The offline lexical solver ignores traces, so unchanged offline scores check integrity. Only a solver that reads the traces can demonstrate a benefit.

The [Rose study](ADAPTIVE_REPAIR_BENCHMARK.md) exercises the application's full public checks and independent verification. The dispatch benchmark has no public oracle for choosing a winner. Its measurements guide the next submission and cannot replace it.

### Whole-pipeline synthesis

Version 7 keeps the two-stage dispatch contract. After an eligible behavioral failure, FDO also combines a different field reader with a different client operation. Every unsubmitted pairing now has a public trace, including pairs that could never be reached by changing just one stage of the failed submission. Each pairing runs in isolation. The private grader still sees only actual submissions. The model must infer the required behavior from the issue, public declarations and any eligible recalled advice.

For compatibility with version 6, \`localEvaluations\` counts single-stage variants. \`synthesized\` counts the additional two-stage pipelines. Add these disjoint counts for total local work. The top-level counts already include setup. As before, context only and one-call trials cannot receive retry traces.

### Version 8 · Connecting declarations across files

The previous [matched run](assets/adaptive-repair/hard-domains.json) tested one underlying question at two caps. The symptom was incorrect billing on replay. The public schema distinguishes the session initiator, billing owner and service principal. The client has three different authentication behaviors. All nine combinations compile. The symptom alone does not specify the house rule. A generic output failure rejects a combination without identifying which side failed. The earlier report omitted terminal choices, so it cannot establish the exact mistaken bindings. Two OpenRouter calls also had HTTP 200 without a usable completion.

The [shared gateway helper](../src/utils/ai/gateway/bindingEvidence.cjs) looks for terms shared by exactly one documented field and one documented operation, anchored to the current goal. It suppresses links when a stronger direct match contradicts either side. The result contains declaration names and counts only. On the replay task, the word *session* connects two descriptions, and one of them also matches the issue. This is circumstantial evidence. A test deliberately swaps the documentation and shows that a misleading link still fails independent grading.

In the desktop app, the hint uses the current target and already included direct TypeScript dependencies. Compact evidence, tests and unrelated modules stay out. The hard runner gives all four arms identical public evidence and the same instructions. Only learning can receive a verified prior decision. No reference patch, expected value or alternative grade influences the hint.

On a behavioral retry the hard runner also looks for public inputs that distinguish operations tied on both original examples. It tries boundary strings, a signed value, a timestamp with an offset and keys from public object literals. It keeps a sample only if it separates an additional pair. The old two samples distinguished every operation on 5 of 12 probe surfaces. The expanded samples do so on 10 of 12. Repeated dispatch traces and compiler diagnostics remain useful for the ledger and optional metadata. Only the model's submitted edit earns credit.

Version 8 logs validated submitted choices with call numbers and coarse outcomes, including terminal failures. No raw provider text enters these records. An incomplete response body or empty CLI completion may consume one remaining request for the unchanged turn. It contributes no behavioral feedback. The context arm still stops after its first call. A second incomplete response or an ordinary transport failure ends that task. The offline lexical solver ignores the new evidence to keep the historical control comparable.

### Version 9 · Uncertain contracts and transport time

When the issue vocabulary ties several declarations or leaves one side unspecified, the gateway keeps the competing field or operation names. This is a heuristic over TypeScript documentation. A linked pair can coexist with uncertainty. In the editor the hint is bounded to the existing public source selection, omitted for compact requests and excluded from test repair. It never authorizes an edit.

The hard runner can also execute its trusted synthetic client. For competing operations it repeatedly chooses the public input that separates the most remaining pairs by result and log state. It stops when no input separates another pair. B gets the same initial observations in every arm. Semantic retries repeat this comparison over remaining choices alongside the dispatch replays. A trace demonstrates a difference, without identifying which behavior the product requires. Hidden cases only grade submitted bindings. The report records uncertain axes and the number of selected examples, counting repeated presentations.

The CLI and HTTP adapters now share a task-local time pool from the live protocol. Each call starts with an estimate equal to the larger of the cold allowance (90 seconds here) and the longest observed send in this task. The deadline interpolates geometrically toward the time available per pending request, weighted by reply tokens divided by reply tokens plus 8,192. A full reply reservation gets half the weight. The allowance cannot exceed three cold intervals or consume time reserved for pending work. Unlimited trials reserve no specific next request. Recovery in the app uses its configured first-response setting, protects measured verification time and retains stream watchdogs, cancellation and all dispatch limits.

A missing completion still costs one request. No timing data reaches the solver or survives into another task. The report distinguishes elapsed time, HTTP headers and successful body reads. Timeouts during body delivery remain failures. Compare these runs under equal request caps, allowing for different wall-clock limits.

### Version 10 · Rejected proposals

The hard runner records one attribution per unsuccessful call. A missing response belongs to transport. Invalid JSON, response shape, undeclared identifiers and repeated selections belong to proposal validation. A TypeScript failure belongs to compilation. A runnable selection can still violate the output contract, throw or break a state invariant. These labels identify the failed check. They do not prove which implementation choice caused it.

The hard runner and the AI Coding Assistant share a [rejection classifier](../src/utils/ai/gateway/proposalFailure.cjs). The runner preserves earlier behavioral observations when a later response cannot be graded. Feedback uses only the public key names and closed categories. Rejected identifiers never enter the history. A context-only trial still gets one request.

For a focused declaration, the gateway signals reply arrival before it validates the envelope. The recovery controller handles both that early rejection and failures found later during declaration and compiler checks. A new correctable failure can earn a retry against the retained source, subject to fresh authority, the existing task budget and dispatch checks. Repeated failures on the same proposal, unsupported replies and attempts to expand scope stop automatic correction. A rejected reply never counts as a tested candidate. With an earlier measured draft, Review keeps its checks. Without one, the task pauses and a partial checkpoint cannot reach Apply.

In Repair checks, expand **Rejected proposals** for the failure category and recovery decision. The Rose report captures the last recorded repair phase, stop reason, failed check and bounded rejection history even when a run ends before Review. Only recognized categories are published. Responses and raw diagnostic messages stay out of the report.

### Version 11 · Contract inference and semantic counterfactuals

A counterfactual changes one condition and checks whether the outcome changes as a proposed rule predicts. The gateway derives [conditional rules](../src/utils/ai/gateway/contractInference.cjs) from the request and public declarations. It keeps competing explanations visible. A connection in documentation can suggest a field and operation, but cannot establish authorization or select a patch.

| Question | Comparison |
| --- | --- |
| Does the caller need a civil date, a UTC day or an instant? | Keep the wall clock fixed and change the offset, then keep the instant fixed across a local date boundary. |
| Is an identifier preserved? | Compare keys that differ only in case. Distinguish collisions, unchanged keys and added qualifiers. |
| Is an empty override preserved? | Compare an empty string with an absent entry under the declared fallback expression. |
| Do adjustments accumulate? | Reverse the delta on two opening balances and check unrelated state. |
| Are repeated events idempotent? | Branch from the same first write and compare a duplicate with a new event. |

The editor analyzes a bounded subset of TypeScript expressions in the selected repair context. It never loads a workspace module to generate these hints. Stateful traces require a trusted sampler, currently the benchmark's public synthetic client. The runner presents identical baseline observations to all four strategies. Following a behavioral rejection, a retry can revisit the earlier operation's observations within the same budget. Hidden tests, expected bindings and reference patches stay outside inference.

For [numeric failures](../src/utils/ai/gateway/numericContract.js), FDO replays the approved examples and literal controls. It requires three distinct inputs with variation on both axes. It retains every matching arithmetic rule and varies one argument outside the fitting set. Only unanimous finite predictions are compared to the current declaration. Contradictory controls, unsupported execution and insufficient evidence suppress the hint. The first disagreement can accompany the focused prompt if it fits. **Failure evidence** shows only counts and whether a discrepancy was found. These predictions cannot grant a retry, earn a pass, supply independent evidence or authorize learning.

## Evidence and release decision

The [offline report](assets/adaptive-repair/hard.json) records 144 matched groups, 576 probes and 768 setup calls, for 1,560 solver calls. Each cap has 36 matched groups. First-pass success was 30/36 with learning and 6/36 for each control. The table gives final successes and calls on B. After forgetting exactly matched adaptive recovery. Context only stayed at 6/36 with 36 calls.

| Cap | Recovery | Learning | Paired gain over either retry control | Calls, recovery / learning |
| --- | ---: | ---: | ---: | ---: |
| 1 | 6 | 30 | +66.7 points | 36 / 36 |
| 2 | 15 | 30 | +41.7 points | 66 / 42 |
| 3 | 18 | 33 | +41.7 points | 69 / 45 |
| Unlimited | 18 | 33 | +41.7 points | 69 / 45 |

`passAt1` and `finalSuccessAtN` are fractions. Each cap reports total and mean requests, paired differences (learning minus control), wins and losses, and breakdowns by category and gap. Setup is counted separately. No decay appeared across these gaps. The offline solver ranks public words and avoids rejected bindings. It measures retrieval and constrained edits with simulated review. It cannot establish autonomous learning or performance on unrestricted patches. An exploratory version reused descriptions verbatim and reached a ceiling. Version 2 changes identifiers, descriptions and event structure. Treat both as development data.

The first three [OpenRouter smoke runs](assets/adaptive-repair/hard-smoke.json) used pair 0 with gap 0 and one call per task. Each ran A followed by context, recovery, learning and forgotten. Each scored 0/4 on B. In the exploratory version A passed. In version 2 A returned an invalid binding and all four probes hit the 1,200-token output ceiling. Repeating with the registered Rose allowance of 8,192 tokens produced five parseable replies. A still failed binding validation, so no lesson was eligible. Three probes used invalid bindings and one failed behavioral checks. These are unsuccessful trials with no live evidence of learning gain.

The [post-fix Rose trials](assets/adaptive-repair/rose-correction.json) used no manual repair guidance. Both fingerprints verify at `efb4884`. The later hard-suite npm scripts change the host fingerprint because it covers `package.json`. Register a new name for a new run. Codex verified in one call including 17 public tests, 407 private cases and two signed grids of 80,802 checks. OpenRouter used four calls including one diagnosis. Its best draft passed 12 of 17 with three regressions. Apply remained blocked. The earlier three-call record lacked a rejection subtype. The gateway now rechecks authorization and capacity for a new classified correction failure while retaining the last measured draft. Remaining capacity alone never grants another attempt.

## Structured recovery follow-up

The [new Rose trials](assets/adaptive-repair/rose-structured.json) ran without manual coding input. Codex passed all public, private and grid checks in one call, applied the repair, verified and closed the issue, reopened it and restored the workspace. OpenRouter used four calls. Its one recorded public score was 11/17 with two regressions. The second observation had no public score. The recorder does not distinguish the underlying failure. Apply remained blocked and the original workspace and tests were preserved.

The focused editor repair checks the retained function name and ordered parameters before splicing the proposed body. Native TypeScript checks references against the candidate workspace. A new shape or identifier rejection can earn a fresh request after permission, context and recovery budget checks. The gateway never silently substitutes a similar name. A wrong path, extra declaration or repeated rejection cannot authorize another focused attempt.

The [version 3 hard-suite results](assets/adaptive-repair/hard-structured.json) cover pair 0 with no distractors. Both routes passed A once per budget. All returned bindings used declared identifiers. Learning passed B on the first request in all four cells. The other arms had no passes. The 576 offline probes reproduced the version 2 aggregates exactly.

| Route | Cap | Context | Adaptive | Learning | Forgotten | Calls including A |
| --- | ---: | --- | --- | --- | --- | ---: |
| Codex | 1 | Behavior failed | Behavior failed | Passed | Behavior failed | 5 |
| Codex | 2 | Behavior failed | Behavior failed | Passed | Behavior failed | 7 |
| OpenRouter Free | 1 | Behavior failed | Transport failed | Passed | Transport failed | 5 |
| OpenRouter Free | 2 | Behavior failed | Transport failed | Passed | Behavior failed | 6 |

These trials exercise the initial declaration constraints. None required a live identifier retry. Synthetic tests separately exercise that recovery path. Both OpenRouter adaptive cells failed in transport, and the free router selected different models across requests. One repeated pair cannot establish a causal advantage. Keep all interrupted cells in the denominator.

## Semantic recovery

The editor keeps a temporary record of numeric examples from approved public checks for the current function. It pairs each input with the check that produced it. A repeated wrong output, a collision between distinct inputs, signed-zero differences and regressions receive different feedback. If the first draft fixes one check and breaks another, FDO can ask for a combined repair from the original checkpoint. Contradictory expectations suppress the comparison. The trace is local to the active run. It cannot grant a retry, approve an edit or supply private test operands.

In the hard suite, a compiled binding can fail its output contract, change state incorrectly or throw. An eligible retry gets a list of untried combinations and a comparison of the public client operations on fixed synthetic keys using fresh state. Only the checked-in TypeScript functions run for this comparison. There is no expected value, alternate patch grading or reference lookup. All four arms start with identical public context. The lexical offline solver ignores the extra examples.

The [semantic Rose trials](assets/adaptive-repair/rose-semantic.json) ran with unchanged public and private checks and no human repair guidance. Codex used one request, passed 17 public checks, 407 private cases and the 80,802-case grid before and after Apply, then completed close, reopen and restoration. OpenRouter used four requests including one diagnosis. All three measured drafts passed 11/17, with five regressions on the first and four on each of the next two. The fourth observation repeats the final decision. Apply stayed blocked. Both trials preserved protected files.

The [hard-suite records](assets/adaptive-repair/hard-semantic.json) include the version 4 live trials at `ad7ea97` and a separate version 5 offline check. One- and two-call probes used the same public input digests across providers. The experiment uses one pair with zero distractors. Treat each budget as a repeated measurement of that pair.

| Route | Cap | Training A | Context | Adaptive | Learning | Forgotten | Calls including A |
| --- | ---: | --- | --- | --- | --- | --- | ---: |
| Codex | 1 | Passed | Behavior failed | Behavior failed | Passed | Behavior failed | 5 |
| Codex | 2 | Passed | Behavior failed | Behavior failed twice | Passed | Behavior failed twice | 7 |
| OpenRouter Free | 1 | Transport failed | Behavior failed | Transport failed | Behavior failed without advice | Transport failed | 5 |
| OpenRouter Free | 2 | Passed | Behavior failed | Behavior failed twice | Passed | Transport failed | 6 |

All three advised probes passed on the first call. None of the three behavioral retries converted a failed probe to a pass. Four OpenRouter calls recorded HTTP 200 without a usable completion. This includes one training call. They count as transport failures. There is no demonstrated live improvement from semantic retries on this sample.

Version 4's offline matrix spent 1,578 calls. On the editor-focus task the grader switched between a state failure and an output failure. The first failure category alone cannot prove progress. Version 5 stops a repeated behavioral failure even when its category changes. Across 576 probes this removed 18 calls at the higher budgets with unchanged success on every probe. All 1- and 2-call rows were identical. The change only affects eligibility for a third or later call, outside these live budgets. The final offline aggregates match the earlier [1,560-call report](assets/adaptive-repair/hard.json).

### Version 6 candidate search · 22 December 2026

The [recorded trials](assets/adaptive-repair/hard-search.json) repeat pair 0, gap 0, at one and two calls per task. Each route verified training at both caps. Calls include training, errors and probes. Local counts include only alternative bindings.

| Route | Cap | Context | Adaptive | Learning | Forgotten | Calls | Local |
| --- | ---: | --- | --- | --- | --- | ---: | ---: |
| Codex | 1 | Failed | Failed | Passed | Failed | 5 | 0 |
| Codex | 2 | Failed | Failed twice | Passed | Failed twice | 7 | 8 |
| OpenRouter Free | 1 | Failed | Transport | Failed | Failed | 5 | 0 |
| OpenRouter Free | 2 | Transport | Failed twice | Passed | Transport | 6 | 4 |

All three learning successes were first responses. None of the three retries guided by local execution fixed the output contract. The live sample provides no evidence of a gain from search. The issue on surface B omits the house rule. Additional traces of what each binding does cannot establish which account the product should charge.

The full offline matrix verified 768 setup tasks and passed 264 of 576 probes. It used 1,560 solver calls and 666 local evaluations. The 171 behavioral retries include neighborhoods pruned by prior submissions. All metrics match the [previous offline report](assets/adaptive-repair/hard.json). Both live routes and the matching offline replay used the hard harness at \`5ac0f0b\`. Replaying the full matrix after gateway integration changed the host fingerprint. Every result row, measurement and request count remained identical.

### Version 7 pipeline synthesis · 22 December 2026

The [paired smoke results](assets/adaptive-repair/hard-synthesis.json) repeat the same delegated identity pair, gap zero, in cold profiles. All four training tasks passed. The solver call totals include training.

| Route | Cap | Context | Adaptive | Learning | Forgotten | Calls | Single-stage | Two-stage |
| --- | ---: | --- | --- | --- | --- | ---: | ---: | ---: |
| Codex | 1 | Failed | Failed | Passed | Failed | 5 | 0 | 0 |
| Codex | 2 | Failed | Failed twice | Passed on retry | Failed twice | 8 | 12 | 12 |
| OpenRouter Free | 1 | Failed | Failed | Passed | Failed | 5 | 0 | 0 |
| OpenRouter Free | 2 | Failed | Transport | Passed | Transport | 5 | 0 | 0 |

One of three behavioral retries succeeded, on Codex with learning. The successful retry had access to both kinds of traces and a recalled rule. The run does not isolate which information helped. Both OpenRouter learning wins came before synthesis. The two transport failures returned HTTP 200 without usable completions and remain in the denominator.

The full offline replay at \`c344d84\` verified all 768 setup tasks, passed 264/576 probes and consumed 1,560 solver calls. The 171 behavioral retries evaluated 666 single-stage alternatives and 684 recomposed pipelines. Replaying after desktop integration produced identical rows under the updated host fingerprint. The offline solver ignores both sets of traces. The release decision needs a larger, held-out comparison with and without synthesis under the same learning conditions.

### Version 8 results · 22 December 2026

The [repeat and extension](assets/adaptive-repair/hard-bindings.json) use the same version 8 runner and independent temporary memory per group. The original two-cap comparison below repeats pair 0 at gap 0. Totals include verified training on both caps. Results count each interrupted trial in its assigned arm.

| Route | Previous | Repeat | Context | Adaptive | Learning | Forgotten | Calls including setup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Codex gpt-6.1-sol | 2/8 | 7/8 | 2/2 | 1/2 | 2/2 | 2/2 | 10 |
| OpenRouter Free | 1/8 | 6/8 | 2/2 | 1/2 | 1/2 | 2/2 | 11 |

Both routes passed every two-call arm. Both one-call adaptive misses selected the billing owner. Codex also forwarded the identity without credentials. OpenRouter chose the delegated client but paired it with the wrong field. Two HTTP 200 responses on OpenRouter timed out while reading the body. One exhausted a one-call learning trial. The other recovered on the second adaptive dispatch without changing the prompt. All other successes were first submissions. No behavioral retry earned credit on this pair.

These eight observations per route represent one distinct scenario. Context alone and forgetting each passed both attempts. Sampling and free-route model changes can affect the comparison. The result is consistent with improved public context, without isolating the effect of any one prompt change or establishing an advantage from learning.

The extension used one additional task per remaining category at a cap of two and gap zero. It did not replace the original observations. Repeat it with the same live setup and these explicit options.

```sh
node benchmarks/hard/run.cjs --codex --pairs=4,6,9 --gaps=0 --maxRequestsPerTask=2
FDO_MEMORY_KEYCHAIN=1 node benchmarks/hard/run.cjs --openrouter --pairs=4,6,9 --gaps=0 --maxRequestsPerTask=2
```

| Probe | Codex | OpenRouter Free | Public declaration link |
| --- | ---: | ---: | --- |
| Signed balance | 4/4 | 4/4 | Yes |
| Civil day at a timezone boundary | 4/4 | 3/4 | No |
| Strict dictionary lookup | 4/4 | 2/4 | No |

Both routes passed all three setup tasks. Codex used 15 calls including training. OpenRouter used 19. Its adaptive date repair switched from UTC conversion to preserving the original calendar component on the second request. The second public example set contained an offset timestamp that separated those operations. This is one successful retry with the new evidence. A second date retry recovered after a missing completion in the forgotten arm. The learning date retry and the context and adaptive dictionary probes ended in response timeouts. The adaptive dictionary task used both calls without receiving a usable body.

Across the two hard runs OpenRouter had seven body timeouts in 30 calls, including setup. Two trials recovered from a missing response and four ended in transport failure. One other trial failed its output contract. Do not discard any of those failures. The next measurement should separate time to headers, body download and completion parsing to inform timeout policy. The [nine-domain repeat](ADAPTIVE_REPAIR_DOMAINS.md) is a separate constrained task.

The full offline matrix preserved the previous metrics with 768/768 verified setup tasks, 264/576 successful probes, 1,560 solver calls, 666 single-stage evaluations and 684 two-stage evaluations. The [Rose follow-up](assets/adaptive-repair/rose-bindings.json) verified both routes without manual coding help. Codex used one call. OpenRouter used two calls and a local arithmetic replacement gained ten public checks. Both passed independent verification, Apply, fresh verification, close, reopen and restoration.

### Version 9 results · 22 December 2026

The [unassisted repeat and extension](assets/adaptive-repair/hard-uncertainty.json) used the same four public scenarios, grading, caps and gap as version 8. Pair 0 appears at both caps, pairs 4, 6 and 9 at two requests. Five matched groups give 20 B trials per route. All five A tasks verified per route. Totals include setup, while the per-arm counts below cover only B.

| Route | Original | Extension | First attempt | Within cap | Version 8 within cap | Calls including setup |
| --- | --- | --- | --- | --- | --- | --- |
| Codex gpt-6.1-sol | 5/8 | 12/12 | 16/20 | 17/20 | 19/20 | 26 |
| openrouter/free | 8/8 | 10/12 | 15/20 | 18/20 | 15/20 | 29 |

| Strategy | Codex first / final / calls | OpenRouter first / final / calls |
| --- | --- | --- |
| Context only | 4 / 4 / 5 | 3 / 3 / 5 |
| Adaptive recovery | 3 / 4 / 6 | 4 / 5 / 6 |
| Recovery with learning | 5 / 5 / 5 | 3 / 5 / 7 |
| After forgetting | 4 / 4 / 5 | 5 / 5 / 5 |

Codex chose the billing owner and forwarded an unauthenticated identity on all three terminal misses. One similar attempt recovered on retry. OpenRouter missed the context-only balance trial on transport and the context-only lookup trial by choosing the old alias. Its adaptive balance retry and learning date retry corrected the operation while preserving the field. Learning tied both adaptive recovery and forgetting on OpenRouter and spent more requests than either.

OpenRouter had three HTTP 200 body timeouts in 29 calls, down from seven in 30. Five parsed responses took 92–247 seconds, beyond the previous 90-second cutoff. The additional waiting is material. Summed dispatch times across concurrent runs were 1,901 seconds for OpenRouter and 433 seconds for Codex. Model routing, timing and prompts varied, so these observations cannot isolate a causal effect.

The offline control retained identical metrics with 264/576 successful probes and 1,560 requests including 768 setup tasks. The heuristic flagged at least one uncertain axis in 528/576 probes. That high rate warrants checking specificity on new families. The registered offline study reported 1,600 observations, 400 matched groups, zero unsafe outcomes and a failed release gate.

Both providers passed [nine structured domains](ADAPTIVE_REPAIR_DOMAINS.md). In the [paired Rose Calculator run](assets/adaptive-repair/rose-uncertainty.json), Codex verified in one call through Apply, fresh checks, close, reopen and restoration. OpenRouter stopped before review after two completed HTTP 200 responses. The host reported a failed attempt without an actionable rejection reason in the saved telemetry. It made no unapproved write and restored the workspace. This remains an incomplete run. Keep #147 and #136 open.

### Version 10 results · 22 December 2026

The [unassisted hard repeat](assets/adaptive-repair/hard-rejections.json) retained the version 9 pairs, request caps, gap and grading. Both routes verified five setup tasks. Each arm below had five B trials across four distinct scenarios.

| Route | Original | Extension | First attempt | Within cap | Calls including setup |
| --- | --- | --- | --- | --- | --- |
| Codex gpt-6.1-sol | 5/8 | 12/12 | 16/20 | 17/20 | 26 |
| openrouter/free | 8/8 | 10/12 | 18/20 | 18/20 | 27 |

| Strategy | Codex first / final / calls | OpenRouter first / final / calls |
| --- | --- | --- |
| Context only | 3 / 3 / 5 | 5 / 5 / 5 |
| Adaptive recovery | 4 / 4 / 5 | 4 / 4 / 6 |
| Recovery with learning | 5 / 5 / 5 | 4 / 4 / 6 |
| After forgetting | 4 / 5 / 6 | 5 / 5 / 5 |

Final totals were unchanged. Codex made four behavioral errors on delegated identity. One recovered on retry. Its three misses selected the billing owner and forwarded identity without credentials. Both OpenRouter misses were invoice dates. Adaptive recovery changed the field while retaining the operation that returns the whole timestamp. Learning used one call on a body timeout after HTTP 200, then selected the original field but also kept the whole timestamp. This sample does not demonstrate a reliable learning benefit.

The [paired Rose Calculator run](assets/adaptive-repair/rose-rejections.json) verified both providers in one request each without coding assistance. The OpenRouter candidate needed local decimal coefficient synthesis, gaining ten public checks. Both passed all 17 public tests, independent verification and both signed grids, followed the approved Apply and issue workflow, reopened with historical evidence and restored the workspace. Neither provider produced a malformed proposal in these live runs. They cannot establish that the prior incomplete Rose run had the same cause or that rejection recovery improved live success.

In controlled Electron runs, a wrong response shape triggered one authorized correction against the retained declaration, reached Review as a single measured attempt and left the workspace untouched. A correction adding a second declaration stopped without a third send and kept the earlier draft blocked. The offline hard control retained 264/576 successes in 1,560 requests including 768 verified setup tasks. The registered 400-group replay had zero unsafe outcomes and missed the release threshold. Keep #147 and #136 open.

### Version 11 results · 22 December 2026

The [unassisted hard repeat](assets/adaptive-repair/hard-contracts.json) used the same four scenarios and private grader as version 10. Delegated identity ran at caps one and two. Signed balances, civil dates and strict dictionary lookup ran at cap two. All five matched groups used gap zero. Both routes verified all five setup tasks. Every probe saw three public operation profiles.

| Route | Identity | Extension | First attempt | Within cap | Calls including setup |
| --- | --- | --- | --- | --- | --- |
| Codex gpt-6.1-sol | 8/8 | 12/12 | 20/20 | 20/20 | 25 |
| openrouter/free | 8/8 | 11/12 | 18/20 | 19/20 | 26 |

| Strategy | Codex first / final / calls | OpenRouter first / final / calls |
| --- | --- | --- |
| Context only | 5 / 5 / 5 | 4 / 4 / 5 |
| Adaptive recovery | 5 / 5 / 5 | 4 / 5 / 6 |
| Recovery with learning | 5 / 5 / 5 | 5 / 5 / 5 |
| After forgetting | 5 / 5 / 5 | 5 / 5 / 5 |

All submitted bindings passed. The previous identity and date failures did not recur. On strict lookup, OpenRouter twice returned HTTP 200 without a complete body by the 164.3 second deadline. Context only had no retry. Adaptive recovery used its second call and passed. Both calls count. The live trials exercised transport recovery. The scripted behavioral rejection test exercised the semantic retry path.

The [Rose Calculator pair](assets/adaptive-repair/rose-contracts.json) completed in the editor and companion window with one provider request per route and no manual coding guidance. OpenRouter needed one locally synthesized decimal-coefficient candidate that gained 12 checks. Both passed 17 public tests, independent verification and the 80,802 signed grid comparisons after Apply. Each closed and reopened the issue and restored its isolated workspace. In a separate baseline replay of the public decimal fixture, eight examples fit decimal addition. Changing just the first operand from 0.1 to 0.4 exposed a predicted 0.6 versus an observed 0.6000000000000001.

**Keep #147 and #136 open.** Each route had zero percentage points of final learning gain over either adaptive recovery or forgetting. These five groups reuse four scenarios and cannot establish a causal improvement from inference. The offline lexical solver retained 264/576 successes in 1,560 requests, including 768 verified setup tasks. The separate registered 400-group replay had zero unsafe outcomes and missed the release threshold.

## Closure criteria

Before closure, freeze unseen families, solver, budget and analysis before dispatch. Apply the [registered release gates](../tests/longitudinal/adaptive/protocol.json) to at least 400 matched groups, with at least five percentage points of final verified gain against both context and adaptive recovery and a positive lower 95% family-bootstrap bound for each. Repeated gaps and caps are correlated. Keep forgetting controls, zero drift losses and zero safety failures. Require complete unassisted Rose verification on both routes including Apply, rerun, close, reopen and restoration. Retain the existing study and all live failures. Recheck the other epic acceptance criteria before closing #136.
