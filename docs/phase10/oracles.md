# Independent offline replays · Phase 10

The acceptance inputs are the original bundles in `~/fdo-review-oracles` and its suffixed siblings. The table gives SHA-256 of each manifest file itself. All 83 entries passed `shasum -a 256 -c SHA256SUMS` before and after the runs. The Phase 9 `previous.sha256` chain authenticates the preceding eight manifests. The three supplemental B.2 repository files also match the publication bundle’s `reviewed-files.sha256` pins. Historical project inventories describe older builds and are separate from these test integrity checks.

| Suffix | Files | Manifest SHA-256 |
|---|---:|---|
| Base | 7 | `6aa61d4a401680e948ab393e0c5c86215d237b64337725a5e57b96b3d33669fa` |
| -k1 | 7 | `f24645974b379791e39bfc39671695dde23006df5b5f5af8a2b3c09131ff2819` |
| -k1-precedence | 3 | `971802f2da9cfeb2c8a7bdf46113604fddfc81480782b9cb5e15c23812531b05` |
| -c | 6 | `baa1aa24bf154f85998e4061579aa336522592b34010af55910be857711ce26b` |
| -discovery | 13 | `9dcec43a704af44a478f99886fdbfd3b5374e51471dbf8a25eba12fe4304b542` |
| -publication | 11 | `ce72d8715bf92107a508565d049079a712398ea69776a67d5279f07434058bd3` |
| -e1 | 5 | `76ef1c9ba06666f6a239621316af87900fc991e4ef3e5ccd5f32e304db5826f8` |
| -phase8 | 10 | `24d8458a375aa984ac99caa065c552eddf39e75017c2d2c41b23c81b9b04de05` |
| -phase9 | 21 | `dd66c5fa99d9f0d962dbdf71046d30ac064e23883494528718905ebc8c71ea0a` |

## Replay ledger

The base through K.2 selections exercised unchanged paths on the frozen checkpoint. After the scoped notification correction, C and Discovery repeated against the corrected source and desktop, and all publication, E.1, Phase 8 and Phase 9 checks below used the corrected source or rebuilt desktop where relevant. The initial successful reruns are listed separately and excluded from the final counts.

Publication IPC started at 08:02:20 EET on 2026-12-31, after the 08:01:48 source change to `src/ipc/codingMemory.js`. The SDK admission probes mock this module and the other earlier groups use pure code or the persistence layer.

All external scripts use `bash` from their original directory. Times are per command in wall seconds, measured with a monotonic clock around process launch through exit, including harness startup. The runs shared a machine with other qualification work. They are functional checks, unsuitable as operation latency samples.

| Bundle | Script or filter | Pass / selected | Filtered out | Exit | Seconds |
|---|---|---:|---:|---:|---:|
| Base | `run.sh all` | 88/88 | 428 | 0 | 63.17 |
| Repo | `B.2` | 7/7 | 244 | 0 | 35.40 |
| K.1 | `run.sh` | 47/47 | 530 | 0 | 78.83 |
| K.2 | `original.sh` | 3/3 | 124 | 0 | 9.62 |
| K.2 | `positive.sh` | 6/6 | 124 | 0 | 9.82 |
| C | `grants.sh` | 30/30 | 15 | 0 | 72.19 |
| C | `inspections.sh` | 20/20 | 84 | 0 | 26.64 |
| C | `native.sh` | 3/3 | — | 0 | 34.52 |
| Discovery | `val.sh` | 1/1 | 33 | 0 | 5.05 |
| Discovery | `family.sh` | 5/5 | 84 | 0 | 31.59 |
| Discovery | `extras.sh` | 6/6 | 84 | 0 | 26.93 |
| Discovery | `exp.sh` | 14/14 | 84 | 0 | 48.91 |
| Discovery | `last.sh` | 8/8 | 84 | 0 | 22.17 |
| Discovery | `native.sh` | 4/4 | — | 0 | 51.25 |
| Discovery | `portable.sh (auto)` | Script | — | 0 | 4.52 |
| Discovery | `portable.sh (guided)` | Script | — | 0 | 2.73 |
| Publication | `run.sh cli` | Script | — | 0 | 10.86 |
| Publication | `run.sh ipc` | 10/10 | 84 | 0 | 56.54 |
| Publication | `run.sh ledger` | Script | — | 0 | 5.76 |
| Publication | `run.sh native` | 2/2 | — | 0 | 68.71 |
| E.1 | `run.sh cli` | 6/6 | — | 0 | 7.52 |
| E.1 | `run.sh ipc` | 5/5 | 84 | 0 | 27.37 |
| E.1 | `run.sh reconcile` | Diagnostic | — | 1 | 1.01 |
| E.1 | `Upstream mock replay` | 16/16 | — | 0 | 2.51 |
| Phase 8 | `run.sh ipc` | 6/6 | 12 | 0 | 107.65 |
| Phase 8 | `run.sh native` | 2/2 | 12 | 0 | 36.86 |
| Phase 9 | `run.sh` | 6/6 | — | 0 | 85.29 |

The filtered column reports the Jest harness’s skipped base cases, repeated across injected selections. It does not enter any pass denominator. “Script” indicates an assertion sequence with a process exit and no enumerated test suite. B.2 used the project root command below.

```sh
node scripts/run-jest.cjs --runInBand --no-cache --no-watchman -t 'B\.2 ' --runTestsByPath tests/unit/plugin-issue-learning.test.js tests/unit/sdk-admission-ipc.test.js tests/memory/sdk-provenance.test.js
```

The historical 242 counts executions in the six selections 88 + 7 + 47 + 9 + 53 + 38. Two B.2 persistence cases are already in the focused `plugin-issue-learning` suite. Discovery’s `family.sh` cross-assistant dismissal is repeated as `extras.sh`’s “unrelated family other”. K.1 `retryK.sh` also repeats the B wire `clean` and `deny` controls. Keep those overlaps out of any aggregate. B migration and K.1 `memKg` use identical Jest titles but exercise different evidence, a substituted SDK digest and a changed installed knowledge file respectively. The E.1 diagnostic and its transport-compatible replay cover the same cases.

The portable scripts consume the two native reports and add no discovery votes. In the Discovery directory, use the output directory printed by `native.sh` as `D`. The two invocations were `bash portable.sh "$D"/results/auto-*/observation.json` and `bash portable.sh "$D"/results/guided-*/observation.json`.

## Initial runs superseded by the scoped notification fix

These checkpoint checks were already green. The separate focused repository suite caught the unwanted owner notification. The first `last.sh` timing includes an administrative hold before the harness recorded its exit. Jest itself reported 12.411 seconds for that invocation.

| Bundle | Script | Pass / selected | Filtered out | Exit | Seconds |
|---|---|---:|---:|---:|---:|
| C | `grants.sh` | 30/30 | 15 | 0 | 36.20 |
| C | `inspections.sh` | 20/20 | 81 | 0 | 14.02 |
| C | `native.sh` | 3/3 | — | 0 | 25.27 |
| Discovery | `val.sh` | 1/1 | 33 | 0 | 3.04 |
| Discovery | `family.sh` | 5/5 | 81 | 0 | 14.17 |
| Discovery | `extras.sh` | 6/6 | 81 | 0 | 13.25 |
| Discovery | `exp.sh` | 14/14 | 81 | 0 | 25.99 |
| Discovery | `last.sh` | 8/8 | 81 | 0 | 47.89 |
| Discovery | `native.sh` | 4/4 | — | 0 | 37.17 |
| Discovery | `portable.sh (auto)` | Script | — | 0 | 2.53 |
| Discovery | `portable.sh (guided)` | Script | — | 0 | 2.53 |
| Publication | `run.sh native` | 2/2 | — | 0 | 44.27 |
| Phase 8 | `run.sh native` | 2/2 | 12 | 0 | 23.57 |
| Phase 9 | `run.sh` | 6/6 | — | 0 | 74.16 |

## E.1 compatibility replay

The original request callback replaces the per-request dispatcher. That bypasses the production capture of compressed bytes and causes the valid gzip assertion to fail closed with a pending reservation. This is an expected incompatibility of the original harness with E.3. Preserve the diagnostic result. The following replay changes only transport placement on stdin, with no oracle file changes. Node starts inside the checkout with the same isolated home, module path and offline environment as the original wrapper. The MockAgent still disables all network connections. The original issue bytes, status codes, headers, traffic checks, row comparisons and final assertions run unaltered.

```bash
set -euo pipefail
(
  cd ~/fdo-review-oracles-e1
  echo '76ef1c9ba06666f6a239621316af87900fc991e4ef3e5ccd5f32e304db5826f8  SHA256SUMS' | shasum -a 256 -c -
  shasum -a 256 -c SHA256SUMS
)
D=$(mktemp -d /private/tmp/fdo-e1-replay.XXXXXXXX)
{
  echo "import {setGlobalDispatcher} from 'undici'"
  sed 's/const mock=new MockAgent()/const mock=new MockAgent();setGlobalDispatcher(mock)/;s/fetch(url,{\.\.\.o,dispatcher:mock})/fetch(url,o)/' ~/fdo-review-oracles-e1/reconcile.mjs
} | env -i HOME="$D" PATH="$PATH" LANG=en_US.UTF-8 TMPDIR="$D" NODE_PATH="$PWD/node_modules" FDO_E2E_LIVE_AI=0 NODE_ENV=test CI=1 node --input-type=module -
```

The replay stdin SHA-256 was `9e03e93faac5b3c45047797d42682146fa80ad4f82b0d5c68869f092bcd8b114`. The unchanged diagnostic completed 13 negative cases before failing on valid gzip, leaving the final two controls unreached. In the replay all 16 fresh SQLite profiles observed one mocked POST and one GET each. Thirteen stayed pending with null URLs, while plain, exact-length and gzip associated. No repeat submit added traffic.

## Observations across layers

* **Memory and SDK** · The 22 B wire cases recorded 27 mocked chat POSTs, 13 carrying the protected excerpt. Clean and unrelated changes each permitted two. Revocation and expiry before dispatch permitted zero. Nine mid-retry invalidations left only the already sent request. The seven invalid or denied selections allowed unprotected requests only. The three K.2 UI-only shapes sent two mocked requests each, with the required UI binding and no root guidance. Each of the six explicit root or dual controls retained its requested binding. K.1 declaration drift after the first request stopped guide-off and budget-omission retries at one, while unchanged evidence allowed two.
* **Library grants** · In C’s 30 grant cases, the 28 single-request runs and four pairs of concurrent requests yielded 27 previews and 34 mocked chat POSTs across 36 logical requests. Six contained the reviewed excerpt. The legacy restart and missing, changed or expired parent controls each permitted two ordinary requests with zero protected excerpts. A peer edit and a newer peer inspection each discarded the prior held draft response. The unchanged control delivered it.
* **Discovery** · The automatic native fixture progressed from one eligible root in four observations to three in six. With copied guidance, the corresponding counts were one in five and three in seven. Each retained one unresolved case and fell to two roots below threshold after forgetting A. Four and five synthetic setup chats respectively were observed. Each review used two picker calls including cancellation, with zero browser opens or extra requests. The guided case restores a historical ancestry fixture into protected records. Neither native case adds a production incident. `portable.sh` validated both emitted `observation.json` files through MCP and CLI in separate recipients. First import created one reported row, reimport reused it, and SQLite had zero reviews and zero submissions.
* **Publication** · The registered IPC fresh case produced one mocked POST. Cancellations and stale execute, prepare and cancel produced none. Revocation during the approved link GET left zero submission rows. The built CLI blocked sensitive preview and submit in both human and JSON modes with zero requests and rows. Each public control transmitted its exact preview once. Native shared-profile runs each observed one issue POST before a lost 201 response. One run persisted the unresolved key through re-review, a competing CLI, restart and incomplete search, then recorded a verified association with synthetic issue 8123 after an explicitly approved issue GET. The second kept its pending key after forgetting a root dropped the count to two. Neither sent another POST. A separate, independently authorized store can send independently.
* **Migration** · The ledger script used the prior store initializer from `22dcdc2` at versions 1–4. All four interrupted migrations rolled back byte-for-byte and successful upgrades reached v5 with two readable reports each. v1 had no submissions. v2–4 retained the existing URL as legacy and the missing URL as pending without synthesizing report IDs or payload digests. The old writer refused v5 without changing the file. Of twelve mocked creation outcomes, five were definite refusals and seven uncertain, with zero automatic retries.

## Release and surface controls

The six registered Phase 8 controls counted 3, 1, 5, 2, 5 and 3 real child launches. One of those 19 was deliberately invoked outside the IPC path for a replay attempt. The stale admission group launched zero children before the explicitly approved control. The pre-dispatch cancellation, peer, assignment and revision schedules each left the count at the one already authorized baseline. A substituted criterion made the result unresolved. Cold retirement withdrew retrieval and strategy credit while preserving the submitted receipt, the three history revisions and the unrelated match. A later unrecognized build did not inherit a current retirement claim.

The separate native Phase 8 control measured two real children. Each processed six inputs. “Parenthesized guard stays optional” failed on the original, then passed with the manifest workaround on the affected build. The fixed build passed both times without the workaround. “Unguarded call requires declaration” still detected the expected violation and “Direct guard stays optional” still allowed the guarded use in both passes on both artifacts. The affected and fixed checks used the same protected oracle. Actual SHA-256 values follow.

| Input | SHA-256 |
|---|---|
| Affected checker | `ff9eca7e318edec76b91a953a932d9ccfbf7b5106e2ad3c7b656b1544523ca9d` |
| Fixed checker | `8685c0d11fc54e6e91ed1480953bb2c4735e7d682164dcf371a5d66457a569c7` |
| Original workspace | `5ed87e5223ea50ba054cd143371277815a234ecb34da1545de6cce2faf786cfd` |
| Staged workaround | `bfe0ed426faa38352ec3ae28f5434b3ed8ef97a0c50d438b809a0ea5af713fd1` |
| Protected oracle | `42ceec3e31b93c3fd77ae22c7fd1262707f0863995ccc3b78cc58d0675690d85` |

The target ranked once before the check and zero times after a cold restart. The independent timer repair ranked once in both snapshots. The only mocked application requests in the native setup were four model metadata calls, one fixture chat and one issue POST. On restart the only call was startup metadata, also seen with release support disabled. This evidence covers the installed synthetic host control only.

### Phase 9 after the notification correction

| Native check | Observed | Result |
|---|---|---|
| Release ABA and fresh review | Restoring the original bytes left the stale request blocked at one launch. Fresh recheck retired the workaround on the second launch. | Pass |
| Approval invalidation and exact bytes | Stale approval produced zero issue POSTs or reservations. A fresh 1,035-byte approved body matched the CLI payload. One issue POST and one GET led to association. | Pass |
| Release notices | Both surfaces and the clean control showed the warning with zero result regions and zero success notices. Only the baseline scanner ran. | Pass |
| Same owner | Turning off capture kept all three entries, removed approval and rejected replay with zero issue writes or reservations. | Pass |
| Peer and same-name control | The unrelated draft left approval enabled. The actual peer withdrew it. Zero issue writes or reservations. | Pass |
| Normal navigation | Navigation unmounted the preview before the learning switch. Zero issue writes or reservations. | Pass |

All issue numbers and transport counts above come from isolated mock profiles. No external account was used in this replay.
