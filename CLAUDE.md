# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

FDO (Flex DevOps) is an Electron + React desktop app for building, signing and running DevOps plugins. It includes a Monaco-based plugin IDE, an AI Coding Assistant, a Live UI editor and an `fdo` CLI. Plugins are written against the separate [`@anikitenko/fdo-sdk`](https://github.com/anikitenko/fdo-sdk) package.

## Commands

Requires Node.js 24.11+ (`.nvmrc` is 24). Install with `npm ci`.

```bash
npm run dev                  # clean dist, watch main/preload/renderer, launch Electron
npm run build                # production build of all three bundles into dist/
npm run package              # build + electron-builder into release/ (never publishes)

# Jest (unit + component)
npm run test:unit                                                      # everything, no build
npm run test:unit -- tests/unit/fdo-cli.test.js --runInBand            # one file
npm run test:unit -- tests/unit/repair-flow.test.js -t "name pattern"  # one test

# Playwright against real Electron: run `npm run build` first
npm run test:e2e -- tests/e2e/cli.spec.js --workers=1 --retries=0      # one spec
npm run test:e2e -- tests/e2e/cli.spec.js -g "name pattern"            # one test
npm run test:e2e:ci                                                    # deterministic CI suite
npm run test:e2e:fixtures:matrix                                       # SDK fixture runtime matrix

# Other suites
npm run test:evals           # typed evaluation suites (tsc + node --test)
npm run test:repair-hard     # offline adaptive-repair benchmark checks
npm run test:learning        # offline longitudinal study checks
npm run test:design          # build and test the component gallery
npm run check:dependencies   # audit used by CI; run when dependencies change
npm run check:host-contract  # compare the plugin host contract with released baselines
npm run website:check        # static site in website/ (preview: website:dev)
```

- `npm test` runs a full build first through `pretest`. Use `test:unit` while iterating.
- Always run Jest through the npm scripts or `node scripts/run-jest.cjs`. The wrapper sets `--experimental-vm-modules`, which Babel 8 and TypeScript 7 need.
- E2E tests run whatever is in `dist/`. Rebuild after source changes, and never rebuild while Electron tests are running. The first run also needs `npx playwright install chromium`.
- On Linux, wrap Electron tests in `bash scripts/run-linux-e2e.sh <command>` for Xvfb and an isolated keyring.
- `npm run lint` is a placeholder that always passes. It is not evidence of anything.
- `test:ai:live*`, `*.live.spec.js` and the benchmark `--openrouter` / `--codex` modes call real providers and can spend credits. Do not run them without explicit authorization.

## Architecture

### Processes and entry points

| Process | Entry | Notes |
| --- | --- | --- |
| Main | `src/bootstrap_main.js` → `src/main.js` | The bootstrap handles `fdo mcp` and picks the `--profile` userData directory **before** importing `main.js`. Modules that read Electron paths on import depend on this order. |
| Preload | `src/preload.js` | The only bridge; exposes `window.electron`. |
| App renderer | `src/renderer.js` → `App.jsx` | One bundle with hash routes: `/` (`Home.jsx`), `/editor`, `/live-ui`. |
| Plugin UI | `src/renderer_plugin_host.js` | Separate bundle, mounted inside a sandboxed `srcdoc` iframe created by `components/PluginContainer.jsx`. |
| Plugin backend | `utilityProcess.fork` in `src/utils/plugins/runtime/PluginManager.js` | One worker per plugin, with a filtered environment and its granted capabilities. |

The app also registers `static://` and `plugin://` protocols in `src/main.js`, and runs SQLite stores (chat, notifications, observability, coding memory) in worker threads under `src/utils/persistence/*Worker.cjs`.

**Adding an IPC call** touches three places: a channel in `src/ipc/channels.js` (names are prefixed by `withPrefix`), a handler in `src/ipc/*.js` registered from `main.js`, and a method in `src/preload.js`.

`src/utils/README.md` is the directory map for shared code and says where new modules belong. Import modules directly, since there is no barrel file. Many utilities use Electron or Node APIs and are unsafe to import in a renderer.

### Webpack output matters at runtime

Main-process code runs with `__dirname` pointing at `dist/main`, not at its source folder. Workers, helper `.cjs` files and runtime dependencies (esbuild, TypeScript, the SDK, Playwright) reach `dist/main` through explicit copy rules in `webpack.main.config.js`. Packaged builds also need them in `asarUnpack` / `extraResources` in `package.json`. A new worker or a new runtime dependency usually has to be added to those lists, or it works in tests and fails in the app.

### Plugin model and trust boundary

- Capabilities are deny-by-default and enforced by the host (`src/utils/plugins/security/`), not by the SDK. Networking needs the base capability, a transport capability and a matching scope. Plugins can write only under `PLUGIN_HOME`.
- Privileged filesystem, process, SSH, Git and credential operations are mediated, scoped and audited by the host (`src/utils/hostServices/`, `src/ipc/hostServices.js`).
- Plugins are compiled, signed and then registered. New installs start inactive with no grants; updates keep existing grants.
- Renderer code must not import `@anikitenko/fdo-sdk/dist/...`. Use SDK root exports, or read bundled SDK artifacts through main/preload. See `docs/SDK_HOST_BOUNDARY.md`.
- `contracts/plugin-host.json` is the source of truth for host API, handshake and capability-schema versions. These are independent of the FDO and SDK package versions; an SDK upgrade alone does not bump them. Read the decision table in `docs/PLUGIN_HOST_CONTRACT.md` before changing it.

### CLI

There are two CLIs. The desktop `fdo` command runs inside Electron (`src/utils/system/fdoCli.js` and `cli*.js`); after a build, `npx electron . <args>` is equivalent. The display-free workspace CLI (`src/utils/system/workspaceCli.js`, built by `scripts/build-workspace-cli.cjs`) runs on plain Node. With `--json`, stdout must contain exactly one JSON document and diagnostics go to stderr.

### AI Coding Assistant and AI Gateway

A request crosses several layers:

1. `src/components/editor/AiCodingAgentPanel.jsx` and `components/editor/utils/aiCodingAgent*.js` decide intent, scope and what may be applied. The panel also opens in a detached companion window. That window is a React portal owned by the editor renderer and deliberately has no IPC bridge (`src/preload_assistant.js`), so use the receiving document, not the global `document`, for focus, overlays and theming.
2. `src/ipc/ai_coding_agent.js` handles requests in the main process.
3. `src/utils/ai/generation/` runs staged generation, streaming, deadlines and checkpoints; `src/utils/ai/providers/` adapts each provider.
4. `src/utils/ai/gateway/` owns tasks, routing and fallback, budgets, candidate validation and repair.
5. `src/utils/plugins/validation/` checks and repairs generated plugin source.

Rules that hold across these layers:

- Model output is only ever a proposal. Candidates are validated in isolation, and only explicit developer approval writes to the workspace, against the revision that was checked.
- A retry, fallback, reviewer or model change cannot widen file scope, change an approved destination, edit protected tests or reset the shared recovery budget.
- No provider-specific repair prompts, and no product logic tailored to a benchmark or example plugin.
- Private evaluation cases, expected answers and seeds never go into prompts, reports or logs.

Start with `docs/ai-gateway.md`, `docs/AI_CODING_AGENT.md` and `docs/AI_GATEWAY_ADAPTIVE_REPAIR.md`. Chat with AI is a separate implementation in `src/ipc/ai/` and `src/components/ai-chat/`.

### UI

BlueprintJS v6 plus shared `Fdo*` components in `src/components/common/` with tokens in `FdoTokens.module.css`. Reuse these before adding controls, add new shared patterns to the gallery in `tests/design/`, and follow `docs/FDO_DESIGN_SYSTEM.md`. Plugin-authored content must not inherit host styling.

## Tests

- Jest covers `tests/` except `tests/e2e/`, `tests/website/` and the gallery spec. It uses jsdom, and `jest.setup.js` mocks Electron.
- New `tests/e2e/*.spec.js` files are picked up by CI automatically. CI uses one worker and no retries, so flaky tests fail. See `docs/CI_TESTING.md`.
- Workshop and plugin tests use `node:test` and run through FDO's own plugin test runner, not Jest.

## Contribution and release notes

- PRs target `main` and follow `.github/pull_request_template.md`: list the commands actually run and anything not tested. Use `Closes #n` only when the PR fully resolves the issue.
- Update docs when commands, permissions, SDK contracts or visible behavior change.
- Releases come from pushing a `v<package version>` tag on merged `main`. Ordinary changes do not bump the version.

## Work in progress

Snapshot from 2026-12-24. GitHub is authoritative; refresh with `gh issue list -R anikitenko/fdo` and `gh pr view 152 -R anikitenko/fdo`, and update this section when it drifts.

### Adaptive Repair: epic [#136](https://github.com/anikitenko/fdo/issues/136), PR [#152](https://github.com/anikitenko/fdo/pull/152)

Goal: from a plain bug report, the gateway reproduces the failure, revises isolated candidates using measured evidence, verifies the result independently and presents it for review, or stops safely with the best checkpoint.

All of it is on `feat/typed-evaluation-designer`, unmerged. Every phase below has commits on that branch, but every issue is still open with its acceptance boxes unchecked. Treat them as implemented and awaiting acceptance, not done.

| Phase | Issue | Main code in `src/utils/ai/gateway/` |
| --- | --- | --- |
| 1 Structured failures | [#137](https://github.com/anikitenko/fdo/issues/137) | `repairObservations.js` |
| 2 Attempt history, best candidate | [#138](https://github.com/anikitenko/fdo/issues/138) | `repairHistory.js`, `coreTasks.js` |
| 3 Validation and recovery loop | [#139](https://github.com/anikitenko/fdo/issues/139) | `repairFlow.js` |
| 4 Counterexamples | [#140](https://github.com/anikitenko/fdo/issues/140) | `repairExamples.js`, `assertionReplay.js` |
| 5 Strategy and budget | [#141](https://github.com/anikitenko/fdo/issues/141) | `adaptiveRepair.js`, `recoveryBudget.js` |
| 6 Independent checks | [#142](https://github.com/anikitenko/fdo/issues/142) | `independentVerification.js`, `independentRunner.js` |
| 7 Targeted diagnosis | [#143](https://github.com/anikitenko/fdo/issues/143) | `repairDiagnosis.js` |
| 7A Behavioral diagnosis | [#150](https://github.com/anikitenko/fdo/issues/150) | `repairBehavior.js` |
| 7B Context rebuild, handover | [#151](https://github.com/anikitenko/fdo/issues/151) | `repairFlow.js`, `repairExamples.js` |
| 8 Revocable lessons | [#144](https://github.com/anikitenko/fdo/issues/144) | `verifiedLessons.js` |
| 9 Strategy ranking | [#145](https://github.com/anikitenko/fdo/issues/145) | `repairRanking.js` |
| 10 Assistant UI | [#146](https://github.com/anikitenko/fdo/issues/146) | `components/editor/Repair*.jsx`, `docs/ADAPTIVE_REPAIR_EXPERIENCE.md` |
| 11 Long-term evaluation | [#147](https://github.com/anikitenko/fdo/issues/147) | `benchmarks/hard/`, `tests/longitudinal/` |

**#147 is the active phase and blocks the epic.** The registered offline study missed its release threshold: learning saved calls, but final verified success did not improve over recovery alone. The live goal needs an unassisted decimal repair of Rose Calculator verified on both Codex and `openrouter/free`. Record failed trials, and do not substitute easier fixtures or claim success from a passing visible suite. Results are in `docs/ADAPTIVE_REPAIR_*.md` and `docs/SDK_EXAMPLE_BENCHMARK_PROPOSAL.md`.

PR #152 also carries the visual contract designer, conversation navigation and the CLI account/upgrade fixes. Its last CI run (commit `bced46d`, six commits behind the local branch) failed on:

- The dependency audit in the Jest job (`npm run check:dependencies`), with high-severity advisories including `axios` and `domutils`.
- Electron specs `ai-candidate-review`, `ai-provider-fallback`, `ai-publishing-gateway`, `live-ui-editing` and `observability`.

### Design System rollout: epic [#129](https://github.com/anikitenko/fdo/issues/129)

Not started. It extends the assistant's design to the rest of the desktop app: Settings frame first, then Chat with AI, the editor, Source Control, and the remaining surfaces, with a shared density setting.

[#116](https://github.com/anikitenko/fdo/issues/116) must land in the **first** PR that brings the design to any surface outside the assistant. It replaces the assistant-only System/Light/Dark picker (`fdo.aiCodingAgent.appearance`, in `components/editor/useAiCodingTheme.js`) with one shared preference and a one-time migration.
