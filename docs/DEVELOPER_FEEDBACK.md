# Developer feedback

The headless workspace CLI and the stdio MCP service share the strict v1 Zod contract in services/feedback/contract.mts. The portable JSON Schema is contracts/developer-feedback-v1.schema.json. An observation is portable. A review decision belongs to the receiving maintainer. Import always starts at reported, including a report exported from a reviewed store. Existing identical IDs are idempotent. Conflicting contents fail. Unknown schema versions and fields fail closed. Introduce a new contract and reader before emitting incompatible fields.

## Review an improvement opportunity locally

In the editor or companion, open **Memory & Knowledge → Overview → Review opportunities**. You can also select **Improvement opportunities** directly. For local record status and navigation see [Read Memory & Knowledge](AI_CODING_AGENT.md#read-memory--knowledge). Inspection reads local evidence. It makes no provider request, runs no experiment and creates no feedback record. For future observations, **Workspace memory** offers **Enable memory for this workspace** and **Record checked AI repairs**.

1. Choose **Review evidence**. Compare independent roots with task occurrences, distinct checks, recoveries, competing successes and unresolved observations. **How these counts work** explains which observations qualify. Retries and repeated checks add no votes. The default suggestion threshold is three roots. Change **Minimum independent roots** (1–64) under **Workspace settings** below the list and choose **Save settings**.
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

### Review a saved report in Memory & Knowledge

A saved report starts **reported**. It is fine to leave it there. Repeated occurrences, a local assessment and a successful file save confer no GitHub permission. For suspected vulnerabilities, isolation concerns or private evidence follow [SECURITY.md](../SECURITY.md). Never paste credentials, workspace data or private logs into an issue.

1. Use **Improvement opportunities → Review evidence → GitHub publication**. Enter the saved report ID and choose **Inspect local report**. Use **Inspect saved report** to compare the exact local record with your export. A report from a previous session needs the UUID from the reviewed export or local CLI. The original eligible selection, local sharing, OS-protected receipt and same profile must still be available. For a partial export, use the separate local save first. Reusing the exact ID preserves the observation without any new approval.
2. Have an authorized operator reproduce the claim independently. In that same local profile use `feedback inspect ID` and record the result with `feedback review ID confirmed --evidence CHECK_REFERENCE`. An authorized feature decision can use `accepted`. Use a short non-sensitive evidence reference. This is a trusted local operator decision. No remote maintainer account is verified by that command. Inspect again in the desktop. If the evidence changed, stop and review the new selection.
3. Choose **anikitenko/fdo** or **anikitenko/fdo-sdk** yourself. Prepare each action separately. The host needs `FDO_FEEDBACK_GITHUB_TOKEN` supplied privately at launch with access only to the chosen repository. Read actions require issue read access. Creation requires issue write access. Never supply a token to a renderer, workspace, plugin, prompt, report or command argument. The local preview is available without sending anything.
4. Search sends the repository and public fingerprint. Review possible matches yourself. **Link an existing issue** verifies its repository, issue number and issue type and stores the local association. It creates no comment. For **Create a public issue**, verify the destination, API operation, title, labels and the entire scrollable Markdown body. **Inspect exact JSON** reveals the escaped payload. **Copy issue JSON** uses the system clipboard. A prepared preview stays local. Without GitHub access, inspect locally and leave the transfer unapproved. Check the action approval and activate the named button only if public transfer is intended. Cancel to discard. Approval expires within five minutes or sooner on evidence expiry. Changes to review, selection, permission, document or destination require another preview.
5. Check the result locally. **Created** (ledger state `submitted`) requires a matching creation response. **Linked issue** (`associated`) verifies a link without claiming authorship. **Related history** means another observation shares the duplicate guard. It does not verify a link for this observation. **Historical link** records an older URL. **Unresolved history** lacks the original payload identity. **Related publication pending** requires inspecting the original report. If a late creation response identifies a different issue from one linked during the request, inspect both URLs before taking any further action. **Publication pending** can mean that GitHub created an issue but the client lost the response. Do not resubmit from another store or a browser. After checking the original repository, use the original report and **Check a pending publication** with the exact issue number. This read compares the current issue with the approved payload. If labels, title or body differ, leave it pending and investigate. A copied marker, closed issue, no search results or a timeout cannot establish what happened.

This workflow has no browser submission transport. The separate Developer Insights example opens a prefilled form and transfers its fields to the browser and GitHub. Treat that as a handoff of unknown outcome. It cannot reconcile or reserve an API submission. Do not combine the two workflows for the same finding.

### CLI approval and recovery

The following commands illustrate separate operator choices. Run only the action you intend. Prefix each with `node dist/cli/fdo.cjs --json`. For an explicit profile place `--store DIRECTORY` immediately after `feedback` on every invocation. Replace `ID`, `NUMBER` and `APPROVAL` yourself. Use the exact `approval` field returned by that action's current preview, including its expiry prefix. The stable `digest` alone cannot authorize a transfer.

| Local preview | Separately approved API action |
| --- | --- |
| `feedback issue-preview ID --repo anikitenko/fdo --purpose lookup` | `feedback issue-lookup ID --repo anikitenko/fdo --approve APPROVAL` |
| `feedback issue-preview ID --repo anikitenko/fdo --purpose link --number NUMBER` | `feedback link ID NUMBER --repo anikitenko/fdo --approve APPROVAL` |
| `feedback issue-preview ID --repo anikitenko/fdo --purpose submit` | `feedback submit ID --repo anikitenko/fdo --approve APPROVAL` |
| `feedback issue-preview ID --repo anikitenko/fdo --purpose reconcile --number NUMBER` | `feedback reconcile ID NUMBER --repo anikitenko/fdo --approve APPROVAL` |

The launcher only forwards the scoped GitHub credential to the four API actions. A CLI action explicitly approves a reviewed portable observation. It has no access to the desktop's private memory selection. CLI preview defaults to submit. Review any destination change independently. Only the first ten candidate links are returned, with completeness and truncation information. Search results may be stale even when the service reports a complete result. Use `feedback inspect ID` to compare local status, submission key, originating ID and revision, and verified URL. A definite rejection may permit another manual action after checking authentication and labels. Unknown outcomes remain pending across restarts. Closing or forgetting local evidence does not change public history.

### One local profile

Desktop and CLI default to `~/.fdo-feedback` or use `FDO_FEEDBACK_STORE`. To share a profile across launches select the same absolute private directory. A GUI launch may inherit a different environment from the shell. Persistent MCP requires an explicitly matching `--feedback-store`, a workspace and a project. It cannot send or approve an issue. Different directories, separate machines and portable copies have independent reservations. Membership changes can extend a duplicate guard to related observations. Separating a group cannot remove a previous guard.

The first store operation upgrades older databases transactionally to v5. Back up a closed profile before upgrading. Original reports, reviews, historical URLs and pending reservations survive. Pre-upgrade reports and imported files lack a desktop selection receipt. Use the existing independent CLI review process for them. A pending legacy row without the original approved digest cannot be safely matched automatically. Older versions refuse v5. Avoid sending from a restored or copied database until intervening activity has been investigated. Moving the database also changes its physical identity and invalidates previous approvals and desktop bindings. Report deletion and pruning remove linked local receipts but keep publication keys, aliases, digests, state and issue URLs to prevent duplicate attempts.

## Rechecking a released fix locally

Open **Memory & Knowledge → Improvement opportunities → Release checks**. Opening the view neither executes a check nor contacts GitHub. A verified issue link, maintainer review, a closed issue and a new installed version do not by themselves retire a repair. Published issues, review state and local repair guidance have separate lifetimes.

The current catalog has one **synthetic host checker pair** for offline qualification and no public releases. Normal installations therefore show an unavailable reason. Do not use a real report, GitHub account, credential or production profile for rehearsal. Use the local production build and isolated native test from the repository root.

```sh
npm run build
npm run test:e2e -- tests/e2e/feedback-publication.spec.js --grep 'release check' --workers=1 --retries=0
```

The test provisions temporary scanner builds, an editor profile, a local review and a mocked submission. It exercises these decisions in the actual interface.

1. Open **Check details**. Review the exact issue, lesson, original source, installed build, protected checks and recorded baseline. After a link, compare the measured original and workaround separately from the replacement build. The selection needs learning and local report sharing enabled. Use the original snapshot without the workaround. FDO never removes it for you.
2. **Review release link** and explicitly confirm the affected check. A measured original failure and passing workaround create a local hold. A linked lesson stays out of reuse while awaiting a separate check.
3. After independent installation of the exact approved build, reload memory. **Review recheck** and approve **Run local recheck** once. The check must pass the original behavior and both control cases without the workaround. **Cancel check** retires an outstanding request before commit.
4. **Workaround retired** applies only to the measured artifact and environment. For unavailable, interrupted or unresolved results, read the reason and reload before retrying. No old request resumes on startup. History stays within the original retention period. Forgetting does not remove an exported report or change GitHub.

The runner cannot test arbitrary projects or SDK packages. Keep the original memory profile backed up before testing an older binary. See [the Phase 8 architecture and evidence](MEMORY_EVOLUTION_ARCHITECTURE.md#phase-8--authorized-release-revalidation) for the trust boundary, exact digests, migration and failure behavior.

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

Accepted bug, documentation and enhancement categories receive corresponding standard GitHub labels in the preview. A store supports up to 128 review events per finding and 2,000 publication reservations.

## Boundaries and troubleshooting

| Surface | Untrusted input and handling |
| --- | --- |
| Imports and MCP | Size limits, strict fields and version checks precede persistence. A report can describe a command but cannot execute it. No embedded attachments. Reproduction and repository references remain inert. |
| Store | Parameterized queries, local transactions, owner-only directory on POSIX, bounded report and publication counts. Keep the directory in a private user profile on Windows. Unsupported versions fail closed. Retention removes database rows. OS snapshots and exported copies have independent lifetimes. |
| Developer Insights | Fixed public GitHub repository, anonymous bounded HTTPS reads and text-only issue descriptions and comments. The developer chooses when to open a prefilled URL in the browser. |
| Diagnostics | Two synchronous allowlisted scopes, launcher deadline and signal handling, no scans or log uploads. A diagnostic snapshot is separate until its author chooses fields to include. |
| Assistant | Operator-enabled skill or configured MCP tools can suggest drafts. The operator reviews and edits evidence. Findings are data and confer no new tool or workspace privileges. |
| Publication | Only confirmed or accepted observations can generate a preview. Security, isolation and explicitly private reports are blocked. GitHub destination, body, labels, title and local review revision participate in approval. No MCP approval parameter. Only the trusted host or selected CLI transport receives the token. A mislabeled sensitive finding still requires human detection. |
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
