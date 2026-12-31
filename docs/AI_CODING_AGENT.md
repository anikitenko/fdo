# AI Coding Assistant Integration

For the editor monitor, companion window, keyboard commands and approval
patterns, see the [FDO Design System reference](FDO_DESIGN_SYSTEM.md).

Deployment tooling is shared with AI Coding and Live UI: see [Deployment authoring workflow](DEPLOYMENT_AUTHORING.md) for source review, tool editing, authentication and recovery.

## Read Memory & Knowledge

Open **AI Coding Assistant → Memory & Knowledge** in the editor or companion. At compact widths use **More** if needed, then the **Knowledge section** picker. At wide widths the same choices appear on the left. Use **Back to task** to resume work. A saved edit can reopen at its note, and a link from Context can open the exact source on the map.

Start on **Overview**. The workspace name identifies the local context. Counts refer to the current workspace and selected assistant. Inspecting evidence works offline. Opening this view gives no permission to run tests, change code, contact a model or publish anything.

| Question | Where to look |
| --- | --- |
| What is saved here? | **Manage memory** opens private notes, decisions, recorded outcomes and their revisions. Retained entries and occupied slots are shown separately. **Capacity & retention** explains expiry. |
| What can I rely on? | **Inspect repairs → Show → Needs review** filters changed, conflicting, unresolved or unavailable records plus actionable release checks. **Inspect evidence** shows the current reason. **Check history** lists recorded checks and local source, SDK, policy and skill identities. |
| What has happened more than once? | **Review opportunities** shows local families. The overview counts active families meeting the configured threshold. Dismissed and snoozed families are excluded. A single severe case can still be reviewed. |
| How do I change a decision? | **Inspect source** opens that record. Compare revisions before disabling, restoring or forgetting. **Review inbox** holds proposals and engineering lesson decisions. **Knowledge map** and **Learning history** trace earlier results. |

### Read a repair correctly

**Matching history** means the recorded conditions match. The repair may have been rejected. Read the applied or rejected outcome and each recorded check. **Current check** requires a current independent receipt. Neither status promises that every test passed or that the next request may reuse a lesson. Dates on revisions include local edits and review decisions. An application date is shown only when recorded.

**Needs revalidation** means a dependency changed. **Unresolved** or **Unavailable** means a required fact is missing. **Contradicted** identifies competing evidence. **Superseded**, **Expired** and **Withheld** keep earlier outcomes distinct from available guidance. Inspect the reason, the original case and any later review. A release hold also pauses reuse while the target is missing or a check is inconclusive. **Workaround retired** on the current build requires a measured pass of every original criterion without the workaround. Old results belong to their measured build. The only enrolled checker today is a synthetic host rehearsal.

### Troubleshoot locally

- If memory is off, open **Workspace memory** and choose whether to enable it. **Record checked AI repairs** is separate. Turning recording off withholds discovery. Existing retention deadlines continue. If the store is unavailable, retry **Reload memory** when local protection and the workspace are available.
- If the evidence changed, return to the intended workspace and assistant. Reload, select the same source and review the new evidence. Moving between windows can end an approval even when the files appear unchanged. A missing source cannot be substituted with a similar one.
- Use Tab or Shift+Tab to reach actions and disclosures. Press Enter or Space to open them. In a long report or Markdown preview, focus the text and scroll through all fields. Escape cancels the release confirmation or an active issue preview. The two approvals are independent.
- For export, private reporting, authorized evidence review, publication receipts and pending recovery see [Developer feedback](DEVELOPER_FEEDBACK.md). Local forgetting cannot undo a file export or remove a public issue. [View the synthetic walkthrough and qualification](MEMORY_KNOWLEDGE_QUALIFICATION.md).

## Track plugin issues

In **AI Coding Assistant → Issues**, save a problem while testing a plugin. An issue records what went wrong and the expected behavior. Each confirmed repair creates a linked task for that attempt. You can stop the task and keep the report, evidence and earlier decisions.

1. Choose **Report issue** in preview, save a failed check or a conversation message, convert a review finding, or choose **New issue**. Review screenshots for private data before attaching them. Reports and evidence stay in the plugin's local store. Saving a report does not save unsaved source changes. Use a snapshot to keep editor changes across restarts.
2. Select **Ask AI to fix**. Check the expected behavior, file scope, destination, context and selected evidence. Review and confirm the brief. Sending a request, applying a proposal and closing an issue are separate decisions.
3. For multiple reports, open **Queue**, add a priority and review the order. **Start queue** freezes the selection. Check **Needs you** for clarification, approvals and interruptions. After verification, use **View queue** to review the next issue.
4. After an interruption, inspect the saved work before choosing **Resume**. A changed workspace may require a fresh brief. Choose **Request changes** for a new attempt, or verify the applied files against each criterion and explicitly close. Reopening preserves the earlier history and withdraws its support for learning.

Under **Related files**, type part of a filename or folder. Use ↑ and ↓ to choose a match and Enter to insert it, or click the path. Escape dismisses the list. You can enter any valid workspace-relative path, one per line. Choosing a path changes only that line and leaves the file contents private.

See [Plugin Factory repair and review](PLUGIN_FACTORY_REPAIR.md) for the evidence picker, test selection, recovery and local learning controls.

## FDO AI Gateway response protocol

See the [AI Gateway architecture and Mermaid diagrams](ai-gateway.md#how-the-desktop-gateway-works) for the full request path, a Agent mode ZIP repair and the boundary between recovery data and diagnostic traces.

The response protocol runs locally in the main process. Every coding request captures its supplied source strings. The gateway hashes the sorted path and content pairs with SHA-256. Each provider turn gets a task ID, a step ID, a one-based attempt number and a zero-based event sequence. `GatewayEvent` in [responseProtocol.js](../src/utils/ai/gateway/responseProtocol.js) defines the version 1 payloads.

| Events | Meaning |
| --- | --- |
| `PROGRESS`, `MESSAGE` | Status updates and the final conversational answer travel separately. |
| `DECISION`, `SCOPE_EXPANSION` | The current turn pauses for developer input. Only a confirmed answer can expand the host repair order. |
| `PLAN`, `DIAGNOSTIC`, `TOOL_REQUEST` | The host validates plans, reports and requests through the existing workflow for that mode. |
| `FILE_CREATE`, `FILE_EDIT` | Complete proposed files await editor and workspace validation. |
| `COMPLETED`, `BLOCKED` | The provider attempt ended. Completion alone says nothing about workspace writes, passing checks or registry acceptance. |

The API adapter accepts ordered text and optional zero-based answer chunk numbers. Replaying an identical numbered chunk is harmless. Gaps and conflicting repeats block the attempt. Codex items with IDs contribute their completed text once. For transports without IDs, equal tokens can be legitimate. The host consumes a single final reply and ignores superseded attempts. Streaming previews never dispatch edits.

The gateway accepts a complete file for a host-selected path, JSON file envelopes, fenced source, multi-file Markdown, unique SEARCH/REPLACE or before/after edits, inclusive line ranges and unified diffs. Unified diffs require matching paths, line positions, counts and context against the captured file. Renames, deletes and fuzzy matching are unsupported. File conversion finishes for the entire batch before the host sees a proposal. Native provider schemas are optional. Existing SDK, registry, scope, cancellation and snapshot checks still govern application.

For a single Edit or Fix target, send up to 64 non-overlapping SEARCH/REPLACE blocks with at most 48,000 replacement characters in total. Each SEARCH must match exactly once in the captured source. The source and result can each contain up to 1,048,576 characters. Use small patches for large files. The compact JSON repair protocol still limits replies to 16 edits and 48,000 characters.

To replay the [Userscript Studio report](https://github.com/anikitenko/fdo/issues/64) without provider credentials, build the main bundle first so the workspace typechecker has its runtime SDK, then run `npm run test:unit -- --runInBand --runTestsByPath tests/unit/ai-gateway.test.js tests/unit/ai-coding-decision.test.js tests/unit/cli-staged-generation.test.js`.

## Developer decisions and recovery

[Phase 2](https://github.com/anikitenko/fdo/issues/68) uses the same question dialog in all coding modes. A provider can ask a plain question, list alternatives, or return a `developerDecisions` array. The dialog offers up to eight distinct supplied options plus **Your answer**. For a two-option question, press **1** or **2** to select a choice, or **3** to type. For an open question, press **1** to type. **Enter** accepts a custom answer and **Shift+Enter** inserts a newline. Review a batch before submitting. **Cancel** or **Escape** stops the request.

FDO collapses equivalent labels only when they authorize the same paths. Check **Also repairs** before choosing an option. A malformed question gets one question-only correction. An edit cannot satisfy that correction. FDO resumes the interrupted step with the recorded answers and suppresses repeats. A stale or replayed answer cannot grant permission.

FDO first tries local conversion, including a complete JSON edit after a short progress message. It never guesses missing JSON or applies a partial edit. Direct Edit and Fix requests can retry incomplete JSON once against the original selection. If a compact repair still returns truncated JSON after correction, FDO can request one anchored range for a single independent JavaScript or TypeScript file of at most 8,000 characters. This last attempt has a 2,048-token output ceiling on API transports. Normal workspace checks still apply. On failure, the editor shows the blocker and available recovery state. **Technical details** for a scoped repair contain only the error code, target path and applicable limit.

### Review context and resume a saved repair

In **Conversation**, open **Saved repair → Review context** before resuming. This opens a local preview. You can use dependency excerpts, keep full dependencies, or summarize the earlier findings. A summary costs one provider request. Inspect or edit the result, select **Use this summary**, then confirm the repair separately. The original evidence stays in the checkpoint. A changed task starts fresh with automatic apply off.

The Codex CLI adapter checks the default window and effective percentage for the exact model in its local catalog. Missing, stale or invalid metadata leaves the existing estimate in place. A larger advertised maximum never opts the request into extended context. A smaller configured limit still applies.

A saved repair retains the file order, completed proposals and pending decisions across restarts. Compact recovery can request line edits to approved test fixtures. Changes to protected assertions or named cases stop the repair before that file is saved. **Details** shows the run in Agent execution. Use **Back to conversation** in Agent execution or Activity to return to the previous reading position.

### Automatic retry limits

The main process reads `ai.codingRecoveryLimits` from the host settings store. These limits cover additional dispatches. A persisted repair carries its accumulated usage across resumes. Summarizing a conversation or switching assistants does not reset that allowance. The first dispatch of each planned step uses the ordinary provider and workspace limits. Question corrections, resuming after answers, edit corrections, and further transport or schema attempts share the retry allowance across steps.

| Setting | Default | Accounting |
| --- | --- | --- |
| `maxRequests` | 12 | Additional model dispatches, including failed attempts |
| `maxDurationMs` | 600,000 | Active retry time, excluding time in the developer dialog |
| `maxTokens` | 1,000,000 | Text input byte estimate plus requested output allowance, increased for reported overages |
| `maxCostUsd` | 5 for priced APIs | Estimated USD using the saved or catalog rate. Local Ollama inference counts as zero. |

Unpriced and subscription-based providers have no inferred dollar price. Setting an explicit USD cap blocks their retries when pricing is unavailable. These are local estimates. CLI subscriptions, provider-internal retries and final invoices remain outside FDO's control. Automatic recovery stays with the selected provider. No plugin data is forwarded to another provider.

## Resume a repair after an SDK update

If validation reports a missing or stale plugin guide fingerprint, select **Revise SKILL.md and resume repair** in the recovery panel. FDO checks the retained candidate against the installed SDK. For a compatible guide it fills in the fingerprint and opens the existing guide for review. If the guide needs substantive changes, review the proposed corrections and acceptance criteria. Choose **Approve and continue** to resume the scoped repair. The assistant validates the combined changes before applying them.

The failed proposal is kept in the current session. If the workspace or snapshot has changed, start a new review against your edits.

## Repairing a failing plugin test

When a candidate builds but a test fails, **Repair failed validation** uses the assertion and its inputs as evidence. FDO groups stack locations shared by failing cases and uses runtime imports to locate implementation files. A literal `require("./index")` or `import("./index")` in a test fixture can identify the entry. If the callback cannot be mapped, FDO can use a single unambiguous implementation dependency. Scoped repair receives the importing test as read-only evidence. The repair can change only those files. FDO reruns validation and the candidate suite with the original assertions before applying the proposal.

After a failed assistant proposal, **Repair failed validation** appears above the output in the **Test** tab and is also available in the assistant. If the runner cannot identify a source file, click the same button. Your selected assistant can read and search the saved candidate, including its tests and existing dependencies, to identify the implementation that caused the failure. The target is labelled **New in proposal**, **Modified in proposal**, or **Existing workspace file**. An in-scope diagnosis continues directly into repair. If an explicit file scope must expand, FDO lists the diagnosed files for approval. If the assistant cannot establish a cause, the panel shows its explanation. Diagnosis uses the configured provider and can take multiple analysis turns. If the host SDK or test runner was unavailable, restore it and select **Re-run validation**. This local check runs the saved candidate through validation and applies it if all checks pass. It uses no AI provider request. If a final test fails after workspace changes have already been applied, the same controls operate on that workspace. Re-running its tests does not reapply any files. For an incorrect expectation, check the documented behavior and request a separate change naming the test and the reason. A compiler error that prevents a test from running, such as an invalid import, can still be repaired in the file that contains it.

For a shared test failure, diagnosis reads the source around reported workspace stack frames, including fixture assertions. It can query the bundled SDK and follow a search match into the surrounding implementation. Large source reads are paged. If diagnosis stops before identifying a fix, **Continue diagnosis** reuses the saved observations for that proposal in the current session. When a proposed test mistakes the on-load SDK descriptor for its handler options, FDO retrieves the installed return declaration. Choose **Propose test setup fix**, then **Review test changes** to inspect the diff. **Approve and run validation** checks that exact proposal against the workspace. Previously executed cases from the affected test file must still run and pass. If a failing test passes the SDK’s serialized on-load transport directly to Node’s VM, FDO identifies that fixture locally and offers the same diff review, including for an existing workspace test. For declarative actions, evaluate the resolved action source once and save its returned cleanup for disposal. If a continued investigation produces no new evidence, supply a new observation or re-run validation locally.

### Review a missing DOM fixture method

If a failing VM test supplies its own `Element` class and an imported on-load handler calls `hasAttribute("disabled")`, FDO can prepare a local diff when the class has a supported Map-backed `getAttribute` implementation. Choose **Review test changes** to inspect the added method. An attribute with an empty string value counts as present. **Back** leaves the proposal pending. **Approve and run validation** tests the saved candidate before applying it. Preparing this diff and validating it use no model requests. Other failures uncovered by the rerun retain their own diagnostics.

### When an assistant returns prose instead of a file

For a JavaScript or TypeScript source request, FDO can recognize a complete bare ES module, TypeScript module export, or CommonJS export locally. A single leading file heading must match the requested path. The same syntax and workspace checks apply to bare and fenced source.

If an unfenced reply contains only ordinary prose or cannot be identified as a module, FDO stops before an automatic formatting retry. For a scoped repair, **Continue targeted repair** uses the saved file and requests line edits from the selected provider. Clicking it starts a new provider request. During workspace generation, **Incomplete file response** offers a retry for the unfinished file. One click resumes the saved plan with the original requirements, revalidates completed files and requests the missing file using structured JSON. Remaining files follow in plan order. If no checkpoint was saved, **Retry original request** restarts generation with the same requirements. Identified source defects, including syntax errors, still follow the usual validation repair flow.

For a missing-file retry, FDO asks for either the complete source or an explicit indication that the assistant could not find a required SDK API. Codex CLI versions that advertise native structured output can enforce the file envelope. Assigned skills can request their instructions first, so those calls use the prompt contract and local validation. On supported runtimes FDO reads the final message separately from progress events. File contents still pass the usual local checks. If the assistant reports an API gap, or the file retry again contains no usable implementation, **Edit request** opens the requirements for revision. Opening the editor makes no provider call. The capability message is the assistant’s assessment and may need verification against the installed SDK.

The opt-in Electron regression uses a signed-in Codex CLI, an isolated FDO profile and a synthetic checkpoint. It allows one real provider request per scenario. After building FDO, run both the supported entry and the missing-capability case with:

```sh
FDO_LIVE_CODEX_ENTRY=1 npm run test:e2e -- tests/e2e/codex-entry-recovery.live.spec.js --workers=1
```


### When a targeted repair returns invalid edits

**Continue targeted repair** requests up to 16 line edits against a numbered copy of the saved file. FDO can also read a bare edits array, an edits object that repeats the requested path, or exact text replacements that each match once. If the assistant supplies a complete JSON file response naming that same path, FDO runs normal file validation on it. These conversions happen locally.

An empty edits array means the assistant supplied no correction. A different file path, overlapping ranges, or an ambiguous replacement stops the repair. A resumed line-edit request that runs out of output also stops. FDO reports the reason and keeps the saved proposal. Clicking **Continue targeted repair** again starts another provider request.

To diagnose a future occurrence, open **Settings → Observability**, enable **Record AI traces locally**, and select **Save observability settings**. Leave **Include prompts, responses, and tool content** off. After a compact repair, select **Refresh history → Coding Assistant compact repair → View trace**. The JSON in that dialog can be copied for troubleshooting.

Each record covers one file’s compact repair sequence. Attempts appear in order with the requested format, the reply shape, the edit count when available, and the parser’s rejection reason or local file validation outcome. Only recognized field names are shown. Other fields are counted. `providerDispatches` counts FDO-initiated model calls or CLI launches for each compact attempt, including retries FDO observes. Provider-internal retries, earlier diagnosis, billing, and subsequent plugin test results are outside this count. The record shares local trace encryption and retention. It contains no file path, source, prompts, response text, or credentials and is excluded from Langfuse export.

## Editing a plugin’s package.json

| Operation | Assistant rule |
| --- | --- |
| Create a plugin manifest | Start with the scaffold’s `name`, `source`, `main` and `fdo.compatibility`. The standard source is `index.ts` and the compiled output is `dist/index.cjs`. |
| Update metadata | Change task-relevant fields such as description, author or version. Keep the version aligned with plugin metadata. Preserve unrelated keys and entry points. |
| Declare platform requirements | Preserve established FDO, SDK and host API support ranges and required features. Use `fdo.deployment` for documented CLI requirements. Capability grants belong to the host. |
| Declare a package | In `dependencies`, `devDependencies` and `peerDependencies`, new or changed entries can name only `@anikitenko/fdo-sdk`, `react` and `react-dom`. Use a numeric version such as `1.2.3`, `^1.2.3` or `~1.2.3`. A prerelease suffix is supported. |
| Add executable or installation behavior | Assistant edits cannot introduce or rewrite `scripts`, `bin`, `exports`, `optionalDependencies`, `bundleDependencies`, `bundledDependencies`, `overrides` or `resolutions`. Run builds and tests through FDO. |
| Repair a stale guide | Update the fingerprint in `SKILL.md`. This operation needs no change to the package manifest. |

Existing imported projects may have local scripts and extra dependencies. Unrelated metadata edits can preserve them. The registry preflight still checks the prepared publishing copy. Host application development and standalone export generation use their own package manifests.

## Connect local Codex CLI

Install Codex CLI separately on macOS, Windows or Linux. In Settings → AI Assistants, select Codex. FDO detects `codex` on PATH or lets you choose the executable. Supported npm launchers resolve to their native binary. FDO checks the version (0.162.1 or later) and required command options before loading models. Use the existing sign-in controls for your account. [Installation instructions](https://developers.openai.com/codex/cli/)

An existing Codex assistant keeps its model and extension assignments. If its CLI is missing, the editor keeps the draft open while you choose an installation or another assistant. In AI Extensions → Codex → Skills, **Import from local Codex** previews user-installed instructions in the Codex home skills directory and `~/.agents/skills`. Select the skills to copy, then enable and assign them. FDO continues to manage MCP credentials, allowed tools and hooks separately for each assistant.

## Overview

The AI Coding Assistant is a new feature integrated into the FDO built-in code editor. It provides AI-powered coding assistance directly within the editor, using the official OpenAI, Anthropic, Google Gemini, Cloudflare and Ollama clients through FDO’s provider adapters and coding assistant configuration.

The AI assistant is **FDO SDK-aware** and can help with plugin development using the `@anikitenko/fdo-sdk`.

Every coding request receives the host-owned version and compatibility context.
FDO and SDK versions come from the packages bundled in the running application;
host protocol versions and feature flags come from `contracts/plugin-host.json`.
The agent uses the supplied `defaultRequirements` for new declarations and
preserves existing plugin support claims. Defaults are generated from the host
versions under a fixed semver range policy; they do not certify every permitted
release. SDK updates do not automatically increment host protocol versions or
retarget existing plugins. Maintainers review target changes in the IDE or
Live UI support editor before asking AI to work against the new baseline.
See [version sources and default ranges](PLUGIN_COMPATIBILITY.md#where-versions-and-default-ranges-come-from)
and [host contract versioning](PLUGIN_HOST_CONTRACT.md) for the full rules.

Network and credential storage are supported backend capabilities. FDO guards
backend `fetch(url, options)` with `system.network`, the transport grant (for
example `system.network.https`), and a matching destination scope. Plugins do
not need to invent or configure an SDK network adapter. The knowledge index
includes `fdo-host/network-scopes.json`, derived from the host's current scope
registry, rather than a separately maintained list.

Use the installed `FDO_SDK.secrets` / `SecretStore` declarations for plugin-scoped
credential storage. `secrets.use` plus the operation grant authorizes
`set`, `get`, `delete`, or metadata-only `list`. `get` returns `null` for a missing
key; unavailable or locked storage rejects. For authenticated HTTP calls, a
backend may read a token with `secrets.get` when granted. `secrets.consume` and
secret references do not provide plaintext tokens to `fetch`. Keep secret
values out of logs, iframe responses and unencrypted JSON settings. SSH
profiles remain managed through Settings → Credentials & SSH.

The agent retrieves `fdo-host/NETWORK_CREDENTIALS.md` and installed service
declarations before generic UI evidence for relevant requests. The installed
API inventory includes public service properties and accessors with their
declared types, without executing getters. Missing prompt excerpts do not
establish that an API is absent. Generation and repair must retain a real
backend implementation and distinguish missing credentials, denied grants,
and runtime service failures with actionable setup/retry states, rather than
permanently disabling checks behind an invented missing-adapter condition.
API availability and declared capabilities do not prove grants or successful
live access; only report verification actually performed.

### Add context to a message

In **Conversation**, type `@` or select **Add context** in either the editor or companion window. Type part of a name to filter the list. Use the arrow keys and Enter to add a reference, or click a result. Escape closes the picker. Tab still inserts an inline workspace path. The `$` shortcut still accepts a skill with Tab and leaves shell variables alone.

- **Skills** lists enabled skills assigned to the selected Codex assistant. Choosing one loads its instructions for this request. Switching to an assistant without that skill blocks sending until you remove it or switch back.
- **Workspace** captures the chosen file or editor selection as it is when you add it. Remove and add it again to refresh the snapshot. References do not grant write access.
- **Attachments** opens a device file chooser. The paperclip opens the same section. Attach UTF-8 text, code, logs, documents or captions. The combined text reference limit is 256 KB. A failed import leaves the previous draft intact.
- **Preview request** shows the prompt, selected references and image before submission. Remove an item with its × button. The Context inspector also shows automatic context and routing. Review text and screenshots for sensitive material before sending. A model may quote submitted material in its answer.

Each task keeps its own draft when you dock or detach. Completing a request clears its chips. An unsuccessful request keeps the draft available. A saved repair records a fingerprint of the references. After reopening FDO, reattach the same references in the same order before resuming pending work.

### Prepare attachments locally

| Input | What the AI Coding Assistant sends |
| --- | --- |
| PDF | **Extract text** reads page text. For scanned content or layout, select **Page image** and enter a page number. |
| DOCX or ODT | Paragraph text from the document body. Check the preview for omissions in complex layouts, tables or embedded objects. |
| Screenshot or photo | One decoded PNG per message, up to 5 MB. |
| Video | Choose a time in seconds to send one still, or select the video with a matching transcript to send text. |
| Audio | Select a matching transcript alongside the recording, such as `meeting.wav` and `meeting.vtt`. You can also attach a TXT, SRT or VTT transcript on its own. |

Documents can be up to 16 MB before extraction. FDO does not transcribe recordings, run OCR, or send the original document, video or audio file. A selected page or frame requires image support. Review visible secrets in images manually. Text references use FDO’s existing secret filter.

### Review a destination

Open **Preview request** to see estimated draft tokens, the reply reserve and the estimated context window. The draft count covers your prompt and selected references. Automatic project context, system instructions and schemas are checked separately at dispatch. An estimate cannot guarantee that the request will fit.

**Review compatible models** lists saved alternatives for the current draft. Unknown image support is marked. In solo mode on `openrouter/free`, FDO also checks the public catalog for specific free models. Image requests only offer new free models with declared image support. Choose **Use for this task** and review the draft before submitting. **Restore free routing** returns to the router. This selection stays in the open task and leaves the saved assistant and credentials unchanged. Normal sharing approvals and local-only restrictions still apply.

### Recovering from a provider interruption

Conversation shows the model IDs reported for completed replies. A **Requested** label means FDO only knows which model it asked for. Activity records the reported model for each attempt, including changes behind a router.

If a connection drops, open **Interrupted reply** to inspect the most recent incomplete text. FDO keeps it separate from the proposal and conversation history. When the provider confirms a retryable rejection, automatic retries reuse the submitted references and wait progressively longer within the task budget. Use **Stop** during the wait to cancel.

If a staged request ends without a confirmed outcome, the provider may already have charged for it. In **Saved generation work**, choose **Resume unfinished generation** and submit the original requirements. Review the pending operation and destination. **Keep paused** sends nothing. **Send a new request** authorizes continuation within the remaining budget and may incur another charge. FDO revalidates saved files and keeps them separate from the workspace until you review and apply the proposal. If the host stopped an oversized stream, the next operation plans helpers for that file.

After a temporary failure, use **Retry** for the unchanged draft, **Edit request** to put focus in the composer, or **Change assistant** when another assistant is available. Review the destination and attachments before submitting an edited draft. Saved repairs and generation checkpoints have their own resume actions. Reattach the original screenshot and references after reopening FDO. The checkpoint stores fingerprints, and a mismatch stops the request before dispatch.

### Choosing an action

Use the Conversation composer to select a mode and review its change permissions.
Explicit actions retain their mode; file-creation and investigation heuristics
apply to Agent mode. Use Create plugin for a separate local workspace.

| Action | Target | Result |
| --- | --- | --- |
| Agent | Request and workspace evidence | Answer, investigation, or implementation workflow chosen from the request |
| Generate | Open plugin file and supplied context | One complete code proposal following Changes; a code draft if no file is open |
| Edit | Selected code, otherwise the open plugin file | Exact patches for that file |
| Ask | Selection, open file, or supplied workspace context | Answer to the user's question; files stay unchanged |
| Fix | Selected code, otherwise the open plugin file | Exact repairs supported by the supplied errors and diagnostics |
| Plan | Plugin workspace | Complete workspace files with the existing scaffold and validation flow |

Edit and Fix require a nonempty plugin file. Generate can use an empty plugin
file or return a draft without a target. The target, source baseline and
selection are captured when submitted; cursor movement does not retarget the
patch. Newer edits to that file block application. A single-file action cannot
expand into other files through patches, full-file replies or follow-up repair.
Use Agent mode or Review & repair for failing tests across the workspace.

Ask forwards the user's question, accepts an optional question when source
is available, and disables Changes controls while preserving that preference
for other modes. An Explain reply never exposes Apply controls, even if the
model unexpectedly emits file sections or the next action changes.

Replies distinguish executable proposals from prose/no-change answers and
ambiguous alternatives. Unmarked competing code blocks are retained for
clarification rather than choosing the last block. A uniquely marked solution
remains compatible with earlier replies. No-change prose does not trigger an
automatic rewrite. The completed IPC result replaces partial streamed text,
and an empty result produces a retry message. These contracts constrain
routing and application; generated code and unverified claims still require
the normal review and verification process.

For privileged integrations, the AI Coding Assistant should prefer host-mediated scoped actions over raw shell or child-process spawning from plugin code. In practice, that means recommending:

- `system.hosts.write` for `/etc/hosts` workflows
- `system.fs.mutate` with `system.fs.scope.<scope-id>` for controlled external filesystem writes
- `system.process.exec` with `system.process.scope.<scope-id>` as a broad capability plus narrow scope pair for approved operator tools such as Docker, kubectl, Helm, or Terraform

For operator-style authoring, the SDK fixture set is the primary entry point.

Authoring priority order:

1. suggest the closest fixture under `examples/fixtures/`
2. for known tool families, suggest curated presets and helpers:
   - `createOperatorToolCapabilityPreset(...)`
   - `createOperatorToolActionRequest(...)`
   - `requestOperatorTool(...)`
3. for host-specific/internal tools not covered by curated presets, suggest:
   - `createProcessCapabilityBundle(...)`
   - `createProcessScopeCapability(...)`
   - `requestScopedProcessExec(...)`
4. for envelope-compatible privileged flows, prefer:
   - `requestPrivilegedActionFromEnvelope(...)`
   - `runCapabilityPreflight(...)` when both declared and granted capabilities are known
5. only suggest lower-level transport helpers when the user explicitly needs transport-level control, debugging, or a non-curated action family:
   - `createProcessExecActionRequest(...)`
   - `requestPrivilegedAction(...)`

For shared multi-step operator flows, prefer:

- `createScopedWorkflowRequest(...)`
- `requestScopedWorkflow(...)`

Use the workflow primitive for preview/apply and inspect/act flows when multiple host-mediated process steps are involved. Continue using single-action fixtures and helpers when only one host action is needed.
Canonical workflow fixtures:
- `examples/fixtures/operator-terraform-plugin.fixture.ts` for Terraform preview/apply
- `examples/fixtures/operator-kubernetes-plugin.fixture.ts` for kubectl inspect/act

For operator-style request/response handling, the preferred SDK pattern is:

- start from the closest operator fixture under `examples/fixtures/`
- use `requestOperatorTool(...)` for known DevOps/SRE tool presets such as Docker, kubectl, Helm, Terraform, Ansible, AWS CLI, gcloud, Azure CLI, Podman, Kustomize, GitHub CLI, Git, Vault, and Nomad
- use `createOperatorToolCapabilityPreset(...)` and `createOperatorToolActionRequest(...)` when you need the matching capability grant set and request builder for a known preset
- use `createProcessCapabilityBundle(...)`, `createProcessScopeCapability(...)`, and `requestScopedProcessExec(...)` for host-defined or internal custom tools
- use `createFilesystemCapabilityBundle(...)` for scoped filesystem capability setup
- use `parseMissingCapabilityError(...)` and `describeCapability(...)` for capability-denied remediation and user-facing copy
- use `runCapabilityPreflight(...)` when the host knows both declared and granted capabilities so diagnostics can show summary, missing items, remediation strings, and extra grants before action execution
- use `requestPrivilegedActionFromEnvelope(...)` instead of manual `envelope?.result?.request ?? envelope?.request ?? envelope` glue and direct privileged bridge calls in generated plugin code
- keep `requestPrivilegedAction(request, { correlationIdPrefix })` and `createProcessExecActionRequest(...)` as the low-level helper path only when explicit transport-level control is required
- use `createPrivilegedActionBackendRequest(...)` when plugin code needs the stable transport envelope without sending immediately
- branch on `isPrivilegedActionSuccessResponse(...)` / `isPrivilegedActionErrorResponse(...)`
- optionally simplify handling with `unwrapPrivilegedActionResponse(...)`

For serialized `renderOnLoad()` handlers, prefer SDK helpers and avoid manually wiring `window.createBackendReq("requestPrivilegedAction", ...)`. If a low-level transport helper is still required for a `.toString()` embedding case, keep that as an explicit exception rather than the default authoring pattern.

For new or changed UI action wiring, use SDK declarative bindings even for a
single command. Return the SDK descriptor from `renderOnLoad()`, directly or
through an imported factory:

- `defineRenderOnLoadActions(...)` for typed handlers plus selector/event bindings
- `createRenderOnLoadActionsSource(...)` only when code generation needs the raw source string explicitly

Use `strict: true` in authoring examples unless the plugin intentionally tolerates optional selectors. Strict mode is the preferred DX because selector mismatches become visible diagnostics instead of silently missing event listeners.

Commands use `type="button"` and `event: "click"`. Forms may group fields, but
native submission is unsupported in the plugin sandbox. A single text-entry
input can submit a form implicitly on Enter even with `type="button"` commands.
Use a non-submitting SDK container for layout, or an SDK `keydown` handler that
conditionally prevents Enter's default action and invokes the same command.
Preserve Tab navigation, IME composition, and multiline editing. SDK button
builders also need an explicit button type; wrapping a submit control in an SDK
helper does not make native submission supported. Never add `allow-forms` to
the host sandbox as a repair. Generated code must not
substitute submit listeners, native `form.submit()` / `requestSubmit()`, HTML
event attributes, `onclick` assignments or manual click/change listener loops.
Putting those loops in SDK `setup` does not make them declarative. Setup owns
state/widget initialization and cleanup; SDK component callbacks such as
`onConfirm`, lifecycle cleanup and resize observers remain supported.

Read or mutate DOM state inside the SDK handler, using its `document`, `element`
and `window` context. Backend mutations remain in handlers registered through
`PluginRegistry.registerHandler(...)` during `init()`; frontend actions request
`window.createBackendReq('UI_MESSAGE', {handler, content})`. Preserve permission
checks, confirmations, input/result validation and pending/error/cancellation
behavior. The SDK descriptor must be returned through the plugin lifecycle;
an unused helper import or a declaration never mounted by `renderOnLoad()` is
insufficient. Serialized functions cannot capture module helpers automatically.

Generation and the final merged-workspace Apply gate check new interaction
wiring and decoded frontend script strings without executing them. Violations
carry a file/line and `SDK_ACTION_BINDING_REQUIRED` diagnostic for scoped repair.
Unchanged legacy wiring is retained during unrelated edits; newly added or
changed wiring must use SDK actions. Workspace reviews scan existing interactions
as well. Confirmed interaction findings become scoped repair diagnostics and
must be resolved before Apply; legacy exemptions cannot bypass that repair.
The browser's `Blocked form submission` / missing `allow-forms` error routes to
plugin-local investigation rather than host-permission changes. This static generation contract does not
replace runtime permissions, behavior tests or a security audit. Verify an actual
click dispatches to the registered handler and updates the expected state,
including errors and cleanup/reinitialization.

Before:

```typescript
class LegacyView {
    public renderOnLoad() {
        return `
            const button = document.querySelector("[data-role='refresh']");
            if (button) {
                button.addEventListener("click", async (event) => {
                    event.preventDefault();
                    const response = await window.createBackendReq("UI_MESSAGE", {
                        handler: "refreshStatus",
                        content: { source: "manual-onload" },
                    });
                    const status = document.querySelector("[data-role='status']");
                    if (status) {
                        status.textContent = String(response?.message || "Updated");
                    }
                });
            }
        `;
    }
}
```

After:

```typescript
import { defineRenderOnLoadActions } from "@anikitenko/fdo-sdk";

class SdkView {
    public renderOnLoad() {
        return defineRenderOnLoadActions({
            lifecycleKey: "example.refresh",
            handlers: {
                refreshStatus: async ({ element, document, window }) => {
                    const response = await window.createBackendReq("UI_MESSAGE", {
                        handler: "refreshStatus",
                        content: { source: "renderOnLoad-actions" },
                    });
                    const status = document.querySelector("[data-role='status']");
                    if (status) {
                        status.textContent = String(response?.message || "Updated");
                    }
                    element.setAttribute("data-state", "ready");
                },
            },
            bindings: [
                {
                    selector: "[data-role='refresh']",
                    event: "click",
                    handler: "refreshStatus",
                    preventDefault: true,
                    required: true,
                },
            ],
            strict: true,
            language: "typescript",
        });
    }
}
```

This keeps action handlers typed, makes selector mismatch diagnostics easier to reason about, and removes repetitive `querySelector` / `addEventListener` wiring from generated plugins.

For operator-style generation, prefer the packaged SDK references in this order:

- `docs/OPERATOR_PLUGIN_PATTERNS.md`
- `examples/fixtures/operator-kubernetes-plugin.fixture.ts`
- `examples/fixtures/operator-terraform-plugin.fixture.ts`
- `examples/fixtures/operator-custom-tool-plugin.fixture.ts`

Operator-style plugins are a supported SDK pattern. That includes:

- Docker Desktop-like plugins
- Kubernetes dashboards or cluster consoles
- Helm managers
- Terraform or other infrastructure/operator consoles

The assistant should recommend scoped host-mediated execution for those cases, not unrestricted shell access.

Capability UX should describe operator permissions as:

- broad capability: `system.process.exec`
- narrow scope: `system.process.scope.<scope-id>`

The first workflow slice should continue using that same capability pair. Do not introduce a separate broad workflow capability unless the trust model changes materially.

When denied, remediation should explain which capability is missing and whether the user should request a curated tool-family grant or a host-specific scope. Curated tool-family guidance should come before transport-level troubleshooting whenever a curated preset exists.

Workflow responses should be presented as inspectable step results with normalized summaries, not unstructured blobs. Preserve per-step correlation IDs for audit and troubleshooting.

## Features

The AI Coding Assistant supports the following actions:

1. **Agent** - AI automatically determines the best action based on context
2. **Generate** - Create new code based on natural language descriptions
3. **Edit** - Modify selected code according to instructions
4. **Ask** - Get explanations for selected code blocks
5. **Fix** - Debug and fix code with error messages
6. **Plan Code (Plugin Scaffold)** - Generate complete plugin project structures with multiple files

## Runtime permissions and environment troubleshooting

The assistant receives the desktop worker contract for every provider: workers do not inherit the application's environment, and their home/configuration directories are plugin-private. API keys belong in the SDK backend secret service; nonsecret preferences belong in plugin-scoped storage. The assistant must not suggest dumping environment values, reading host credential files, or restoring environment inheritance as a repair.

For an installed plugin, Fix and troubleshooting requests collect the existing plugin trace. The read-only investigation's `runtime` and `logs` tools also provide `runtimeContract`: capability names, network scopes, environment restrictions, and `grantSource`. `running-worker` describes the loaded worker record; `configured` describes saved policy and does not prove that a worker has restarted with those grants. Capability declarations and the installed SDK capability catalog are not permission grants. Policy metadata contains no environment values or credentials.

For example, ask: **“Investigate Hyperstack's failed HTTPS refresh. Compare its running permissions with the runtime error and preserve credential isolation.”** The assistant can inspect evidence without activating the plugin or creating VMs. HTTPS requests use the HTTPS permission and a matching scope; Node's internal TLS/DNS should not require raw TCP/DNS permissions. A `tls.connect` denial beneath an otherwise permitted HTTPS fetch may indicate a host guard regression. The assistant should identify that boundary and recommend the FDO host fix/restart, rather than broaden grants or fabricate a plugin patch. A bare `fetch failed` message alone does not establish that cause.

## FDO SDK Integration

The AI Coding Assistant has built-in knowledge of the FDO SDK, including:

### Plugin Structure
- Base class: `FDO_SDK`
- Interface: `FDOInterface`
- Class declaration: `export default class MyPlugin extends FDO_SDK implements FDOInterface`
- Required metadata: name, version, author, description, icon (stored as `private readonly _metadata` with a `get metadata()` getter)
- Lifecycle hooks: `init()`, `render()`
- Optional lifecycle hooks: `renderOnLoad()`, `declareCapabilities()`
- Plugin instantiation: every entry file must end with `new MyPlugin();`

### Backend Handler Registration
- Use `PluginRegistry.registerHandler(handlerId, callback)` in `init()` to register backend handlers
- Use static `HANDLERS` constants for handler IDs (e.g., `private static readonly HANDLERS = { ... } as const;`)
- Handlers are invoked from the iframe UI via `window.createBackendReq("UI_MESSAGE", { handler, content })`

### Error Handling
- Use the `@handleError` decorator from `@anikitenko/fdo-sdk` for error-safe lifecycle methods
- For `render()`, use `@handleError({ returnErrorUI: true, errorUIRenderer: (error) => "..." })` to provide fallback UI
- For `init()`, use `@handleError({ errorMessage: "Init failed" })` to catch initialization errors

### Capabilities
- Use `declareCapabilities()` to declare plugin capabilities (e.g., `storage`, `storage.json`, `system.process.exec`)
- Use `createOperatorToolCapabilityPreset(toolName)` for known DevOps/SRE tool families
- Use `createProcessCapabilityBundle(...)` for custom tool capabilities

### Structured Logging
- Use `this.info(message, metadata)` instead of `this.log(message)` for structured logging with context
- Available logging methods: `this.info()`, `this.warn()`, `this.debug()`, `this.verbose()`, `this.error()`, `this.silly()`, `this.event()`
- Always pass structured metadata objects: `this.info("Plugin initialized", { plugin: this.metadata.name, version: this.metadata.version })`

### DOM Element Classes
- **DOMTable**: Tables with full structure support
- **DOMMedia**: Images with accessibility
- **DOMSemantic**: HTML5 semantic elements
- **DOMNested**: Lists and containers
- **DOMInput**: Form inputs and selects
- **DOMText**: Text elements
- **DOMButton**: Interactive buttons
- **DOMLink**: Anchor elements
- **DOMMisc**: Misc elements

### renderOnLoad() Best Practice
- Use `defineRenderOnLoadActions(...)` for typed handlers plus selector/event bindings
- Use `strict: true` so selector mismatches become visible diagnostics
- Use `language: "typescript"` for TypeScript plugins
- Avoid manually wiring `querySelector` / `addEventListener` in generated plugins

### Canonical Minimal Plugin Example

The AI should generate plugins following this canonical pattern from the SDK fixtures:

```typescript
import { FDO_SDK, FDOInterface, PluginMetadata } from "@anikitenko/fdo-sdk";

export default class MyPlugin extends FDO_SDK implements FDOInterface {
    private readonly _metadata: PluginMetadata = {
        name: "My Plugin",
        version: "1.0.0",
        author: "Your Name",
        description: "Plugin description",
        icon: "cog",
    };

    get metadata(): PluginMetadata {
        return this._metadata;
    }

    init(): void {
        this.info("Plugin initialized", {
            plugin: this.metadata.name,
            version: this.metadata.version,
        });
    }

    render(): string {
        return `
            <div style="padding: 16px;">
                <h1>${this.metadata.name}</h1>
                <p>${this.metadata.description}</p>
            </div>
        `;
    }
}

new MyPlugin();
```

### Canonical Plugin with Backend Handlers and Error Handling

```typescript
import {
    defineRenderOnLoadActions,
    FDO_SDK,
    FDOInterface,
    handleError,
    PluginMetadata,
    PluginRegistry,
} from "@anikitenko/fdo-sdk";

export default class MyPlugin extends FDO_SDK implements FDOInterface {
    private static readonly HANDLERS = {
        REFRESH_STATUS: "myPlugin.v1.refreshStatus",
    } as const;

    private readonly _metadata: PluginMetadata = {
        name: "My Plugin",
        version: "1.0.0",
        author: "Your Name",
        description: "A plugin with backend handlers",
        icon: "cog",
    };

    get metadata(): PluginMetadata {
        return this._metadata;
    }

    @handleError({ errorMessage: "Plugin init failed" })
    init(): void {
        this.info("Plugin initialized", {
            plugin: this.metadata.name,
            version: this.metadata.version,
        });

        PluginRegistry.registerHandler(
            MyPlugin.HANDLERS.REFRESH_STATUS,
            (data: unknown) => ({
                ok: true,
                message: "Status refreshed",
                data,
            })
        );
    }

    @handleError({
        returnErrorUI: true,
        errorUIRenderer: (error: Error) => `
            <div style="padding: 16px; border: 1px solid #d33; color: #a11;">
                <h2>Plugin Error</h2>
                <p>${error.message}</p>
            </div>
        `,
    })
    render(): string {
        return `
            <div style="padding: 16px;">
                <h1>${this.metadata.name}</h1>
                <p>${this.metadata.description}</p>
                <button data-role="refresh-status" class="pure-button pure-button-primary" type="button">Refresh Status</button>
                <p data-role="status">Click the button to fetch plugin status.</p>
            </div>
        `;
    }

    renderOnLoad() {
        return defineRenderOnLoadActions({
            handlers: {
                refreshStatus: async ({ element }) => {
                    const response = await window.createBackendReq("UI_MESSAGE", {
                        handler: "${MyPlugin.HANDLERS.REFRESH_STATUS}",
                        content: { source: "renderOnLoad-actions" },
                    });
                    const target = document.querySelector('[data-role="status"]');
                    if (target) {
                        target.textContent = String(response?.message || "Updated");
                    }
                    if (element instanceof HTMLElement) {
                        element.dataset.state = "ready";
                    }
                },
            },
            bindings: [
                {
                    selector: '[data-role="refresh-status"]',
                    event: "click",
                    handler: "refreshStatus",
                    preventDefault: true,
                    required: true,
                },
            ],
            strict: true,
            language: "typescript",
        });
    }
}

new MyPlugin();
```

## Architecture

### IPC Channels (`src/ipc/channels.js`)
- Added `AiCodingAgentChannels` with the following operations:
  - `SMART_MODE`
  - `GENERATE_CODE`
  - `EDIT_CODE`
  - `EXPLAIN_CODE`
  - `FIX_CODE`
  - `PLAN_CODE`
  - Streaming events: `STREAM_DELTA`, `STREAM_DONE`, `STREAM_ERROR`

### Main Process Handler (`src/ipc/ai_coding_agent.js`)
- Implements handlers for all AI operations including Plan Code
- Uses the existing coding assistant configuration from settings
- Supports streaming responses for real-time feedback
- Each operation creates a unique request ID for tracking
- **System prompt includes FDO SDK knowledge**
- **Plan Code handler supports vision models for UI mockup analysis**

### Preload API (`src/preload.js`)
- Exposes `window.electron.aiCodingAgent` with methods:
  - `smartMode(data)` - AI-determined action
  - `generateCode(data)` - Generate new code
  - `editCode(data)` - Edit existing code
  - `explainCode(data)` - Explain code functionality
  - `fixCode(data)` - Fix code errors
  - `planCode(data)` - Generate plugin scaffold
  - Event listeners for streaming updates

### UI Component (`src/components/editor/AiCodingAgentPanel.jsx`)
- React component integrated into the Editor page
- Placed as a tab alongside "Problems" and "Output"
- Features:
  - Action selector dropdown
  - Prompt/instruction textarea
  - Real-time streaming response display
  - Insert code into editor button
  - Clear response button
  - Error handling and display

### Editor Integration (`src/components/editor/EditorPage.jsx` and `BuildOutputTerminalComponent.js`)
- AI Coding Assistant panel added as a new tab in the bottom panel
- Receives `codeEditor` and `editorModelPath` props for Monaco integration
- Can read selected code, current language, and file context
- Can insert generated/edited code back into the editor

## Configuration

### Prerequisites

1. **Add a Coding Assistant** in Settings:
   - Go to Settings → AI Assistants
   - Add a new assistant with purpose "Coding Assistant"
   - Configure with your preferred provider (OpenAI, Anthropic)
   - Provide API key and select a model (e.g., GPT-4, Claude)
   - Mark as default

## Usage

### In the Editor

1. Open a plugin in the editor. Click **AI Coding Assistant** to open the companion with a task monitor in the editor. Shift-click to work in the tab.
2. Choose **New task** for independent work in this workspace, or **Create plugin** for a separate local workspace. Use **Conversation** for follow-ups.
3. Choose **Ask** for a read-only answer, **Plan** for a workspace proposal, or **Agent** for automatic routing. Review the provider and change permissions. Inspect **Context** before sharing.
4. Send the request. Follow **Agent execution** or open **Live activity** from the elapsed time on the editor tab. **Needs you** lists pending decisions.
5. Open **Review** for the diff. **Check proposal** tests supported proposals locally. **Apply proposed changes** rechecks the workspace. Verify the result before continuing.

See [assistant navigation and shortcuts](AI_CODING_RELIABILITY.md#assistant-tasks-and-navigation) and the [FDO design system](FDO_DESIGN_SYSTEM.md).

### Example Prompts for FDO Plugin Development

**Generate a Plugin:**
```
Create an FDO plugin that displays system metrics (CPU, memory, disk) using the SDK
```

**Edit Code:**
```
Add error handling to this plugin and use the SDK's DOMTable class to display data
```

**Explain Code:**
```
Explain how this plugin uses the FDO_SDK base class and lifecycle hooks
```

**Fix Code:**
```
This plugin fails to render - TypeError: Cannot read property 'render' of undefined
```

**Plan Code (Plugin Scaffold):**
```
Create a weather dashboard plugin that displays current weather and a 5-day forecast
```

**Operator-Style Plugin Guidance:**
```
Build a Docker Desktop-like FDO plugin from the closest operator fixture and use requestOperatorTool("docker-cli", ...) with the matching curated capability preset
```

```
Create a Kubernetes dashboard plugin from the closest operator fixture and use requestOperatorTool("kubectl", ...) instead of raw shell commands
```

```
Show the recommended SDK pattern for a Helm manager plugin using curated helpers first and explain the broad capability plus narrow scope pair
```

```
Show the low-level transport pattern for a non-curated action family using createProcessExecActionRequest(...) and requestPrivilegedAction(...)
```

Or upload a UI mockup image and describe:
```
Analyze the uploaded mockup and create a plugin matching this design
```

## Plan Code (Plugin Scaffold) Feature

The **Plan** action is a powerful feature that generates complete plugin project structures with multiple files. This is ideal for quickly scaffolding new plugins or creating complex multi-file projects.

### How It Works

1. **Describe Your Plugin**: Provide a detailed description of what you want to build
2. **Optional UI Mockup**: Upload an image of a UI mockup for the AI to analyze
3. **AI Generates Plan**: The AI creates a comprehensive plan with file structure and content
4. **Execute Plan**: Click "Execute Plan" to automatically create all files in the editor

### Plan Format

The AI generates plans in a structured markdown format:

````markdown
## Plan Overview
Brief description of the plugin and its features.

## File Structure
```
/package.json
/tsconfig.json
/index.ts
/render.ts
/components/
  /WeatherCard.ts
```

## Implementation

### File: /package.json
```json
{
  "name": "weather-plugin",
  "version": "1.0.0",
  "private": true
}
```

### File: /index.ts
```typescript
import { FDO_SDK } from "@anikitenko/fdo-sdk";
import { render } from "./render";

export default class WeatherPlugin extends FDO_SDK {
    get metadata() {
        return { name: "Weather", version: "1.0.0", author: "Example",
            description: "Weather dashboard", icon: "cloud" };
    }
    init(): void {}
    render(): string { return render(); }
}

new WeatherPlugin();
```

### File: /render.ts
```typescript
import { DOM } from "@anikitenko/fdo-sdk";
import { renderWeatherCard } from "./components/WeatherCard";

export function render(): string {
    return new DOM().renderHTML(renderWeatherCard());
}
```

### File: /components/WeatherCard.ts
```typescript
import { DOMText } from "@anikitenko/fdo-sdk";

export function renderWeatherCard(): string {
    return new DOMText().createSpanText("Forecast unavailable", {});
}
```
````

### Features

- **Multi-file Generation**: Creates entire project structures with one click
- **Vision Support**: Analyzes UI mockups when using vision-capable models (GPT-4 Vision, Claude with vision)
- **FDO SDK Integration**: Generated code follows FDO plugin patterns automatically
- **Snapshot Before Apply**: Creates an automatic snapshot so you can undo if needed
- **Smart Parsing**: Automatically extracts file paths and content from AI response
- **Language Detection**: Determines file language from extension for proper syntax highlighting

### Example Usage

**Prompt:**
```
Create a todo list plugin with the following features:
- Add, edit, and delete tasks
- Mark tasks as complete
- Filter by status (all, active, completed)
- Persist tasks using FDO storage
- Use DOMTable for displaying tasks
```

**With UI Mockup:**
1. Upload a screenshot or design mockup
2. Describe: "Create a plugin matching this UI design with full functionality"
3. AI analyzes the image and generates matching code

### Execution Process

When you click "Execute Plan":
1. Creates a snapshot of current workspace (for undo)
2. Parses the AI response to extract files
3. Creates folder structure
4. Creates Monaco editor models for each file
5. Registers files with VirtualFS
6. Shows success message with file count

### Troubleshooting

**No files created:**
- Ensure AI response contains file sections with format: `### File: /path/to/file`
- Check that code blocks are properly formatted with triple backticks
- Try regenerating the plan with more specific instructions

**Partial execution:**
- Check console for specific file errors
- Some files may have been created successfully
- Use the snapshot feature to undo and try again

**Vision models not working:**
- Choose a model that accepts images. FDO checks both the installed Codex CLI's `--image` option and the selected model's recent local catalog entry.
- In Conversation, attach one PNG, JPEG, WebP, GIF or BMP. The file and the PNG created from its pixels must each fit within 5 MB. Animated images contribute one frame.
- FDO sends the image separately. Codex receives a temporary PNG in the isolated working directory. FDO removes that file after the attempt.

### Keyboard Shortcuts

Currently no keyboard shortcuts are assigned, but they can be added in the future for:
- Opening AI Agent tab
- Submitting prompts
- Inserting code

## Testing

### Manual Testing

1. **Test Generate FDO Plugin**:
   - Open editor
   - Go to AI Coding Assistant tab
   - Select "Generate Code"
   - Enter: "Create a plugin that shows the current time using FDO SDK"
   - Submit and verify response includes proper SDK usage
   - Insert into editor

2. **Test Edit Code**:
   - Write a basic FDO plugin in the editor
   - Select the code
   - Go to AI Coding Assistant tab
   - Select "Edit Code"
   - Enter: "Use DOMTable class to display data in a table"
   - Submit and verify response

3. **Test Explain Code**:
   - Select a plugin code block
   - Go to AI Coding Assistant tab
   - Select "Explain Code"
   - Submit and verify explanation mentions SDK concepts

4. **Test Fix Code**:
   - Write plugin code with a deliberate error
   - Select the code
   - Go to AI Coding Assistant tab
   - Select "Fix Code"
   - Describe the error
   - Submit and verify fix

### E2E Tests (`tests/e2e/ai-coding-agent.spec.js`)

Automated tests verify:
- AI Coding Assistant tab is visible in the bottom panel
- Tab switching works correctly
- Panel components render (action dropdown, prompt textarea, submit button)
- Submit button is disabled when prompt is empty
- Submit button is enabled when prompt is filled
- Action dropdown options can be changed
- NonIdealState displays when no response

**Note**: E2E tests require a display server (Xvfb) in headless environments. Run with:
```bash
xvfb-run npm run test:e2e
```

### Unit Tests

Unit tests can be added for:
- IPC handler logic
- Response streaming
- Code insertion logic
- Error handling

## Future Enhancements

### FDO-Specific Features
1. **Plugin Template Generation**: Quick scaffolding of new plugins
2. **SDK Auto-Import**: Automatically import SDK classes when generating code
3. **Plugin Validation**: Check if generated code follows FDO plugin patterns
4. **Live Preview**: Preview generated plugin UI in real-time
5. **SDK Documentation Lookup**: Quick access to SDK docs while coding

### General Features
6. **Context-Aware Suggestions**: Automatically include file dependencies and project structure
7. **Inline Code Actions**: Add CodeLens or inline buttons for quick AI actions
8. **Chat History**: Maintain conversation context across multiple requests
9. **Custom Prompts**: Allow users to save and reuse common prompts
10. **Multi-file Context**: Analyze and suggest changes across multiple files
11. **Refactoring Assistant**: Automated refactoring suggestions
12. **Code Review**: AI-powered code review comments
13. **Documentation Generation**: Auto-generate JSDoc or other documentation
14. **Test Generation**: Create unit tests for selected code
15. **Performance Optimization**: Suggest performance improvements

## Troubleshooting

### "No AI Coding Assistant found" Error
- Ensure you have added a Coding Assistant in Settings
- Verify the assistant is marked as default
- Check that API key is valid

### Streaming Not Working
- Check browser console for errors
- Verify IPC communication is working
- Ensure model supports streaming

### Insert Code Not Working
- Verify code editor is properly mounted
- Check that Monaco editor instance is available
- Look for selection/range issues in console

### Generated Code Doesn't Use SDK
- The AI should automatically use SDK when generating FDO plugins
- If not, explicitly mention "using FDO SDK" in your prompt
- Try regenerating with more specific instructions

## API Reference

### window.electron.aiCodingAgent.generateCode(data)

Generates new code based on a prompt.

**Parameters:**
- `data.prompt` (string): Description of what code to generate
- `data.language` (string): Programming language (auto-detected from editor)
- `data.context` (string): Current file content for context

**Returns:** Promise resolving to `{ success, requestId, content }`

**Example:**
```javascript
await window.electron.aiCodingAgent.generateCode({
  prompt: "Create an FDO plugin that displays weather information",
  language: "typescript",
  context: "// Current file content..."
});
```

### window.electron.aiCodingAgent.editCode(data)

Edits existing code based on instructions.

**Parameters:**
- `data.code` (string): Code to edit
- `data.instruction` (string): How to modify the code
- `data.language` (string): Programming language

**Returns:** Promise resolving to `{ success, requestId, content }`

**Example:**
```javascript
await window.electron.aiCodingAgent.editCode({
  code: selectedCode,
  instruction: "Add error handling using try-catch",
  language: "typescript"
});
```

### window.electron.aiCodingAgent.explainCode(data)

Explains what code does.

**Parameters:**
- `data.code` (string): Code to explain
- `data.language` (string): Programming language

**Returns:** Promise resolving to `{ success, requestId, content }`

**Example:**
```javascript
await window.electron.aiCodingAgent.explainCode({
  code: selectedCode,
  language: "typescript"
});
```

### window.electron.aiCodingAgent.fixCode(data)

Fixes code with errors.

**Parameters:**
- `data.code` (string): Code with errors
- `data.error` (string): Error description
- `data.language` (string): Programming language

**Returns:** Promise resolving to `{ success, requestId, content }`

**Example:**
```javascript
await window.electron.aiCodingAgent.fixCode({
  code: selectedCode,
  error: "TypeError: Cannot read property 'render' of undefined",
  language: "typescript"
});
```

## Implementation Details

### Streaming Response Handling

The AI Coding Assistant uses a streaming approach for better UX:

1. User submits a request
2. Backend creates a unique `requestId`
3. Backend starts streaming LLM response
4. Frontend receives `STREAM_DELTA` events with chunks
5. Frontend appends chunks to display
6. Backend sends `STREAM_DONE` when complete
7. Frontend enables "Insert into Editor" button

### Code Insertion

When inserting code:
1. Extracts code from markdown code blocks if present
2. Uses current editor selection as insertion point
3. Pushes edit operation to Monaco editor
4. Maintains undo/redo history
5. Returns focus to editor

### Error Handling

- Network errors displayed as tags with error messages
- Invalid responses handled gracefully
- API key errors caught and displayed
- Streaming interruptions handled with error events

### FDO SDK Knowledge Integration

The AI system prompt includes:
- FDO SDK class structure and patterns
- DOM element generation capabilities
- Plugin lifecycle and metadata requirements
- Common FDO plugin patterns and best practices
- Examples of proper SDK usage

This ensures the AI provides context-aware suggestions that align with FDO development practices.

## Contributing

When adding new features to the AI Coding Assistant, consider:

1. **Updating the System Prompt**: Add relevant context about new SDK features
2. **Testing with Real Scenarios**: Validate AI responses against actual plugin development
3. **Error Handling**: Ensure graceful degradation when AI responses are invalid
4. **Performance**: Monitor token usage and response times
5. **User Feedback**: Collect feedback on AI response quality and accuracy

## References

- FDO SDK Repository: https://github.com/anikitenko/fdo-sdk
- FDO Main Repository: https://github.com/anikitenko/fdo
- Native provider architecture and validation: [AI Coding Assistant reliability](AI_CODING_RELIABILITY.md)

### Plugin conversation history

The Editor saves the conversation on this device, separately for each plugin workspace. Reopening the workspace restores the latest reply and prior messages. Continue typing a follow-up in the same prompt; the recent conversation accompanies the current workspace context. Current files remain authoritative, and Review first still prevents automatic application.

Clear conversation removes the saved conversation for this plugin without changing its files. History retains up to 60 messages, capped at 20,000 characters each. Requests include up to 12 recent messages with a total content budget of 24,000 characters; entries rejected by the plugin-scope check are excluded. Storage failures leave the conversation available for the session and show a warning.

Snapshot restores add an event to the conversation. Messages identify their source snapshot; applied replies also identify the snapshot saved after the change. Each new request includes the current snapshot ID and current files. Restoring clears the previous response's apply controls and attempts to cancel any active request. A synchronous restore revision guard prevents stale edits even if cancellation arrives late, including switching away and back to the same snapshot. Creating the assistant's own restore points does not invalidate its request.
