# Plugin issue repair tasks

Part of [#118](https://github.com/anikitenko/fdo/issues/118) · implements [#124](https://github.com/anikitenko/fdo/issues/124).

Run and resume one confirmed linked repair through the existing AI Gateway, checkpoints and Needs review. The issue owns the problem and attempt history. Agent execution owns the detailed timeline.

## Scope

This phase starts the scoped Gateway request after a confirmed brief, persists completed steps, and restores interrupted work. Verification close belongs to [#125](https://github.com/anikitenko/fdo/issues/125); see [`PLUGIN_ISSUE_VERIFICATION.md`](PLUGIN_ISSUE_VERIFICATION.md). Queue scheduling belongs to [#126](https://github.com/anikitenko/fdo/issues/126). Learning belongs to [#127](https://github.com/anikitenko/fdo/issues/127).

## Boundaries

- One linked task per confirmed attempt. A second active repair for the plugin is rejected and links to the current one.
- Proposed changes stay staged until the existing host approval and validation flow permits a write.
- Desktop repairs dispatch through the checkpoint-aware `planCode` Gateway handler with repair scope, workspace and `repairTask`. Resume reuses the saved `repairToken`.
- Gateway replies are parsed with the existing workspace-response parser. A reply that omits the requested file does not advance the repair.
- Opening the linked task keeps the host repair subscription alive. The linked task shows progress plus Pause and Stop.
- If the Gateway asks a developer question or needs guide review after a provider reply, the linked repair stays answerable and the request can finish. The confirmed brief is enough to implement the repair.
- Needs review loads the saved proposal into Review so the developer can inspect changes. Loading a proposal never grants write authority or closes the issue.
- Pause, Stop and Resume have distinct outcomes. Stopped attempts stay inspectable.
- Reload shows interrupted work under Needs you with Resume or Review context. FDO never automatically resends, reapplies or reuses consent.
- Stale checkpoints after workspace, plugin or scope changes are rejected. Start a fresh brief.
- Preflight overflow, provider errors, output truncation and rate limits stay distinct. The same oversized request is not repeated in a loop.
- A completed proposal routes to Needs review. A proposal or passed build cannot close an issue.
- Duplicate, out-of-order and late events after cancellation or plugin switch are ignored. Each terminal attempt is recorded once.
- A report, queue, saved answer or restored checkpoint never grants write authority.
