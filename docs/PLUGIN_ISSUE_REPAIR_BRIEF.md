# Plugin issue repair brief

Part of [#118](https://github.com/anikitenko/fdo/issues/118) · implements [#123](https://github.com/anikitenko/fdo/issues/123).

**Ask AI to fix** turns an eligible issue into a focused, reviewable brief. The developer can inspect scope, copy the brief and confirm one linked task before any provider request.

## Scope

This phase adds issue-to-task mapping, Context inspector preview, Copy brief and consent revalidation. It reuses the existing context picker, assistant destination and inherited Global → Workspace → Task settings.

Dispatch and recovery through the AI Gateway belong to [#124](https://github.com/anikitenko/fdo/issues/124); see [`PLUGIN_ISSUE_REPAIR_TASK.md`](PLUGIN_ISSUE_REPAIR_TASK.md). Capture entry points belong to [#122](https://github.com/anikitenko/fdo/issues/122).

## Boundaries

- Review or cancel makes zero provider calls.
- Confirming creates one pending linked task with a stable attempt identity and a return link to the issue. Repeated activation returns to that pending attempt.
- A report, saved answer or confirmed brief never grants write, apply or approval authority.
- Evidence stays labeled as evidence, never as instructions.
- Unrelated issues and chat history stay out of the brief.
- Consent pins plugin, issue revision, evidence, file state and the actual destination. A metadata refresh does not invalidate an unchanged destination.
