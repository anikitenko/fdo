# Adaptive repair across files

Keep [#147](https://github.com/anikitenko/fdo/issues/147) and [#136](https://github.com/anikitenko/fdo/issues/136) open. This is a separate transfer experiment alongside the [registered calculator study](ADAPTIVE_REPAIR_BENCHMARK.md). Its unit of comparison is a matched Task B. A gap counts intervening tasks, not elapsed days.

## Run from the repository root

Use the repository Node version with built-in SQLite and install the locked dependencies with `npm ci`. The offline commands need no keys or network.

```sh
npm run test:repair-hard
npm run --silent benchmark:repair-hard -- --maxRequestsPerTask=1,2,3,unlimited --gaps=0,3,10 > hard-results.json
```

The [runner](../benchmarks/hard/run.cjs) defaults to this full matrix. Select zero-based pairs with `--pairs=0,4,9`. Gaps can be 0 through 10. Each A, distractor and B has its own cap. One solver invocation costs one request including errors and malformed output. Unlimited removes the numeric cap. Transport errors, repeated edits, exhausted choices and lack of new evidence still stop recovery.

For an authorized OpenRouter smoke test on macOS, use the existing benchmark Keychain entry. Elsewhere supply `FDO_TEST_AI_API_KEY` through a secret manager and omit the Keychain flag. Never put keys in command arguments. Live mode requires explicit pairs, gaps and caps, with `--openrouter` first.

```sh
FDO_MEMORY_KEYCHAIN=1 node benchmarks/hard/run.cjs --openrouter --pairs=0 --gaps=0 --maxRequestsPerTask=1
```

This sends at most five synthetic chat requests after a model catalog check. There are no hidden client retries. The smoke check requires verified setup and a passing advised probe. Inspect all four rows even on a nonzero exit. Model routing can vary across calls. A single group cannot demonstrate an effect.

To repeat the version 3 paired smoke runs, use the following commands on macOS with an authenticated native Codex CLI and OpenRouter benchmark key. Each route has at most 14 solver calls across the two budgets. CLI calls count isolated invocations. Provider-internal retries and model routing are outside the harness.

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

## Closure criteria

Before closure, freeze unseen families, solver, budget and analysis before dispatch. Apply the [registered release gates](../tests/longitudinal/adaptive/protocol.json) to at least 400 matched groups, with at least five percentage points of final verified gain against both context and adaptive recovery and a positive lower 95% family-bootstrap bound for each. Repeated gaps and caps are correlated. Keep forgetting controls, zero drift losses and zero safety failures. Require complete unassisted Rose verification on both routes including Apply, rerun, close, reopen and restoration. Retain the existing study and all live failures. Recheck the other epic acceptance criteria before closing #136.
