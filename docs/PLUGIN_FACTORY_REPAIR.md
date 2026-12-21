# Plugin Factory repair and review

Issues, attachments, repair attempts and verification stay local to the plugin. Saving an issue makes no provider request. An issue can start with a title alone. Before repair, add the expected behavior and at least one workspace file.

## Review the brief

Choose **Ask AI to fix**. Check the destination, collaborators, skills, files and evidence. The inspection view can contain private material. The brief and copy action use the shareable version. Exclude evidence you do not want sent and review any file references or screenshots separately. Text masking cannot remove secrets drawn in an image.

Choose **Review brief**, then **Confirm linked task**. Changes to the issue, workspace, evidence or routing can require a fresh review. The host permits one active linked repair per plugin.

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

## Regression coverage

| Epic issue | Checks |
| --- | --- |
| #119 | Host storage, ownership across clients, revision conflicts, migration, packaging and IPC |
| #120 | Editor and detached assistant window, layout gallery and task navigation |
| #121–#122 | Evidence sharing and capture from build, tests, preview, conversation, review and screenshot |
| #123 | Empty scope, device chooser, cancellation, chip removal, redaction and outbound request contents |
| #124 | Multi-file responses, partial progress, interruption, host refusal, stale context, storage failure and SDK preflight |
| #125 | Invalid TypeScript, precision regressions, failed-check feedback in both windows, Apply, Request changes, manual verification, edits before closure, Undo and reopen |

Run the production build before Electron tests. The linked repair tests use isolated profiles and deterministic proposals. The guide test uses the real Gateway with an offline transport and checks both request count and payload markers. These tests require no live provider credentials.

```sh
npm run build
npm run test:design
node scripts/run-jest.cjs --runInBand tests/unit/plugin-issue tests/components/editor/PluginIssue
npm run test:e2e -- tests/e2e/plugin-issue-*.spec.js --workers=1 --retries=0
```
