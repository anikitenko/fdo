# AI Gateway tasks

FDO keeps one active task per editor workspace, Chat with AI session or installed plugin. A task belongs to its caller. Opening a task does not start a model request, authorize a file change or make another caller’s history available.

## Resume a repair

Open AI Coding Agent in the same workspace. Expand **Inspect task and proposed changes** to compare the proposed files with current source and see recorded answers, findings, scope, remaining checks and recovery usage.

* **Resume with …** explicitly sends the unfinished repair to the selected assistant. To switch providers, select another assistant before clicking. The pending question is shown before the next model call. An accepted choice travels with the repair.
* **Resume validation and apply** uses saved source locally. Both resume actions apply only after validation. Source, scope and registry policy are checked again. Type checking, build and test results are reused only for the same proposal, test requirements, workspace revision, snapshot and host/SDK version.
* **Recover request** copies the original prompt into the composer. Review and submit it as a new operation, with fresh permissions and budget. **Discard saved repair** removes local task data and leaves workspace files untouched.
* Stop cancels work in progress. Resuming requires a new explicit action. A changed source, switched snapshot or incompatible host blocks reuse. After an interruption at the write boundary, inspect the workspace and its recovery snapshot before starting over. FDO will not replay that write.

This covers scoped workspace repairs, including the provider repair step in Review & Repair, and whole-file Fix requests, including Smart requests routed to Fix. Selected fragments, image attachments and open-ended conversations are outside automatic repair recovery. Existing generation checkpoints are separate. Starting another checkpointed repair in the same workspace replaces its previous proposal.

## Local record

Version 1 records live in the desktop user data directory under `core-gateway/tasks`. Keys are hashed per caller. The host writes a private temporary file, flushes it and atomically replaces the previous record. A checksum detects corruption. Expired records are rejected after seven days without updates and removed on access or when the store next opens. Each record is limited to 8 MiB. Complete editor proposals are removed after their workspace snapshot is saved.

Records contain the filtered task text, source hashes, findings, decisions, approved paths, replacement content for proposed files, progress and recovery reservations. They exclude assistant configuration, credentials from provider settings, raw streams and unrelated source files. Common credential formats are rejected. Local files can contain sensitive source and user text. Do not paste secrets. Recovery dispatches are reserved before sending, so interruption or switching provider does not replenish the retry budget.

## Prompt privacy

FDO replaces recognized credentials with `[FDO_REDACTED]` on the desktop before a prompt reaches an AI provider. The filter covers common API keys, authorization headers, password assignments, private keys, signed tokens and credentials in URLs. It also checks text assembled from history, source context, developer answers and retries. It runs for direct API calls, Codex CLI and Gemini CLI. Transport authentication is separate.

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
