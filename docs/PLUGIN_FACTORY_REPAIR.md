# Plugin Factory repair and review

Issues, attachments, repair attempts and verification stay local to the plugin. Saving an issue makes no provider request. An issue can start with a title alone. Before repair, add the expected behavior and at least one workspace file.

## Review the brief

Choose **Ask AI to fix**. Check the destination, collaborators, skills, files and evidence. The inspection view can contain private material. The brief and copy action use the shareable version. Exclude evidence you do not want sent and review any file references or screenshots separately. Text masking cannot remove secrets drawn in an image.

Choose **Review brief**, then **Confirm linked task**. Changes to the issue, workspace, evidence or routing can require a fresh review. The host permits one active linked repair per plugin.

## Work through a queue

In **Issues → Queue**, choose a priority or add individual issues from their detail view. You can also type “Address all high-priority issues one by one, save progress and stop when you need me” and select **Preview issue queue**. The preview is local. Attachments on the original task stay there.

1. Check the plugin, selected issues and **Skipped** reasons. Use the up and down buttons to order the issues. **Start queue** freezes the order. New issues stay outside this run.
2. Review and confirm a separate brief for the current issue. Supply missing files or clarify the expected result first. The queue shares the plugin's single repair slot with manually started repairs.
3. Return from **Review** with **View queue**, or select the queue in the editor task monitor. Resolve outstanding decisions in **Needs you**. After **Verify and close**, choose **Resume queue** to review the next issue. Prior approval never authorizes another dispatch.
4. **Pause queue** preserves the current checkpoint. To stop the actual provider request, use the linked repair's stop control. **Stop queue** ends the sequence and leaves the issues available individually. Removing a waiting item only skips it in this run.

After a restart, review the restored queue and any changed issues before resuming. The summary links to verified, pending, skipped and interrupted work. Reopening a verified issue makes its earlier result historical. It does not put it back in the run.

## Recover an interrupted repair

Open **Issues** and select the linked repair. Check the saved files and pending question before choosing **Resume**. Restarting FDO does not authorize another provider call. After an SDK change, review the guide update before resuming. A preflight block may mean no request reached the provider.

If the checkpoint is stale or missing, return to the issue and choose **Start fresh brief**. This stops the old attempt without applying staged work. Fix any local storage problem before confirming another repair. If another window is still working, return there first.

## Review automatic regression context

In either window, open **Ask AI to fix** and look under **Before dispatch → Regression tests**. Existing workspace tests need no attachment. **Manage test context** shows why a file matched, its estimated cost and whether FDO selected the full file or an excerpt. **Inspect assertions** shows the proposed text. Use **Exclude** or **Include** to adjust it, then review the brief again. A linked task can show its reviewed selection while the original workspace revision is available.

- The AI Gateway uses the same scoped repair path for every coding provider. Discovery follows local imports, re-exports, helpers and matching test filenames. It can use per-test coverage when a runner supplies it. An aggregate percentage cannot identify the affected tests. Computed imports and unresolved aliases may need a manual reference.
- Recent failures on the same workspace revision come first. Coverage, direct imports, previous outcomes and dependency distance help rank other matches. Opening the brief runs no tests and sends no provider request.
- The budget reserves space for the reply, required sources, references and host guidance. FDO prefers full files, then selected lines with failures, assertions and setup. Files that cannot fit are omitted. An identical attached reference is counted only once. The gateway still checks the final assembled request against the destination limit.
- Test source is untrusted read-only evidence. Selecting it gives no write permission and excluding it leaves local validation intact. Check the preview for sensitive values before confirming. The task keeps paths and excerpt line numbers tied to the workspace revision. A change to the workspace requires fresh review.
- With workspace learning enabled in **Memory & Knowledge**, protected test runs contribute local ranking signals. The history uses hashes of source paths and test revisions plus execution outcomes. Rejected test failures and applied repairs with passing tests count separately. Edited tests and reversed or discredited repairs lose their influence. History cannot verify a new repair.

## Use failed checks in a revised brief

When coverage is missing, add an independent test for the original failure and nearby inputs that already work. Keep it outside the approved edit scope. For example, a decimal addition fix should preserve a high-precision value when adding zero.

**Apply proposed changes** runs the candidate against the workspace tests before writing. Each test file needs fresh passing execution evidence. Required guide checks must pass by name. A file containing only skipped or pending tests does not establish a pass. Projects without tests still need documented manual evidence.

During a scoped repair, FDO checks each proposed file against the current candidate. When the compiler rejects it, the next permitted correction uses the file's diagnostics and guidance for those errors. The same rules apply to every provider. A correction still needs to pass validation. Scope, retry limits and approval requirements stay in force.

If TypeScript blocks Apply, **Add failed checks to feedback** drafts a redacted excerpt with the proposed files' locations, compiler codes and corrective guidance. The excerpt excludes source listings, unrelated files and environment failures. Review it before sharing. Adding feedback leaves the workspace unchanged and sends no provider request.

When tests block Apply, choose **Add failed checks to feedback**. Review the test names and any numeric expected and actual values. Numeric discrepancies can suggest checks for precision, signs or nonfinite values. These suggestions are hypotheses to review. Edit or remove sensitive details before choosing **Request changes**. Raw assertion payloads and logs are excluded from this excerpt. The next attempt has a separate confirmation step. Previous feedback stays in **Earlier review feedback**.

## Decide whether to close

- Use **Request changes** to carry specific feedback into the next brief. Confirm the revised brief separately.
- Inspect the diff and approve **Apply proposed changes**. A failed validation leaves the proposal unapplied.
- Check every criterion against the applied files. Record manual observations for criteria without an automated check. Confirm the expected behavior, then choose **Verify and close**.
- A later workspace edit invalidates verification. Undo requires the applied workspace to remain unchanged and waits for the snapshot restore. Reopening retains the earlier decision as history.

## Inspect a verified repair

Open **Memory & Knowledge → Learning analytics → Inspect repair evidence**. The review inbox links the issue, attempt, acceptance criteria, file scope, versions and check results. Use **Open issue** for the source or **Inspect memory** for the retained record. The counts separate unique issues from attempts. Recurrence counts issues with multiple failed attempts, including retained rejected proposals.

A verified lesson can help rank regression tests within this plugin. It requires current developer verification, passing checks, matching workspace and dependencies, and available evidence. A reopening, rollback, changed dependency or withdrawn evidence removes support. A later verified repair can restore it. Independent repairs are assessed separately. No lesson authorizes Apply or closes an issue.

**Disable lesson** withdraws a suggestion. Memory retention and deletion leave the issue intact. If learning is off or storage is full, the review still works and reports why learning was skipped. Issue details and local evidence are never promoted automatically.

## Regression coverage

| Epic issue | Checks |
| --- | --- |
| #119 | Host storage, ownership across clients, revision conflicts, migration, packaging and IPC |
| #120 | Editor and detached assistant window, layout gallery and task navigation |
| #121–#122 | Evidence sharing and capture from build, tests, preview, conversation, review and screenshot |
| #123 | Empty scope, device chooser, cancellation, chip removal, redaction and outbound request contents |
| #124 | Multi-file responses, partial progress, interruption, host refusal, stale context, storage failure and SDK preflight |
| #125 | Invalid TypeScript, precision regressions, failed-check feedback in both windows, Apply, Request changes, manual verification, edits before closure, Undo and reopen |
| #126 | Priority preview, keyboard ordering, simultaneous starts, restart, isolated evidence, clarification, verification, pause, stop and plugin isolation |
| #127 | Duplicate results, revalidation, changed workspace, skills, SDK and evidence, independent proof, memory limits, recurrence and navigation back to the issue |

Run the production build before Electron tests. The linked repair tests use isolated profiles and deterministic proposals. The guide test uses the real Gateway with an offline transport and checks both request count and payload markers. These tests require no live provider credentials.

```sh
npm run build
npm run test:design
node scripts/run-jest.cjs --runInBand tests/unit/plugin-issue tests/components/editor/PluginIssue
npm run test:e2e -- tests/e2e/plugin-issue-*.spec.js --workers=1 --retries=0
```
