# Reviewing a lesson for project use

[Phase 15](https://github.com/anikitenko/fdo/issues/90) adds **Review guidance** to eligible entries in the AI Coding Assistant’s **Workspace memory** panel. Opening a review runs local checks. It makes no model request. A success count never authorizes a write.

## Choose the audience

| Starting point | Destination | What changes |
| --- | --- | --- |
| Applied repair with a current local registry source pass | Workspace `/AGENTS.md` | Propose running the publishing check before release. |
| Reviewed workspace decision with a shortcut style | Plugin `/SKILL.md` | Document the selected label behavior while preserving approved acceptance criteria. |
| Applied publishing repair, then **Reusable skill draft** | `fdo-publishing-check/SKILL.md` | Preview a separately managed skill. After explicit review for use across workspaces, copy the draft for AI Extensions. |

Personal preferences and arbitrary notes stay local. To turn a shortcut preference into a project decision, review and save a workspace **decision** with a shortcut style first. Skill installation, assignment and activation are separate steps. No proposal changes built-in instructions, SDK contracts, assistant settings or permissions.

## Review and apply

1. Open an eligible entry and select **Review guidance**. Check the destination, audience, source revision, installed SDK, host and registry policy. For repairs, review the [independent discovery references](ai-gateway.md#how-fdo-counts-evidence) and any failed, rejected or excluded attempts. Registry evidence covers local source rules only.
2. If there is an existing rule, inspect its location and normalized meaning. For example, FDO starter projects already require a publishing check. FDO skips duplicates and leaves conflicting instructions for a developer to resolve. Matching uses recognized phrases and can miss unfamiliar wording.
3. Edit the diff with **Include the verification step**. The text is assembled from fixed clauses. Private notes, raw attempts, credentials, provider settings, approval history and source paths are never used to compose the rule. Changing the proposal clears approval. Choose **Keep private** to dismiss it.
4. Check the explicit approval for the displayed file and choose **Validate and apply rule** or **Validate and approve guide**. FDO rechecks the evidence and target, validates a detached candidate with registry, SDK, type, build and plugin tests, then rechecks the current revision before the write. The editor creates a restore point and applies one file. Cancellation, a changed snapshot, missing tests, failed checks or a changed revision block application.
5. To remove an unchanged addition, choose **Review reversal** in workspace memory. Review the removal and approve the same validation process. If someone edited the file after approval, review the changes manually in the editor.

Only existing project files can be updated. A missing destination or a plain plugin guide without approved criteria offers a draft. An incompatible SDK or malformed guide needs a separate review. The skill path is a proposed name for export, never a write to the plugin guide or an installed skill.

## Evidence lifecycle

[Dependency checks](ai-memory-dependencies.md) distinguish the exact applied repair from its earlier failing baseline. Publishing proposals require a current, clean registry check on the applied workspace. A changed workspace requires fresh evidence. A project decision is evidence of the developer’s choice. Tests still have to run before the change can be applied.

The approved addition includes a Markdown comment with a digest of the prior content and the selected rule. This supports a precise reversal. It carries no permission or proof of correctness. Guidance edits bypass repair capture and invalidate derived coding context. A matching approved guide rule removes the redundant memory excerpt. The original lesson retains its own dependencies and revision history. After approval, FDO links the resulting guide digest to that source revision in protected local memory. A later assistant receiving the rule can reuse the discovery without increasing its count. Reversal still works when the source case has been forgotten.

## Scripted comparison

The [phase 12 harness](ai-memory-benchmark.md) compares two held-out publishing cases, recurrence and a shifted toolbar, before and after adding a reviewed neutral shortcut rule. It runs the production Agent mode paths for OpenAI and Codex CLI with scripted transports, fresh profiles and memory disabled during evaluation. Only the project rule changes within each pair. The comparison uses a separate assertion and leaves the original phase 12 scorecard and [phase 16 evaluation set](ai-memory-evaluation.md) unchanged.

All four scripted comparisons failed the neutral-label requirement before the rule and passed it on the first attempt afterward. The scripted responder explicitly recognizes that rule. This checks delivery and behavior under a controlled response. It provides no estimate of live model quality or technical accuracy.

Run `npm run test:memory-benchmark -- --silent` for the comparison and proposal tests. After building the desktop app, run `npm run test:e2e -- tests/e2e/ai-publishing-gateway.spec.js --workers=1` for the editor review, dismissal, approval and reversal flow.
