# Rose Terra v1 · blocked before credentials

Optional direct OpenAI experiment for FDO `4366492cdfcbdf1e6a0d58b314453b3edd5a2d02`. No live run authorized or performed here. This experiment has its own output tree and does not qualify the named OpenRouter route in #147, #150 or #151. Preserve the original interruption in the denominator. No inference about longitudinal learning follows from this experiment.

## Reproduction on 27 December 2026

The registered study `rose-4366492c-20261227-qeelhwkw` stopped at live.cjs line 367. The two documented webpack commands omit build:preload. The clean checkout lacked dist/main/preload.js, which src/main.js loads and src/preload.js uses to expose window.electron. On the same build the document was complete and the Electron bridge was absent in all three synthetic probes. There were zero main-process provider requests. The original driver dereferences window.electron.settings.ai before either settings method. Its original exception text is unavailable.

Adding only npm run build:preload restored the bridge. The mock results below are from isolated Electron profiles with no real provider traffic. The initial Node-side OpenRouter metadata check in the original study is separate.

| Synthetic case | Last operation | Mock HTTP | FDO reservations |
|---|---|---|---:|
| Valid OpenRouter catalog | getAssistants passed | Two key checks and two catalog GETs | 0 |
| Free model absent | addAssistant failed at catalog inspection | One key check and one catalog GET | 0 |
| Direct OpenAI | getAssistants passed | One model retrieval and one list GET | 1 |

Settings calls reserveLiveAiTestRequest before verifyConnection. The merged OpenAI client uses models.retrieve, then discovery lists models. The pilot counts every GET separately, preserves the host debit and counts only attempted inference POSTs as inference. A separate adapter test drives FDO's real Responses adapter and SDK into a synthetic transport. Its single repair POST and synthetic usage do not come from a Rose repair.

## Frozen scope blocker

The [mock profile report](mock-report.json) shows four failures among 17 public tests, activated 407-case suite, automatic decimal test selection and confirmed brief. FDO then displayed “Protected verification inputs cannot be repaired (/logic.ts, ambiguous)”. There were two more model list GETs, no SDK evidence selections, guide approvals, repair dispatches, inference POSTs or writes. Protected files matched and the workspace was restored.

The role check in src/utils/ai/gateway/repairTasks.js:117–121 requires the subject role. The original decimal regression fixture alone produces four unresolved comparisons and one unresolved use under protectedVerification.js. Examples include computed expected values and a nested Number.isNaN assertion. fixture.cjs isolates that evidence. The complete Electron workflow independently confirms the same role. Live mode stops before Keychain access. Approval alone cannot remove this blocker. A separately reviewed host change and a newly pinned pilot would be necessary to proceed without weakening protection. No original fixture, scope, permission or role is overridden.

Suite activation earns no private pass. The 407 independent cases, both 80,802-pair grids, scoped Apply, fresh public tests, close, historical reopen and post-Apply rollback were not reached. The parity test compares the retained workflow blocks against the registered driver. Report host search and synthesis separately from model-only success.

## Proposed limits

One editor profile, solo, one assistant, no fallback, no collaborators. The original retry preference remains on but there is only one repair reservation after setup. No transport replacement or relaunch. Maximum two host reservations, one configuration and one repair. At most one inference POST per phase. Up to eight model metadata GETs total. Keep 8,192 output tokens including reasoning, 600 seconds active, 720 seconds harness wait and the original 1,000,000-token recovery ceiling. All lower pilot bounds also apply.

[Official Terra model card](https://developers.openai.com/api/docs/models/gpt-6.1-terra) and [pricing](https://developers.openai.com/api/docs/pricing/) checked 27 December 2026. Standard per million tokens is $1 input, $0.05 cached input, $1.25 for 30-minute cache writes or $2.50 for 12-hour writes, and $5 output. Medium is the documented default. This FDO version's capability mapping does not flag GPT-6.1 as reasoning-capable. Saving a separate reasoningEffort property failed schema validation. The accepted defaultThinkingMode preference does not force an explicit API effort. The mock wire omitted effort. The broker allows only omission or medium. Real entitlement, credential availability and wire behavior remain unverified.

Proposed aggregate admission cap is $1 for the trial. For each POST allow 96,000 serialized UTF-8 bytes of text-only input with at most 32 messages, reserve 112,000 input tokens including framing slack and 8,192 output tokens. This stays below the 272k long-context threshold under the estimate. Reserve both full input and the higher cache-write rate, plus a 10% regional allowance. Each debit is (112000 × 3.50 + 8192 × 5) × 1.10 / 1000000 = $0.476256. Two cost reservations total $0.952512. Retain reservations on errors and missing usage. This is a conservative local estimate, not a provider spending guarantee. Recheck pricing and standard project tier before future authorization. No tools, media, priority tier, alternative endpoints or redirects are allowed. The in-memory main-process broker alone would read fdo-sdk-openai-pilot for the current macOS account. FDO settings and SDK receive only a random handle. No credential was accessed to develop or test this pilot.

## Commands

Run from the development repo with Node 24.22.3 on macOS arm64. Keep pilot scripts outside the isolated checkout. The pin expects Electron 45.2.1, SDK 1.16.1, registry TypeScript 6.0.3 and root TypeScript 7.1.2. The exact manifest is abf7e3fc1c95cfdc5d976d0a77dbd705f6612528bf437a97d71db9b2eb301cb3. No study registration or phase147 write is needed.

```sh
set -e
pilot="$PWD/scripts/rose-terra-v1"
checkout="$(mktemp -d /private/tmp/rose-terra-v1-XXXXXXXX)"
git clone --local --no-hardlinks --no-checkout . "$checkout"
cd "$checkout"
git checkout --detach 4366492cdfcbdf1e6a0d58b314453b3edd5a2d02
npm ci --no-audit --no-fund
npm ls --all >/dev/null
npm run build
test -s dist/main/preload.js
test -z "$(git status --porcelain)"
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node --test "$pilot/pilot.test.cjs"
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node "$pilot/setup-mock.cjs"
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node "$pilot/pilot.cjs" mock
```

Expected mock exit 0 means the protected-scope stop was reproduced. It awards no repair credit. For a missing-preload negative control use a separate clean checkout with just build:main and build:renderer and run setup-mock.cjs only. That check must return nonzero at bridge.

Proposed live command only after separate approval and resolution of the blocker. This version refuses it on the pinned SHA. Never replace the original study, retry a failed trial, delete the live directory to unlock another attempt or interpret a mock as approval.

```sh
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node "$pilot/pilot.cjs" approved-live --approve-one-trial-usd-1
```
