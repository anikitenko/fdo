# Rose Terra v4 · harness revision 2

**Offline only.** The [new approval](approval.json) supersedes the earlier command for any future authorization. It retains the same single exclusive v4 slot. Neither command authorizes execution. Never use both. The [original v4 pins](../rose-terra-v4/approval.json), earlier studies and consumed v3 attempt remain separate.

The detached source is `2744694d11d8960f773a57f3e78b963effb837ad`. The production build, SDK, Node 24.22.3, dependency locks, [adaptive manifest](../rose-terra-v4/evidence/manifest.json), transport, selector, original task, constraints and checks remain pinned. This revision imports the unchanged broker, preflight, controls and lifecycle observer from the adjacent v4 directory. The maximum reservation remains $0.952512 for two POSTs under $1. Setup permits metadata only.

## Authorization check

The same [predicate](guide.cjs) runs in both live and mock modes. It requires the original migration validation and SDK fingerprint, plus exactly the following two previously observed SHA-256 values in the approval. It hashes the staged bytes without trimming.

| Guide | SHA-256 |
|---|---|
| Two-round direct | `f3cd0efc0828b5fd553ea19a0a7bbb30b0aee804ce3ffa1713482bbcc9cce440` |
| One-round named | `bea6ab9ca01c6bae24fffaa23e85e3c369de037be4ff6d2a90fdfa0551b02d16` |

Only one guide is allowed per proposal. The pilot compares the full staged snapshot against the measured receipt, rereads the draft before Apply and verifies the exact applied snapshot and selected guide hash. The [modified control](evidence/modified.json) adds one trailing space only to the harness copy of a real native mock draft. Host migration validation succeeds, the strict digest check fails and the harness refuses Apply. It never writes that negative fixture into the editor.

## Native offline results

* [Direct](evidence/mock.json) and [named](evidence/named.json) used two and one mock POSTs respectively. Both passed 17/17 tests, 407 independent cases and 80,802 signed pairs on each side of Apply. Both verified, closed, reopened and restored the original workspace. Only the approved implementation and guide changed during Apply.
* [Opaque](evidence/opaque.json) stopped at merged verification after one POST. [No progress](evidence/stalled.json) exhausted recovery admission after one POST. [Insufficient slots](evidence/insufficient.json), [ambiguous use](evidence/ambiguous.json) and [synthetic wrong account](evidence/selector.json) made zero POSTs.
* [Reconciliation](reconcile.cjs) reads the exclusive debit files and checks dispatch sequence, reservations and transport counts. A debit establishes a charged attempt under the local cap. It cannot establish HTTP delivery alone. The two direct POSTs each returned synthetic HTTP 200. Repeated snapshots and a replay count once per attempt and dispatch, independent of the revision epoch. Comparisons require the same attempt and epoch. Actual cost stays null.
* After Electron cleanup the driver rereads the report, computes reconciliation, persists it and checks the resulting file against the journal and debits. [Offline tests](evidence/tests.txt) also replay a completed snapshot and omit evidence on disposable copies. The repeated two-response case totals 34 input and 2 output tokens. Missing attribution produces `attribution-unavailable`, `unknown-usage`, null response counts and no verdict. Unreported cache and reasoning fields stay null.

## Proposed command pending separate approval

SHA-256 of compact approval JSON is `b49d1252f0d23436d8aceb7f647dc0b6a789090df4f3e431fe80824734cbcbab`.

```sh
cd /private/tmp/rose-v4-SvzPwHfw && env -i PATH="/Users/alexvwan/.nvm/versions/node/v24.22.3/bin:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$HOME" TMPDIR="$TMPDIR" /Users/alexvwan/.nvm/versions/node/v24.22.3/bin/node /Users/alexvwan/dev/fdo/scripts/rose-terra-v4-r2/pilot.cjs approved-live --approve-one-terra-v4-usd1-b49d1252f0d23436d8aceb7f647dc0b6a789090df4f3e431fe80824734cbcbab
```
