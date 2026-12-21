# Adaptive repair in the AI Gateway

[Implementation epic #136](https://github.com/anikitenko/fdo/issues/136) extends the [shared gateway](ai-gateway.md) and [scoped test repairs](AI_SCOPED_TEST_REPAIRS.md). The first implementation captures evidence. Automatic retry, checkpoint selection and learning are later phases.

## Phase 1 · What was observed

The existing validators still decide whether a candidate can proceed. Both linked Plugin Factory repairs and scoped editor proposals use the same local observation adapter. API and CLI dispatch failures use that adapter too. It makes no model requests, starts no additional validation and grants no permissions.

For a decimal assertion that expected 0.3 and measured 3, the runner can report both numbers and the identity of the failed check. A different passing control remains a separate observation. A claim about the cause, such as incorrect scaling, is a hypothesis. A rate limit tells us nothing about the implementation.

- [RepairObservation v1](../src/utils/ai/gateway/repairObservations.js) accepts structured check results, compiler codes and locations, test rows and dispatch outcomes. Pending checks produce no evidence. Blocked stages are never run. Skips, unavailable tools, stale workspaces, cancellations, failures and passes remain distinct. Restored passes retain checkpoint provenance.
- Task, attempt, baseline, candidate, approved scope, source revision, test revision, SDK and check use local fingerprints. Unknown fields stay null. A failure signature omits the provider and candidate implementation so the same measured failure on a changed proposal can be recognized against a fixed baseline. Event IDs include the candidate, attempt and sequence. Replays keep the earliest timestamp. Merging preserves distinct partial results and ignores unrecognized schema versions.
- Fingerprints support local correlation only. They cannot authorize reuse or prove equivalence. Check the full workspace and current permissions before resuming. An SDK version alone cannot prove the installed declarations are unchanged. Unknown or incomplete evidence cannot establish improvement.
- The runner preserves strict numeric comparisons as canonical text, including negative zero and nonfinite values. Short string labels require independent host approval at capture and normalization. Arbitrary operands, test names, paths, source, logs and model prose stay out of the records. The human-readable Review remains separate.
- The optional recording callback receives a detached batch. A failed write cannot change the validation result. The adapter does not persist history, publish observations to peers or add them to model context. Existing developer approval, Apply and Verify decisions remain authoritative.

## Compiler snapshots

FDO uses TypeScript 6.0.3 for the registry's JavaScript parser and 7.1.2 for native program and SDK analysis. The publishing scanner and the desktop app need the same parser behavior. The two packages have different APIs and are installed separately.

Each call to [typecheckPluginWorkspace](../src/utils/sdk/pluginWorkspaceTypecheck.js) creates a fresh full request filesystem from the merged workspace. An edit in one file can therefore produce a diagnostic owned by an unchanged consumer. Host declarations and a host-owned configuration supply CSS, UI and shared logic types. Only the compiler libraries and installed dependencies are mounted from disk. The compiler cannot run external content mappers or emit candidate files. Snapshot disposal and compiler shutdown also run on failure.

This is an isolated view of the proposal for validation. It does not save a recovery point, change the plugin runtime target or grant Apply authority.

## Implementation order

| Phase | Direct prerequisites | Integration and acceptance boundary |
| --- | --- | --- |
| [1 · Observations](https://github.com/anikitenko/fdo/issues/137) | None | Classify measured facts once across validation and dispatch. |
| [2 · Attempt history](https://github.com/anikitenko/fdo/issues/138) | #137 | Preserve isolated candidates atomically. Advance only on comparable improvement with protected passes intact. |
| [3 · Recovery](https://github.com/anikitenko/fdo/issues/139) | #138, #125 | Validate before Apply and checkpoint every retry under existing permissions. |
| [4 · Counterexamples](https://github.com/anikitenko/fdo/issues/140) | #138 | Reduce the failing case while retaining the full suite as the authority. |
| [5 · Strategy and budget](https://github.com/anikitenko/fdo/issues/141) | #139, #140 | Weigh measured progress, repeats, time, spend and available context before another request. |
| [6 · Independent verification](https://github.com/anikitenko/fdo/issues/142) | #139 | Check intended behavior independently of visible test success. |
| [7 · Diagnosis](https://github.com/anikitenko/fdo/issues/143) | #141 | Support one assistant and optional approved independent review. |
| [8 · Verified lessons](https://github.com/anikitenko/fdo/issues/144) | #142, #127 | Review generalizations in Memory & Knowledge and withdraw them with their evidence. |
| [9 · Ranking](https://github.com/anikitenko/fdo/issues/145) | #141, #144 | Compare verified ranking with the deterministic fallback. |
| [10 · Experience](https://github.com/anikitenko/fdo/issues/146) | #143, #145 | Use existing surfaces and preserve an explicit path back to the task. |
| [11 · Evaluation](https://github.com/anikitenko/fdo/issues/147) | #146 | Run controlled longitudinal comparisons and independent Codex and OpenRouter trials. |

## Experience and verification

Follow the [FDO Design System](FDO_DESIGN_SYSTEM.md). Keep the editor monitor compact and the companion workspace synchronized. Use one evolving activity card, inspectable evidence in Review, teal actions and violet knowledge. Visually separate groups of three or more sections. Preserve keyboard access, VoiceOver, readable warning contrast and 200% zoom. No permanent navigation item is needed.

Run the focused offline checks from the repository root with installed development dependencies.

```sh
node scripts/run-jest.cjs --maxWorkers=2 --runTestsByPath \
  tests/unit/repair-observations.test.js tests/unit/ai-candidate-validation.test.js \
  tests/unit/ai-workspace-candidate.test.js tests/unit/ai-candidate-review.test.js \
  tests/unit/typescript-recovery.test.js tests/unit/plugin-test-runner-runtime.test.js \
  tests/unit/plugin-issue-verification.test.js tests/unit/validate-generated-plugin-files.test.js \
  tests/unit/ai-coding-failure-ipc.test.js tests/unit/coding-context.test.js
```

After a production build, run the offline Plugin Factory repair and acceptance scenarios in Electron.

```sh
npm run build
npm run test:e2e -- tests/e2e/plugin-issue-acceptance.spec.js tests/e2e/plugin-issue-repair.spec.js --workers=1 --retries=0
```

Offline fixtures can verify classification, isolation and Review behavior. Successful live repair and learning require separate provider and longitudinal evidence.
