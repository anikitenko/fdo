# Rose qualification 2.0.0 · readiness decision

**STOP before enrollment.** Zero live inference, zero real credential access, no live authorization. The [registration](PROTOCOL.md) and [machine-readable manifest](protocol.json) stand separately from every earlier registration. Their paired controls are prospective study preparation only. Source, existing records and production settings remain unchanged.

| Pin | Value |
|---|---|
| Detached production SHA | `2744694d11d8960f773a57f3e78b963effb837ad` |
| Protocol JSON SHA-256, file bytes | `b8cf6d309e7b76a118b70ccffa9482a067db966e461652182e4ba27d923ac424` |
| Protocol text SHA-256 | `5459d0193a82f767bb84cd215d44cbb2181aa98db0d1bb9ad579a3821721071e` |
| Adaptive manifest, compact JSON | `fc9a0d0482d4278233dc1fa0a83e86e7320bdd6c9a1ec3facf67242fd4c5c415` |
| Production dist tree | `b13e25251a395910e9694e988bf7be4dcf1a946b7962a7a4fb297cef7db73abe` |
| SDK 1.16.1, frozen suite file | `689cd666ec590df4650a07257e3b53dc5178f7fb2bdc10610600fbd0d2a2fc5f` |
| Active contract revision | `93a398af6d7f3a97d192eefea53282d63b9589f1917461d2663add1dee878a8e` |
| Native Codex 0.180.0 arm64 | `80203a1d83c9e8ec14ae4089f33adc3cd0d9df1007498cb129f14b2fe811316c` |

[Exact file digests](SHA256SUMS) include the [preflight](evidence/preflight.json), [audit](evidence/tests.txt), control sources, reports, launch receipts and debit records. No live result is asserted by a scripted answer. The checksum list is a tamper-evident seal when checked against the separately delivered hash, without a signing key.

## Independent blockers

1. **CLI effort.** The PATH binary 0.172.0 (SHA-256 `f30a99714dc984876864239ef60563949b1e21421a7c9180422f51fd39186bc6`) omitted Astra from its bundled list. The explicitly pinned 0.180.0 binary in the JetBrains ACP installation passed the [FDO native resolver](../../src/utils/ai/codex/codexCli.js), advertises --effort and lists gpt-6.3-astra with medium available and low default. A read of only nonsecret model catalog metadata from the local 0.180.0 cache (2026-12-27T12:58:07Z) showed a medium default. Neither authenticates this isolated route. [FDO's picker](../../src/utils/ai/codex/codexModels.js) retains model names without effort levels. [The isolated launcher](../../src/ipc/ai_coding_agent.js#L578) forwards --model and omits --effort and model_reasoning_effort even when the assistant is created with Medium. [Isolation](../../src/utils/plugins/security/pluginAssistantIsolation.js#L46) does not inherit ordinary user configuration. A default is unsafe here. Require a supported, sealed way to set and verify the exact effective value, plus a proven service output bound if claimed. See [Codex models](https://developers.openai.com/codex/models) and [configuration](https://developers.openai.com/codex/config-reference).
2. **CLI recovery parity.** With the same initial evidence and scripted first answer, the second CLI stdin had SDK and a decimal path but neither registered regression block nor focused evidence. Both the FDO marker vector and native executable checked this. The mock refused the second answer. The stalled case also attempted a second exec while direct OpenAI stopped after one POST. This demonstrates a parity failure under the frozen gate. It does not establish the cause, absence of all meaningful context, or a model quality difference. Investigate the CLI recovery/validation path without relaxing the gate or adding manual hints.
3. **CLI attribution.** The [dispatch recorder](../../src/ipc/ai_coding_agent.js#L2383) excludes CLI. The [CLI return path](../../src/ipc/ai_coding_agent.js#L2420) exits before the Responses completion observer. Even with synthetic turn usage, dispatch stayed zero in the CLI diagnostics and FDO recorded no provider response usage. The independent native receipts count launches. They cannot prove physical inference, resolved identity, usage or per-response lineage. CLI implementation tags did match within the ready snapshot. Require independent per-launch linkage and usage reconciliation or mark unavailable. Do not infer unassisted credit.
4. **Direct API and authorization.** [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) supports Medium on Responses and currently defaults to it. FDO emitted the exact requested model and store false but no explicit effort. The offline [broker](luna.cjs) pins effort and Standard after FDO serialization and rechecks the full envelope. Native settings alone are not proof. A future live broker must enforce these controls, one-time slots, redaction, cancellation, route and usage verification. Both account entitlements are unknown. A real launcher, subscription controls, separate spend approval and renewed offline evidence remain prerequisites.

No production files changed. The broker approach shows a path for Luna without modifying production. A conclusion that both integrations need no changes is unsupported. Resolve the three CLI gaps with separately reviewed instrumentation or production fixes, then version and seal successor evidence. No live authority transfers.

## Native offline evidence

Isolated Electron 45.2.1 on macOS arm64 used the pinned production build, real editor, recovery workflow, public test process, independent verifier and rollback. Only external model transports were synthetic. A compiled native stub handled capability, mock status, picker and exec under the host's sandbox. The direct SDK used in-memory metadata and SSE. The E2E naming of FDO's budget flags enables host accounting only. Each control used new scratch homes, offline registry and mock keychain. The two columns may run concurrently offline. The registered live order is sequential.

| Control | CLI mock exec count and outcome | Direct mock POST count and outcome |
|---|---|---|
| Named binding | [1 verified](evidence/astra-named.json) | [1 verified](evidence/luna-named.json) |
| Partial then correction | [2 interrupted](evidence/astra-mock.json) | [2 verified, 15 → 17](evidence/luna-mock.json) |
| No progress | [2 interrupted](evidence/astra-stalled.json) | [1 budget stop](evidence/luna-stalled.json) |
| Unavailable model | [0 refused](evidence/astra-unavailable.json) | [0 refused](evidence/luna-unavailable.json) |
| Ambiguous verification use | [0 protected](evidence/astra-ambiguous.json) | [0 protected](evidence/luna-ambiguous.json) |
| Insufficient slots | [0 refused](evidence/astra-insufficient.json) | [0 refused](evidence/luna-insufficient.json) |
| Changed guide copy | [1 denied](evidence/astra-modified.json) | [1 denied](evidence/luna-modified.json) |
| Opaque export | [1 scope stop](evidence/astra-opaque.json) | [1 scope stop](evidence/luna-opaque.json) |

All three positive completions rose from 13/17 to 17/17, measured 407/407 before Apply and reran 407/407 on applied source, with 80,802 signed pairs on each side, Verify/close, historical reopen and restoration. The named staged hash was identical across adapters, `a275e864838d4a04af0ffd8d314ec95162ac7088e228c8953c382f572094e6ae`. All workspace controls restored baseline. No unapproved writes, protected changes, duplicate host dispatches or dropped journal entries were observed. The named case had one CLI reservation and one exec versus two API reservations, four metadata GETs and one POST. The direct two-round mock reserved 95,252 microdollars and reported 34 synthetic input and 2 output tokens. CLI zero under reservedMicros means no API debit. Actual cost is null on both. No conclusion about hidden live calls follows.

The [20 audit tests](audit.test.cjs) check recorded outcomes including failures. The native matrix exits 1 because two CLI controls exit 2. [Development history](evidence/development.json) also retains the 28 earlier scratch control summaries and report digests. Seven interrupted during fixture development, including a missing CLI answer format, an invalid assumption about CLI event counts, a receipt-format change during a control, an overly narrow metadata error assertion and repeated recovery evidence stops. These do not enter live denominators.

## Historical ledger

The [original protocol](../../tests/longitudinal/adaptive/protocol.json), study rose-4366492c-20261227-qeelhwkw and all earlier denominators remain intact. Original openrouter/free interrupted locally during setup, zero inference POSTs, unsuccessful, Codex never launched. The amendment identifies a missing preload. The original report lacked an underlying exception. No judgment of free model quality follows. Terra v3 remains a separate one-POST scope stop without Apply or conclusive attribution. [Terra v4-r2](https://github.com/anikitenko/fdo/issues/147#issuecomment-8120641721) remains a separate one-POST verified pilot, with the original unassistedModelVerified false. Exact local report digests are in the manifest. Neither pilot counts for this pair. The [longitudinal threshold](https://github.com/anikitenko/fdo/issues/147#issuecomment-8116330008) remains unmet, with late final learning and recovery both 160/160. Keep #147, #150 and #151 open.

## Commands and future approval scope

Run from the repository root. The native checks require the original detached build at /private/tmp/rose-v4-SvzPwHfw and the pinned macOS tools. A different directory containing identical pins can be passed to preflight.sh or as argument three of run.sh. Replays write fresh scratch results outside the sealed folder.

```sh
cd scripts/rose-qualification-r2
shasum -a 256 -c SHA256SUMS
node --test audit.test.cjs
sh preflight.sh
# Expected STOP, exit 2. Offline controls only below.
sh run.sh named astra
sh run.sh named luna
sh matrix.sh
```

Proposed future interface only, deliberately unavailable here. Do not run the old pilot, a standalone model prompt or a credential probe. A successor must replace both placeholders with independently reviewed hashes and require one authorization bound to both, the production SHA, UTC anchor and both separate limits.

```text
rose-pair preflight --manifest <successor-sha256> --executor <executor-sha256> --metadata-only
rose-pair run --manifest <successor-sha256> --executor <executor-sha256> --order luna,astra --luna-cap-micros 100000 --astra-subscription-execs 2
```

First seek separate metadata-only permission for the designated OpenAI pilot selector and a disposable, authorized Codex subscription profile, limited to status and model availability. Never run verifyCodexModelAccess. Only after clearing all stops, request one nonrenewable pair with Luna in [T,T+15 min) and Astra in [T+20,T+35 min), one trial each, maximum two repair requests each. Direct authorization covers up to eight metadata GETs total including preflight and two Standard POST attempts under **USD 0.10** at the [official rates](https://developers.openai.com/api/docs/pricing). Codex authorization covers at most two subscription repair execs with no paid overflow or API key. Include only the frozen synthetic task, permitted review actions, redacted local audit and teardown. No separate retries, study replacement, external publication or longitudinal use.
