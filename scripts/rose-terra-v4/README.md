# Rose Terra v4 · offline qualification

**Prepared 27 December 2026. No authorization, credential lookup, live request or live claim.** The [approval](approval.json) describes a proposed single local trial. It grants no permission. This pilot is separate from the frozen OpenRouter qualification and from every earlier Terra attempt. The cause of v3's consumed scope stop remains inconclusive. These scripted runs earn no model or longitudinal learning credit.

## Live scope and limits

The [adaptive manifest](evidence/manifest.json) binds the original title, expected behavior, implementation scope, fixtures, SDK and host. Only `/logic.ts` is an implementation target. The sole additional change permitted is FDO’s automatic starter `/SKILL.md` migration, with the original migration check, SDK fingerprint and exact v3 live hash. No manual hints, attachments, answers, alternate routes, collaborators or tool calls. Use a cold, isolated editor profile, solo with checks and scoped recovery enabled. Review, explicit Apply, fresh tests, verification, close, reopen and restoration operate only on the isolated issue and workspace.

* OpenAI Responses on `gpt-6.1-terra`, Standard (`service_tier: "default"`), `store:false`, omitted effort for [model-default medium](https://developers.openai.com/api/docs/models/gpt-6.1-terra). The broker is byte-identical to v3. It can read only service `fdo-sdk-openai-pilot`, account `openai` via the system security tool's private pipe. The application receives a random handle.
* Three host reservations cover one metadata-only setup and at most two physical repair POSTs. Up to eight allowlisted metadata GETs. Any setup POST is refused before transport. No retry outside FDO’s own scoped recovery. A failed or interrupted attempt stays consumed.
* The original 32,768-token context, 32 text messages, 96,000-byte envelope ceiling, 8,192 reply tokens including reasoning, 1,000,000 reserved recovery tokens, 600 active seconds and 720-second harness limit remain. FDO’s tighter limits still apply.
* [Official pricing](https://developers.openai.com/api/docs/pricing/) checked 27 December 2026. Standard rates up to 272,000 input tokens per request are $1 input, $0.05 cached read, $1.25 for a 30-minute write, $2.50 for a 12-hour write and $5 output per million. Count both full input and the longest write. Reserve (112,000 × $3.50 + 8,192 × $5) × 1.10 / 1,000,000 = **$0.476256 before each POST**. The input bound includes 16,000 framing allowance. Two exclusive flushed debits total **$0.952512** under $1. No refunds on failure. A debit proves reservation alone. Actual cost remains null. This estimate covers one 10% uplift and excludes additional surcharges such as private inference. Recheck terms before approval.

## Offline evidence

| Native mock | Host / POSTs | Result |
|---|---:|---|
| [Direct](evidence/mock.json) | 3 / 2 | 15/17, then 17/17 with the original scoped correction |
| [Named export](evidence/named.json) | 2 / 1 | Subject preserved, 17/17 |
| [Opaque factory](evidence/opaque.json) | 2 / 1 | HTTP 200 followed by blocked/scope before Apply |
| [No progress](evidence/stalled.json) | 2 / 1 | Budget refused the second dispatch |
| [Two host slots](evidence/insufficient.json) | 1 / 0 | Insufficient repair reservations |
| [Ambiguous use](evidence/ambiguous.json) | 1 / 0 | Protected before inference |
| [Wrong account](evidence/selector.json) | 1 / 0 | Synthetic wrong-account store, no outgoing metadata or inference |

The broker observed zero setup inference. Direct adapter/final request sizes were 58,858/58,883 and 33,419/33,444 UTF-8 bytes. The active reply limit was 6,144. The receiver independently measured serialized bytes. All repair POSTs carried automatically selected regression and installed SDK evidence. The controls used the original synthetic fixture, no host-selected correction, and no provider fallback.

Both positives reproduced four failures in 17 cases, passed all seven independent groups (407 cases, seed 160721), matched the staged and applied snapshots and passed 80,802 signed pairs before and after Apply. Fresh tests passed 17/17. Only the implementation and automatically approved guide changed. Protected bytes and versions remained intact. The local issues were verified, closed and reopened with historical evidence. Both workspaces were restored. The negative repair controls verified unchanged versions and bytes. The selector control ended before editor setup.

**Live guide limitation.** The direct two-round mock produced the exact frozen live guide hash. The one-round named mock produced the exact host-approved first-round guide, whose trailing bytes differ. Its offline Apply proves production eligibility under FDO's existing migration rule. The stricter v3 live hash remains pinned. The same one-round bytes would stop before live Apply. No guide normalization or authorization changed.

## Attribution and privacy

The pilot observes the published lifecycle in the isolated Electron main process. Each diagnostic passes the pinned strict production schema before a bounded, exclusive, flushed journal write. Only enumerated phases and reasons are kept. Writes finish before the next lifecycle publication. A malformed event or observer error cannot authorize, reject or retry a repair. The parent validates the files again and atomically replaces its sanitized report, including after cleanup. No prompts, response bodies, raw source, test contents, oracle values or secrets enter the diagnostic journal.

The [opaque diagnostic](evidence/opaque-event-008.json) was written immediately before [blocked/scope](evidence/opaque-event-009.json). Its opaque path matches approved index 1. The provider proposal changed the implementation role from subject to ambiguous at merged verification. Decoded, normalized and staged implementation tags were equal. Guide index 0 came from host migration. Approval identity and content equality were available. The later migration verdict was unreached. Each mock completion reported 17 input and 1 output, with cache, reasoning and actual cost null. A separate synthetic event exercises populated usage. Round 2 of the stalled control retained usage but had dispatch 0. The report separates its terminal snapshot from the last dispatched snapshot. The UI budget refusal and the host's failed/interrupted phase are both preserved.

## Reproduction

The isolated checkout at `/private/tmp/rose-v4-SvzPwHfw` is detached at `2744694d11d8960f773a57f3e78b963effb837ad`. The driver lives outside it. Node 24.22.3 is pinned by absolute path and executable digest. npm 11.19.1, SDK 1.16.1, Electron 45.2.1, TypeScript 7.1.2 and nested registry TypeScript 6.0.3 were verified. Offline npm ci lacked the cached @hono/node-server 2.1.13 tarball. An isolated copy of the matching installed v3 root dependency tree and the locked nested dependency tree passed both offline npm ls checks. All 1,392 root entries and one nested entry were checked against both locks. The pin includes installed package manifest hashes. No packages were downloaded.

Production main and renderer were built from clean source. Preload production minimization was disabled to retain the API-free assistant bundle. The renderer emitted asset and entrypoint size warnings. The tree hash covers all 3,278 files. Both preloads must be nonempty. A throwaway profile reads assistants, issues, evaluation and memory state and the workspace, checks the test bridge and confirms a sandboxed API-free assistant. The fresh trial profile reads the empty assistant list again before any live claim or credential request.

[Offline controls](evidence/tests.txt) include missing, empty and present-but-broken preloads, wrong selector, setup POST, price and physical limits, duplicate claims, privacy and replay. An initial bridge test overlapped the unfinished renderer build. The final run used the complete build. Earlier mock development exposed the need to distinguish a refused round from a completed dispatch. The included reports all match the final driver pin.

The v4 claim is an exclusive directory under `~/Library/Application Support/FDO Rose Studies/rose-terra-v4-2744694d11d8960f773a57f3e78b963effb837ad`. Its identity includes version, full SHA, approval digest and build pins. Never remove it to retry. If the temporary checkout is lost or any digest differs, requalify before authorization. No v3 ledger is consulted.

## Exact pins

| Item | SHA-256 |
|---|---|
| Full dist tree | `b13e25251a395910e9694e988bf7be4dcf1a946b7962a7a4fb297cef7db73abe` |
| Adaptive manifest, compact JSON | `fc9a0d0482d4278233dc1fa0a83e86e7320bdd6c9a1ec3facf67242fd4c5c415` |
| Suite | `689cd666ec590df4650a07257e3b53dc5178f7fb2bdc10610600fbd0d2a2fc5f` |
| Broker | `37e20900f53529ac898211783a9b4fe5ddfe251ca0b5dc0185b2c14477a44409` |
| Driver | `94b45bce75355e067c189700591a9c1e2d1c09159e483ab554b1c2553bc2cd41` |
| Preflight | `efce5702704e3afb016349bc256dbb01e567066efaf826902fe0078c94deee52` |
| Lifecycle | `fb092256e94bbb19c77477f5169d6a41a2286973f1141ea9f9f31fb462458c6d` |
| Offline controls | `b9f182ae4fba2fe2f2d115dbb65c035760e1ae7a679c240c5530c7622456a8d6` |
| Approval, compact JSON | `90303cac37f14ab68d1a44386060547de377d24de5557c7055f04391e90ea11e` |

The complete component hashes and selector are in [approval.json](approval.json). The [offline qualification script](qualify.cjs) only creates new evidence files with exclusive writes. It cannot overwrite this evidence. The standalone test command checks the preserved reports and includes a disposable native preload control.

```sh
cd /private/tmp/rose-v4-SvzPwHfw && env -i PATH="/Users/alexvwan/.nvm/versions/node/v24.22.3/bin:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$HOME" TMPDIR="$TMPDIR" /Users/alexvwan/.nvm/versions/node/v24.22.3/bin/node --test /Users/alexvwan/dev/fdo/scripts/rose-terra-v4/pilot.test.cjs
```

## One proposed live command, pending separate approval

```sh
cd /private/tmp/rose-v4-SvzPwHfw && env -i PATH="/Users/alexvwan/.nvm/versions/node/v24.22.3/bin:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$HOME" TMPDIR="$TMPDIR" /Users/alexvwan/.nvm/versions/node/v24.22.3/bin/node /Users/alexvwan/dev/fdo/scripts/rose-terra-v4/pilot.cjs approved-live --approve-one-terra-v4-usd1-90303cac37f14ab68d1a44386060547de377d24de5557c7055f04391e90ea11e
```
