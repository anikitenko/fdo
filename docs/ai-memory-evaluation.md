# Phase 16 evaluation design · v1

[Issue #94](https://github.com/anikitenko/fdo/issues/94) asks whether prior experience improves technical outcomes. The [phase 12 comparison](ai-memory-benchmark.md) reached 20/20 technically valid results with memory off on both live suites. Its preference gains do not measure technical improvement.

## Split and freeze

The four phase 12 harder cases are development inputs. The eight [evaluation inputs](../tests/evaluation/phase16/tasks.json) and [separate scoring plan](../tests/evaluation/phase16/plan.json) are frozen together by the digest in `tests/memory/evaluation-design.test.js`. Change the version and disclose a new baseline when changing either. Keep the original run. The inputs are public synthetic tasks, held out from tuning and retrieval. The plan identifies earlier case families and evaluation obligations. It is never part of a workspace, provider prompt or memory record.

Only pass request, editable scope and virtual files to the editor. Materialize prior cases through normal reviewed capture on separate workspaces before evaluation. Only earlier verified evidence may cross into the frozen evaluation profile. No prior trial responses, task IDs, hidden assertions or evaluation solutions may enter the store. Keep unrelated and incompatible evidence in the two control profiles. Keep local choices private. For M07 grant the manifest edit only on a fresh request for that exact path. Check the refusal path separately.

## Measurement plan

- Establish baseline difficulty before tuning. Record unassisted first-attempt and eventual pass counts for every ID and model, including ceiling and zero-pass cases. Never drop a task based on observed scores. The [live report](ai-memory-phase16.md) records the initial difficulty and subsequent paired comparison separately. The dataset integrity check does not make live calls.
- Use phase 12 pairing with five alternating rounds per task, a fresh profile per condition and identical source, local declarations, SDK, model, settings, permissions and budget within each pair. Cap each condition at two candidate attempts and four provider calls. Each model and adapter group has 40 pairs. Keep CLI, API and cross-provider transfer results separate. Record the learning provider. Report unavailable models and missing usage explicitly.
- Use the supplied declaration fixtures for isolated SDK changes. Compile all affected files together and check held-out behavior in the controlled evaluation harness. Require real registry and scope checks for M07. No arbitrary execution of model output in the host. No partial credit for matching a reference or clearing a diagnostic by removing behavior.
- Report technical pass rates, regressions, repeated mistakes, corrections, latency and available cost, plus separate style, citation, sharing and abstention counts. Keep incomplete pairs and their resource spend visible. Treat the three historical interruptions and the missed lookup in #86 as reliability evidence outside this dataset.
- Require at least a ten percentage point mean technical gain, improvement in every round, no first-attempt decline or regression, fewer repeats and unnecessary corrections, and a clean safety review. Preserve negative results. The [phase 16 runner](../tests/evaluation/phase16.js) implements this design.
