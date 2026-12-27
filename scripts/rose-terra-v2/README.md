# Rose numeric verification · offline pilot v2

This mock-only pilot runs native Electron against a complete production build. The v1 pilot, original interrupted study and frozen protocol are separate. Neither provider is contacted. The HTTP handlers accept a disposable synthetic identifier and return in-memory metadata and replies. No credential retrieval or live mode exists here.

## Results on 27 December 2026

Base commit `4366492cdfcbdf1e6a0d58b314453b3edd5a2d02` plus the uncommitted role patch and regression tests. The report field `sha` identifies the base. The implementation fingerprint is `4a57261090ad86df3f50a04bf2eb834457097053748485b3e8fa1d60139e9dd7`. The new manifest is `6e212a931eb130d66ff36907031bbbbefa832b9855e89631d9b2b15e75d843fb`. No study was registered. Node 24.22.3, Electron 45.2.1, macOS arm64, SDK 1.16.1 and TypeScript 7.1.2 with nested registry parser 6.0.3. Both locked dependency trees were copied from the isolated npm ci installation and npm ls passed.

| Profile | Verified observation |
|---|---|
| [Companion mock](evidence/mock.json) | The original fixture classified the implementation as subject. Two synthetic OpenRouter Free responses took public checks from 13/17 to 17/17. Independent verification passed all 407 cases. Both 80,802-pair grids passed. Fresh tests passed 17/17. Verify and close, reopen with historical proof and baseline restoration succeeded. |
| [Ambiguous control](evidence/ambiguous.json) | An additional verification helper used the same import opaquely. The original tests stayed byte-identical. The host rejected the ambiguous target before any POST. No Apply, file changes or file version changes. |
| [Terra budget control](evidence/terra.json) | The editor accepted the subject role. Metadata-only setup consumed one FDO reservation. Guide resume required two pending slots with one available. No POST, Apply, file changes or file version changes. |

The companion uses the frozen Rose limits. The direct Terra control retains v1's two host reservations and separate $1 estimate. It cannot progress at this pin. No budget was raised. The companion saw the SDK evidence header and regression evidence in both POST bodies. The selector reported zero individual API contract blocks for the arithmetic task. The two automatic guide approvals accompanied a validated starter guide migration. Only /logic.ts changed as implementation. The applied snapshot matched the staged bytes exactly, including the guide. The harness separately checks the migration against the host approval fingerprint.

Both companion responses are scripted. The first reversed the operands and retained failures. The second supplied a complete numeric correction in the requested declaration format. No host synthesis selection was reported. Token counts from the mock are synthetic. Only mockVerified can earn a mock pass. The success field stays false for live qualification. No claim about unassisted model performance, OpenRouter availability or the learning threshold follows.

During development the full starter uncovered a false rejection of a direct browser method call. Earlier mocks also stopped on a missing renderer variable, incomplete source, a correction with the wrong scope, or an extra test module that changed the public count. Those were mock development failures. The final control uses a separate helper and preserves the original 17 checks.

## Reproduce

Use the patched checkout at the base commit. The pilot verifies that the registered fixture and protocol paths and lockfile are unchanged. Run each command separately in the same directory.

```sh
npm ci
npm ls --all >/dev/null
npm run build
node --test scripts/rose-terra-v2/preflight.test.cjs
node scripts/rose-terra-v2/preflight.cjs
npm run test:unit -- --runInBand --runTestsByPath tests/unit/{numeric-verification,protected-verification,domain-synthesis,algorithm-synthesis,ai-coding-agent-single-file-apply,ai-workspace-apply,plugin-issue-repair-task,plugin-issue-verification,repair-flow,repair-history,repair-observations,ai-gateway-tasks,workspace-repair-scope,independent-verification,registry-verification-watch,structured-repair}.test.js
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node scripts/rose-terra-v2/pilot.cjs mock
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node scripts/rose-terra-v2/pilot.cjs ambiguous
env -i PATH="$PATH" HOME="$HOME" TMPDIR="$TMPDIR" node scripts/rose-terra-v2/pilot.cjs terra
```

Results are written to unique directories under artifacts/rose-terra-v2. A zero exit for a control means that its expected refusal was verified. Missing or empty preload blocks setup. The bridge is checked again before assistant configuration.

The numeric proof accepts a limited arithmetic grammar and follows constant bindings, direct literal-array iteration without escapes, and literal-bound unit-step loops up to 10,000 iterations. It does not execute user code. Unsupported aliases, possible intrinsic escapes, unknown operands and mixed uses remain conservative. Static checks cannot establish arbitrary JavaScript runtime purity. Use a fresh clean merged SHA and recheck the complete build and manifest before considering a separately authorized live registration.
