# Algorithm synthesis beyond arithmetic

FDO can propose a replacement for a recognized TypeScript contract after a measured public failure. It uses a finite set of implementation choices. Each contract has two decisions with two options each. A model cannot supply executable fragments to the generator.

## What runs in a repair

The gateway looks for exact exported names, parameter names, types and return annotations from the [contract catalog](../src/utils/ai/gateway/synthesis/programs.cjs). Paths can vary. Each export must appear in its own approved source file and be imported by a failing public test. The baseline must include a passing control. An incomplete scope, an omitted or partial test selection, an ambiguous match or an unsupported signature leaves ordinary recovery in charge. SDK imports must resolve by name to `PluginRegistry` from `@anikitenko/fdo-sdk`.

1. Start with the plan whose tokens most closely match the draft, or use the checkpoint after a timeout. Only the host templates supply code.
2. Run generated modules and public properties in a restricted test process. The first failing case identifies a decision to change. Replay the entire suite after changing that decision. Stop on repeated plans, incomplete evidence, revoked permission or insufficient recovery time.
3. After a measured failure, challenge any remaining competing policies. Reuse rejected plans. For each untested rival, run the first public boundary case for each decision it changes. Stop if the rival also passes these checks, a report is incomplete or permission or time runs out. A tie means the targeted evidence was insufficient. The assistant can suggest adding a distinguishing test. Only a candidate that passed the full public suite can advance.
4. Splice the selected function bodies into the original files. For example, `encodeEntries` in `/store/save.ts` and `decodeEntries` in `/store/load.ts` form one proposal. Keep the original headers, unrelated declarations and tests. The existing approved guide migration is the only allowed extra file.
5. Require a strict improvement over the draft and retained checks, all public tests passing and clean workspace validation. The usual independent verification and review gates still control Apply. The local work counts against verification time. Repair checks reports the counts, any unresolved ambiguity and the selected algorithm.

| Contract | Export | Verification |
| --- | --- | --- |
| Glob | `matchGlob` | Exhaustive wildcard splits, Unicode code points and empty input |
| History | `undoTimeline` | Timeline and cursor against undo, redo, repeated edits and branching |
| TTL cache | `cacheReads` | Independent timestamp and recency model, three 1,000-operation traces per seed |
| Dependency graph | `dependencyOrder` | Lexically first valid permutation for small graphs or a closed simple cycle with every edge checked |
| Scheduler | `scheduleTasks` | Virtual clock, peak concurrency, retry count, exponential delays, abort before and during work or backoff, no pending timers or jobs |
| Minute ranges | `mergeIntervals` | Half-open coverage against a minute array, including nested, touching and empty intervals |
| Filter language | `matchesFilter` | Generated expression trees rendered to source and compared with direct evaluation on random records, plus precedence and invalid syntax |
| Serialization | `encodeEntries` and `decodeEntries` | Sorted JSON pairs, round trips, duplicate rejection, Unicode and prototype keys |
| SDK | `bindPluginHandler` and `invokePluginHandler` | Real installed registry, canonical names, payloads, blank names and failed handlers |

## Repeat

Use the locked dependencies, the repository Node version and a fresh process per route. The first two commands run offline. The last two use the existing isolated Codex CLI and OpenRouter benchmark credentials.

```sh
node --test benchmarks/domains/check.cjs
node benchmarks/domains/run.cjs --offline
node benchmarks/domains/run.cjs --codex
FDO_MEMORY_KEYCHAIN=1 node benchmarks/domains/run.cjs --openrouter
```

The live driver sends the goal, signatures and named policy options once per contract. It accepts exactly two choices. A transport failure or invalid response counts as a failed task and sets a nonzero exit code after reporting all nine. It never resubmits a failed grade. The offline grid exercises all four starts per domain. After public synthesis the native compiler checks the program, then the test runner grades it on a second seed with duplicate inputs removed. Both seeds use the same oracle implementation. The second seed tests generalization to new inputs within the contract. It cannot rule out a shared specification error.

## Evidence from 22 December 2026

| Trial | Codex `gpt-6.1-sol` | `openrouter/free` |
| --- | --- | --- |
| [Rose Calculator in Electron](assets/adaptive-repair/rose-domains.json) | Verified in 1 request | Verified in 1 request after one local arithmetic repair |
| [Structured domain choices](assets/adaptive-repair/domains.json) | 9/9 | 7/9 |
| [Hard delegated identity pair](assets/adaptive-repair/hard-domains.json) | 2/8 probes, 12 calls including training | 1/8 probes, 12 calls including training |

Both Rose runs passed 17 public checks, independent verification and both grids, then applied, closed, reopened and restored the isolated workspaces. SDK preflight was automatic. There were zero manual coding hints. OpenRouter's decimal-coefficient candidate gained one public check. This exercises the existing numerical path.

All 16 usable live domain responses selected passing policies immediately. OpenRouter returned HTTP 200 without usable completions for the cache and wire tasks. The **offline** grid directly exercised recovery. Nine starts passed immediately. The other 27 recovered after 36 counterexamples in aggregate, for 72 plan executions and 36 verified final programs. Across the nine contracts there are 325 public and 315 disjoint held-out inputs per complete set. The live choices do not measure unrestricted code generation or prove a gain from the new loop. Separate gateway tests use failed drafts for history, serialization and SDK integration.

The unchanged [hard study](ADAPTIVE_REPAIR_HARD_BENCHMARK.md) ran separately at `1528ddc` with pair 0, gap 0 and one- and two-call caps. Only learning succeeded, at both caps for Codex and at one call for OpenRouter. Two OpenRouter probes ended in transport failure. All four training tasks passed. The full offline matrix before and after integration had identical rows, 768/768 setup tasks and 264/576 successful probes. Its binding solver does not call the domain generator.

### Follow-up with version 8 of the hard runner

On the [separate live repeat](assets/adaptive-repair/domains-bindings.json), both providers verified all nine contracts using nine calls each. The solver adapters changed, so the domain runner recorded a new fingerprint. Its offline grid reproduced every row from the original run.

Codex selected nine passing policies immediately. OpenRouter selected seven. On the filter task, a generated example disproved equal precedence for AND and OR. On the SDK task, invocation with a padded name missed the registered handler. Both recovered after one local change each and passed fresh grading without a second provider request. These are observed recoveries in the existing constrained generator. The hard runner's new declaration hints are absent from this separate suite.

Keep #147 and #136 open. The registered 400-group comparison still misses its final-success gate. A single paired live example and a finite policy grid cannot establish the required advantage over adaptive recovery.

### Public challenges and adaptive deadlines · 22 December 2026

In the [version 2 domain run](assets/adaptive-repair/domains-uncertainty.json), all 36 offline starts verified, including 27 recoveries. The runner evaluated 72 full plans and 45 targeted rivals. The 36 failed full plans and 45 failed rivals account for three rejected alternatives per recovery. The nine initially correct plans proceeded directly to type checking and held-out grading. In the editor a measured failure already exists before synthesis, so even a successful first generated plan must face challengers.

Codex and OpenRouter each verified **9/9** in nine requests. Codex chose nine correct starting policies. OpenRouter needed local recovery on the TTL cache and filter language, including four targeted challenges. Each route faced 325 public and 315 disjoint final examples across the nine domains. These are structured policy choices, so the results do not establish equivalent performance on unrestricted programming tasks.
