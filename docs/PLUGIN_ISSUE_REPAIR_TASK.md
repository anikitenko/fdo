# Plugin issue repair tasks

Part of [#118](https://github.com/anikitenko/fdo/issues/118) · implements [#124](https://github.com/anikitenko/fdo/issues/124).

Run and resume one confirmed linked repair through the existing AI Gateway, checkpoints and Needs review. The issue owns the problem and attempt history. Agent execution owns the detailed timeline.

## Scope

This phase starts the scoped Gateway request after a confirmed brief, persists completed steps, and restores interrupted work. Verification close belongs to [#125](https://github.com/anikitenko/fdo/issues/125). Queue scheduling belongs to [#126](https://github.com/anikitenko/fdo/issues/126). Learning belongs to [#127](https://github.com/anikitenko/fdo/issues/127).

## Boundaries

- One linked task per confirmed attempt. A second active repair for the plugin is rejected and links to the current one.
- Proposed changes stay staged until the existing host approval and validation flow permits a write.
- Pause, Stop and Resume have distinct outcomes. Stopped attempts stay inspectable.
- Reload shows interrupted work under Needs you with Resume or Review context. FDO never automatically resends, reapplies or reuses consent.
- Stale checkpoints after workspace, plugin or scope changes are rejected. Start a fresh brief.
- Preflight overflow, provider errors, output truncation and rate limits stay distinct. The same oversized request is not repeated in a loop.
- A completed proposal routes to Needs review. A proposal or passed build cannot close an issue.
- Duplicate, out-of-order and late events after cancellation or plugin switch are ignored. Each terminal attempt is recorded once.
- A report, queue, saved answer or restored checkpoint never grants write authority.
