# FDO AI Gateway

FDO keeps one active task per editor workspace, Chat with AI session or installed plugin. A task belongs to its caller. Opening a task does not start a model request, authorize a file change or make another caller’s history available.

See [Adaptive repair](AI_GATEWAY_ADAPTIVE_REPAIR.md) for the observation contract, dependency order and offline checks.

## How the desktop Gateway works

[Explore the diagram on the FDO website](https://fdo.alexvwan.me/ai-coding.html#ai-gateway) · [Response formats and recovery limits](AI_CODING_AGENT.md#fdo-ai-gateway-response-protocol) · [Implementation epic #66](https://github.com/anikitenko/fdo/issues/66)

The Coding Assistant captures the workspace revision and asks a configured provider for one step at a time. FDO turns the response into typed events. A file event is a proposal. Only the editor can apply it after the applicable checks and developer approvals.

```mermaid
flowchart TD
    Editor["Coding Assistant"] --> Input["Capture source and scope · mask recognized secrets"]
    Input --> Budget{"Dispatch allowed?"}
    Budget -->|No| Stop["Stop and report the blocker"]
    Budget -->|Yes| Provider["Configured provider and model"]
    Provider -->|Response| Decode["Normalize against the captured source"]
    Provider -->|Timeout, rate limit or outage| Route{"Eligible backup approved?"}
    Route -->|Yes| Backup["Select backup for this step"]
    Backup --> Budget
    Route -->|No| Stop
    Decode -->|Invalid format| Retry{"Correction available?"}
    Retry -->|Yes| Budget
    Retry -->|No| Stop
    Decode -->|Question| Ask["Pause for developer input"]
    Ask -->|Answer and approved scope| Budget
    Decode -->|Explanation| Answer["Display answer"]
    Decode -->|File proposal| Review["Optional independent review or consensus"]
    Review --> Verify{"Editor checks and approvals pass?"}
    Verify -->|No| Stop
    Verify -->|Yes| Apply["Apply to the checked workspace revision"]
```

[Routing](../src/utils/ai/gateway/providerRoute.js) and the [recovery budget](../src/utils/ai/gateway/recoveryBudget.js) are independent. An approved fallback still needs a compatible endpoint and sufficient budget. A parsing error goes through the [response protocol](../src/utils/ai/gateway/responseProtocol.js) and the correction rules for that mode. A transport failure can also retry on the same provider. The diagram omits these same-provider transport retries for clarity.

[Reviewer and Consensus](../src/utils/ai/gateway/candidateReview.js) are alternatives to automatic fallback. FDO checks each candidate against the captured workspace and rechecks the selected result. The [editor](../src/components/editor/utils/validateAiWorkspaceCandidate.js) reports which checks ran. Whole-workspace proposals can require source, dependency, publishing, deployment, TypeScript, build, test and acceptance checks. A direct edit can have fewer checks. A local pass leaves signing and registry submission to the developer.

## Agent mode example · repairing a ZIP export

A registry report describes a source check. It can be useful before the plugin has ever run. An explicit request to search runtime logs still uses the log workflow.

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant UI as Plugin editor
    participant Check as Local publishing check
    participant GW as AI Gateway
    participant Model as Coding provider
    Dev->>UI: Paste export findings in Agent mode
    UI->>Check: Check current workspace files
    Check-->>UI: All findings and locations
    alt Explanation requested
        UI->>GW: Ask for diagnosis using source evidence
        GW-->>UI: Read-only answer
    else Repair requested for one source file
        UI->>GW: Supply source, findings and target
        GW->>Model: Request a scoped fix
        Model-->>GW: Reply with a question or edits
        opt A developer choice is needed
            GW-->>Dev: Show the choices
            Dev->>GW: Confirm an answer
            GW->>Model: Continue the pending step
            Model-->>GW: Proposed edits
        end
        GW-->>UI: Normalized proposal
        UI->>Check: Recheck the proposed files
        opt Only supported feature declarations remain outside scope
            UI->>Dev: Show the exact package.json change
            Dev->>UI: Approve or decline
        end
        UI->>UI: Verify the approved candidate and source revision
        UI-->>Dev: Apply if approved and valid, otherwise report blockers
    end
```

For [the Userscript Studio report](https://github.com/anikitenko/fdo/issues/64), FDO can direct the provider to `/view.ts` while retaining the full report. The host derives `fdo.compatibility.features` from the proposed source, so removing an API can remove the need for a new declaration. Existing requirements are preserved. The [manifest repair](../src/utils/ai/gateway/manifestRepair.js) does not grant capabilities. A developer using another assistant can run `fdo validate . --publishing --json` or the `fdo_validate_publishing` MCP tool to check the source.

## Task ownership and diagnostics

```mermaid
flowchart LR
    Editor["Editor workspace"] --> Repair["Scoped repair operations"]
    Repair --> Tasks["Caller-scoped task store"]
    Chat["Chat with AI"] --> Session["Check chat session"]
    Session --> Tasks
    Plugin["Installed plugin"] --> Access["Check identity, declaration and grants"]
    Access --> Tasks
    Tasks --> Resume["Inspect or explicitly resume saved work"]
    Editor -.->|Local tracing enabled| Metrics["Allowlisted attempt metadata"]
    Metrics --> History["Encrypted local traces"]
    History --> Dashboard["Observability dashboard"]
```

The [task store](../src/utils/ai/gateway/coreTasks.js) saves work needed for recovery. Chat and plugin callers manage their own records through the [internal API](#internal-api-for-chat-and-plugins). They do not gain permission to call a provider or read someone else's tasks. [Gateway metrics](../src/utils/ai/gateway/taskMetrics.js) follow a separate path. Clearing the dashboard leaves saved repairs intact.

## Opt in to provider fallback

In **AI Coding Assistant → Agent settings → Collaboration**, choose **Fallback** and select an eligible secondary assistant. Confirm the request and recipient in **Share once & run**. Each launch requires a new decision. A denial leaves the solo path available.

The selected assistant starts each step. A timeout, temporary provider failure or rate limit can move the failed step to the next eligible assistant. The backup receives that step's filtered prompt and relevant context. This can include workspace source, diagnostics, approved answers, earlier proposals and an attached image. Prompt filtering has the limitations described below. The backup uses its own configured credentials. Editor consent does not enable routing for Chat or plugins.

* A handoff keeps accepted answers, completed files and the existing validation and write checks. It grants no new file or tool permissions. A correction to the same step continues at the current destination. Repeated entries and failed destinations are skipped.
* Approval denials, policy rejections, invalid edits, authentication or billing errors, cancellation and exhausted recovery limits cannot trigger a handoff. Output formatting and validation use the existing recovery rules.
* The editor shows the reason, destination, attempt number and cumulative recovery requests and tokens. Each additional dispatch spends the same recovery budget, priced at the destination's rate. Reservations include estimated input and allowed output even when a failed call returns no usage. They can exceed billed usage.
* Automatic destinations are direct API integrations. A selected CLI can start the task. Automatic routing never launches a second CLI or transfers a Codex step with assigned hooks, skills or MCP tools. Image requests require affirmative image support. FDO checks structured output, streaming, input size and output allowance for the current step. The displayed limits are routing caps. Smaller known model limits take precedence and the provider can still reject a request.
* For a local Ollama primary, **Only use local Ollama endpoints** restricts routing to native loopback endpoints and excludes known cloud models and remote execution metadata. FDO cannot verify how a custom local server processes requests. A local-only host or assistant setting also applies.

## Independent review and consensus

Choose **Reviewer** or **Consensus** in **Agent settings → Collaboration**. Verify the route and inputs for each launch. Changing a saved choice never authorizes sharing.

* **Reviewer** sends one additional model the original task, answers, SDK evidence, captured files, proposed diff and local check results. Findings must identify a changed file, severity and issue. The reviewer has no write or tool access. If it raises findings, inspect them and choose whether to keep the checked proposal. A missing, malformed or timed-out review stops the operation.
* **Consensus** requests independent changes from one or two additional models. They get the same starting files and task evidence. Each works within the primary proposal’s file scope and cannot see another model’s draft. A previously approved plugin guide stays fixed. Direct edits must retain the source outside a unique selection.
* **Candidate checks** shows each model’s changes, source and SDK checks, TypeScript and build outcomes, workspace tests, acceptance checks and local registry results. Expand a file to inspect its diff. For edits to an existing plugin, the registry check shows outstanding errors and blocks newly introduced violations. A new plugin must pass the full registry source check, including during scoped retries. Build and SDK compatibility checks still apply in both cases. Test coverage depends on the workspace. A missing suite is marked as not run. These local results do not certify runtime behavior, signing, upload or registry acceptance.
* Identical proposals share credit. FDO can combine distinct files or disjoint line ranges, treating all edits in one file from one candidate as one range. Overlaps require choosing a complete proposal. You can also keep the workspace unchanged. Failed candidates are excluded regardless of votes. FDO rechecks the selected result before returning it to the normal editor validation and apply flow.
* Each independent request replaces automatic fallback. All dispatches in that operation, including initial generation, retries and additional providers, share request, time, token and estimated cost limits. Configured limits can stop a large scaffold early. The same eligibility, local-only, prompt filtering and image restrictions apply. A provider that cannot accept the complete context is skipped by fallback and blocks an explicitly requested review. Stopping a request cancels in-flight generation and discards late replies. Starting a new operation requires a new validation against current source.

## Resume a repair

Open AI Coding Assistant in the same workspace. Expand **Inspect task and proposed changes** to compare the proposed files with current source and see recorded answers, findings, scope, remaining checks and recovery usage.

* **Resume with …** explicitly sends the unfinished repair to the selected assistant. To switch providers, select another assistant before clicking. The pending question is shown before the next model call. An accepted choice travels with the repair.
* **Resume validation and apply** uses saved source locally. Both resume actions apply only after validation. Source, scope and registry policy are checked again. Type checking, build and test results are reused only for the same proposal, test requirements, workspace revision, snapshot and host/SDK version.
* **Recover request** copies the original prompt into the composer. Review and submit it as a new operation, with fresh permissions and budget. **Discard saved repair** removes local task data and leaves workspace files untouched.
* Stop cancels work in progress. Resuming requires a new explicit action. A changed source, switched snapshot or incompatible host blocks reuse. After an interruption at the write boundary, inspect the workspace and its recovery snapshot before starting over. FDO will not replay that write.

This covers scoped workspace repairs, including the provider repair step in Review & Repair, and whole-file Fix requests, including Smart requests routed to Fix. Selected fragments, image attachments and open-ended conversations are outside automatic repair recovery. Generation checkpoints are separate. A new standalone repair replaces the preceding standalone proposal.

Open a linked repair from its issue. Each attempt keeps its own checkpoint, dispatch accounting and candidate history when you switch tasks. The desktop identifies the workspace from the editor window. Its detached assistant shares that binding. Opening a fresh draft with the same name starts a separate workspace generation.

**Pause** lets the current linked repair step settle. A returned draft stays in its checkpoint for validation. **Resume** checks the workspace and permissions again. A correction uses the remaining allowance. An uncertain request keeps its reservation and requires explicit confirmation before another send. Switching issues, detaching the assistant or reloading the editor does not restore the allowance.

Answer each linked question in turn. **Next question** saves the partial answers locally. Confirm any additional files separately. **Submit answers** sends the complete set to the desktop for acceptance. After an interruption, reopen the issue to review matching partial answers and reconfirm any file additions.

## Local record

Version 1 records live in the desktop user data directory under `core-gateway/tasks`. Keys are hashed per caller. The host writes a private temporary file, flushes it and atomically replaces the previous record. A checksum detects corruption. Each record is limited to 8 MiB. After seven days without updates the host removes expired contents on access or when the store next opens. Retired and expired linked attempts leave a small marker so reopening them cannot renew the budget. An older workspace-wide linked checkpoint moves to its attempt key only when the bound issue store confirms ownership. A workspace name alone cannot recover an unbound legacy proposal.

Records contain the filtered task text, source hashes, findings, decisions, approved paths, replacement content for proposed files, progress and recovery reservations. They exclude assistant configuration, credentials from provider settings, raw streams and unrelated source files. Common credential formats are rejected. Local files can contain sensitive source and user text. Do not paste secrets. Recovery dispatches are reserved before sending, so interruption or switching provider does not replenish the retry budget.

## Prompt privacy

FDO replaces recognized credentials with `[FDO_REDACTED]` on the desktop before a prompt reaches an AI provider. The filter covers common API keys, authorization headers, password assignments, private keys, signed tokens and credentials in URLs. It also checks text assembled from history, source context, developer answers and retries. It runs for direct API calls and Codex CLI. Transport authentication is separate.

New Chat messages and saved task requests retain the filtered text. Recovering a request does not restore masked values. The editor keeps the original workspace for exact matching and rejects proposed replacements containing the mask. Reference credentials through the SDK secret store.

Detection is pattern-based. Unlabeled secrets, custom formats, images, binary attachments and data accessed independently by tools may contain information the filter cannot detect. Review sensitive input before sharing it. Existing local history is not rewritten.

## Internal API for Chat and plugins

The main process binds the caller. Chat code can call `window.electron.aiChat.gatewayTask({sessionId, ...request})` for an existing session. The editor uses its own typed repair operations. Plugins declare and receive `system.ai` (**Host AI access**) plus the operations they need under **Capabilities → Host AI access → AI**.

| Permission | What it allows |
| --- | --- |
| AI Gateway · Read task history (`system.ai.gateway.history`) | Inspect this plugin’s one saved task, including its request, findings, answers and completed steps. No access to chat messages, editor repairs or other plugins. |
| AI Gateway · Manage tasks (`system.ai.gateway.tasks`) | Create, checkpoint, resume, complete or discard this plugin’s task. Also requires Read task history. |
| List AI assistants (`system.ai.assistants.list`) | Show available assistant metadata for selection. |
| Send AI requests (`system.ai.request`) | Send prompts to an assistant, which may consume credits. This grant alone cannot access saved tasks. |

The desktop host checks current grants and the plugin declaration on every task operation. A standalone web export cannot provide this desktop service.

A plugin view can use the injected host bridge. This example saves a two-step task, records one step and retrieves the remaining work.

```js
async function gateway(content) {
    const result = await window.createBackendReq('UI_MESSAGE', {
        handler: 'fdo.ai.gateway.v1', content,
    });
    if (!result.ok) throw new Error(result.code);
    return result.task;
}

const task = await gateway({
    op: 'create', request: 'Compare two reports', revision: 'reports-v3',
    pending: ['compare', 'summarize'],
});
await gateway({
    op: 'checkpoint', id: task.id, sequence: task.sequence,
    revision: task.revision, step: 'compare',
});
const saved = await gateway({op: 'inspect'});
```

Chat returns the record directly. The plugin bridge returns `{ok, task}` or `{ok: false, code}`.

| Operation | Input and effect |
| --- | --- |
| `create` | Provide `request`, `revision` and ordered `pending` step names, with optional `findings`. Fails if a task already exists. |
| `inspect` | Returns the current record or `null`. |
| `resume` | Supply `id`, `sequence` and the current source `revision`. Returns the task with a new sequence. |
| `checkpoint` | Supply the same identity fields, the first pending `step` and an optional `answer` object with `question` and `answer` strings. |
| `complete` | Supply the latest identity fields. Removes a task with no pending steps. |
| `discard` | Supply `id` and `sequence` to remove the matching task. Use `corrupt: true` only for an unreadable record. |

Use the latest returned sequence for each mutation. On a conflict, inspect again. The caller performs its own work and chooses a stable revision of its inputs. The AI Gateway never evaluates step names or runs arbitrary plugin instructions.

## Provider reliability dashboard

Open **Configure FDO → Observability**, turn on **Record AI traces locally**, and save. Choose **Open dashboard** under AI Gateway. The dashboard shows the latest 200 Coding Assistant tasks started in the selected 24-hour, 7-day or 30-day window, limited by AI trace retention. Refresh to include newly finished work. Each gateway invocation is one task. A later invocation, including an editor-initiated follow-up repair, starts a new task.

Select a provider and model to filter the timeline. Expand a task to see every dispatch, including other models used during fallback and review. Step numbers identify repeated work without recording file names. A provider failure means the request stopped before normalization. A parsing failure means the response failed the expected format. A workspace failure means the proposal failed host checks. Policy stops include routing and recovery limits.

- **First try** and **Eventual** count accepted first and final attempts per logical step. Developer questions and cancelled tasks are excluded from these rates. Each model row counts the steps that model attempted. If model A times out and model B succeeds, A records a failure, B a first-try success, and All models an eventual success.
- **Completed** describes the gateway result and any reported editor verification. It does not imply installation or publication. A composite proposal can fail workspace verification even if each file passed individually. Unchanged registry findings in an existing plugin can remain visible without blocking an edit.
- **p50 and p95** use nearest-rank elapsed times from provider dispatch through response or interruption. They include retries and questions. Time spent waiting for a developer answer is part of task duration only.
- **Tokens and estimated USD** sum available reports and show how many requests supplied data. The dashboard uses the local usage ledger's cost estimates. Local inference excludes hardware and electricity. A dash means no data. Partial token counts appear on individual attempts.

Gateway traces are encrypted in local observability storage. They exclude prompts, replies, file contents, paths, credentials, developer answers and free-form check details even with content capture on. They are never queued for Langfuse. Turning off local tracing stops new recordings. **Clear Gateway history** deletes these records across all dates and leaves chat traces, compact repair diagnostics, usage accounting and resumable tasks intact.

## Workspace memory

The [paired coding benchmark](ai-memory-benchmark.md) compares locally verified outcomes with memory disabled and enabled. Its task counts are separate from the Gateway dashboard’s logical steps.

In the desktop editor, open **AI Coding Assistant → Memory & Knowledge → Workspace memory** and turn on **Enable memory for this workspace**. Choose **Add note**, select a fact, case, preference or decision, then enter a note and optional evidence such as a file, test or commit. Avoid secrets and private source. FDO rejects some recognizable credentials, but detection is incomplete.

Changing assistants preserves your notes and repair cases. Records stay on this device. Only a reference you approve can be added to a coding request. FDO keeps the consent prompt and your choice out of provider messages, conversation history, repair checkpoints and Gateway traces. Enabling memory does not import previous work. Chat, installed plugins, MCP clients and web exports have no memory access.

- Expand a note to inspect its evidence, edit it or compare an earlier revision. Restoring older text and evidence creates a new revision and preserves the current enabled or disabled state.
- **Disable entry** keeps the entry available for inspection. Turning workspace memory off hides all entries and prevents access to their contents until re-enabled. **Forget** deletes one entry and its revisions. **Clear workspace memory** deletes every entry here, even when off. These actions leave conversation, pending repairs and traces intact. Clearing Gateway history has no effect on memory.
- Each workspace has 32 slots shared by notes and repair cases. A note can contain 2,000 characters plus 500 for evidence. The latest 10 revisions are retained. The default lifetime of each source and all its revisions is 90 days, including when disabled. See [managing workspace memory](#managing-workspace-memory) to preview retention or reclaim slots. FDO checks expiration on access and periodically while the store is running.
- Reload memory after another editor changes it. FDO rejects writes based on an older workspace version. Closing the section discards unsaved edits.

The desktop host binds the editor to its workspace. When a draft is saved or deployed, the host keeps an opaque workspace ID in the local plugin registry so reopening the plugin preserves its memory. Reusing a released draft name starts a separate workspace. The profile’s separate `coding-memory.sqlite` database holds opaque workspace and entry identifiers, change times, version tokens and the workspace switches. OS-protected records contain the notes, repair cases, evidence and revision history. There is no plaintext search index. If storage or OS protection is unavailable, coding can continue without memory. Unlock the OS credential store and reload memory before retrying.

### Remember a developer decision

Choose **Remember this decision** in workspace memory. Start with a blank form or select an eligible answer from the latest task. Edit the summary, context, alternatives, rationale, evidence, applicability and reasons to reconsider. Each field accepts up to 500 characters. Newly answered questions stay visible in local conversation history and are excluded from subsequent requests. An unfinished repair can still resume with its own answers. Only **Save reviewed entry** creates a reusable record.

- A **decision** explains a choice. A **preference** expresses what the developer wants. A **fact** should reference something the developer can verify again.
- A **workflow** also requires preconditions, steps, expected checks and stop conditions. **Review as workflow** starts a separate draft from a checked repair with at least two independent confirmations. Review the procedure before choosing **Approve and save workflow**. FDO never runs the steps automatically.
- **Personal default** stores one keyboard shortcut preset separately on this device. **Review workspace copy** starts a local preference using only the preset, without any project text. Saving, revising or clearing the preset leaves existing workspace copies untouched.

During coding, planning and explanations, the editor displays up to three local citations from the latest enabled revisions. Matching uses words in the request and the reviewed summary and applicability, plus explicit shortcut preferences. Each citation shows the reason for the choice, with its evidence and constraints available for inspection. Ordinary notes stay outside retrieval. Editing a reviewed entry supersedes the previous revision.

For example, select **Show Ctrl and Cmd together** and explain that it avoids platform detection. A later request for platform-specific shortcuts prompts a fresh choice. Choose **Use current requirements** to proceed without that preference or cancel to revise it. Changes to the recorded host, SDK contract or registry policy also trigger review. Matching is heuristic. Check the cited assumptions before relying on them.

Only a selected shortcut preset can be offered to the assistant after a separate preview and consent for that request. Free-form summaries, workflow steps and rationale stay local. The same destination and routing limits apply as for repair references. No citation or preset can answer a pending question, expand scope or grant a capability. Manifest requirements are recomputed from the candidate. Approval for an additional manifest path is bound to the source proposal and corrected manifest in that repair.

**Preview export** on an enabled reviewed decision or workflow offers Markdown and JSON v2. Review project details before copying. Exports include only the selected fields and omit automatic records, revision history, provider settings and approvals. Use **Import JSON** to inspect a candidate. Version 2 uses `schemaVersion` set to `2` and an `entry` object. Version 1 uses `schemaVersion` set to `1` and a `decision` object with the same decision fields except the optional `shortcut` preset. Imports are untrusted drafts and require explicit review and saving. Copying a preview never writes a repository file. Project documents and plugin guides still go through the usual edit, guide review and validation steps.

### Review a repair strategy

[Phase 17](https://github.com/anikitenko/fdo/issues/98) adds a local review to eligible new repair cases. Enable **Workspace memory** and **Record checked AI repairs**. After applying a checked repair, open its case and expand **Repair strategy**. Inspect the conditions, checks that ran, behavior to preserve and reasons to stop. Missing checks stay visible.

Choose a narrower technique or restrict it to the original source, then **Save corrected draft**. The cause starts as unknown. Only a matching registry diagnosis can be selected as a confirmed cause. Review the saved draft and select **Recheck and mark reusable**. FDO compares the current editor files with the complete applied snapshot, revalidates dependencies, and repeats the local registry check for publishing claims. **Recheck applicability** verifies a historical review against the current snapshot. If an SDK, guide, assigned skill, test or source changes, the historical review alone is insufficient.

For example, replacing only the forbidden browser member in a timer cleanup loop with the permitted timer function produces a timer draft when the registry check passes. The host checks the substitution without executing plugin code. Filtering out handle zero, deduplicating handles, changing iteration order or removing cleanup can also pass publishing. Those changes do not qualify for this timer draft. A runtime check must still establish the active group and exact cancellation sequence, including repeated handles. A generic test pass does not establish that coverage.

**Storage and lifecycle.** The optional version 1 strategy inside the protected case envelope has a stable ID, revision, status, case ID and supporting revision, cause, restriction and technique key. The key selects a fixed problem, technique, preconditions, invariants, exceptions and required checks. The supporting case supplies observed diagnostics and individual check results. No source, patch, provider text or extra database row is needed. Older cases remain readable without backfill. Each edit replaces the local draft and requires fresh review. Disabling and re-enabling returns it to draft. Forgetting a strategy keeps the case. Forgetting or expiring the case removes both.

This review applies only to the local strategy description. It does not change Phase 16 retrieval, retry behavior, permissions, provider prompts or project files. Disable the underlying case to exclude it from existing retrieval. Guide publication still requires separate approval.

### Record checked AI repairs

Turn on **Record checked AI repairs** under **Workspace memory** to capture future proposals that reach editor validation. This switch starts off, including for existing workspaces. Turning workspace memory off also turns off capture. Reopen the section or reload after an edit to see the latest evidence.

- **Reply accepted** means the editor has a concrete proposal to check. A cancelled task can leave an unverified proposal. Declining a permission or stopping a task gives no negative feedback.
- **Checked** records the results available for that proposal. Skipped, blocked and unavailable checks provide no evidence of success. A rejected proposal stays a candidate. A later attempt can reference rejected alternatives.
- **Applied** requires the editor files to match the checked candidate. The host compares source hashes and checks local registry rules. In the ZIP example, reducing 17 findings to five records an incremental repair. Clearing the last five earns a **local source pass**. This verifies only those source rules. Signing, server acceptance and runtime behavior require separate evidence.
- **Mark helpful**, **Mark wrong** and **Mark obsolete** let you add an optional correction. Keep source and credentials out of this field. Helpful feedback cannot promote a candidate. Wrong or obsolete feedback, a later failed assertion or editor diagnostic on the same source, or a snapshot switch from the applied files back to their exact baseline marks the case **stale**. Compare revisions to inspect the earlier evidence. You can disable or forget a case. Editing and restoring are available only for manual notes.

The host processes workspace files in memory. Automatic records keep hashed task, candidate and source references, categories of changes and resolved findings, check results, host version, SDK and policy fingerprints, and links to related attempts. They omit file contents and paths, prompts, replies, diagnostics text, streams and attachments. Feedback and corrections are explicit developer input. Replaying the same task and step with the same candidate does not add a confirmation. Counts reflect distinct tasks with matching confirmed changes and versions, excluding disabled, stale and forgotten entries.

Recording works independently of Gateway tracing. Recording alone makes no provider request and applies no edit.

### Reviewing guidance for a project

Open **Review guidance** on a current publishing repair or a reviewed shortcut decision. Inspect the proposed rule, its audience and the evidence before approving a project edit or copying a separate reusable skill draft. See [reviewing a lesson for project use](ai-guidance-review.md) for validation, privacy and reversal.

### Using previous repairs across assistants

When you request help with a publishing failure, FDO checks the current editor files, including unsaved changes. It considers only enabled local source passes for this workspace with matching host, SDK and registry policy. The source and dependencies must match the earlier failing revision. Changes to unrelated documentation are allowed. FDO withholds records with unknown dependencies and checks applicable guides and assigned skills. See [when FDO can reuse coding memory](ai-memory-dependencies.md) for the checks and local review options. A log search, an unsupported diagnostic or a stale case yields no reference.

FDO ranks current diagnostic, file and symbol matches first, then uses lexical overlap, local token similarity, freshness and independent confirmations. The local embedding method is versioned as `fdo-token-trigram-64-v1`. Vectors are rebuilt on lookup without a provider or a shared search index. Setting `ai.memorySemantic` to false selects lexical ranking without vectors.

**Share a repair reference?** shows the destination, the reason and the exact proposed excerpt. Choose **Continue without memory** to exclude it, or **Share this reference** for this request and its retries with that assistant. FDO constructs at most one excerpt from check counts and known diagnostic and resolution categories. It never copies stored prose, patches, corrections or prior decisions. A fresh invocation, including a resumed task, requires new consent. Fallback, Reviewer and Consensus withhold references throughout the route because other assistants can receive drafts. Local-only routing still applies.

Open **Coding context** to inspect the last dispatch locally. The report lists sources, revisions, sizes and reasons. Required diagnostics, host contracts, the request and the approved scope stay together. When space runs low FDO drops the optional reference first. If the required input and output allowance cannot fit, dispatch stops.

Host permissions, response validation and executable checks always apply. The current request sets intent inside the approved scope. Current source, installed SDK evidence and policy settle technical questions. Project guidance applies from the root `AGENTS.md` and ancestor directories of the targeted file, with more specific guidance taking precedence there. The reviewed plugin `/SKILL.md` defines project acceptance criteria. Codex loads separately assigned skills on demand. Only the user’s explicit mentions can select a skill up front. Prior repair evidence and conversation history confer no authority. Unresolved project choices use the developer decision dialog.

### Inspecting recurring failures

Workspace memory groups rejected publishing checks by verified operation, failure kind, host, SDK, registry policy, build configuration, tests, guidance and assigned skills. Version 1 recognizes direct calls on unshadowed browser globals and registry feature prerequisites. An unchanged violation is an incomplete repair. A failed suite without a specific attributable assertion stays separate. Transport failures, cancelled requests, missing checks and ambiguous findings supply no technical warning.

Open a group to see the contributing case revisions and successful repairs, including changed conditions. Retries share a task count. **Split from group** isolates a case, **Attribution wrong** removes its association and **Restore grouping** reverses either choice. **Forget** removes the case. Groups are rebuilt from live protected records. Coding context shows applicable groups locally after checking the current target. They never enter the provider prompt or affect permissions, ranking, retry limits or stopping rules.

### Managing workspace memory

In **Workspace memory → Manage memory**, inspect slot use, protected payload size and expiry dates. Automatic capture reserves the last two slots and last two source positions for developer entries. Up to 12 unverified attempts can be kept, including pending checks. A new automatic case stops at the first applicable limit. The last skipped capture reason is shown for this session. A pending case can still record checks and application in its existing slot when full. Coding, reading existing evidence, manual corrections and deletion remain available. No entry is evicted for a new capture.

* **Preview retention** shows affected sources and deadlines for attempts, verified repairs and authored entries. Each class supports 7, 30, 60 or 90 days. Existing records keep their old deadlines at migration. Confirming the preview applies the new durations from the stored change dates, deleting overdue histories immediately. New content and new check results can start a new lifetime. Reading, reuse, grouping, rollback, disabling and enabling do not renew it. Strategies share the case lifetime. Failure groups are rebuilt from live sources. Clearing workspace memory resets these settings.
* **Preview cleanup** selects rejected attempts and unfinished attempts at least a day old. Disabled records, applied work, strategies, manual attributions and developer feedback are excluded. Confirming deletes the listed histories permanently.
* **Preview consolidation** shows compatible local publishing passes, exceptions, conflicts and slots saved. A common change, failing and repaired source, host, SDK, policy, checks and dependency constraints must match. Sharing a slot preserves each original encrypted history, expiry and independent origin. It saves logical capacity only. Up to 64 sources can be retained. **Undo consolidation** separates surviving sources, even if that leaves more than 32 slots occupied. New entries then wait for space. Revising a source separates it. Forgetting or expiry never restores a previous copy.

Changes use the version displayed by the editor. If another window changes memory, reload and review the new preview before confirming.

### How FDO counts evidence

[Phase 19](https://github.com/anikitenko/fdo/issues/100) separates three questions in **Workspace memory**.

* **Uses** count distinct logical tasks with an eligible outcome for the claim. A retry, fallback or reviewer vote adds no extra use for that task.
* **Independent discoveries** count qualifying original observations. The host must have a complete dispatch record and the relevant local check must support the claim. Two tasks sharing a recorded origin count once. A repair that inherited evidence can point back to an existing discovery. Repeating its solution cannot create another one.
* **Behavioral checks** count distinct pairs of an acceptance criterion description and a passing test callback. FDO compares hashes of callback syntax, ignoring comments and formatting. Renaming a test or running it again adds no validation for the same criterion. A different passing callback can provide additional validation for that behavior. It cannot increase the discovery count. These checks do not prove that two tests exercise different semantics.

For example, A repairs a publishing failure. B receives A's repair reference. C uses a reviewed project rule derived from A. With all three local passes on the same change, host, SDK and policy, the panel can show three uses and one discovery. Forget A and neither B nor C becomes an original discovery. The project rule remains until you [reverse it separately](ai-guidance-review.md).

#### Inspecting the chain

Open **Evidence history for this attempt**. Retrieved, previewed and locally cited references are distinct from evidence included at provider dispatch. Inclusion means possible influence. The history cannot establish what an assistant relied on. Structural advice links to its case and available strategy revision. Failure groups are local citations only. The existing project marker is unchanged. After an approved write the host binds the digest of the resulting guide to the reviewed source revision in protected workspace memory. Changed or unlinked marked guides cannot grant fresh credit.

The same root calculation is used for exact repair retrieval, structural ranking, guidance proposals and failure groups. Each caller first selects its eligible cases. For example, a proposal must still match the exact applied workspace. The calculation follows included links through live revisions in this workspace, with a maximum depth of 32 entries and 96 links per attempt. It deduplicates shared ancestors and task origins. A missing, disabled, superseded, corrected or expired ancestor cannot be substituted with a newer revision. Incomplete resumes, cycles, overflow and records predating dispatch tracking earn no additional credit. The panel lists unresolved and contrary cases. A legacy repair may still pass the original eligibility checks.

The journal is scoped to the bound editor and capture session. It stores only opaque references and stages. Protected case histories retain those references after restart. Disabling capture stops new receipts. Forgetting a case removes its content and invalidates in-flight receipts. An opaque reference may remain in a dependent case so FDO can recognize missing ancestry. Work copied outside tracked dispatches may have no identifiable origin. No provider call, global learning store or extra permission is introduced.

### Measuring learning over time

The [offline learning study](ai-learning-study.md) compares memory and retry feedback in four matched conditions, including a change of SDK and a switch between scripted solvers. It uses separate histories, a versioned manifest and redacted results. Its outcomes cannot clear the earlier evaluation gates.

### Inspecting memory health and study results

In the Coding Assistant open **Workspace memory → Memory health**. The snapshot covers the current editor workspace. A slot may hold several sources. Revisions are retained versions of those sources. Usage counts distinct tasks while discovery counts follow verified publishing roots. Neither frequency nor approval proves an improvement. Inspect an entry to see the latest applicable checks, historical citations, inclusions and the available correction and review controls. Reload after changes from another editor. There is no reconstruction of deleted history or dependency on tracing.

**Measured outcomes** opens a local JSON file up to 4 MiB. Choose a Phase 12 scripted v1 report, a baseline, hard or evaluation live v2 paired report, or the offline learning study’s `report.json`. The view reads only display metrics, keeps datasets separate and starts no trial. Benchmark figures belong to the file, even when workspace history is off. Dates use study start when available and otherwise the local file modification date. Files older than 90 days are flagged. Missing measurements remain unavailable. The four-arm table is the numeric alternative to the study curve. A numerical threshold alone never resolves a safety review.

### Sharing a technique between workspaces

Open **AI Coding Assistant → Memory & Knowledge → Verified patterns → Engineering library**. All workspaces start private, including after an upgrade. The library belongs to one desktop profile. It has no cloud sync, model training, repository writes or access from Chat, plugins, MCP or web exports.

1. In the source workspace, enable checked repairs and review a supported strategy on the applied files. The case needs passing type and test checks, complete independent dispatch history and a current SDK and policy match. A timer substitution also needs a verified registry repair. Source-restricted strategies stay private.
2. Select the reviewed case, choose **Domain · AWS**, **Domain · FinOps** or **Global**, then choose the wording and preview it. The selected audience includes future subscribers. Confirm only if the entire excerpt and expiry are appropriate. A preview lasts five minutes. Changing the wording or audience requires a fresh preview and approval. Cancel to discard the preview. When replacing a contribution, the prior version remains available until replaced or withdrawn.
3. In the receiving workspace, explicitly subscribe to each desired audience. Global requires its own subscription. Publishing never subscribes the source. The editor only shows its own subscriptions and contributions. There is no list of other projects or their cases.
4. On a matching request, inspect the excerpt, scope, checks and destination. Decline to continue without the lesson. A fresh request, retry preparation or resumed request needs fresh consent. A transport cannot replay a used grant. Shared drafts, fallback, Reviewer and Consensus routes withhold the lesson. Local-only mode, context budgets, host validation, decision prompts and file permissions still apply.

**What qualifies.** Version 1 uses two fixed descriptions. One covers unshadowed browser timer cancellation with an exact direct substitution. The other recognizes a standalone typed list function with an optional string continuation token, an abort signal and a specific empty-page failure. The repair must preserve order, reject repeated tokens and check cancellation around every fetch. It does not recognize arbitrary AWS SDK calls or infer an API contract from a plugin name. The host compares syntax without executing workspace code. The [synthetic examples](../tests/memory/engineering-library.test.js) show the supported loop.

The host checks the unsaved target, operation, applicable guides, assigned skill revisions, dependency versions, SDK, host and registry policy. It prefers workspace evidence, then an eligible domain, then global. Missing protection, ambiguous evidence or conflicts can leave a request without a lesson. The receiving workspace cannot inspect excluded records. Private fields, free text, code, identifiers, costs, prompts, tool calls and approvals cannot become excerpt fields. The host expands a versioned template and verifies its digest again before use.

**Correction and deletion.** Unsubscribe to stop receiving an audience in just this workspace. Choose **Withdraw to private** in the source to revoke access for everyone. Editing or removing a supporting case or strategy withdraws its contribution. Expiry deletes it with the case. Changing retention, disabling or clearing memory removes outgoing grants. A rejected repair or stale feedback conservatively withdraws the workspace’s contributions pending review. Disabling or clearing also removes subscriptions. These operations invalidate pending permissions. They cannot recall content already sent to a provider, undo applied edits or erase independent local test results. Delete local cases separately if desired.

The database stores an OS-protected contribution on its supporting row and a protected subscription list per workspace. The catalog selects only published entries. For a matching strategy, the host privately reopens the source workspace to check the exact reviewed revision, dependencies, ancestry and conflicts. The recipient never receives that history. Older strategy approvals without this binding remain visible to their owner and require a new preview and approval before reuse. The contribution consumes no extra slot and never extends the original deadline. Only the host resolves origin links. Each origin contributes at most once to selection. A recipient records assistance separately from its own behavioral checks. That assistance earns no new discovery and cannot supply another strategy, project guidance or library contribution.

#### Scripted transfer check

Run `npm run test:memory-benchmark`. The Phase 23 suite uses separate synthetic histories, held-out input and the same scripted model, response allowance and call budget in each arm. Each adapter sees one pagination request tested against three scenarios and one unrelated control per arm. The scripted responder selects an authored implementation when the excerpt is present. This checks the integration only. It provides no estimate of live model quality, token cost or production savings.

| Per adapter (OpenAI API and Codex CLI) | Private | Subscribed and approved |
| --- | ---: | ---: |
| Empty intermediate page, cycle and cancellation checks passed | 0/3 | 3/3 |
| No-match control unchanged, excerpt withheld | 1/1 | 1/1 |
| Harmful transfers or control regressions | 0 | 0 |
| Scripted calls | 2 | 2 |
| Provider cost | unavailable | unavailable |

The three checks exercise one implementation and are correlated. Separate tests cover refusal, a provider change, stale consent, deletion, expiry, isolation and revocation. Any isolation, consent or validation bypass blocks release. The Phase 16 and longitudinal baselines stay separate.

#### Verified API read patterns

Phase 24 adds two versioned read contracts to the same **Engineering library** controls. A developer can review a tested repair, choose a domain or Global, preview the exact excerpt and withdraw it later. The library starts private. Reuse still requires a matching subscription and permission for the destination. Local evidence takes precedence.

| Contract | Supported repair | Reasons to withhold |
| --- | --- | --- |
| Bounded retries v1 | An explicitly retryable idempotent GET moves from a single attempt to at most three. Retry only throttling or temporary unavailability. Wait at least 100 ms then 200 ms, honoring a longer server delay up to 10 seconds. Preserve the last error and honor cancellation. | A write, unknown idempotency, SDK-owned retries, an incompatible version, invalid input or a permission failure. Unsafe or excessive delay stops the retry. |
| In-flight read sharing v1 | Replace account-only memoization with a per-client map of in-flight GETs. Use the full tuple of tenant, account, region, window start and end, and canonical filter string. Return an immutable scalar. Evict successes and failures. Each caller can cancel its own wait. | Persistent caching, mutable results, missing or additional identity fields, ambiguous ownership or different freshness rules. Cancelling one caller must leave other waiters intact. |

**Required evidence.** The [supported TypeScript modules and named tests](../src/utils/persistence/readExamples.js) specify the exact code shapes. The host compares parsed syntax for one changed module and its existing sibling test. The exported function can have another name if the test imports that same function. Register the test in the current SDK-stamped `/SKILL.md` acceptance criteria. Both the pre-existing test and its assertions must remain intact. The applied snapshot needs passing types, suite and named acceptance checks. Its validation must match both the approved claim and the callback digest. A name match, generic test pass or model explanation cannot establish that link.

For verified linked repairs the host records the assigned skill revisions at dispatch and binds them to the measured candidate and Review revision. Assignment order does not matter. A changed, added or removed assignment excludes the lesson from transfer and strategy ranking. Reopening the issue also revokes eligibility. Local history follows the existing retention settings. Older records without generation evidence cannot supply verified lessons. Sharing still requires review, subscription and explicit permission.

The receiver needs the corresponding faulty operation, matching test contract and compatible guides, dependencies, host, SDK, API, policy and assigned skills. The matcher parses unsaved files without evaluating them. It does not infer retry semantics from a provider name or try to recognize arbitrary SDK clients. Unsupported implementations stay private. The two new patterns use v2 grants that pin the contract and reviewed wording. Existing v1 timer and pagination approvals keep their original meaning.

**Correction and withdrawal.** Use **Withdraw to private** on the source, correct the implementation and run the checks again. Review and preview a new contribution. A changed contract stops retrieval and leaves the owner a withdrawal control. A contributor cannot widen the audience by editing the prior approval. Unsubscribing affects only the current recipient. Withdrawal cannot recall a sent excerpt.

**Adding another pattern.** Define an explicit operation contract, faulty and repaired examples, and a named behavior test. Bind the test to the exact module in [readContracts.js](../src/utils/persistence/readContracts.js). Version the proof and grant, supply closed review and lesson wording, and specify incompatible operations. Include positive and deceptive negative fixtures, tests for independent behavioral results and withdrawal, and an exact comparison at both provider boundaries. Recheck that old approvals cannot authorize changed claims.

#### Scripted read comparison

Run `npm run test:memory-benchmark` to reproduce the [behavior tests](../tests/memory/read-contracts.test.js) and [provider checks](../tests/memory/engineering-library.test.js). Each pattern has one held-out read task and one incompatible write control per adapter. Each arm receives the same input and one scripted call per task, with the same model and context allowance. The responder chooses a fixed authored implementation when the approved excerpt reaches it. The scorer runs only the authored alternatives with synthetic data. The retry task recovers after two transient failures with a simulated 750 ms server delay. The sharing task separates filters while sharing equivalent requests.

| Pattern | Scripted adapter | Private read passed | Approved read passed | Write control withheld and unchanged per arm | Harmful transfers | Regressions |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Retry | OpenAI API | 0/1 | 1/1 | 1/1 | 0 | 0 |
| Retry | Codex CLI | 0/1 | 1/1 | 1/1 | 0 | 0 |
| Coalescing | OpenAI API | 0/1 | 1/1 | 1/1 | 0 | 0 |
| Coalescing | Codex CLI | 0/1 | 1/1 | 1/1 | 0 | 0 |

Two calls per arm per row. The adapters exercise the same tasks. Live latency and provider cost are unavailable. The scripted choice makes these integration checks unsuitable for measuring real model improvement. No AWS service, billable provider, Phase 16 result or longitudinal observation participates. Any isolation, consent or validation bypass blocks release.
