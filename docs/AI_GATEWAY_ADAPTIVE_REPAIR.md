# Adaptive repair in the AI Gateway

[Implementation epic #136](https://github.com/anikitenko/fdo/issues/136) extends the [shared gateway](ai-gateway.md) and [scoped test repairs](AI_SCOPED_TEST_REPAIRS.md). The first two phases capture evidence and keep the strongest comparable proposal in a local task checkpoint. Recovery orchestration and verified learning are separate phases.

## Phase 1 · What was observed

The existing validators still decide whether a candidate can proceed. Both linked Plugin Factory repairs and scoped editor proposals use the same local observation adapter. API and CLI dispatch failures use that adapter too. It makes no model requests, starts no additional validation and grants no permissions.

For a decimal assertion that expected 0.3 and measured 3, the runner can report both numbers and the identity of the failed check. A different passing control remains a separate observation. A claim about the cause, such as incorrect scaling, is a hypothesis. A rate limit tells us nothing about the implementation.

- [RepairObservation v1](../src/utils/ai/gateway/repairObservations.js) accepts structured check results, compiler codes and locations, test rows and dispatch outcomes. Pending checks produce no evidence. Blocked stages are never run. Skips, unavailable tools, stale workspaces, cancellations, failures and passes remain distinct. Restored passes retain checkpoint provenance.
- Task, attempt, baseline, candidate, approved scope, source revision, test revision, SDK and check use local fingerprints. Unknown fields stay null. A failure signature omits the provider and candidate implementation so the same measured failure on a changed proposal can be recognized against a fixed baseline. Event IDs include the candidate, attempt and sequence. Replays keep the earliest timestamp. Merging preserves distinct partial results and ignores unrecognized schema versions.
- Fingerprints support local correlation only. They cannot authorize reuse or prove equivalence. Check the full workspace and current permissions before resuming. An SDK version alone cannot prove the installed declarations are unchanged. Unknown or incomplete evidence cannot establish improvement.
- The runner preserves strict numeric comparisons as canonical text, including negative zero and nonfinite values. Short string labels require independent host approval at capture and normalization. Arbitrary operands, test names, paths, source, logs and model prose stay out of the records. The human-readable Review remains separate.
- The optional recording callback receives a detached batch. A failed write cannot change the validation result. The adapter does not persist history, publish observations to peers or add them to model context. Existing developer approval, Apply and Verify decisions remain authoritative.

## Phase 2 · Which draft survives

A scoped repair keeps its history in the [existing task file](../src/utils/ai/gateway/coreTasks.js). The host replaces the file atomically after checking the task ID and sequence. A conflicting window must reload the latest revision. Recovery works when long-term memory is off and uses the same seven-day expiration, size limit, credential checks and discard controls as the task.

The last explicit workspace test run in this editor can supply a baseline when all source bytes still match. A staged run cannot overwrite it. With no trustworthy baseline, the first complete, comparable execution becomes a reference. It earns no improvement credit.

- [Comparison](../src/utils/ai/gateway/repairHistory.js) requires the same suite revision and a complete, unique set of file and test identities. A candidate must preserve every passing check and required gate and fix at least one failure. A corrected fixture needs separate review. Changing the SDK, workspace, permissions, approved scope or criteria invalidates reuse.
- With 9 of 16 tests passing initially, 13 becomes the best draft. A fall to 6 leaves the 13-pass files intact. Even 15 fails to advance if a previously passing case breaks. A comparable 15 and then 16 can advance. Review shows the best count in the existing saved-repair disclosure. A restored draft still needs its own validation receipts and explicit authority to apply.
- The checkpoint stores digests for parent, candidate, route, test identities and failure signatures. It records observed edit scope, gate results, elapsed time, request count and the turn cost estimate when available. Unknown prices stay unknown. Cumulative recovery reservations are separate. Repeated failures can match across providers. No private model reasoning is collected.
- Rejection summaries rotate at 512 KiB, retaining the latest observation and compact dispatch identifiers for replay protection within the task limit. A rejected retry cannot replace a better saved draft. Resuming local validation does not send another model request. A linked Plugin Factory attempt can attach evidence only to its own matching checkpoint and still follows the issue's independent Review and Verify flow.

### Which files can a guarded repair change?

Before dispatch, the [host](../src/utils/ai/gateway/protectedVerification.js) starts with the original workspace tests and conventional fixtures, mocks, snapshots, setup and test helpers. It resolves local verification dependencies in the virtual workspace, follows protected modules transitively and records the evidence for each path. Files outside this graph still need normal scope approval.

| Role | Evidence and treatment |
| --- | --- |
| Test or helper | Test entry points, conventional supporting files, side effects and supporting re-exports stay protected. |
| Oracle | Assertion data, arguments, file inputs, zero-argument producers and data feeding arrays, returns, yields or iteration stay protected. |
| Subject | A single identifiable imported callable with arguments supplies the measured result. Either assertion operand can carry that result. An ordinary repair may change the implementation within scope. |
| Ambiguous | Competing calls, mixed uses in one file, unknown exports and unresolved uses stay protected. A protected use overrides a subject use, including through forwarding modules. |

For example, in `check(add(16,1), n)`, a local `check(a,b)` forwarding its parameters to `assert.equal(a,b)` makes `add` the subject and `n` immutable data. Reversing the operands or iterating over `[n]` from a factory preserves this distinction. For a comparison, the host also checks that the opposite operand supplies independent data. Competing calls or an opaque operation on the other side prevent promotion.

The [SDK registration rule](../src/utils/ai/gateway/registryVerification.js) also recognizes a measured side effect. It requires direct imports of both implementations in a `node:test` callback. The first statement registers an async identity handler. The second compares the awaited invocation with a fixed literal using `node:assert/strict`. The literal payload must equal the expectation, and the two nonempty channel names must match after trimming. Both modules must match the [host SDK grammar](../src/utils/ai/gateway/synthesis/programs.cjs), including the registry import, signatures, and raw or trimmed channel operations. The host fingerprints any additional literal exports and rejects executable siblings. A mixed use of the invocation revokes the registration evidence. Other setup effects, indirect calls and arbitrary handler bodies remain unproven. This rule establishes which implementation is exercised. The actual workspace tests and independent gates still determine the outcome.

The bounded analysis follows lexical bindings, constant aliases, positional local wrappers, awaited results, simple member reads, equality predicates and Node assert comparisons. It recognizes direct named or default function exports, exported constant functions and single named re-exports. Literal local module loads and file reads can introduce protected inputs without granting edit rights. Unknown dynamic loads, missing local dependencies, parse failures and exhausted traversal budgets stop guarded repair. Complex destructuring, mutable aliases, wildcard forwarding and indirect calls cannot establish a subject on their own. The analysis does not execute factories, interpret arbitrary loaders, resolve runtime-generated code or prove what a function means. Implementation internals and external packages are outside this static verification graph.

The versioned verification digest covers protected paths, roles and bytes plus subject identities and binding evidence. Separate workspace and proposal revisions bind implementation bytes. Admission, local search, stored ranking, revalidation, Apply and verified lessons check the same inventory. Editing a test, moving an input or adding a higher-priority resolution target invalidates earlier evidence. A new scope answer or model response cannot waive these checks. Older checkpoints with a different digest need a fresh repair.

For test maintenance, review the tests separately and rerun the baseline. The [explicit fixture correction path](../src/components/editor/utils/aiGeneratedTestRetry.js) in scoped generation checks named cases, options and assertions. It grants no exception to a guarded task. See the [role controls](../tests/unit/protected-verification.test.js) and [mocked desktop checks](../tests/e2e/guarded-fix.spec.js).

## Phase 3 · What happens before Apply

The [host repair loop](../src/utils/ai/gateway/repairFlow.js) handles scoped workspace plans in the AI Coding Assistant and linked Plugin Factory repairs. A workspace has one active generation owner. The issue queue continues to own scheduling. Guarded single-file Fix reconstructs the selected replacement and uses the same validation and Review steps. New plugin creation keeps its own workflow.

1. **Reproduce.** Use the last matching workspace test baseline or run the suite on the original files. A project with no tests shows an unavailable baseline. If tests exist and cannot be measured reliably, pause before sending the request.
2. **Propose and validate.** Save the isolated draft separately from the strongest measured candidate. Check source rules, SDK and workspace contracts, registry publishing, TypeScript, build and applicable tests. Checkpoints carry a revision, a transition ID and an independent dispatch ID. Reloading a staged draft reruns local validation without sending it to a model.
3. **Recover or stop.** The owning editor answers a request-specific challenge before each step. The host checks the destination. Changes to the workspace or grant invalidate the run. Automatic correction requires retry permission and remaining recovery budget. The correction uses the original scope and references, measured counts, compiler locations, approved numeric comparisons and failed stage names. Raw diagnostics and test names stay out of recovery feedback. Transport replay stays within the existing provider request. Independent review routes return failed candidates for manual review.
4. **Review.** The diff and check summary distinguish fixed, retained and newly failing tests. When an earlier candidate survives, the summary identifies the discarded attempt. A blocked issue can add check results to editable feedback. Request changes remains a developer decision.
5. **Apply.** Only explicit approval starts a fresh verification pass. It checks the workspace, proposal, current permissions and test identities. It does not consume another generation attempt. The developer retains control of Undo, manual criteria, Verify and close, and Reopen.

If saving a measured result fails, reopen the last committed checkpoint. The host rechecks a staged response locally and retains earlier measured attempts. A partial result can remain blocked. If the restore point or Apply authorization fails, the editor leaves the source untouched. If saving the resulting snapshot fails, the editor attempts to restore each touched file in the same workspace. Inspect the source and pre-Apply snapshot before starting a fresh repair when the host reports that application already started.

A stopped request cannot promote a late response. A saved answer, a successful test run or a completed repair never grants permission to write files or close an issue. The [offline linked scenario](../tests/e2e/ai-gateway-recovery.spec.js) substitutes an Ollama HTTP response in an isolated Electron profile. The [loop tests](../tests/unit/repair-flow.test.js) also use a scripted subprocess emitting Codex JSON events. Neither fixture requires provider credentials.

## Phase 4 · Focused failure evidence

[Failure selection](../src/utils/ai/gateway/repairExamples.js) reuses regression discovery, the reviewed test selection and matching manual references. It follows a direct named import into one exported function. A measured coverage signal strengthens the link. A call alone does not prove causation. Review shows the candidate lines, whether replay succeeded and, when smaller, the input byte counts.

[Isolated replay](../src/utils/ai/gateway/assertionReplay.js) interprets a closed subset of numeric expressions, tables and array filters. It never loads workspace modules or executes their JavaScript. A strict assertion must reproduce the runner's actual and expected numbers, including the sign of zero. The reducer can drop other rows or remove collection elements only while the independently evaluated expectation and the actual result both stay identical. Checks, steps, time, input size and nesting are bounded. Unsupported code, effects, ambiguous bindings, missing data and inconsistent outcomes cannot justify a reduction. Approved, bounded observations remain available when replay fails. A small numerical loop can be shown without its comments or test title. Operations from failed drafts are observations, never proof of a root cause. Excluded tests stay excluded from the request.

For a linked issue with retry permission and an unchanged, self-contained brief, a verified baseline can focus even the first proposal. Edited instructions, evidence and attachments keep the normal context path. The isolated candidate retains the original signature and neighboring code. A reply with extra declarations fails format validation. An authorized format retry can correct an invalid initial reply within the existing budget. If a correction itself would start a nested retry, FDO retains the last measured draft in blocked Review. Reopening it does not spend another request. Passing checks share a byte budget. Short checks with numerical boundary constants keep their setup, so the first few literal assertions cannot exhaust a fixed case count. Selected examples, original passing cases and prior outcomes are evidence only. The gateway accounts for encoded messages, references, schema and reply space. Context estimates depend on the provider. If the required request cannot fit, review references or narrow the task before resuming.

The [replay fixtures](../tests/unit/repair-examples.test.js) reduce a signed table from 34 to 11 input bytes and an array transformation from 18 to 10. They replay the reduced input and compare the failure signature. These sizes measure compact numeric inputs, not provider payloads. The [Electron scenario](../tests/e2e/ai-gateway-recovery.spec.js) verifies that both the first request and a correction use measured inputs. Only the original complete protected suite can pass the verification gate. The developer still controls Apply and issue closure.

## Phase 5 · Adaptive recovery and shared limits

[The decision policy](../src/utils/ai/gateway/adaptiveRepair.js) compares the protected passes and required gates with the strongest comparable draft. The host records a digest of the parsed implementation and a separate identity for the failed checks. Changing prose, a provider label or just the wrong result cannot turn the same failure into progress. Equivalent formatting is recognized for parseable JavaScript and TypeScript. This is a syntactic check, not a proof of program equivalence.

| Evidence | Next action |
| --- | --- |
| Initial failure, progress, or a new executable check after a compiler fix | Correct the measured failure in scope. |
| A stronger comparable draft exists and the new draft broke a check | Restore the stronger draft. Attempt a targeted correction only when the evidence supports one. |
| The same checks keep failing | Try a different approach if there is attributable evidence and this alternative has not already been tried against that checkpoint. |
| Several independent examples remain | Work through the cases separately within the same scope and return one draft. The full suite remains mandatory. |
| Insufficient evidence for another edit | Consider a read-only diagnosis under the current collaboration and retry permissions. Pause for clarification if the evidence remains insufficient. |
| Temporary transport failure | Honor the provider delay and retry only within permission and the shared budget. No new semantic result is recorded. |
| Scope, permission, destination or evidence changed | Pause. Review the task again. |
| No useful alternative or insufficient resources | Stop with the measured checks and saved draft available. |

The host saves the pending reservation before releasing a guarded request to the transport. A failed save leaves the previous allowance, spending and dispatch record intact. Once a request may have started, a missing settlement leaves the reservation charged. Reopening requires reconciliation and remaining allowance before another send.

In Review, open **Recovery decisions** for the saved attempt, decisions and spending changes. **Request estimates** separates transport, repair and review requests. It contains no prompts, raw failures or provider reasoning. The most recent 64 entries of each list travel with the local task. Cumulative counters persist independently of display history. When detailed test matrices are evicted, the policy retains the current checkpoint’s attempt fingerprints and methods so compaction cannot reopen a rejected approach. Existing task files may lack this information until their next measured attempt.

[The ledger](../src/utils/ai/gateway/recoveryBudget.js) now counts the initial call of a guarded repair as well as corrections, handoffs, transport retries and approved review calls. It reserves one input token per encoded byte conservatively for spending and the full reply allowance. Window fit uses the separate gateway context estimate. Forecasts use measured dispatch and check times and leave room for pending files and authorized peers. Every actual payload is checked again. The cost is an estimate. Missing provider usage is never refunded. Waiting for developer decisions is outside active dispatch time.

The existing local setting `ai.codingRecoveryLimits` controls `maxRequests`, `maxTokens`, `maxDurationMs` and `maxCostUsd`. The defaults are 12 requests, 1,000,000 reserved tokens and 600,000 ms. Priced providers default to a $5 estimate ceiling. These are ceilings, not retry targets. Set `requirePrice` to true to reject unpriced requests. An explicit dollar cap also requires known prices. Otherwise unpriced routes show **Price unknown** and still consume the other limits. A resumed repair keeps the stricter limits. A free model never authorizes a new destination. Disable retry to require developer review after validation. A new developer answer allows one continuation of the interrupted step. It uses the same budget and cannot authorize automatic retries or a destination change. A change of scope or permission requires a fresh approval.

## Phase 6 · Independent verification

A passing workspace suite can miss an overfit repair. Open **Review → Independent checks** on a guarded repair to compare the original and proposed implementation. The disclosure shows the source, revision, seed, case count, time limit and results for each criterion. The host always checks the protected suite first. An independent result never grants write access, records developer confirmation or closes an issue.

### Trusted reference cases

Open **Agent settings → Contracts** to build private examples or import a compiled TypeScript suite. See [Private evaluation suites](EVALUATION_SUITES.md) for authoring, preview and activation.

The host stores one versioned JSON contract per workspace in the local Electron user data directory, under `verification/<key>.json`. The key is the lowercase SHA-256 digest of `JSON.stringify(workspaceId)` in UTF-8. Use the exact editor sandbox ID, including its prefix. Only install reference cases you trust, derived independently from a specification, verified reference implementation or other authoritative evidence. Keep this file out of plugin source, instructions, attachments and skill folders. FDO never accepts a provider response as a contract.

```json
{
  "version": 1,
  "source": "Unicode sequence reference v1",
  "seed": 236,
  "path": "/logic.ts",
  "symbol": "reverse",
  "criteria": [
    {"name": "Keep spaces", "kind": "boundary", "cases": [[[" a "], " a "]]},
    {"name": "Keep code points", "kind": "differential", "cases": [[["A🌿"], "🌿A"]]}
  ]
}
```

Each case contains an array of arguments and one expected result. Supply only strings, booleans, finite JSON numbers or null. Encode special numeric values with `{"number":"-0"}`, `{"number":"NaN"}`, `{"number":"Infinity"}` or `{"number":"-Infinity"}`. The host compares with `Object.is`. Source and criterion names are public local Review labels. Use short nonsensitive names. The seed is a positive unsigned 32-bit integer that determines the order of all cases. Boundary, property and differential cases are precomputed by the contract author. This version supports one named synchronous export in a self-contained JavaScript or TypeScript module. Imports, object arguments and asynchronous behavior need a different oracle.

### Execution and recovery

The [host](../src/utils/ai/gateway/independentVerification.js) selects the approved path and runs every matching criterion. With an installed contract, the baseline and proposal run the protected workspace tests under the restricted runner. A failing or incomplete suite blocks the independent challenge. The [private runner](../src/utils/ai/gateway/independentRunner.js) uses separate permission-restricted child processes for the original and staged files. Each receives only that module and primitive inputs. Expected outputs remain in the host. The host limits contracts to 512 KiB, 16 groups and 1,024 cases total. Each private run has a 64 MiB old-space setting and at most three seconds within the remaining recovery budget. No generated test file enters the workspace.

| Result | Action |
| --- | --- |
| Passed | Review the diff. Apply still requires separate approval and current checks. |
| Failed | The candidate cannot become the best draft. Recovery may receive the failing check categories. The host never releases a private case, so it never reuses a disclosed counterexample. |
| Blocked | Fix the protected suite first or correct the invalid local configuration. |
| Inconclusive | A timeout, unavailable dependency or missing export prevents automated verification. Inspect the module and request a fresh run. |
| Skipped | No contract applies. Review the expected behavior manually. Ordinary review and issue confirmation remain required. |
| Stale | Start a fresh repair after a change to the workspace, test set, contract, host, SDK or policy. |

The host binds each issue receipt to the editor generation, workspace, linked attempt and exact saved task. Review and learning require the matching ready checkpoint. Older receipts keyed only by workspace and attempt cannot authorize either operation. Reopening an eligible saved Review in its original workspace can issue a bound receipt after the host rechecks the evidence. If that checkpoint is unavailable, request a fresh repair.

Removing the local JSON file disables the feature for future repairs. Existing evidence cannot authorize a changed contract. Local issue receipts expire after seven days and are pruned when another receipt is written. Receipts contain only the report and revision digests. No private operands, implementations or diagnostics enter learned examples. See [the two test oracles](../tests/fixtures/plugin-issues/private-contracts.cjs) and [negative controls](../tests/unit/independent-verification.test.js). The calculator reference lives exclusively in the test fixtures.

## Phase 7 · Targeted diagnosis and optional review

Open **Review → Targeted diagnosis** for the read-only assessment, then expand **Cited observations** to match local evidence IDs with the reported causes. **Recovery decisions → Request estimates** shows the request numbers, estimated cost or unknown price, and remaining allowance.

### When diagnosis runs

The first actionable failure gets a focused correction. After repeated failures, a regression, incompatible checks or uncertain attribution can justify diagnosis before changing approach. A direct correction, missing infrastructure, omitted evidence or a blocked strategy cannot trigger a diagnostic send. The host checkpoints the measured draft and decision first. There is one diagnostic round per guarded repair. An interruption returns to the saved checks without replaying the call.

The budget must cover all diagnostic participants, another complete correction and any required final review. Each actual dispatch is checked again against the original limits and consent. An attempted diagnosis cannot replenish the budget or become the basis for estimating a full repair. A failed dispatch still consumes its reservation.

### Who sees what

Solo uses the approved assistant. Reviewer mode can request an independent assessment under the effective Global → Workspace → Task settings. The host checks both destinations before sending and after receiving, including local-only restrictions. Each participant receives the same redacted facts independently. Consensus and fallback do not authorize a diagnostic peer. The regular reviewer still examines the eligible proposal after local checks pass.

[The gateway](../src/utils/ai/gateway/repairDiagnosis.js) selects up to eight observations, prioritizing attributable examples. It can include selected numeric counterexamples, passing controls, operation names and compiler codes. A private failure after visible success contributes an aggregate acceptance result. Private cases, seeds, labels, unrelated source, attachments and learning history stay out of the diagnostic request. Only validated classifications, references and dispatch metadata are retained in the diagnostic record.

### How advice is checked

A response must cite a failed observation, identify supporting and contradictory evidence, indicate uncertainty, select an alternative and specify a failed check to rerun while retaining every protected pass. Unknown IDs, duplicate fields, free-form instructions and permission claims are rejected. A valid hypothesis can guide a correction within the approved scope. All required checks still run. No hypothesis can advance a checkpoint, approve an edit, verify a lesson or close an issue on its own.

Conflicting assessments, inconclusive evidence, changed destinations and invalid responses leave the checked draft available. Use **Request changes** to supply an example that distinguishes the alternatives, or review the assistant and start a fresh repair. Reopening Review does not dispatch a request.

## Phase 7A · Behavioral evidence

In **Review → Recovery decisions**, compare the last candidate with the strongest preceding checkpoint. A lost check previously passed there. An unresolved check failed on both runs. The original workspace still defines the protected baseline. A draft can improve on that baseline while losing a fix from a later attempt.

[Behavioral evidence](../src/utils/ai/gateway/repairBehavior.js) combines comparable check identities with a small vocabulary of observed operations. Repeated operations on the same failed checks at the same checkpoint suggest a strategy change. The observation cannot establish the root cause. Measured sign reversals and signed-zero mismatches have separate descriptions. A numerical hypothesis can suggest a different representation when the public evidence supports it. A missing or ambiguous match leaves the technique unknown.

After reproducing a strict comparison, [local replay](../src/utils/ai/gateway/assertionReplay.js) can try neighboring values within approved integer loops or isolate individual elements of a filtered collection. It recomputes the expectation and the candidate result in a closed interpreter. At most three extra counterexamples per assertion share the step, check and time limits. They are disposable diagnostic examples. They never modify the suite or count as verification.

## Phase 7B · Focused recovery across model changes

A correction identifies its edit base and labels results from discarded attempts. If the public suite passes but independent verification fails, the gateway can reuse the function identified during baseline replay. The request contains the approved public constraints, a bounded rejected declaration when available, an aggregate failure and a new objective. Private examples and their expected results remain on the host. Ambiguous attribution falls back to the approved scope.

The same grant and cumulative budget cover every correction and diagnosis, including a change of responding model on an approved route. Evidence that does not fit is counted. A required declaration or example that cannot fit pauses dispatch. When a proposal fixes earlier failures but breaks one previously passing public check, recovery can isolate that regression and ask for both behaviors in one function. It must have attributable evidence, a distinct improvement and room in the current grant. A repeated approach with the same failures cannot earn another decomposition. The diagnosis parser accepts a single JSON object with an optional Markdown fence and checks the same schema and evidence in either case.

The history is local to the guarded task and works with learning disabled. Review, Apply, verification and issue closure retain their existing approval requirements.

## Phase 8 · Verified learning

**Start in Memory & Knowledge → Workspace memory.** Enable workspace memory and opt into recording checked repairs. Recovery still works with recording off. Only a linked Plugin Factory repair with an active independent suite can produce an engineering lesson. Guidance cannot grant permission to edit, run checks, apply a proposal or close an issue.

**Review the evidence.** After Apply, check the actual behavior and verify the issue. In the review inbox, expand the issue to inspect its acceptance criteria, attempt, developer verification revision, public check and contract fingerprints, newly passing independent criteria and earlier unsuccessful techniques. Failed attempts stay scoped to the repair. A stopped task, a passing build or an assistant's assertion cannot establish a positive lesson.

The gateway requires an attributable failing public assertion that now passes, all protected checks passing and at least one independently improved criterion with no remaining failures. Version 1 recognizes two narrow changes to a single exported function. Decimal guidance covers aligning decimal units before conversion. Text guidance covers trimming outer whitespace before changing case. Guidance sent to an assistant contains only a fixed description, limitations and suggested checks. Phase 9 also allows approved measurements to inform local comparisons. Unrecognized changes retain ordinary local issue evidence. A repeated observation of one dispatch counts once. Assisted repairs cannot add independent support or be contributed.

**Decide what to reuse.** Approve locally to make the reviewed text eligible. Correct saves a private note and pauses use. Reject removes influence. Disable preserves a case for inspection. Forget deletes the repair memory and its revisions while preserving issue history. The existing encrypted store, capacity limits and expiry controls apply.

**Share deliberately.** Choose an audience, preview the exact fixed text and approve sharing on this device. A receiving workspace must also opt into learning and subscribe in Engineering library. Keep the source editor open. After restarting, open Memory & Knowledge in the source workspace to refresh eligibility. The receiving repair must match the original source scope, public tests, suite revision, SDK, FDO version, policy, environment, scoped guidance and entire set of assigned skill revisions. A local repair can also use the exact verified workspace. Only a direct, single-assistant request can ask to include the text. Declining continues without it. Each send needs permission, and the next candidate still needs full verification.

Reopening, undo, failed rechecks, changed evidence and invalid dependencies stop use. Independent receipts expire after seven days even when memory retention is longer. Withdraw sharing in the inbox or Engineering library to end cross-workspace access. Prior sends cannot be recalled. Issue text, private corrections, file paths, source, credentials, diagnostic logs and test payloads are excluded from the transferable text.

### Reproduce the checks

Run these commands from the repository root. The Electron scenario uses isolated editors and stubs the provider transport. It verifies a normalization repair and exercises the permission boundary between two workspaces. The unit suites also cover decimal precision, incompatible AWS FinOps code, invalidation, storage failure and duplicate observations.

```sh
node scripts/run-jest.cjs --runInBand --runTestsByPath tests/unit/plugin-issue-learning.test.js tests/unit/independent-verification.test.js tests/unit/coding-context.test.js tests/components/editor/PluginIssueLearning.test.jsx
npm run build
npm run test:e2e -- tests/e2e/ai-gateway-recovery.spec.js --workers=1 --retries=0
```

### Rose Calculator validation

In isolated profiles with automatic test selection, Codex CLI (`gpt-6.1-sol`) repaired four failing checks in one request. A cold `openrouter/free` run left eight failures after two edits and a diagnosis. Apply stayed blocked and no positive lesson was recorded.

In a separate trial a local replay of the saved Codex result went through the same independent and developer gates. A second matching workspace subscribed to the reviewed lesson. The harness approved the fixed text for each send without adding repair advice. Both live OpenRouter requests included the lesson. The first fixed two failures and the correction fixed the remaining two. Each successful repair passed 16 public checks, 407 independent cases and an additional 80,802 signed pairs after Apply. The assisted case contributed zero independent support. Reopening removed its test credit.

These are individual trials with variable routing. They establish delivery and guarded recovery in the observed runs. Measuring the effect on success rates requires repeated controlled comparisons.

## Phase 9 · Choosing a recovery strategy

In **Review → Recovery decisions**, expand **Default strategy** or **Verified strategy** under an attempt. The comparison shows the choice, its alternative when available, the estimated next request cost, model attribution and the reason for keeping or changing the default. For each measured strategy, inspect the issue count, completion range, regressions, average resource use and up to three example evidence references. Match these short references to the corresponding lessons in the source workspace's review inbox. A saved decision describes what was known during that attempt. It cannot grant permission to reuse evidence.

**Return to the baseline.** In Memory & Knowledge → Workspace memory, turn off recording checked repairs or disable workspace memory. New decisions follow Phase 5. Existing reports remain available for inspection. A new grant cannot authorize a request that was already paused.

### Which choices are eligible

Phase 5 still owns stopping, pausing, restoring a stronger draft, diagnosis and review. Version 1 compares focused correction, changing approach and separating failing cases only when permitted by the same checkpoint, evidence and scope. It checks required validations, retry permissions, context, remaining requests, verification time, tokens and cost before comparing. Alternatives reserve room for their instructions using the last admitted payload. The gateway checks actual bytes and the destination again before dispatch. A preference never adds a request, changes a provider, weakens an independent test, applies a proposal or changes the developer's workspace.

Only the host compares measurements. A guarded scoped repair can consult reviewed history with a matching independent suite and policy, including outside Plugin Factory. Phase 8 still governs which linked issues can contribute. The same SDK, host, assigned skills and workspace or cross-workspace matching rules apply. Sharing requires the source approval and destination subscription described above. The approval preview explains which measurements may inform comparisons on this device. Consent to send guidance to a provider remains separate. The provider receives the chosen strategy instruction, with no ranking records, evidence references or private test inputs.

The host reads eligible sources again at each choice. Changes to feedback, review status, skills, workspace, independent receipts, sharing, retention or erasure can remove eligibility. A source write invalidates the previous snapshot immediately. Refreshing the source inbox rebuilds the eligible set. If supporting evidence disappears between selection and dispatch, the gateway pauses with the checked draft preserved. A repair influenced by a learned override or shared guidance cannot reinforce itself.

### How ranking v1 counts evidence

- **Denominator.** Use only unassisted, reviewed repairs with current developer verification and independent evidence. Retain at most 32 adjacent measured steps per proof. Pair the decision after one candidate with the next evaluated candidate and its incremental spend. Deduplicate proof origins, use the newest eligible proof per issue and method with matching evidence, and take its first qualifying step. Count each distinct failure pattern equally within the same category of public failure, regression or independent-only failure.
- **Outcomes.** Only the final verified best candidate earns a completion. A measured partial improvement earns 0.2 utility, an unresolved failure earns zero and a regression loses 0.6. All three remain in the denominator. Earlier checked drafts can contribute those outcomes even when replaced later. Cancelled, unavailable, superseded before measurement, incomparable or interrupted attempts earn no observation. Neither provider claims nor unverified repairs enter the sample. Completion rates are conditional on eventually verified repairs, so selection bias remains.
- **Attribution.** Exclude transport-contaminated steps, known route switches, collaboration and diagnosis. Use an opaque digest of the provider and returned model when observed. Missing identity stays unknown. A new provider can use common observations. Exact model matches receive a small weight advantage without any provider-specific rule.
- **Score.** Weight outcomes by replay quality, failure-pattern match, model match and recency with a 14-day half-life and seven-day eligibility cutoff. Penalize observed requests, active latency and cost with bounded deductions. If any sample lacks a price, omit the price deduction across the comparison. Unknown pricing still blocks dispatch when the budget requires a price. Shrink each mean toward zero by multiplying by n/(n+2), where n counts distinct patterns.
- **Uncertainty.** Require at least three issues and three patterns per compared method. A change needs a score advantage of at least 0.1 and a lower completion bound above the upper bounds of the baseline and every other supported method. The displayed 95% Wilson ranges use the pattern-balanced completion fraction and pattern count. These are conservative decision heuristics. They cannot predict an individual repair. Sparse, conflicting or missing observations preserve the baseline.

### Reproduce the paired offline comparison

Run from the project root with the development Node runtime. The fixture fixes the clock, six synthetic training issues, the Phase 5 control, ranking v1 and five held-out pairs of implementations. It executes the held-out checks only after choosing a strategy. It has no provider, network or workspace side effects.

```sh
node tests/evaluation/repairRankingReplay.js
node scripts/run-jest.cjs --runInBand --runTestsByPath tests/unit/repair-ranking.test.js tests/unit/repair-flow.test.js tests/unit/plugin-issue-learning.test.js tests/components/editor/RecoveryDecisions.test.jsx
```

| Held-out task | Phase 5 | Ranking v1 |
| --- | --- | --- |
| Trim and fold | Failed | Passed |
| Unique labels | Failed | Passed |
| Preserve zero | Passed | Failed |
| Empty input | Passed | Failed |
| Already changed approach | Passed | Passed, incompatible alternative excluded |

Both policies passed **3 of 5**. The fixture demonstrates two wins, two losses and one protected fallback. It tests policy behavior with synthetic inputs. Measuring whether it improves real repairs requires the controlled provider trials in Phase 11.

The ranking regression suite also enumerates all 64 binary outcome splits for six issues at each of six levels of failure-pattern diversity. In these 384 synthetic comparisons, 128 lacked support, 250 were uncertain, three favored the baseline and three changed the strategy. Reordering or tripling the same proofs left each decision unchanged. Marking the alternative as already used prevented every override.

## Phase 10 · Following a repair

Start in **Conversation**. Its repair card shows the current action, elapsed time and whether an edit has reached the workspace. Passing counts require the same ordered baseline test identities. A discarded attempt keeps its own result and label. A live update can change the display, but only the final host result can stage files. The composer stays available for follow-ups without pre-filling the host envelope.

**View execution** opens the decision timeline. Compare the best saved attempt with the discarded one, inspect the failure, and check the remaining allowance before deciding how to proceed. A returned model ID describes a response. A requested model alone cannot establish which router destination answered. Context omissions are shown only when the host inspected that request. **Back to conversation** restores the originating control. **Back to issue** returns to the issue detail.

In **Agent settings → Autonomy**, check the effective sources for retry, validation, collaboration and sharing. Edit the owning level or remove a local override to inherit its parent. No strategy can grant itself a retry, an additional destination or an increase in spending.

In **Review**, compare the exact staged edits and validation evidence. Request changes or Apply. After Apply, inspect the workspace, record the required checks and explicitly verify the issue. Reopening makes the earlier verification historical. Undo remains subject to the workspace revision check.

In **Memory & Knowledge → Learning analytics**, the local recovery measure uses distinct retained, completed linked attempts with an observed correction and a comparable result on the next round. “Reached review” counts validation success before Apply. It cannot establish issue closure. Each strategy is evaluated on its next measured round. A regression is a lost baseline pass. The date range covers the start times of the included attempts. Requests include the initial request. Missing request counts stay unavailable, and no savings are estimated. The evidence link selects the matching retained lesson in the review inbox. Review, withdrawal and forgetting continue to use the host's existing controls.

See [Phase 10 verification and screenshots](ADAPTIVE_REPAIR_EXPERIENCE.md) for the offline procedure and separate accessibility results.

## Phase 11 · Measuring verified outcomes

See the [adaptive repair benchmark](ADAPTIVE_REPAIR_BENCHMARK.md) for the frozen protocol, offline comparisons, live route outcomes, incomplete trials and rollback instructions. The live and learning release criteria remain open.

## Compiler snapshots

FDO uses TypeScript 6.0.3 for the registry's JavaScript parser and 7.1.2 for native program and SDK analysis. The publishing scanner and the desktop app need the same parser behavior. The two packages have different APIs and are installed separately.

Each call to [typecheckPluginWorkspace](../src/utils/sdk/pluginWorkspaceTypecheck.js) creates a fresh full request filesystem from the merged workspace. An edit in one file can therefore produce a diagnostic owned by an unchanged consumer. Host declarations and a host-owned configuration supply CSS, UI and shared logic types. Only the compiler libraries and installed dependencies are mounted from disk. The compiler cannot run external content mappers or emit candidate files. Snapshot disposal and compiler shutdown also run on failure.

This is an isolated view of the proposal for validation. It does not save a recovery point, change the plugin runtime target or grant Apply authority.

## Implementation order

| Phase | Direct prerequisites | Integration and acceptance boundary |
| --- | --- | --- |
| [1 · Observations](https://github.com/anikitenko/fdo/issues/137) | None | Classify measured facts once across validation and dispatch. |
| [2 · Attempt history](https://github.com/anikitenko/fdo/issues/138) | #137 | Preserve isolated candidates atomically. Advance only on comparable improvement with protected passes intact. |
| [3 · Recovery](https://github.com/anikitenko/fdo/issues/139) | #138, #125 | Validate before Apply and checkpoint every retry under existing permissions. |
| [4 · Counterexamples](https://github.com/anikitenko/fdo/issues/140) | #138 | Reduce the failing case while retaining the full suite as the authority. |
| [5 · Strategy and budget](https://github.com/anikitenko/fdo/issues/141) | #139, #140 | Weigh measured progress, repeats, time, spend and available context before another request. |
| [6 · Independent verification](https://github.com/anikitenko/fdo/issues/142) | #139 | Check intended behavior independently of visible test success. |
| [7 · Diagnosis](https://github.com/anikitenko/fdo/issues/143) | #141 | Support one assistant and optional approved independent review. |
| [7A · Behavioral evidence](https://github.com/anikitenko/fdo/issues/150) | #142, #143 | Compare lost and unresolved checks and generate local diagnostic examples. |
| [7B · Focused recovery](https://github.com/anikitenko/fdo/issues/151) | #150 | Rebuild correction context from public evidence within the original grant. |
| [8 · Verified lessons](https://github.com/anikitenko/fdo/issues/144) | #142, #127, #151 | Review generalizations in Memory & Knowledge and withdraw them with their evidence. |
| [9 · Ranking](https://github.com/anikitenko/fdo/issues/145) | #141, #144 | Compare verified ranking with the deterministic fallback. |
| [10 · Experience](https://github.com/anikitenko/fdo/issues/146) | #143, #145 | Use existing surfaces and preserve an explicit path back to the task. |
| [11 · Evaluation](https://github.com/anikitenko/fdo/issues/147) | #146 | Run controlled longitudinal comparisons and independent Codex and OpenRouter trials. |

## Experience and verification

Follow the [FDO Design System](FDO_DESIGN_SYSTEM.md). Keep the editor monitor compact and the companion workspace synchronized. Use one evolving activity card, inspectable evidence in Review, teal actions and violet knowledge. Visually separate groups of three or more sections. Preserve keyboard access, VoiceOver, readable warning contrast and 200% zoom. No permanent navigation item is needed.

Run the focused offline checks from the repository root with installed development dependencies.

```sh
node scripts/run-jest.cjs --maxWorkers=2 --runTestsByPath \
  tests/unit/evaluation-suites.test.js tests/unit/independent-verification.test.js tests/unit/plugin-issue-learning.test.js tests/unit/plugin-issue-privacy.test.js \
  tests/unit/adaptive-repair.test.js tests/unit/ai-recovery-budget.test.js tests/unit/ai-provider-route.test.js \
  tests/unit/ai-coding-transient-recovery.test.js tests/components/editor/RecoveryDecisions.test.jsx \
  tests/unit/repair-observations.test.js tests/unit/repair-history.test.js tests/unit/ai-candidate-validation.test.js \
  tests/unit/ai-workspace-candidate.test.js tests/unit/ai-candidate-review.test.js \
  tests/unit/typescript-recovery.test.js tests/unit/plugin-test-runner-runtime.test.js \
  tests/unit/plugin-issue-verification.test.js tests/unit/validate-generated-plugin-files.test.js \
  tests/unit/ai-coding-failure-ipc.test.js tests/unit/coding-context.test.js \
  tests/unit/repair-examples.test.js tests/unit/starter-guide-migration.test.js tests/unit/ai-coding-decision.test.js \
  tests/unit/coding-workspace-generation.test.js tests/unit/regression-context.test.js tests/unit/message-context.test.js \
  tests/unit/repair-behavior.test.js tests/unit/repair-diagnosis.test.js tests/unit/repair-flow.test.js tests/unit/ai-gateway-tasks.test.js tests/unit/plugin-issue-queue.test.js \
  tests/unit/plugin-issue-repair-brief.test.js tests/unit/plugin-issue-repair-task.test.js \
  tests/components/editor/AiPendingFiles.test.jsx tests/components/editor/PluginIssueReview.test.jsx tests/components/editor/AiCodingAgentPanel.test.jsx \
  tests/components/editor/AiTaskWorkspace.test.jsx tests/components/editor/AssistantFlow.test.jsx \
  tests/components/editor/PluginIssueRepairBrief.test.jsx tests/components/editor/PluginIssueRepairTask.test.jsx
```

After a production build, run the offline Plugin Factory repair and acceptance scenarios in Electron.

```sh
npm run test:evals
npm run build
npm run test:e2e -- tests/e2e/evaluation-suites.spec.js tests/e2e/ai-gateway-resume.spec.js tests/e2e/ai-gateway-recovery.spec.js \
  tests/e2e/plugin-issue-acceptance.spec.js tests/e2e/plugin-issue-queue.spec.js \
  tests/e2e/plugin-issue-repair.spec.js tests/e2e/workspace-preapply-validation.spec.js --workers=1 --retries=0
```

Offline fixtures can verify classification, isolation and Review behavior. Successful live repair and learning require separate provider and longitudinal evidence.
