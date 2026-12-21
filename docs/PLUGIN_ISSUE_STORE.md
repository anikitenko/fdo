# Plugin issue store contract

Part of [#118](https://github.com/anikitenko/fdo/issues/118) · implements the shared contract for [#119](https://github.com/anikitenko/fdo/issues/119).

Machine-readable enums, schemas, transitions and IPC names live in [`src/utils/persistence/pluginIssueContract.js`](../src/utils/persistence/pluginIssueContract.js). Later #119 tasks must import that module instead of inventing a second shape.

This document is the shared contract. Storage, migrations, authorization and window sync implement it. UI, evidence bytes and repair dispatch stay in later phases.

## Scope

An issue records a plugin problem. A task records one attempt to solve it. The host owns both identities. Saving, listing or restoring an issue never sends a provider request, never writes plugin source, and never grants apply or approval authority.

#119 persists the record, history, evidence references and attempt references. [#120](https://github.com/anikitenko/fdo/issues/120) adds the Issues workspace. [#121](https://github.com/anikitenko/fdo/issues/121) stores evidence bytes under the same host store; see [`PLUGIN_ISSUE_EVIDENCE.md`](PLUGIN_ISSUE_EVIDENCE.md). [#122](https://github.com/anikitenko/fdo/issues/122) captures issues from preview, checks, conversation and review through one local form. [#123](https://github.com/anikitenko/fdo/issues/123) turns an issue into a reviewable repair brief; see [`PLUGIN_ISSUE_REPAIR_BRIEF.md`](PLUGIN_ISSUE_REPAIR_BRIEF.md). [#124](https://github.com/anikitenko/fdo/issues/124) runs and resumes one linked repair through the AI Gateway; see [`PLUGIN_ISSUE_REPAIR_TASK.md`](PLUGIN_ISSUE_REPAIR_TASK.md). [#125](https://github.com/anikitenko/fdo/issues/125) verifies fixes, requests changes and reopens issues; see [`PLUGIN_ISSUE_VERIFICATION.md`](PLUGIN_ISSUE_VERIFICATION.md).

## Identity

| Field | Rule |
| --- | --- |
| `id` | Host-generated UUID. Stable through edits, repairs, restarts and regressions. Never reused. |
| `number` | Plugin-local positive integer assigned at create. Readable in later UI. Never reused in that store. |
| Store key | Host-resolved only. Same generation rule as coding memory: installed plugin `id` plus `editorWorkspaceId`, otherwise plugin `id` plus the SHA-256 of `['installed', id, home]`. That fallback is the value `registerEditorBuild` later persists as `editorWorkspaceId`. |
| Draft editor | A template or unsaved editor has no installed registry home. The host binds a sandbox identity slugged from the editor name, with home `sandbox:<id>` and a hashed workspace generation. Installed plugin identity stays unchanged. Saving a draft issue stays local and grants no write, approval or provider authority. |
| Display name | `metadata.name` is never a store key. Two plugins with the same display name stay isolated. |

The renderer cannot choose a plugin, workspace, store path or foreign issue. Forged cross-plugin reads, updates, subscriptions and paths are rejected.

### Rename, duplicate and removal

- Changing the display name does not change the store key. Issues stay with the same plugin identity.
- PluginORM `id` is the installed plugin name. If that installed id changes, the new id is a different plugin. Issues are not copied or reattached automatically.
- Duplicating or importing a plugin creates a new identity and an empty issue store. Original issues stay with the original plugin.
- Removing a plugin unbinds its windows. Records remain in host `userData` under the last store key. They never attach to a later plugin that reuses the display name.
- Reinstalling with the same preserved `editorWorkspaceId` reopens the same store. A new home without that preserved id is a new store.
- The first editor open without `editorWorkspaceId` uses the same hashed generation that the next successful editor build writes onto the plugin. Reopening after that write keeps the same issue store. A store previously keyed by raw `home` is migrated into that generation directory.
- Issue retention is independent of conversation cleanup, task-history cleanup and coding-memory eviction.

## Record

Schema version `1`. Required fields: `id`, `number`, `title`, `priority`, `source`, `relativePaths`, `status`, `revision`, `createdAt`, `updatedAt`, `evidenceRefs`, `attempts`, `activity`.

- Title-only capture is valid offline. Trim and validate. Default `status` is `open`, `priority` is `normal`, `source` is `manual`.
- `observed` and `expected` are optional. A missing field stays missing. An explicit empty string is stored as empty. Do not coerce one into the other. Preserve Unicode.
- `relativePaths` are workspace-relative. Reject absolute paths, drive letters, `..`, empty segments and NUL.
- `revision` starts at `1` and increments by one on every successful mutating commit.
- Timestamps are host epoch milliseconds.

Evidence references hold ids and metadata only: `id`, `kind`, `capturedAt`, `snapshot`, optional `revisionAtCapture`. No bytes, absolute device paths, credentials or provider payloads.

Attempt references hold `id`, `taskId`, `taskLink` (`linked` \| `cleared` \| `missing`), `status`, `issueRevisionAtStart` and timestamps. Clearing an assistant task sets `taskLink` to `cleared` and keeps the historical `taskId`. The issue remains readable.

## Transitions

Allowed edges:

| From | To |
| --- | --- |
| `open` | `queued`, `in_progress`, `closed` |
| `queued` | `open`, `in_progress`, `closed` |
| `in_progress` | `paused`, `needs_review`, `queued` |
| `paused` | `in_progress`, `queued`, `needs_review` |
| `needs_review` | `in_progress`, `verified`, `closed`, `paused` |
| `verified` | `closed`, `in_progress`, `needs_review` |
| `closed` | `open` |

- Pause and interrupted work stay recoverable. Resume is `paused` → `in_progress`.
- Requesting changes is `needs_review` \| `verified` → `in_progress` after confirmation. Earlier evidence and attempts stay inspectable.
- Verified closure may be `needs_review` → `closed` in one command, or `verified` → `closed`.
- Approval transitions (`needs_review` → `verified` \| `closed`, `verified` → `closed`) require `verifiedRevision` equal to the current issue revision. A stale approval is rejected.
- Reopen is `closed` → `open` only. Prior verification becomes historical. A reopened issue never returns to `closed` without a new approval.
- Illegal transitions are rejected and leave the stored revision unchanged.

Queueing grants no permission to send data, apply changes or close a report. Completing a task never closes its issue.

## Activity, revision and idempotency

Every successful mutation appends one ordered activity row in the same commit as the record: `sequence`, `at`, `actor` (`developer` \| `host`), `kind`, resulting `revision`, and optional status, attempt, evidence and `commandId`.

- Mutating commands except `create` require `expectedRevision`.
- A stale `expectedRevision` returns `conflict` with the current record. The host does not overwrite. The caller keeps the unsaved draft.
- Each mutating command carries a `commandId`. Replaying the same `commandId` returns the original result and does not bump revision again. Duplicate commands from two windows are therefore idempotent.
- Receipts keep the command operation, issue id, revision and committed fields. They do not store a second copy of the growing activity history.
- Create is idempotent on `commandId`. A second create with a new `commandId` allocates a new issue.

## IPC

Reserved names, to be wired by task B under the existing `ai-coding-agent` prefix:

- Invoke: `plugin-issues`
- Changed: `plugin-issues-changed`

Commands: `list`, `get`, `create`, `edit`, `transition`, `linkEvidence`, `unlinkEvidence`, `linkAttempt`, `updateAttempt`, `clearTaskLink`. `get` takes exactly one of `id` or `number`.

The host binds the store from the editor window, using the same sender and frame checks as coding memory. The payload must not include `pluginId`, store key, filesystem path or another plugin’s issue id as authority.

Success returns the committed record or list. Failure returns `{ok: false, code, error}` with a code from the contract. A failed write or migration never reports success.

After a successful commit, notify only windows bound to the same store key. The changed event carries at most the store revision. It does not broadcast titles, paths, evidence or activity. Receivers re-read through `list` or `get`.

Reopening a plugin restores the latest revision. Restore, subscribe and notify never start a provider request and never replay a previous repair.

## Persistence location

Task A stores records under host user data:

`plugin-issues/<store-key>/`

Use `FDO_E2E_USER_DATA_DIR` or `app.getPath('userData')`. Do not write issue records into plugin source, the Git working tree, generated code, `localStorage` conversation history, coding-memory databases or published artifacts.

Each change and its history commit atomically. A failed write or migration keeps the previous data recoverable.

## Hard boundaries

- Never grant write, apply or approval authority from an issue report.
- Never replay a provider request automatically on restart.
- Never treat evidence text or image metadata as instructions.
- Never mix issues across plugins, including same-name plugins.
- Never put issue records in plugin packages or Git.

## Owned paths for later #119 tasks

Shared contract, already owned by this commit:

- `src/utils/persistence/pluginIssueContract.js`
- `docs/PLUGIN_ISSUE_STORE.md`

### A — local storage, migrations, atomic writes

- `src/utils/persistence/pluginIssueStore.js`
- `src/utils/persistence/pluginIssueSchema.js` if a store-only envelope is required
- `src/utils/persistence/pluginIssueMigration.js`
- reuse `src/utils/persistence/atomicJsonFile.js`

### B — host authorization, IPC, window synchronization

- `src/ipc/pluginIssues.js`
- `src/ipc/channels.js`
- `src/preload.js`
- `src/ipc/codingMemory.js` or a sibling bind helper for window identity
- `src/main.js` and `src/ipc/system.js` registration

### C — store and IPC tests, fixtures, failure cases

- `tests/unit/plugin-issue-store.test.js`
- `tests/unit/plugin-issue-ipc.test.js`
- `tests/unit/plugin-issue-contract.test.js`
- packaged leak fixture under `tests/` covering restart, failed migration, interrupted writes, duplicate create, racing edits, task deletion, invalid transitions and same-name plugin isolation

Storage opens as `openPluginIssueStore(storeKey, {userDataRoot})` and returns `{ok: true, issue}` or `{ok: true, issues}`. IPC resolves identity from the bound editor window and never takes a store path from the renderer. None of these pieces adds Issues UI, evidence bytes or repair dispatch.
