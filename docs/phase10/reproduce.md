# Reproduce the offline qualification

Use the recorded macOS development checkout, its installed dependencies, staged SDK and built workspace CLI. Start with [the frozen protocol](../../tests/qualification/phase10/protocol.md), its two supplemental protocols and [the original manifest table](oracles.md). Use a trusted checkout and review the fixtures before running. No access token, live provider, GitHub operation, SDK installation or release command is needed. Do not reuse a personal profile.

## Identify the input

The unmodified reference is `f2e6a9399593b974118ac5c2bdbfa75bdb76681d`. This report describes that checkout plus the scoped IPC correction and local qualification files. Check the worktree, including untracked inputs. Run from the repository root. The checkpoint and final build manifests have different main bundle digests. A different renderer filename or hash is a build identity difference to explain before comparing it. Do not replace any manifest with a newly generated one.

```sh
git branch --show-current
git rev-parse HEAD
git rev-parse 'HEAD^{tree}'
git status --short
shasum -a 256 -c tests/qualification/phase10/inputs.sha256
npm run build
shasum -a 256 -c docs/phase10/build.sha256
```

The recorded full build preceded the correction. The final run rebuilt the affected target with `npm run build:main`. The main build includes staging the SDK. The two CLI artifacts were present and verified separately. A development build is insufficient evidence for a signed installer.

## Fixed local lanes

Use a GUI session for Electron. Run the performance probes on an otherwise idle host after the regression lanes finish. Avoid overlapping native launches, benchmark jobs, CI or heavy background work. The test runtime must permit localhost ephemeral ports and the protected Node child process. The feedback harness supplies test-local mocks. A failed bind is a failed prerequisite. Never substitute the network endpoint.

```sh
export FDO_E2E_LIVE_AI=0
unset FDO_FEEDBACK_GITHUB_TOKEN FDO_FEEDBACK_STORE FDO_E2E_EXECUTABLE
Q=tests/qualification/phase10
node scripts/run-jest.cjs --maxWorkers=2 --no-watchman --runTestsByPath $(cat "$Q/focused.txt")
node scripts/run-jest.cjs --runInBand --no-watchman --runTestsByPath tests/components/editor/AiCodingAgentPanel.test.jsx
node scripts/run-jest.cjs --runInBand --no-watchman --runTestsByPath "$Q/corpus.test.js"
D=$(mktemp -d)
env -i HOME="$D" TMPDIR="$D" PATH="$PATH" LANG=en_US.UTF-8 FDO_E2E_LIVE_AI=0 node --test --test-concurrency=2 services/feedback/*.test.mjs services/plugin-mcp/server.test.mjs tests/cli/workspace-cli.test.cjs
npm run test:e2e -- tests/e2e/ai-coding-memory.spec.js tests/e2e/feedback-publication.spec.js tests/e2e/improvement-discovery.spec.js tests/e2e/memory-inspection.spec.js --workers=1 --retries=0 --output="$D/native"
node "$Q/perf.cjs" > "$D/host-samples.json"
node "$Q/native.cjs"
```

Read each exit status separately. The recorded Jest lanes also used `--json --outputFile` with temporary files. The [corpus output](../../tests/qualification/phase10/corpus-actual-v1.json) contains normalized local aliases, with unstable UUIDs and timestamps excluded. Compare `PHASE10_CORPUS` with the frozen JSON. Raw timing samples will differ. Do not regenerate expected outcomes from actuals. Use [the external ledger](oracles.md) for the independent invocations and the original E.1 transport limitation.

The [native driver](../../tests/qualification/phase10/native.cjs) checks the SHA-256 of the repository's feedback-publication fixture before using its private helpers and release scenario in a temporary spec. It resolves helper paths from the checkout and adds host observation and timing. It leaves the original file and its assertions untouched. The rehearsal is a repeat for timing. Count the [additional two-window scenario](../../tests/qualification/phase10/native.probe.cjs) separately. The driver prints `P10_CHECKS`, `P10_UI` and `P10_HISTORY`. It uses an isolated home, local fake services and Electron's test protection environment. Only the explicit mock 201 action in the additional scenario can create a local submission. No test profile should be reused for a real action.

## Verify independent inputs

```sh
(
  cd "$HOME/fdo-review-oracles-phase9" &&
  shasum -a 256 SHA256SUMS &&
  shasum -a 256 -c SHA256SUMS &&
  shasum -a 256 -c previous.sha256
)
for suffix in '' -k1 -k1-precedence -c -discovery -publication -e1 -phase8; do
  (cd "$HOME/fdo-review-oracles$suffix" && shasum -a 256 -c SHA256SUMS) || exit 1
done
```

The Phase 9 manifest itself must hash to `dd66c5fa99d9f0d962dbdf71046d30ac064e23883494528718905ebc8c71ea0a`. Historical `reviewed.sha256` files describe earlier *project* bytes. They do not pin the later F.1 checkpoint. On that checkpoint 15/22 of the Phase 9 project paths match. The two source components, main IPC, native publication test, main bundle, HTML and replaced renderer chunk reflect F.1. All 21 independent bundle files, including that historical list, must still match. The archived screenshot index records both reference images and separate reviewer captures. Compare reference hashes to the repository, not to a new run's variable timestamps and UUIDs.
