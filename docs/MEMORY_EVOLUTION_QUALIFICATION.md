# Memory Evolution and Continuous Improvement · Phase 10

**READY FOR INDEPENDENT REVIEW** with one local correction to inspection notifications. The checkpoint failed one of 642 focused tests. The corrected build passed all 642 and three new regressions. The frozen corpus reached three independent roots, dropped to two on forgetting and gave zero false joins across six negative pairs. The [acceptance matrix](phase10/acceptance.md) rates eight of nine criteria qualified within their offline scope, including the synthetic release control. Desktop accessibility remains partial. The original E.1 mock transport has one known incompatible assertion, documented with its compatible replay below.

Offline review of [epic #156](https://github.com/anikitenko/fdo/issues/156) on 2026-12-31. This report covers the host's evidence decisions and a synthetic release rehearsal. It gives no permission to publish, ship, run a provider or automatically recheck a project.

- [Acceptance matrix by epic checkbox](phase10/acceptance.md) · [operator, recovery and rollback guide](phase10/operator.md)
- [Protocol](../tests/qualification/phase10/protocol.md) · [replay instructions](phase10/reproduce.md) · [independent checksums and results](phase10/oracles.md)
- [Frozen lineage corpus and exact results](phase10/corpus.md) · [performance data](phase10/performance.md) · [native interaction evidence](phase10/native.md)
- [Architecture and authority boundaries](MEMORY_EVOLUTION_ARCHITECTURE.md) · [Developer Feedback](DEVELOPER_FEEDBACK.md) · [accepted screenshots](MEMORY_KNOWLEDGE_QUALIFICATION.md)

## What was tested

The branch was `feat/memory-evolution-foundation`, HEAD `f2e6a9399593b974118ac5c2bdbfa75bdb76681d`, tree `16dce508385c17512855b83175c4f7016fc99a01`. Six unrelated untracked files were excluded. [Initial artifact hashes](phase10/checkpoint.sha256) and [review build hashes](phase10/build.sha256) distinguish the checkpoint from the local correction. All measurements used synthetic inputs or the explicitly identified archived evidence. The only GitHub operation for this qualification was reading the epic. No release or workflow ran.

The protocol and 31-suite selector were frozen before the first build and runs. The corpus, expected JSON and performance protocol were separately pinned before execution. [Input hashes](../tests/qualification/phase10/inputs.sha256) are independent of the output samples. Failures are retained below. No performance target was added after measurement.

Host: Apple M1 Pro, arm64, 10 logical CPUs, 16 GiB, macOS 27.3 build 26C62. FDO 1.0.7 development build, webpack 5.111.1, Node 24.22.3 and Electron 45.2.1 with Node 24.22.1. SDK 1.17.0 in the manifest, both lockfile positions, installed package and staged copy. No SDK or schema change. The main bundle moved from `ac689e17…` to `71cd410f…`. Preload, renderer HTML, renderer chunk 3879, memory database module, CLI and MCP hashes stayed equal. The CLI was already built. Its exercised entry points are recorded in the manifest.

## One regression found and corrected

The unchanged [frame and same-name isolation test](../tests/unit/coding-memory.test.js#L173) failed at line 204. Configuring memory and creating a note delivered two inspection invalidations to a writer that had never requested an inspection. The expected count was zero. The same-workspace peer had received the expected change and the unrelated workspace received none. See the [captured failure](../tests/qualification/phase10/owner-before.json).

The [registered handler](../src/ipc/codingMemory.js) now remembers one display bit per owner/document after delivery of a current successful inspection. An inspection notice, full memory notification or document replacement clears it. A token-changing write which returns a fresh view notifies its own document only when there is a derived view to retire. Peer notification rules are unchanged. A refused write can drop a host offer without clearing the rendered evidence. Testing only for a live publication offer would miss that case. This bit grants no permission and stores no evidence. No change to approval, host checks, storage, expiration, publication or source-generation rules.

[Three added registered regressions](../tests/unit/memory-inspection-ipc.test.js#L354) cover memory evolution, issue learning and regression hints. Each verifies an uninspected writer, a delivered projection followed by a refused write, one invalidation on success, no repeated notice without a new inspection, and document replacement. In the five-case diagnostic, the original isolation test and all three additions failed on the checkpoint. The F.1 withdrawal control passed. All five passed after correction. No existing assertion was edited.

## Decision accuracy

The ten main-workspace observations and one isolated control used stable fixture aliases, real worker storage and production classification. The approvals, trace inputs, version switch and protection adapter were synthetic. [Inputs](../tests/qualification/phase10/corpus-v1.json), [expectations](../tests/qualification/phase10/corpus-expected-v1.json) and [actuals](../tests/qualification/phase10/corpus-actual-v1.json) remain separate. The post-fix run reproduced the entire normalized result.

| Question | Expected | Observed |
| --- | --- | --- |
| Did retry, resume, validation and copied guidance multiply A? | One root through G, one validation from V | One root, one validation, one distinct recovery. R stayed unresolved. |
| When did the suggestion appear? | Only at A+B+C | 6/6 checkpoint decisions correct. B raised the count to two and C to three. |
| Did text merge unrelated cases? | Two classified families and one abstention | 15/15 joined pairs, 0/6 false joins, 1/1 unowned case withheld. W remained in its own workspace. |
| Did we miss eligible roots? | A, B, C and X across both primary families | 0/4 missed, 0/5 ineligible rows credited. X alone did not meet threshold. |
| Did retrieval follow current evidence? | V on original and unrelated edit only | 4/4. Changed timer and alternate host both withheld V. |
| Did review confer current status? | Distinct versions until explicit review | 3 families before, 2 after review and restart, 3 after withdrawal. Only new root N counted in the combined family. Models stayed unknown. |
| Did forgetting affect local and public evidence differently? | Only B and C left, below threshold | Peer forget and restart preserved the reported row, cleared review and sharing, and withdrew the suggestion. Turning learning off returned zero candidates. The separate native publication fixture checks the actual ledger after forgetting. |

These denominators describe hand-selected counterexamples, not estimates of field accuracy. V executed the named behavioral test in a temporary Node process. Its included guidance was represented by a synthetic host trace. The distinct Phase 8 authority below cannot be supplied by that check. A passing repair and a recurring rejection answer different questions.

## Privacy, review and public history

Seven synthetic markers represented a personal identifier, path, token-like string, filename, private task prefix, statement and project name. All seven proposed edits were refused. Zero of seven appeared in the exact v1 bytes. Inspection and denial created no store. Explicit export used one picker and created one file and one byte-identical reported row. There were zero fetch calls and zero submissions in this corpus. The sample records a suspected documentation gap, medium severity, unknown reproduction confidence, a synthetic timer fixture and the observed counts. Its proposed regression is not a claim of a released fix.

[Export recovery](../tests/e2e/improvement-discovery.spec.js) distinguishes file installation from SQLite commit. A blocked commit can leave the approved file. Renewed local-only approval saves the original UUID without a second export. [Registered controls](../tests/unit/memory-inspection-ipc.test.js) cover edited and replaced files, a pre-existing destination, interrupted picker and lost acknowledgment. Two independent portable imports each created one reported record with no inherited review, even after repeated import. MCP requires explicit approval and cannot send.

A confirmed local review, exact destination and current consent precede a send. The [lost-response scenario](../tests/e2e/feedback-publication.spec.js) uses the built CLI, project-scoped MCP and editor with one shared SQLite ledger. One mocked issue POST survived concurrent access, revision changes, regrouping, restart and reimport. The two approved GETs were inconclusive search and exact reconciliation. The latter established association to synthetic issue 8123, without proving original authorship. The E.3 loopback subset used 19 distinct stores and exactly 19 POSTs and 19 GETs to localhost. Five complete representations associated and 14 left the original key pending with no URL. No duplicate sends.

**Historical live evidence only.** Inspected the preserved December 30 synthetic sandbox run's single-attempt receipt, creation response, independent readback and reopened local inspection. One authorized issue was created in the private sandbox. The historical 200 response identified a non-PR issue, number 1, with exact title, raw Markdown and labels. The reopened v5 receipt was submitted at revision 1. No new GET, POST or comment to that repository was used here. That earlier run does not establish live behavior for this build, public labels or Developer Insights. Local forgetting cannot recall an external copy. Independent stores cannot enforce a global duplicate guard.

## Authority and migration limits

The [two installed synthetic artifacts and protected criteria](MEMORY_EVOLUTION_ARCHITECTURE.md#independent-artifact-and-measurement) were exercised through real child processes. The affected original failed the parenthesized guard only. The explicit feature declaration passed on the affected build. A separately approved replacement checked the original twice without that declaration. Both runs passed the guarded, unguarded and direct-guard criteria. The unguarded negative must still produce the specified diagnostic. A substituted criterion, missing baseline, untrusted release, mismatched receipt, deadline, cancellation, stale source, permission withdrawal or peer change gives no retirement credit. The target ranked once before and zero times after cold restart. The unrelated timer ranked once both times. Three original repair revisions survived. This catalog is synthetic and disabled in ordinary packaged operation.

The v1 and v3 workspace upgrade fixtures exercise SQLite v4, encrypted payload preservation via test adapters, capture defaults and denial of invented grants. Fresh and restored records remain subject to retention and ancestor checks. The capacity fixture tests cleanup confirmation, separate expiry after consolidation and preservation of age during disable, restore and restart. A physically deleted identity bridge cannot preserve a join forever. There is no deletion-surviving tombstone. The v5 feedback upgrade preserves legacy URLs and pending guards without inventing an original payload. Old feedback writers refuse v5. A strict prior workspace decoder can reject a new protected release envelope. Follow [closed-profile rollback](phase10/operator.md#staged-rollout-and-rollback). A database fixture does not exercise a signed, older installed application or OS key migration.

## Execution record

Times are wall seconds including harness overhead unless marked Jest. The [per-file Jest results](../tests/qualification/phase10/jest-actual-v1.json) include individual suite elapsed times, which overlap. The 31 paths are identical across builds. Comparing the multiset of path and full test name found all 642 original cases in the final run plus exactly the three new regressions. The renderer panel and feedback lanes had no dependency on the changed notification handler. Independent source and desktop checks that use it ran again after the patch.

| Lane | Passed / selected | Failed | Skipped | Exit | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Checkpoint production build | Built | — | — | 0 | 124.51 |
| Checkpoint focused, 30 of 31 suites green | 641/642 | 1 | 0 | 1 | 240.67 |
| Isolation diagnostic, original source with new tests | 1/5 | 4 | 92 filtered | 1 | 4.093 |
| Same diagnostic, corrected | 5/5 | 0 | 92 filtered | 0 | 5.101 |
| Corrected main process build | Built | — | — | 0 | 17.183 |
| Corrected focused, 31 suites | 645/645 | 0 | 0 | 0 | 296.87 |
| Assistant panel, one suite | 232/232 | 0 | 0 | 0 | 83.35 |
| Feedback, MCP and CLI including 19 E.3 loopback cases | 98/98 | 0 | 0 | 0 | 46.630 |
| Corpus v1, checkpoint | 1/1 | 0 | 0 | 0 | 30.898 Jest |
| Same corpus, corrected | 1/1 | 0 | 0 | 0 | 13.849 |
| Editor and companion, 4 specs | 13/13 | 0 | 0 | 0 | 152.84 |
| Extra native driver, first attempt | 1/2 | 1 setup | 0 | 1 | 24.996 |
| Same driver, module path fixed | 2/2 | 0 | 0 | 0 | 40.240 |
| Registered timing, 2 seeds and 10 fresh processes | 50/50 iterations | 0 | 0 | 0 | 17.382 + 28.980 Jest |

The full build emitted webpack asset and entrypoint size warnings. The two diagnostics above deliberately selected only the original isolation case, the F.1 owner case and three regressions. The first extra native driver resolved the builder but missed the oracle path in its temporary directory. The failure preceded any release execution. [Both sets of visible reload samples](phase10/native.md#reload-and-check-timing) are retained. The preliminary host capacity setup was stopped at its pre-measurement pause when the product changed. Closing stdin exited 1 with zero measurement rounds. Fresh corrected profiles supplied every host sample. No assertion, frozen input or independent fixture changed.

**Independent evidence.** The [external ledger](phase10/oracles.md) gives individual exits, times, filters, pre-fix reruns and digests. All nine manifests and 83 files checked out, including Phase 9's 21 files. The historical A.3/B, B.2, K.1, K.2, C and Discovery selections passed 88/88, 7/7, 47/47, 9/9, 53/53 and 38/38 respectively. Publication CLI and ledger scripts exited 0, registered IPC passed 10/10 and native 2/2. E.1 CLI passed 6/6 and IPC 5/5. Phase 8 passed 6/6 registered, 1/1 native and 1/1 cold ranking. Phase 9 passed all six native cases, including owner and peer withdrawal after the correction. The 242 historical slots include repeats. The external runs, diagnostic reruns, scanner rehearsal, iteration counts and loopback subset must not be summed into a single coverage number.

**Known nonzero external result.** The unchanged E.1 reconciliation wrapper replaces the request dispatcher that E.3 needs to verify compressed wire bytes. Thirteen negative cases passed, the valid gzip case stayed pending and failed the expected association, and the last two controls were never reached. Exit 1. Moving only the mock upstream passed all 16 original expectations. Real localhost wire tests independently exercised strict decoding. The obsolete wrapper cannot be used unchanged as a green E.3 gate. The separate adapter and its input digest are in the [replay notes](phase10/oracles.md#e1-compatibility-replay).

## Performance and interaction

[Registered host measurements](phase10/performance.md) separate test bootstrap, first worker read and operations. Five cold and twenty warm iterations per size used 8 and 64 sources. Median warm inspection took 148.759 and 170.655 ms respectively. At 64 sources in 32 slots, warm p95 was 204.361 ms for registered inspection, 112.758 ms for standalone discovery, 17.521 ms for retrieval and 2.563 ms to classify all 62 outcomes after a source change. Every changed outcome required a check. These overlapping measurements cover one small project and an OS-protection adapter. A maximum entry count is not a maximum-byte test.

[Native observations](phase10/native.md) cover 30 layout samples and 44 timed visible reloads per two-window run. At 32 occupied slots the replay warm medians were 143.5 ms in the editor and 149.2 ms in the companion. Source, ledger and exported bytes stayed unchanged during inspection, with no additional provider, issue, browser, picker or scanner action. A separate explicit mock creation survived forgetting the first root. The synthetic baseline and recheck took 983.4 and 1,063.5 ms respectively on a single replay. No general service level, cross-platform comparison or model-quality conclusion follows.

## Handoff

Review the owner notification correction first, then compare the frozen expectations against the [actual corpus](../tests/qualification/phase10/corpus-actual-v1.json) and inspect [the native and release results](phase10/native.md). [Reproduce](phase10/reproduce.md) in isolated profiles. The [operator guide](phase10/operator.md) covers deployment stops and rollback. No profile migration, publication or rollout is authorized by this report.

The offline evidence supports independent review of the implementation. **Separate gates remain open** for #146 manual accessibility, Windows and signed package qualification, real maintainer-approved release enrollment and #147 separately authorized live model evaluation. No training, inference or real issue creation was performed.
