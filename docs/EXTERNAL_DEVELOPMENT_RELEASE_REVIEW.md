# External plugin development release review

**Decision: hold production promotion pending release-environment acceptance.** Reviewed main at `37680d2` plus the remediation in this change. The local gates exercise a real editor, Git repositories, CLI subprocesses and MCP stdio. Registry identity and release authorization use test fixtures.

## Architecture and trust

An editor window authorizes its own checkout through a native directory picker. Electron validates the sender frame, selected root and Git configuration before dispatch. Monaco reconciles disk snapshots with editor models. The optional assistant receives reviewable, bounded Git context. CLI commands share build, metadata, compatibility, test and publishing policy code through host adapters. MCP runs independently of Electron, with one operator-selected workspace per process. It projects a fixed set of starter inputs into temporary staging and invokes the CLI. Its privileged tool responses end the request without issuing a reusable approval.

The workspace CLI packages unsigned development source. A separate signing path checks the selected developer identity and signs the reviewed files. Runtime installation and registry submission have independent verification requirements. The external factory owns repository and PR orchestration. None of the local development checks requires a model provider.

## Remediation

| Finding | Change and verification |
| --- | --- |
| An unreadable or invalid .fdoignore silently removed operator exclusions from packaging | Only an absent ignore file is optional. The CLI regression verifies the command fails and creates no archive when the exclusion file is invalid. |
| Host memory could grow with plugin test output | The shared test runner counts stdout and stderr together and terminates the child above 2 MiB. Structured report reads check file identity, type, link count and size. The CLI regression checks a failed, bounded JSON response. |
| A hard-linked source file could expose data shared with another directory through editor text import | Check link count on the open file descriptor. A filesystem fixture covers snapshot rejection. Legitimate hard-linked source now needs an independent copy. |
| Saving into a signed root could create directories before rejection | Check the signature before creating missing parents. The regression verifies the destination directory stays absent. |
| Sustained watcher events could indefinitely postpone reconciliation | Deliver batches on a fixed 180 ms window from the first event. Fake-clock coverage checks delivery under continued edits and cancellation on close. |
| Jest discovered the CLI contract file but its tests registered only with the Node runner | Register the same tests with the active runner. The full-suite CI job now builds the CLI and export assets before Jest. All nine cases passed under Jest and standalone Node. |
| MCP-only changes missed protocol CI | Trigger the workspace workflow for server changes, type-check the adapters, exercise stdio on Unix and run the documentation catalog test on Windows. Workspace authorization requires no-follow support. |
| The sample tooling pin predates its linked development guide and revised signing workflow | Pin the sample to reviewed main. Update it again after remediation lands. The external-agent guide also scopes repository instructions to the operator's task. |

The changes preserve CLI schema v1, IPC request shapes, MCP names and released host contracts. The test output limit and text-file link policy are intentional compatibility restrictions. No architectural consolidation was needed for these corrections.

## Verification record

| Local command or suite | Observed result |
| --- | --- |
| `npm run test:unit -- --maxWorkers=2 --silent` on macOS, Node 24.22.3 | 509 suites passed, 5,496 tests passed, one skipped in 257.419 s. The earlier sandboxed full run was stopped after native watcher and loopback denials. |
| `npm run check:host-contract`, `npm run registry:check-policy` | Released compatibility baselines and registry policy matched. |
| `node scripts/build-workspace-cli.cjs`, `node scripts/build-web-export-assets.cjs`, `node --test tests/cli/workspace-cli.test.cjs` | 9 passed with Node 24. Includes scaffolding, build, tests, deadline, cancellation, compatibility errors, redaction, artifact corruption, unsigned rejection and standalone ZIP. |
| `node --test services/plugin-mcp/server.test.mjs` | 3 passed. Includes catalog and SDK resources, authorized operations, unapproved access, privileged refusals and cancellation followed by workspace reuse. |
| `node_modules/.bin/tsc --noEmit --skipLibCheck --types node --target esnext --module nodenext --allowImportingTsExtensions services/plugin-mcp/*.mts` | Passed. `npm run lint` only prints a message. There is no configured root lint gate. |
| `npm run test:unit -- --runInBand` with native Git, watcher, IPC, archive, signing, registry lifecycle, capability settings and GitOps verification suites | 8 suites, 84 passed using the OS watcher. Covers real Git operations, conflicts, unavailable Git, protected paths, fixture signing, revocation and tampering. |
| Focused Source Control, toolkit, starter, scaffold, preview, AI extension, Git IPC, watcher and Git service suites | Initial restricted run had 97 pass and one native-watcher failure. The native suite passed with OS event access. Toolkit tests exercised each declared template. |
| `npm run test:ai:isolation` | Passed with native sandbox access. The nested sandbox could not initialize this check. |
| `npm run test:e2e -- tests/e2e/git-workspace.spec.js tests/e2e/external-service-monitor.spec.js --workers=1` | Both passed in 19.3 s. Exercised disk edits against dirty Monaco content, staging and committing, keyboard focus, panel width, light theme, long paths, 100 change rows, errors and runtime backend interaction. |
| `FDO_E2E_LIVE_AI=0 npm run test:e2e -- tests/e2e/cli.spec.js tests/e2e/live-ui-workspace.spec.js tests/e2e/ai-coding-agent.spec.js --workers=1` | 26 passed. Includes profile isolation, CLI deployment with preserved grants, failure recovery, concurrent deploys, independent preview sessions and simulated assistant operations. |
| Service-monitor verify workflow commands on a temporary checkout | Empty capability assertion, publishing preflight, compile, all three tests, package and independent CLI digest comparison passed. The SDK reported its expected filesystem logging fallback under restricted test permissions. |

The production Webpack build (`npm run build`) passed with two renderer size warnings. Desktop signing and both export UI/CLI checks passed using isolated profiles. The standalone browser test initially lacked Playwright Chromium. Rerunning with `PLAYWRIGHT_BROWSER_CHANNEL=chrome` exercised the exported server, browser actions and encrypted state across restart successfully. These checks ran directly on the host. Docker deployment remains an external acceptance step.

## Release checklist and remaining risk

1. **High impact, environment-dependent.** The release template targets the named fdo-plugin-signers group and requires a protected main ref. Verify environment reviewer rules, protected-main restrictions, signing runner group restrictions and registry ownership on the deployed services. Exercise an unauthorized submission and an authorized release in staging. The sample PR job uses a hosted runner, read-only repository permissions and no persisted checkout credentials. Repository YAML alone cannot establish the external controls.
2. **Medium.** Run hosted Windows, macOS and Linux jobs on the accepted SHA and update consumers to a tooling pin containing these fixes. Use disposable OS-isolated workers for untrusted plugin code. A Node permission configuration is insufficient as the only boundary for hostile dependencies.
3. **Medium.** Exercise any advertised live factory or assistant integration with a disposable repository and scoped forge identity. Local template and CLI tests cover the development contract. Warp Factories, authenticated coding agents and remote PR orchestration were not run.
4. **Low.** Review renderer asset-size warnings and measure interactive latency on representative production repositories. The 100-row interaction and watcher test are functional checks. No throughput, memory or screen-reader benchmark was performed.
