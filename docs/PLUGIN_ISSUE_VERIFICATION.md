# Plugin issue verification

Part of [#118](https://github.com/anikitenko/fdo/issues/118) · implements [#125](https://github.com/anikitenko/fdo/issues/125).

Review brings the original reproduction, expected outcome, current attempt, inspectable diffs and check results together. The developer decides whether the result meets the original expectation. That decision is explicit and reversible.

## Scope

This phase verifies a linked repair, requests changes, closes and reopens issues. Queue scheduling belongs to [#126](https://github.com/anikitenko/fdo/issues/126). Learning belongs to [#127](https://github.com/anikitenko/fdo/issues/127). Repair dispatch stays in [`PLUGIN_ISSUE_REPAIR_TASK.md`](PLUGIN_ISSUE_REPAIR_TASK.md).

## Boundaries

- Review uses FdoVerificationSummary, FdoApprovalPanel, FdoActionBar and compact FdoDisclosure.
- The issue stays linked from Review. The active proposal stays accessible from the issue.
- Each acceptance criterion maps to a check result or a documented manual step. Passed, failed, skipped, stale and never run appear in text.
- Proposed, applied, discarded and restored states stay distinct. Apply writes the staged files after the current workspace is revalidated, then verification checks run against that revision. Apply and undo never overwrite intervening edits.
- Request changes requires actionable feedback, keeps earlier evidence inspectable, clears old verification and prepares a linked revision for confirmation. No provider request is sent. After that revision, the issue offers a fresh brief instead of restoring the previous proposal.
- Discarding or stopping leaves the issue unresolved and recoverable.
- Verify and close requires current evidence for required checks and explicit developer confirmation of expected behavior. A proposed diff, successful build, completed task or assistant claim is insufficient.
- Verification is tied to the applied or independently corrected workspace revision and current criteria. Apply records that same workspace fingerprint. A later workspace edit still invalidates the evidence. Closure rechecks the issue revision and records who verified, when, how and which attempt supplied the evidence. Duplicate confirmation produces one closure.
- Reopen from Closed keeps the earlier timeline and marks previous verification historical. New evidence, changed criteria and rollback invalidate affected results. A reopened issue never returns to Closed without a new decision.
- Back to issue and Review next restore focus. Disabled states are explained in text.
- A report, brief, proposal or passed build never grants write authority or closes an issue. Issue reports stay local. Evidence stays private by default.
