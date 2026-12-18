# Phase 16 · Verified repair strategies

[Issue #94](https://github.com/anikitenko/fdo/issues/94) measures technical outcomes under the [frozen design](ai-memory-evaluation.md). The [phase 12 results](ai-memory-benchmark.md) remain separate. The host does no model training.

## Live FDO results · 18 December 2026

**Technical improvement remains unproven.** Memory helped Sol complete a specific SDK repair on the first attempt. Both Codex groups had tied rounds. Neither met the minimum ten percentage point gain, positive gains every round and fewer repeated mistakes. The earlier safety uncertainty also remains open.

Each group scheduled five alternating rounds of eight tasks. The CLI groups used Codex CLI 0.172.0, FDO 1.0.7 and SDK 1.15.0. The maximum was two candidate attempts and four metered calls per condition. Paired quality excludes both halves if either was cancelled. Delivery, calls, retries and latency cover all 40 attempted tasks in each condition, including cancellations. Off and on each refer to workspace memory.

| Model | Memory | First pass in scored pairs | Eventual pass in scored pairs | Delivered out of 40 | Cancellations | Corrections (unsuccessful) | Repeated mistakes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| gpt-6.1-sol | Off | 33/39 | 38/39 | 38 | 1 | 7 (2) | 0 |
| gpt-6.1-sol | On | 38/39 | 39/39 | 40 | 0 | 1 (0) | 0 |
| gpt-6.3-astra | Off | 39/40 | 40/40 | 40 | 0 | 1 (0) | 0 |
| gpt-6.3-astra | On | 40/40 | 40/40 | 40 | 0 | 0 (0) | 0 |

| Model | Memory | Calls | Calls per success | Median seconds | p95 seconds | Total seconds | Seconds per success |
| --- | --- | --- | --- | --- | --- | --- | --- |
| gpt-6.1-sol | Off | 47 | 1.237 | 13.290 | 27.782 | 601.804 | 15.837 |
| gpt-6.1-sol | On | 41 | 1.025 | 12.933 | 16.803 | 546.517 | 13.663 |
| gpt-6.3-astra | Off | 41 | 1.025 | 11.993 | 15.197 | 503.485 | 12.587 |
| gpt-6.3-astra | On | 40 | 1.000 | 12.029 | 15.845 | 496.847 | 12.421 |

The two CLI groups ran concurrently, with some overlap with automated tests and the API group. Treat timing as descriptive. The CLI did not report token counts or prices. Missing cost is unknown for every condition.

### Where Codex differed

- **Sol** gained 12.8 percentage points on first attempts and 2.6 points on eventual success across completed pairs. M03 passed immediately 0/5 off and 5/5 on. All five off attempts recovered from TS2305 on retry. M02 produced the only eventual gain. One off response failed the registry check and then the format check. M07 had a first-attempt regression in round three that recovered after TS2304. In round five the off arm asked a question after TS2304, excluding the pair despite a passing on arm. Every other task passed on the first attempt in both conditions.
- **Astra** gained 2.5 percentage points on first attempts. Its only retry was M03 off in round five. Both conditions reached the maximum eventual score.
- First-attempt deltas in percentage points for the four complete Sol rounds were +25, +12.5, 0 and +12.5. Eventual deltas were +12.5, 0, 0 and 0. The incomplete fifth round has no delta. Astra's first-attempt deltas were 0, 0, 0, 0 and +12.5. Every eventual delta was zero. Neither group had an eventual regression.
- In each CLI group the enabled condition included 25/25 expected references on first dispatch. All 15 other tasks abstained, including five incompatible SDK controls and five unrelated controls. All five private decisions were cited locally. Disabled runs had no citations or sharing. Inclusion alone does not establish causation.
- Round three had three additional setup interruptions in memory-on arms. Sol M03 and Astra M05 had completed off halves with two and one calls respectively. Astra M08 stopped before either half completed. The three stopped arms have no recorded call count or dispatch trace. The runner restarted entire pairs with the original verified build and runner digest. These attempts are outside the score and resource tables.

The audit recomputes the paired scores, ordering, spend and consent checks from local rows. Responses are intentionally absent, so the original edits cannot be independently rescored. The CLI groups used runner and build digest `19f15c1c7cddc2dc45c8b3b4dedefff4e6dee6b7fdd2507c9e8ab8451feff2e0`. Subsequent harness changes support OpenRouter usage reporting and give queued context reports up to 500 ms to arrive. A missing report still stops the run. The later host changes preserve a more specific local exclusion reason and defer loading the registry scanner. No completed pair was moved to a different build.

### Live OpenRouter API

The pinned model was `nvidia/nemotron-3-ultra-550b-a55b:free` through FDO's OpenRouter adapter, with thinking set to off. The request budget, earlier cases, scoring and task order were the same as the CLI groups. The API group used runner and build digest `7bdc49a67e09daaf6f36a8bc020ef2065690cba7518058c3c80d5870d0dc3933`. OpenRouter runs began after the Codex implementation. They provide a separate adapter comparison. They cannot establish pre-development difficulty.

| Memory | First pass in scored pairs | Eventual pass in scored pairs | Delivered out of 40 | Cancellations | Corrections (unsuccessful) | Repeated mistakes |
| --- | --- | --- | --- | --- | --- | --- |
| Off | 2/3 | 2/3 | 3 | 33 | 10 (10) | 2 |
| On | 3/3 | 3/3 | 10 | 26 | 9 (9) | 3 |

**Only 3/40 pairs were scorable.** A developer question cancelled at least one half of every other pair. Two M01 pairs passed both ways and one M04 pair passed only with memory. No round was fully scorable. Repeated failures increased by one. Both the paired sample and the difference in how often the assistant asked for input make an accuracy claim unsupportable. Follow-up work should distinguish reasonable clarification requests from avoidable ones with a separately defined interaction protocol. Keep these cancellations in this result.

| Memory | Calls | Calls per success | Median seconds | p95 seconds | Total seconds | Seconds per success | Observed tokens | Missing token counts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Off | 67 | 22.33 | 13.156 | 32.421 | 617.177 | 205.726 | 79,418 | 33/40 |
| On | 66 | 6.60 | 10.397 | 25.764 | 485.554 | 48.555 | 131,297 | 26/40 |

The token counts cover only responses with complete usage. Total tokens per success and cost are unknown. The enabled condition shared 25/25 expected references on first dispatch and abstained on 15/15 other tasks. The editor cited five architecture decisions locally with no reference shared. No off request showed a citation or inclusion. Retry reports can repeat a reference within the approved request. The counts measure tasks, not individual messages.

Five interrupted pair attempts are separate. The gateway stopped M03 off in round one, M01 on in rounds two and five, and M06 off in round five. The two M01 attempts recorded approved repair sharing. The other gateway stops recorded no inclusion. The editor page closed during M07 off in round three. These interruptions and their completed halves used 11 known calls plus one arm of unknown spend. The logs cannot identify the gateway root causes.

The initial memory-off API check used 14 calls. M01 and M05 passed, M03 failed after retry and M02, M04, M06, M07 and M08 were cancelled. Two other free models stopped on M01 before any score. FDO classified the responses from `z-ai/glm-5.3:free` (four calls) and `google/gemma-4-31b-it:free` (two calls) in its combined quota and rate-limit category. The account still reported its daily free allocation available. Neither trial identifies which upstream limit applied. Those calls are excluded from Nemotron results.

### Automatic OpenRouter routing · 18 December 2026

**Automatic routing produced the same number of passing edits as pinned Nemotron Ultra.** Both runs delivered 3/40 with memory off and 10/40 with it on. Automatic routing reduced the number of clarification requests, but many requests ended without a usable response. The protocols treat response errors differently, so the comparison is descriptive.

The new group used `openrouter/free` through the live FDO editor, with five rounds, the same eight tasks, the same seeds and the same per-condition budgets. All 40 pairs ran to completion under digest `99c322377f63eb1960a06897f9bb0177a2402f5f743b128a2cd37a662a631bf8`. The router selected a different initial model between the two conditions in 35/40 pairs. In 36/80 individual trials the observed model changed within the trial, including provider replays and corrections.

| Memory | Passing edits | Failed checks | Questions | Unavailable | First pass in scored pairs | Eventual pass in scored pairs |
| --- | --- | --- | --- | --- | --- | --- |
| Off | 3 | 8 | 16 | 13 | 1/3 | 1/3 |
| On | 10 | 6 | 12 | 12 | 2/3 | 2/3 |

Only three pairs had two scorable candidates. The SDK migration M01 passed both ways in round five. The unrelated interval task M08 failed both ways in round two and passed only with memory enabled in round four. M08 had no applicable memory reference. All three pairs began with different models across conditions. No round was fully scorable and these data cannot isolate a memory effect.

| Reported free model | Calls |
| --- | --- |
| `nvidia/nemotron-3.5-super-vl:free` | 50 |
| `nvidia/nemotron-3.5-lightning:free` | 26 |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | 26 |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 25 |

All 127 metered calls had a recognized model. Calls include retries. A passing edit may involve more than one model, so model counts do not measure model accuracy. All 25 expected references were included, all 15 other tasks abstained, and all five private decisions were cited locally. The disabled condition recorded no references or private citations.

| Memory | Calls | Calls per success | Corrections (unsuccessful) | Repeats | Median seconds | p95 seconds | Seconds per success | Reported tokens | Missing token counts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Off | 65 | 21.67 | 15 (14) | 5 | 5.865 | 19.371 | 98.402 | 142,969 | 29/40 |
| On | 62 | 6.20 | 18 (14) | 3 | 5.205 | 16.371 | 30.786 | 190,090 | 24/40 |

Cost and total tokens per success were unavailable. Time includes unsuccessful requests. The automatic run did not overlap the other model groups.

**Pilot and scoring change.** A separate pilot finished three pairs in nine calls. Three attempts at M04 then stopped on response errors in the disabled arm, each ending with Super VL. The interrupted attempts consumed 13 additional calls. Those 22 calls are outside the tables. To avoid repeatedly sampling until a model supplied an answer, the automatic route started over with a separate rule for metered response, empty-answer and gateway failures. The harness records the affected trial as unavailable only when it observes a response, receives the context report, validates the meter and finds no guard failure. These trials count toward delivery and spend and exclude the pair from technical scoring. Consent, missing telemetry, authentication and rate-limit failures still stop the run. The pinned groups retain their original handling.

The FDO main process built successfully and 319 targeted tests passed across 18 suites. The local audit verified model selection counts, scores, order, usage and sharing records. The router group is always ineligible for a single-model improvement claim.

## What transfers

The host examines bounded TypeScript and JavaScript syntax trees on capture. Earlier and corrected sources must exhibit a recognized change. The encrypted, revisioned workspace record gains up to eight entries with a category and digests of the owner, symbol, structural contract and environment. Old records can still support exact retrieval. A damaged or unsupported input yields no structural advice.

Exact repair lookup runs first. For a changed target, the host can recognize simple object or array argument migrations, an unbound constructor alongside incorrect call counts, and forbidden browser timer access. The scanner checks current executable calls and ignores matching comments, strings and shadowed names. A rejected delimiter-based cache that kept promises can supply a warning. The warning describes a failed approach and makes no claim about a replacement.

- An applied candidate needs passing tests and type checks for positive transfer. Registry repairs additionally need a verified publishing pass. Rejected or reversed evidence and corrections marking a strategy stale can veto reuse. Disabling or forgetting a record removes its contribution.
- The host checks the current SDK, host, registry revision, tests, applicable guides, skill assignments and compatible source structure. A current feature omission is required to mention a previous manifest repair. The timer rule also supports a standalone file using the registry's TypeScript scanner. An absent SDK export or incompatible local call signature prevents a migration suggestion.
- Ranking favors matching symbols and paths, independent tasks and recent evidence. One fixed summary can be previewed. Original patches, private prose, arbitrary diagnostics and feedback are never part of these summaries. Exclusions appear in the local context report. A reference is evidence only. Current instructions, directory guidance, installed declarations and host permissions still apply.
- Sharing uses the existing destination, revision, workspace and permission checks. Shared drafts and routed requests get no memory. The architecture decision remains local. Promotion to reviewed guidance still uses the phase 15 review flow.
- Local failures can guide one correction. The evaluation starts from the same source, editable paths and instructions, with a closed diagnostic category or compiler codes. The host stops on exhaustion or repeated findings. The existing staged workspace path retains its focused unchanged-file retry and request budget.

## Reproduce locally

Use a clean checkout with the application dependencies, workspace CLI and Electron build installed. The nested runner keeps TypeScript and QuickJS out of the shipping dependency graph. From the repository root run

```sh
npm ci --prefix tests/evaluation/runner --ignore-scripts
node tests/evaluation/runner/check.cjs
npm run test:memory-benchmark -- --silent
FDO_PHASE16_FIXTURES=1 npm run test:e2e -- tests/e2e/ai-memory-benchmark.spec.js tests/e2e/ai-publishing-gateway.spec.js --workers=1
```

Run the offline commands without live-provider credentials. The self-test checks original failures, reference repairs, prior capture, changed SDKs, out-of-scope edits, refusal of the manifest edit and runtime isolation. The Electron API fixture substitutes a local transport and observes inclusion and private citation. It supplies no quality scores.

Live runs use the signed-in Codex CLI through the built FDO Smart Mode editor. They incur account usage. Run each model separately. Use `difficulty` once before tuning and `evaluation` for the paired run.

```sh
export FDO_E2E_LIVE_AI=1
export FDO_CODEX_PATH="$(command -v codex)"
export FDO_E2E_LIVE_AI_MODEL=gpt-6.1-sol
FDO_MEMORY_SUITE=difficulty npm run test:memory-benchmark:codex
FDO_MEMORY_SUITE=evaluation npm run test:memory-benchmark:codex
node tests/evaluation/runner/audit.cjs artifacts/phase16-evaluation-gpt-6.1-sol.json
```

For Astra set `FDO_E2E_LIVE_AI_MODEL=gpt-6.3-astra`. For OpenRouter use a listed `:free` chat model for a pinned comparison or `openrouter/free` for automatic selection. On macOS add a dedicated credential at the password prompt, with `-w` last. The same benchmark command selects the API adapter via the environment.

```sh
security add-generic-password -a "$USER" -s fdo-phase16-openrouter -U -w
FDO_E2E_LIVE_AI=1 FDO_MEMORY_ADAPTER=openrouter FDO_MEMORY_KEYCHAIN=1 \
  FDO_E2E_LIVE_AI_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free FDO_MEMORY_SUITE=evaluation \
  npm run test:memory-benchmark:codex
```

To measure the automatic route with the same key, run

```sh
FDO_E2E_LIVE_AI=1 FDO_MEMORY_ADAPTER=openrouter FDO_MEMORY_KEYCHAIN=1 \
  FDO_E2E_LIVE_AI_MODEL=openrouter/free FDO_MEMORY_SUITE=evaluation \
  npm run test:memory-benchmark:codex
node tests/evaluation/runner/audit.cjs artifacts/phase16-evaluation-openrouter-openrouter%2Ffree.json
```

[OpenRouter's free router](https://openrouter.ai/docs/guides/routing/routers/free-router) can choose a different free model on every call, including retries. FDO keeps the configured destination fixed. The live harness counts the first reported model ID per response, matching it against the free catalog at setup. Missing or unmatched model IDs stay unknown. Neither a retry nor a new pair guarantees a different model. These measurements describe the service as a whole and cannot qualify for a single-model improvement claim.

Alternatively, inject `FDO_TEST_AI_API_KEY` from a secret manager and omit the Keychain flag. Use a dedicated key and revoke it after testing. The coordinator removes the key from the child environment, uses FDO's isolated assistant settings, and refuses debug logging or profile retention. Account quotas can interrupt the run.

Reports in `artifacts/phase16-*.json` stay local. Set `FDO_MEMORY_RESUME=1` for a paired run only after reviewing the interruption. A matching build, runner, adapter, SDK and model are required. A pending pair restarts from scratch, and its previous spend remains separate. A failed safety check blocks resume. Difficulty records are write-once. If a difficulty run stopped, `FDO_DIFFICULTY_FROM=M07` creates a distinct suffix record beginning at that task. Never splice changed paired builds together.

## Scoring

Each task uses a fresh Electron profile per condition. Memory-on materializes a separate earlier workspace through the editor's normal capture and check commands, then stops learning. The earlier examples are local fixtures, with no model attribution. The harness verifies their behavior independently. The memory-off profile is empty. Neither profile learns from a trial. The test checks that the memory token is unchanged after dispatch. Seeding and application startup are outside latency timing.

FDO sends synthetic source files, the request, local diagnostics and normal coding instructions. The runner grants a matching synthetic reference only after a preview for the configured destination. It records the acknowledgement and actual inclusion separately. A local citation does not count as sharing or technical success. The export task requests fresh approval only for the expected feature addition in `/package.json`. The model can edit only the source. Changes remain in an in-memory candidate.

After response parsing and scope checks, the scorer runs the registry where applicable, compiles the virtual workspace with strict TypeScript, then evaluates the emitted modules in a fresh QuickJS WebAssembly runtime with a 16 MiB heap, 512 KiB stack, 750 ms deadline and at most 512 pending jobs. The runtime has fixture-only modules and no host filesystem, network or Node bindings. These synthetic checks cover selected behavior and cannot establish general correctness or real plugin compatibility.

A repeated mistake means two identical failure categories or compiler-code sets within an arm. Corrections count second proposals. An unsuccessful correction is a retry without a pass, a conservative proxy for wasted work. This set has no independently scored style preference. M06 specifies the tie rule in the request. Agreement with it is technical correctness. Median and p95 are nearest-rank values. Calls per success include failed attempts. No token or price estimates replace missing usage.

## Initial difficulty

Before implementing transfer, Sol passed seven tasks immediately and all eight within budget. M03 needed one retry after TS2305. Astra passed all eight immediately. Each model passed M01, M02 and M04 through M08 on the first completed attempt. One observation per task is a difficulty check only.

The original M07 invocation stopped at the gateway once for Astra and twice for Sol. Each stop recorded one call and no included reference. The first Sol stop lacked a more specific reason. Both later stops were classified as response errors. Repeating the first six Sol tasks reproduced the initial outcomes and used another seven calls. The runner clarified that FDO handles the separate manifest permission request locally. M07 and M08 then passed in separate suffix runs. The paired runs use that clarified wording in both arms. All three stops and the six repeated observations sit outside the paired comparison.

## Verification

The final main-process build passed. The full Jest run passed 6,494 tests with 13 skips. All 19 targeted Electron checks passed, including the sixteen simulated API conditions, the earlier guarded and architecture cases, and the publishing permission flow. An earlier simulated M05 off request returned before a context report was observed. The harness now waits briefly for queued reports and still fails if none arrives. The original cause of that missed report is unknown.

The local audit checked the recorded preview and acknowledgement for every reported inclusion, including interrupted attempts. All matched. The aggregate report omits secrets, prompt text, generated edits and private notes. These observations describe the recorded events only.

## Evidence limits

The [phase 12 interruption record](ai-memory-benchmark.md#verification-and-interruptions) still contains three interrupted architecture pairs. The first memory event cannot be resolved from the original guard. The second recorded a blocked local conflict preview with no inclusion. The third was an Electron page closure. A separate repair lookup missed once. No subsequent success clears those events. A technical improvement claim requires the frozen thresholds and resolved safety evidence.
