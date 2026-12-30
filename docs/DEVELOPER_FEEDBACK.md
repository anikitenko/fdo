# Developer feedback

The headless workspace CLI and the stdio MCP service share the strict v1 Zod contract in services/feedback/contract.mts. The portable JSON Schema is contracts/developer-feedback-v1.schema.json. An observation is portable. A review decision belongs to the receiving maintainer. Import always starts at reported, including a report exported from a reviewed store. Existing identical IDs are idempotent. Conflicting contents fail. Unknown schema versions and fields fail closed. Introduce a new contract and reader before emitting incompatible fields.

## Review an improvement opportunity locally

In the editor or companion, open **Memory & Knowledge → Improvement opportunities**. Inspection reads local evidence. It makes no provider request, runs no experiment and creates no feedback record. For future observations, **Workspace memory** offers **Enable memory for this workspace** and **Record checked AI repairs**.

1. Choose **Review evidence**. Compare independent roots with task occurrences, checks, recoveries and competing successes. Retries and repeated checks add no votes. The default suggestion threshold is three roots. Change **Minimum independent roots** (1–64) in **Workspace settings** and choose **Save settings**.
2. Use **Save assessment** to record a likely cause and severity as a local hypothesis. Under **Compare versions**, choose **Review as equivalent** only after establishing a shared cause. Each variant keeps its own eligibility. **Withdraw review** clears the assessment and equivalence. **Dismiss** or **Snooze for 24 hours** keeps the evidence. Use **Show dismissed and snoozed** to restore it, or **Inspect source** to review or forget a case.
3. To prepare a draft, enable **Allow local report export** and save settings. This defaults to off. Choose **Prepare report** for an eligible group. For one severe observation, choose an eligible root under **Single case** and select **Prepare single-case report**, even below threshold.
4. Inspect **Exact portable JSON**. **Explanation** and **Synthetic reproduction** accept up to 512 characters each using a limited English vocabulary. Try “Repeat with an empty input.” Choose **Validate edits** and review the updated JSON. Omit names, paths, code, links, credentials and private details. Use the [private security process](../SECURITY.md) for sensitive findings.
5. Check **I reviewed the exact JSON and approve local export**, choose **Export report** and select a new local `.json` file. Cancelling leaves the draft in the current review. Changes to evidence or permissions require a fresh review. Unsaved drafts are temporary.

Export saves a **reported** v1 observation in the private plaintext Developer Feedback store (`~/.fdo-feedback` by default, or `FDO_FEEDBACK_STORE`) and writes the chosen file. Protect both copies. Forgetting a case or withdrawing an assessment cannot recall an export. This workflow publishes nothing and grants no permission to change code.

### Recover a partial local export

If FDO says **The JSON file was written**, check the location you chose. The local feedback transaction may have been blocked or its result may be unknown. Review the displayed JSON again. To finish saving that exact observation, check **I approve saving this exact report to local feedback only** and choose **Save to local feedback only**. This checks current evidence again and uses the original ID and content. It never reads, replaces or deletes the chosen file. Any edits made to the file stay separate.

Reload, navigation and stale evidence end the current approval. After an interruption or crash, check the chosen file and use `feedback inspect REPORT_ID` in the same private store. If you have an intact reviewed file, you can validate and explicitly import that original file using the existing CLI. Verify its contents first. A conflicting ID needs investigation. Starting a new report can create a second ID.

A receiving maintainer can validate and import the file into an independent store using the [workspace CLI](WORKSPACE_CLI.md). Run these commands from the checkout with the report saved as `observation.json`.

```sh
node dist/cli/fdo.cjs --json feedback validate observation.json
node dist/cli/fdo.cjs --json feedback --store "$HOME/.fdo-feedback-review" import observation.json
```

Inspect the returned ID with `feedback --store "$HOME/.fdo-feedback-review" inspect REPORT_ID`. A new import starts at **reported**. Reproduce the synthetic steps independently before making a maintainer decision. The local assessment and recurrence count cannot confirm a defect.

## Share your first observation with Developer Insights

1. Open **Developer Insights → Load issues** to check existing issues labeled `dev-feedback` in `anikitenko/fdo`. Select an issue title to read its description and comments.
2. Choose **New feedback**. Enter a title and describe what happened. Add the expected behavior, affected version, reproduction and a workaround where available.
3. Choose **Continue on GitHub**, review the prefilled **Plugin developer feedback** form and submit it with your GitHub account. The maintainer receives it in the repository’s Issues tab. For sensitive findings, follow the [private security policy](../SECURITY.md).

The plugin needs **Network access**, **HTTPS requests** and **Secure Public Web Scope** to read public issues. The form works independently of these grants. Loading is manual. GitHub search can take time to index a newly labeled issue. You can also open the [GitHub issue form](https://github.com/anikitenko/fdo/issues/new?template=developer_feedback.yml) directly.

### Optional private team review

Teams that want local evidence and verification history can use the headless CLI. From a checkout, run `node scripts/build-workspace-cli.cjs` if the CLI has not been built.

Here is a draft based on the earlier Manage Plugins layout. Edit it to describe your own observation before running it.

```sh
node dist/cli/fdo.cjs --json feedback create - <<'JSON'
{
  "source": "human",
  "category": "tooling-usability",
  "component": "manage-plugins",
  "title": "Long capability IDs overflow the permissions list",
  "description": "In the permissions panel, the end of a shared-service ID was clipped.",
  "expected": "The full ID and its review action remain readable in a narrow panel."
}
JSON
```

Creation validates and sanitizes the draft, assigns an ID and timestamp, and saves a **reported** observation locally. Use `feedback inspect REPORT_ID` to see it. Private CLI records and GitHub issues have separate lifecycles.

To hand an artifact to another maintainer, run `node dist/cli/fdo.cjs --json feedback export REPORT_ID -o feedback.json` using the returned ID. Inspect the JSON before sharing the file. The recipient runs `node dist/cli/fdo.cjs --json feedback import feedback.json` in their own environment. Public issue publication has a separate preview and approval step. For project-scoped assistant contributions, see [Enable the local MCP feedback server](PLUGIN_MCP_SERVER.md#enable-feedback-in-the-fdo-coding-assistant).

## Local use

Build the workspace CLI as described in [Workspace CLI](WORKSPACE_CLI.md). Use a private directory outside plugin repositories. The default is ~/.fdo-feedback. Set feedback --store DIRECTORY for independent reviews. Use an owner-only directory on a local trusted disk. All participants with access to that OS account can change review state.

~~~sh
fdo() { node dist/cli/fdo.cjs --json feedback "$@"; }
fdo create docs/examples/feedback/capability.json > result.json
id=$(node -p "require('./result.json').data.id")
fdo inspect "$id"
fdo export "$id" -o observation.json
fdo validate observation.json
fdo import observation.json
fdo list --category sdk-capability
fdo summarize --sdk 1.9.2
fdo doctor --scope versions
~~~

Create accepts a draft without id, createdAt or schemaVersion. Import and validate accept complete reports. All three accept - for stdin. Inspect returns local review metadata. Export writes a new observation file. Review records an explicit maintainer decision and an evidence reference. Use review ID resolved --evidence FIX then review ID regression-verified --evidence TEST after running the regression against the released version. Delete removes one ID. Prune --days N removes reports by local receipt time. Schedule prune under the account that owns the store for automatic retention.

## Evidence and metrics

Use other for a finding outside the v1 taxonomy. Use documentation-gap for missing coverage and documentation-error for incorrect advice. SDK capability and usability findings distinguish absent behavior from difficult existing APIs. Reported severity is the author's assessment. Omit unavailable values or describe the evidence basis. Artifact and fixture identifiers are inert references. Binary attachments and repository traversal are outside this contract.

Summary counts the selected observations by category, component, SDK and current review status. Missing versions appear under (unknown). Grouping uses the versioned SHA-256 of category, normalized component, ordered version fields and normalized error code with SDK symbol or fixture. Without a sufficient signature each report forms its own group. First and last refer to author-supplied observation times. Counts include repeated sessions. Projects count distinct voluntarily supplied identifiers and can include aliases. Neither count measures independent confirmation. Prioritize by reading evidence across projects and verifying the supported versions affected.

## Trust and publication

The store uses local SQLite transactions and a 1,000-report ceiling. A newer database version is refused. Back up a closed database before recovery. Preserve a corrupt database for inspection and explicitly aggregate validated exports in a new directory. Database files are private plaintext. Keep parent directories under trusted ownership. Diagnostics are opt-in snapshots of tool versions or runtime platform, architecture and Node version. No log, code, environment, credential, chat or telemetry export is required. Redaction covers common token forms, private keys and user home prefixes. Inspect every field before sharing.

MCP exposes fdo_get_feedback_schema in documentation mode and the feedback_schema and feedback_guidelines resources under fdo://toolkit/v1/. With an authorized workspace fdo_create_feedback returns a sanitized report, fdo_validate_feedback validates it, and fdo_request_feedback_submission returns APPROVAL_REQUIRED. Clients retain their own artifact. The default MCP session retains artifacts locally in memory. An operator may explicitly configure project-scoped persistence and overview access. Use the same workflow from an external software factory with the official skill and a user-selected workspace.

After reproduction and maintainer review, run issue-preview ID --repo OWNER/REPO. The destination and Markdown are local preview data. Search the target repository for the fingerprint, review the destination, title and every field, then submit using GitHub's authenticated issue form. Keep private findings within the [security reporting process](../SECURITY.md). Record the issue or fix reference during review. Follow normal platform PR, regression test, release and skill-update procedures. Importing evidence never applies a fix.

For API publication, supply the exact preview digest to feedback submit ID --repo OWNER/REPO --approve DIGEST and set FDO_FEEDBACK_GITHUB_TOKEN to a token restricted to Issues write on the chosen repository. The launcher forwards this credential only to issue-lookup, reconcile and submit. Inspect the entire preview before approving and independently confirm the content is appropriate for the repository. The API adapter reserves the destination and fingerprint before sending. A known successful retry returns the same issue URL. An interrupted request with an uncertain outcome leaves its reservation pending. Use issue-lookup to identify the issue. Run feedback reconcile ID ISSUE_NUMBER --repo OWNER/REPO to verify its fingerprint through GitHub and attach the link to the pending reservation. If lookup finds nothing, leave the reservation pending until the remote outcome is established. No automatic retries or third-party telemetry.

## Developer Insights

Developer Insights reads public GitHub feedback on request and opens the repository’s issue form for submissions. [Installation and usage](../examples/developer-insights/README.md)

Correct an accidental group with feedback group ID separate, restore the deterministic signature with group ID auto, or use group ID TARGET_ID to associate one observation with the target's current group. Group corrections are local.

The [reference CI workflow](examples/plugin-feedback.yml) runs verification and separately handles a deliberately selected draft. Set both tooling repository variables and use a reviewed immutable commit. Review the selected draft before dispatch. Artifact consumers should check the originating repository, run and reviewed commit, limit downloads, unpack only the expected regular finding.json in an isolated directory and run feedback validate before import. Never execute reproduction text. CI integration has no signing or issue-writing credential.

## Taxonomy examples

| Category | Scope and example |
| --- | --- |
| sdk-bug | Documented behavior fails with valid input, such as state lost on reload |
| sdk-capability | An operation has no public API, such as sharing selected feedback |
| sdk-usability | Existing signatures make a supported task hard to express |
| sdk-performance | A measured SDK operation dominates a bounded fixture |
| core-defect | Host behavior differs from its documented contract |
| runtime-defect | A valid plugin fails during startup or disposal |
| isolation | Suspected boundary failure, handled privately |
| capability-model | Available grant scopes are too broad for the operation |
| security | Suspected vulnerability requiring private review |
| cli-defect | A valid command produces an incorrect exit result |
| cli-automation | A command lacks a machine-readable result |
| mcp-defect | A protocol result violates its advertised schema |
| mcp-integration | A client cannot express a supported operation |
| documentation-gap | A public API has no usage example |
| documentation-error | A documented option has been removed |
| template | A starter omits an expected test fixture |
| scaffolding | Generation writes a wrong manifest entry |
| packaging | Valid input is omitted from the bundle |
| artifact-verification | A valid digest is incorrectly rejected |
| ide-interoperability | A supported project fails to open in an external IDE |
| git-workspace | A linked worktree is attributed to the wrong plugin |
| tooling-usability | Diagnostics omit the affected file |
| compatibility | A supported version combination fails a fixture |
| repeated-workaround | Multiple plugins implement the same fallback |
| feature | Proposed optional improvement |
| other | Engineering observation outside the current taxonomy |

Feedback issue-lookup ID --repo OWNER/REPO explicitly queries GitHub for up to ten candidates by fingerprint before publishing. It sends the destination and fingerprint only. Use the credential as described for submit, with read access sufficient for lookup. Review candidate issues yourself. Accepted bug, documentation and enhancement categories receive corresponding standard GitHub labels in the preview. Explicit authentication, rate-limit and validation rejections allow a later manual retry. Uncertain outcomes remain reserved. Inspect includes issue links, related IDs and local review history. A store supports up to 128 review events per finding and 2,000 publication reservations.

## Boundaries and troubleshooting

| Surface | Untrusted input and handling |
| --- | --- |
| Imports and MCP | Size limits, strict fields and version checks precede persistence. A report can describe a command but cannot execute it. No embedded attachments. Reproduction and repository references remain inert. |
| Store | Parameterized queries, local transactions, owner-only directory on POSIX, bounded report and publication counts. Keep the directory in a private user profile on Windows. Unsupported versions fail closed. Retention removes database rows. OS snapshots and exported copies have independent lifetimes. |
| Developer Insights | Fixed public GitHub repository, anonymous bounded HTTPS reads and text-only issue descriptions and comments. The developer chooses when to open a prefilled URL in the browser. |
| Diagnostics | Two synchronous allowlisted scopes, launcher deadline and signal handling, no scans or log uploads. A diagnostic snapshot is separate until its author chooses fields to include. |
| Assistant | Operator-enabled skill or configured MCP tools can suggest drafts. The operator reviews and edits evidence. Findings are data and confer no new tool or workspace privileges. |
| Publication | Only confirmed or accepted observations can generate a preview. Security, isolation and explicitly private reports are blocked. GitHub destination, body, labels, title and local review revision participate in approval. No MCP approval parameter. Tokens stay in a selected CLI process. A mislabeled sensitive finding still requires human detection. |
| Telemetry | No feedback contents enter the desktop Langfuse or observability stores. CLI results report operation status to their caller. |

Export creates a new file atomically on a filesystem supporting hard links. If an export destination exists, choose a new filename. Report imports from another project remain unverified. Re-select evidence and review when aggregating. Missing capabilities, uncertainty about redaction or conflicting report IDs should remain visible to the reviewer.

For an explicitly authorized GitHub artifact, verify its originating repository, commit, workflow and run in GitHub. Obtain the ZIP digest independently from the reviewed run. The reference importer checks that digest, caps the ZIP at 64 KiB, accepts a single regular finding.json up to 32 KiB and streams its contents to the same CLI import validator. It never extracts paths to disk.

~~~sh
python3 scripts/import-feedback-artifact.py selected.zip --sha256 "$REVIEWED_DIGEST" --cli dist/cli/fdo.cjs --store "$PRIVATE_STORE"
~~~

Prioritization candidates have a current confirmation or multiple supplied project identifiers. Reasons list measured confirmation, project and workaround counts. These observations can originate from one session. A review of rejected, reported or needs-reproduction resets the verification signal. The summary keeps verification separate from disposition, including accepted features that have no confirmed defect.



[Seven reference development scenarios](examples/feedback/scenarios.md) cover SDK defects, capabilities, documentation, recurring workarounds, private findings, external clients and regression verification.

Attachment metadata can identify up to four separately inspected artifacts by reference, SHA-256 and size (up to 32 KiB each). The inspected field records the author's assertion. No service opens, stores or publishes the attachment bytes. Repository metadata likewise requires an explicit authorization assertion. The receiving maintainer independently checks consent and evidence.

The CLI’s `feedback overview` command exports local review metrics. Confirmed and regression-verified counts refer to reviewed groups. Closing a GitHub issue alone conveys neither status.
