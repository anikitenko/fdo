# Phase 10 · Registered memory and feedback corpus v1

**Passed on 2026-12-31.** Source `f2e6a9399593b974118ac5c2bdbfa75bdb76681d`, Node 24.22.3, installed SDK 1.17.0. One integration case, 1/1 passed on the first run, 0 failed, 0 skipped, exit 0, Jest 30.898 s. The child validation, repeated inspections, restart checks and metric denominators below all belong to this one case.

After the notification correction the same test passed again in 13.418 s (1/1, no skips, exit 0). The normalized JSON matched every value of the preserved initial output. This is one fixture run twice.

## Reproduce

From the repository root, run the command below. The fixture creates temporary profiles and cleans them up. The test writes one normalized `PHASE10_CORPUS` line to the console. The checked-in actual output is that line's JSON, pretty-printed. Each run creates fresh IDs, times and nonces. The comparison uses stable corpus keys and omits report UUID and creation time from the published sample. The test compares full report bytes including those fields inside the temporary profile.

```sh
node scripts/run-jest.cjs --runInBand --no-watchman --runTestsByPath tests/qualification/phase10/corpus.test.js
```

| File | SHA-256 |
| --- | --- |
| [Protocol](../../tests/qualification/phase10/corpus-protocol.md) | `071ba9a559c1077ccb343a360e516bc23bf24d84a2b3c495ee7bab2c665702fa` |
| [Frozen inputs](../../tests/qualification/phase10/corpus-v1.json) | `f54efeed53d4bc1fb3cec2ac267948d8bce00f239a9a8f2e96bbcdd3c1f1f13f` |
| [Frozen expectations](../../tests/qualification/phase10/corpus-expected-v1.json) | `49632003240a39636e0668e2ef9a236804c32d1f0935f7e65ca4a0fc2c55cf93` |
| [Integration case](../../tests/qualification/phase10/corpus.test.js) | `7e4a7ec48b23fe826e690d3743b26bfec2ad10f6bd6ccb43b54e2afee7c1497c` |
| [Measured output](../../tests/qualification/phase10/corpus-actual-v1.json) | `da48a62bc4387c35cd94abd0d099a60d0f085a2c234235b108ea67b8534d5320` |

The registered [memory handler](../../src/ipc/codingMemory.js) received all eleven acceptances and check results. It used the actual worker, SQLite, installed SDK identity, source publishing checker, evidence graph, candidate projection and review commands. Synthetic Electron windows supplied two owners of one workspace and another same-name workspace. The fixture substituted local OS protection, a picker and a host version label. Synthetic host dispatch traces came from `dispatchEvidence` through `editorContextAccess.dispatch`. This measured the behavior of retained observations, without sending requests to obtain responses.

## Expected and observed

The primary workspace had nine initial observations. Ten of eleven total observations were registry rejections. V was the one checked and applied recovery. T retried A, R resumed with an incomplete trace, and G used a copy of the reviewed guide from V. The production `guidance` and `linkGuidance` paths linked that exact digest to V. G supplied an included-guidance record in its synthetic trace while leaving the source baseline constant. The named `cancel zero` test executed the exact replacement in a disposable Node test process and observed one cancellation with argument 0. The host recorded its check identity via `checkedBehavior`. This is a synthetic behavioral check on the local replacement. Release revalidation has a separate protected runner.

| Primary checkpoint | Expected roots / checks / included | Observed roots / checks / included |
| --- | --- | --- |
| A | A / 0 / no | A / 0 / no |
| T followed by R | A / 0 / no | A / 0 / no |
| V | A / 1 / no | A / 1 / no |
| G | A / 1 / no | A / 1 / no |
| B | A, B / 1 / no | A, B / 1 / no |
| C | A, B, C / 1 / yes | A, B, C / 1 / yes |

All six checkpoints matched. The minimum was three. After worker restart, both expected families matched exactly.

| Operation | Expected and observed members | Roots | Other evidence |
| --- | --- | --- | --- |
| window.clearTimeout | A, B, C, G, R, T | A, B, C | Five tasks. R unresolved. One contrary success V, one recovery and one named validation. |
| window.setTimeout | X | X | One task with the same diagnostic code. No recoveries, unresolved cases or validations. |

U had an unrecognized operation under the same diagnostic and was correctly left out of both families (1/1). There were 21 unordered pairs among seven classified failures. False joins were 0/6 expected separate pairs and missed joins were 0/15 expected joined pairs. The primary root count across families was four, with 0/4 missed eligible roots and 0/5 additional roots from ineligible rows T, R, V, G and U. The separate workspace kept W alone below threshold. These are finite fixture counts. They do not estimate production prevalence or model quality.

## Applicability, review and privacy

- [Repair retrieval](../../src/utils/ai/gateway/codingReferences.js) returned V for the baseline and a README-only edit, and returned no repair for a changed timer target or alternate host. All four decisions matched. Inspection left the memory token unchanged and created no feedback store.
- [Local report preparation](../../src/utils/persistence/improvementReport.js) denied a draft with sharing disabled. An explicit settings change and local documentation-gap hypothesis led to a v1 preview with medium severity, unknown reproduction confidence, public SDK and host labels, operation-specific synthetic steps, measured counts and a *proposed* regression check. All seven marker edits were rejected. None of the seven seeded markers appeared in exported bytes. Unapproved export opened zero pickers and created no store. One approved picker produced one file and one byte-identical SQLite row with status `reported`.
- N added a new synthetic host variant under the same installed SDK. The family count was three before review. A cross-operation join with X failed. An explicit equivalence review joined the two timer variants and persisted through restart, leaving two families. The combined family listed 1.0.7 and 1.0.8, unknown models and only N as a current root. V stayed visible as contrary evidence with zero current recoveries or validations. Withdrawing the review restored three families. These host labels model drift only.
- Back on the original host, forgetting A from the peer and restarting left B and C below threshold with sharing off and no review. Learning-off then returned zero candidates. The original file and its reported row remained unchanged. The ledger contained zero submissions. The fetch observer saw zero calls. The corpus stops at local export. Publication and release controls use separate fixtures.
