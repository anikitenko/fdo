# Rose Terra v3 · optional direct OpenAI pilot

**Prepared offline on 27 December 2026. No live authorization or attempt.** [Approval scope](approval.json) · [Frozen manifest](evidence/manifest.json) · [Native mock](evidence/openai-account/mock.json) · [24 passing controls and evidence checks](evidence/openai-account/tests.txt).

The corrected selector uses service `fdo-sdk-openai-pilot` and account `openai`. A synthetic test intercepts the executable and argument vector and returns an empty result before transport. Fresh reports are under [openai-account](evidence/openai-account/). The previous reports remain intact. Only the broker hash changed in the approval manifest. The new compact JSON approval digest is `4e4a19da1bbd6333066c20c9034da9a24db316376d9e47cc3787de91634622f3`.

Both earlier interruptions remain in their original records. Keep v1, v2 and the registered #147 OpenRouter qualification separate. This experiment earns no credit for the named OpenRouter criterion, unassisted model performance, or longitudinal learning. All changes are confined to this directory.

## Source and build

The detached checkout at `/private/tmp/rose-v3-khJBSkKa` was clean before and after execution. Its SHA matched local main and origin/main. The driver runs outside it. Production main and renderer were built normally. Both preload bundles were built in production mode with minimization disabled because the API-free assistant preload can otherwise become empty. No application code or webpack configuration changed. The renderer issued the two webpack asset and entrypoint size warnings.

| Input | SHA-256 or Git revision |
|---|---|
| Main | `a34dfb00a879f18a16f99e5916b3af25df0505c1` |
| Adaptive manifest | `6e212a931eb130d66ff36907031bbbbefa832b9855e89631d9b2b15e75d843fb` |
| Protocol | `009ae391195432bc2ecbef90cdfa6cf46ba238fa3391703d5efab1fadc5fa2d9` |
| Root lock | `e0b169face5c8cc46848a56b0dd4de73af9aa78bc3116dcd150d1b1fbc49bcad` |
| Nested lock | `6f8f02127cdccb5416d1e96d107dbbaaa67cfe7157a671195f2b6d57d80f6754` |
| All 3,277 dist files | `9651375a8d90c9d63874dcf2efa903b9e5e76adb78d4919823e4e4f428779f5b` |
| Main entry, 16,551,925 bytes | `ee80e4649a8d2ce2bfcd19106ab04c39924f0674717e27d6e370802b8916dba4` |
| Home and IDE preload, 61,017 bytes | `ad82205bb00319b35421443947811e30280e6399d2781d62a9db5c34d5d7252d` |
| Assistant preload, 216 bytes | `65ded27b2148a7465be9f4265d86e41b1b0d4a9707c3938ceb989397d787fcc1` |
| Renderer HTML, 2,295 bytes | `286b3c4d99283287de1e02ef5b905e9e9a46c2e64062303f9133e706f689b0c8` |
| Broker | `37e20900f53529ac898211783a9b4fe5ddfe251ca0b5dc0185b2c14477a44409` |
| Driver | `637e2a5b33412dd422136025829dd9a9db885bfaa6a3a889051a131a53b8efe0` |
| Preflight | `5a7c15e2878758b5cc6346a7a3ed948277aaa372e4c52bd7d16c6403f9a71957` |

The build digest covers compact JSON of sorted dist-relative paths paired with SHA-256 file digests. The adaptive digest covers compact JSON of the manifest. The source checkout must remain clean and exactly pinned. A different build digest stops before registration. Node 24.22.3, npm 11.19.1, macOS arm64, Electron 45.2.1, SDK 1.16.1, TypeScript 7.1.2 and nested registry TypeScript 6.0.3 passed locked installation and dependency checks.

In a disposable profile the home bridge returned an empty assistant list. The editor read the local workspace, issues, evaluation state and memory settings and exposed the test runner. The sandboxed blank assistant had no Electron or Node API. No child preload errors occurred. The fresh trial profile repeats the empty assistant read before any claim. The mock Keychain and offline registry fixtures are enabled. Missing and zero-byte controls cover each preload. A separate native window loaded a nonempty defective preload with an incomplete bridge. Its real home read failed before any slot could be created.

## Native mock evidence

The production OpenAI adapter and SDK serialized both requests. Only outbound fetch was replaced. A random handle and synthetic model metadata drove normal assistant setup. Across the successful run there were four metadata GETs, including retrieve and list during setup. Setup used one host reservation with zero POSTs. Both repairs were Responses streams with model-default effort, storage disabled, automatic SDK selection and regression evidence. Each SDK selection was successful with zero individual API contract blocks. Neither prompt contained the excluded palette or private oracle markers.

| Repair | Host reservation | Adapter bytes | Mock transport UTF-8 bytes | Output limit | Public checks |
|---|---:|---:|---:|---:|---:|
| Partial tenths improvement | 2 | 58,858 | 58,883 | 6,144 | 15/17 |
| Scoped decimal correction | 3 | 33,419 | 33,444 | 6,144 | 17/17 |

The only broker addition to the admitted SDK JSON is the 25-byte Standard tier field. Both sizes are checked, including the final envelope against FDO's 32,768-token text window. The mock receiver measures the final bytes independently. [First debit](evidence/openai-account/mock-debit-1.json) and [second debit](evidence/openai-account/mock-debit-2.json) precede transport, so status is initially null. The report records both 200 responses and two FDO dispatches. FDO reserved 104,565 recovery tokens and left both costs unpriced. The 17 input and 1 output tokens per mock response are synthetic. Actual usage and cost remain unknown.

* The frozen baseline reproduced four failures in 17 tests. The implementation was classified as subject. No tests were attached, no question answered and no hints supplied.
* FDO migrated the starter guide once with automatic approval fingerprint `ca163d93bcbc5281ce65a5e332d8abac08965b9ca40528b66c2c657de8017518`. The host migration validator and staged guide hash constrain this exception. Only `/logic.ts` may change as implementation. The scripted correction exactly matched the applied declaration. No local search selection, host-synthesized correction, fallback or collaborator was observed.
* The seven independent groups passed 384 + 4 + 4 + 3 + 4 + 3 + 5 = 407 cases, seed 160721. Baseline failed four groups. The measured receipt matched the complete baseline and staged hashes. The signed hundredths and thousandths grids each cover 40,401 pairs, giving 80,802 before Apply and another 80,802 after it.
* Apply followed review and an unchanged baseline and version check. All ten other workspace files retained their exact bytes and versions. Staged and applied snapshots matched. Fresh tests passed 17/17. The issue closed after measured manual checks, reopened with historical verification and rolled back to the original snapshot.
* [Two host reservations](evidence/openai-account/insufficient.json) and [ambiguous use](evidence/openai-account/ambiguous.json) both stopped at one metadata reservation with zero repair dispatches, POSTs, Apply actions or workspace changes. [No progress](evidence/openai-account/stalled.json) retained one POST debit. Discarding the first proposal can leave two pending paths with one slot. A second request is never guaranteed.
* An early mock fixture sent only the completed event and FDO saw no streamed text. The final fixture supplies a text delta and a completion. Early development also reproduced the no-progress stop. All were offline. The tests exercise setup POST refusal, first and second debit refusal, missing evidence, admission, forbidden routes, a third send, retained debit after interruption, duplicate claims and tampered bridge controls.

## Proposed authorization

One cold local Rose Calculator issue attempt on the exact pins above. Use the frozen title, expected behavior, scope and oracles in the adaptive protocol. Allow one coding assistant, solo with checks and retry, no fallback, alternate endpoints, tools, media, collaborators or manual implementation input. Allow one metadata-only setup, up to eight model metadata GETs overall and at most two physical inference POSTs to `https://api.openai.com/v1/responses` for `gpt-6.1-terra`. Use `service_tier: "default"` for Standard, `store: false` and omitted reasoning effort for [model-default medium](https://developers.openai.com/api/docs/models/gpt-6.1-terra). Any attempted setup inference stops before transport. Approval would allow only the constrained migration, scoped review and Apply, local checks, close, reopen and rollback described above.

[Official Standard pricing](https://developers.openai.com/api/docs/pricing/) checked 27 December 2026, per million tokens, up to 272,000 input tokens. Input $1, cached reads $0.05, 30-minute writes $1.25, 12-hour writes $2.50, output $5. The local worst-case estimate charges both full input and the higher write rate plus 10% regional allowance. Each POST reserves (112,000 × $3.50 + 8,192 × $5) × 1.10 / 1,000,000 = **$0.476256** in advance. Maximum **$0.952512** under the $1 aggregate cap. No refunds on error or unknown usage. This estimate assumes Standard pricing with no additional surcharges such as private inference. It cannot guarantee a provider invoice.

Retain 96,000 serialized UTF-8 bytes, 32 text messages, 16,000 tokens of framing slack within the 112,000 input estimate, 8,192 output including reasoning, 1,000,000 recovery tokens, 600 seconds active and 720 seconds harness timeout. Tighter host limits still apply. The budget has three FDO reservations, including setup. No production admission code changed.

Only after a separate approval, the driver may exclusively create `~/Library/Application Support/FDO Rose Studies/rose-terra-v3-a34dfb00a879f18a16f99e5916b3af25df0505c1` after both profiles pass their checks. That fixed path survives checkout changes. It holds the flushed attempt record, exclusive pre-send debit files and a sanitized report. A crash or refusal after claim consumes the attempt. Never remove it to retry. In-flight debits alone establish reservation, not receipt by OpenAI. The broker alone would obtain the Keychain item with service `fdo-sdk-openai-pilot` and account `openai` via a private pipe. Only the synthetic handle enters FDO. No credential access, entitlement check or live request was performed. Reconfirm pricing and the approval scope if the pin or terms change.

## Reproduce offline

Use a fresh checkout of the pinned SHA with the driver outside it. The initial build used the following commands in an empty checkout. Existing pinned builds can go straight to the offline checks.

```sh
npm ci --offline --no-audit --no-fund --logs-max=0
npm ls --all --offline --logs-max=0 >/dev/null
npm ls --prefix packages/registry-typescript --all --offline --logs-max=0
node -e 'require("electron")'
npm run build:main
npm run build:preload -- --no-optimization-minimize
npm run build:renderer
```

```sh
pilot=/Users/alexvwan/dev/fdo/scripts/rose-terra-v3
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node --test "$pilot/pilot.test.cjs"
for mode in mock ambiguous insufficient stalled
do
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node "$pilot/pilot.cjs" "$mode" || break
done
```

Mock reports go into unique directories under `artifacts/rose-terra-v3`. A passing negative control means its expected stop was observed. The prepared checkout is temporary. If it is removed, reproduce and compare the complete build before seeking approval for a changed pin.

## One live command pending explicit approval

The suffix is SHA-256 of compact JSON for [approval.json](approval.json). The file describes the requested scope and confers no permission by itself. Do not execute until authorized.

```sh
cd /private/tmp/rose-v3-khJBSkKa && env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node /Users/alexvwan/dev/fdo/scripts/rose-terra-v3/pilot.cjs approved-live --approve-one-terra-v3-usd1-4e4a19da1bbd6333066c20c9034da9a24db316376d9e47cc3787de91634622f3
```
