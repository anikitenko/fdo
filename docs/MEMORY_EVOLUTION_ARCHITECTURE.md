# Memory evolution and improvement discovery

Foundation for [#156](https://github.com/anikitenko/fdo/issues/156), originally audited against main at `b451b01d`. The local opportunity and report workflow builds on `6f6b09bb` with SDK 1.17.0. A suggestion is a question for a developer. It carries no tool, transport, training, publication, permission, budget or verification authority. The live qualification in #147 remains separate.

## Five findings that determine the design

1. **Evidence has multiple clocks.** An applied case, mutable issue, seven-day independent receipt, approved lesson, assigned skill and destination permission can expire separately. A green historical record alone cannot supply present authority.
2. **There are two source snapshots.** Registry retrieval looks for the failing baseline. Verified issue learning checks the complete applied candidate. Comparing pre-repair source references with the applied file would discard the very repair we want to inspect.
3. **A task is an occurrence.** The old graph could deduplicate two live retries yet count the survivor as a fresh root after deletion. Discovery must follow the pinned observation, even when the latest applied edit has its own host checks. Inspecting a suggestion cannot independently validate it.
4. **A name is ambiguous.** V1 recorded the root SDK only. An alias of a removed UI binding could still yield a ranked repair. Even an empty v1 import list cannot establish that no UI binding was used.
5. **Feedback tracks reports.** Independent evidence, local family membership, report identity, duplicate search and remote publication answer different questions. A repeated project mistake can be worth investigating without proving a product bug.

## Production map and authorities

```text
editor request → codingContext → permission + provider dispatch → host evidenceJournal
       │                                      │
       │                        repairTasks / repairHistory / repairFlow
       │                                      ↓
       │                    protected gates + independentVerifier → reviewed proposal
       │                                      ↓
       └── observeRepair → accepted → checked → applied readback ← host proof
                              │        │                │
                              └────────┴────────────────┘
                                  coding-memory.sqlite
                                           ↓
             current entries + issue store + evidence refs + bound task/receipt
                      ├─ issueLearning → reviewed grant → compatible library lookup
                      ├─ retrieval / structural strategies → preview → dispatch check
                      └─ memoryEvolution → evaluations + local candidates
                                 ├─ explicit local review → protected workspace policy
                                 └─ selected roots → synthetic v1 preview → consent → local export
```

Paths below are relative to `src`. Gateway modules live in `utils/ai/gateway`, storage modules in `utils/persistence`.

| Boundary | Authoritative input and derived result |
| --- | --- |
| Gateway | `ipc/ai_coding_agent.js`, `aiGateway.js`, `repairTasks.js` and `repairHistory.js` bind saved work in `core-gateway/tasks` to workspace generation and issue attempt. `RepairObservation` v1 in `repairObservations.js` records stage, origin, status, sequence, signatures and bounded facts. Its correlation keys, repeated diagnostics, checkpoints and replayed deltas grant no authority. `adaptiveRepair.js` and `repairFlow.js` own the existing policy and allowed methods. |
| Independent evidence | `protectedVerification.js` and `independentVerification.js` pin protected inputs, compiled contract in `verification/`, baseline, staged bytes, measured criteria and environment. `verification-receipts/` uses a digest over repair-v2, workspace, generation, task and attempt. Read requires a ready flow, matching review, candidate, execution and report, age under seven days. A stopped recheck cannot rely on the previous pass. |
| Proof | `verifiedLessons.js#verifiedRepair` requires the measured best proposal, an attributable failing then passing assertion, preserved tests and a recognized decimal or normalization change. `verifiedProof` v1 carries scope, before/after, contract, policy, tests, evidence, wording, lineage, criteria/repaired counts, assisted flag, failures, optional ranking and generation (skills, dispatch, candidate, review). `ipc/codingMemory.js` binds main-frame access, proofs, journal and current receipts. A renderer supplies snapshots and correlation IDs, never a proof. |
| Capture | `components/editor/utils/repairOutcome.js#observeRepair` serializes commands. `repairOutcomes.js#transition` requires the live capture, candidate identity and current revision. Acceptance derives opaque dependencies from the baseline and imports from the patch, registry observations from host checks before/after, plus optional linked issue, proof and regression references. Checks record bounded statuses. Apply requires exact candidate readback. Only an unlinked, clean, host-rechecked registry repair earns `local source pass`. Linked repairs remain candidates whose verification is derived live. Reversion, negative feedback and regression invalidate evidence. |
| Retention | `codingMemory.js` validates strict envelopes (schema 1 or 2), decrypts per scope and appends bounded revisions. `codingMemoryWorker.cjs` owns `codingMemoryDatabase.cjs` schema 4. The protected payload and optional contribution share an entry. SQLite tracks token, capture, slots, deadlines, policy, subscriptions and draft scope. Writes compare the workspace token under BEGIN IMMEDIATE. Reads can perform existing local expiry pruning. Pruning rotates token and active capture, including at startup and hourly. Up to 32 slots, 64 sources, 10 revisions, 12 automatic attempts, two reserved slots. The default is 90 days with per-category retention. Bundling changes accounting only. |
| Current learning | `pluginIssueStore.js`, bound issue evidence and `pluginIssueLearning.js` resolve the latest linked completed attempt, developer close activity, criteria, workspace, evidence refs, tests/types/build, current candidate, skills and SDK/host/policy. Engineering additionally requires the exact independent receipt, protected checks, wording and generation. Review binds case revision plus verification key. Reopen, evidence removal, restriction and missing generation withdraw relevant credit. `regressionHints` are test ordering signals. |
| Retrieval | `codingReferences.js` retains the full non-Markdown source guard, scoped current publishing findings and closed excerpts. `repairStrategies.js` may substitute a matched structural owner under existing contracts. Review and guidance check the applied snapshot in `strategyReview.js` and `guidanceProposals.js`. Rechecking eligibility precedes ranking. `codingContext.js` still owns isolation, context limit, fresh destination consent, revision checks and expiry before dispatch. No candidate joins a prompt. |
| Transfer and ranking | `engineeringLibrary.js` uses the existing subscription and protected contribution, exact preview and explicit approval, with live watches for engineering lessons. `repairRanking.js` uses compatible measured steps only, bounded age, task and lineage deduplication, failure-family balancing and uncertainty to compare already permitted methods. Its execution families and estimates have no discovery meaning. The new inspection never calls `library.observe`, creates grants or feeds this score. |
| Workspace Memory | `CodingMemory.jsx`, `PluginIssueLearning.jsx` and Memory & Knowledge display local state. `useIssueLearning` invalidates on memory, issue and evidence changes and binds the file revision. The existing frame-bound memory IPC supplies `ImprovementOpportunities.jsx` with a bounded host projection for the selected Overview, Memory evidence or Improvement opportunities page. The companion shares the bound editor through its portal. |

## Records, transitions and migration

```text
accepted → checked ┬→ rejected observation
                   └→ exact applied candidate → historical result
                                         ↓ read with live evidence
          disabled / wrong / reversed → withdrawn
          superseding revision         → superseded
          contrary live link           → contradicted
          deadline passed              → expired → pruned
          missing evidence / interrupted → unresolved
          changed dependency           → required → reevaluate on a fresh read
          matching registry context    → historical
          matching issue + live independent proof → confirmed
```

No transition overwrites the original proof. Re-evaluation is a projection over current evidence. Resolving a mismatch can restore eligibility on a later read only when all existing gates pass. `confirmed` describes the specific linked verification. A current registry match describes a historical observation. A failed attempt can support recurrence while supplying no verified teaching or claim that a workaround succeeded. Historical confirmations remain visible beside contrary evidence even when active retrieval is vetoed.

* `dependencySchema` accepts versions 1 and 2. Both use bounded sources (key, revision, symbol digest), target keys, test digest, guide scope and revisions, sorted skill digests, value and type requirements, and completeness. V2 hashes the pair of exact public specifier and original export before local renaming, separately for values and types. Optional `sdkUI: true` requires a UI inventory. V1 repairs stay readable and unverified. Targetless v1 decisions retain their existing decision checks.
* `outcome.evolution?` v1 is stored inside the existing encrypted history. It records the original environment digest (locks, tsconfig and .fdoignore), package content digest including absence, optional installed SDK version label, optional assistant ID digest and optional `retryOf {id, revision}`. A repeated task, trace origin, verified experiment or generation dispatch records an exact retry reference. New observations keep the immediate link. Existing pins remain unchanged. No path, error message, code, model output or credentials are added. An old row without this block remains unresolved for discovery. No backfill, schema bump, retention refresh or inferred proof from a vote. Older binaries with strict decoders may reject new payloads. Preserve a compatible backup before rollout and test downgrade separately.
* `memoryEvolution` takes `files` and optional `repairPolicy`, `assistantId`, `threshold` (integer 1–64, default 3). A bound registry assignment requires its matching assistant. Issue lookup resolves the source assistant from the linked record. Disabled or unavailable learning yields no candidates. Response v1 contains `evaluations` with id, revision, applicabilityKey or null, applicability (matching, changed, unknown), revalidation and reason. Each candidate has version, local id, operation, cause, threshold, included, versions, occurrences, cases, roots, validations, contrary, unresolved and reasons. References identify exact local revisions. Digests are sensitive local correlation keys.
* Reads use the existing per-scope queue. The newest inspection wins. An enqueued write cancels an outstanding inspection. Unrelated ordinary reads do not. IPC checks editor and source generation across the await. Issue and evidence readers resolve after storage returns. The classifier has no async publication step or positive cache. A response is a point-in-time snapshot, never a lease. Consumers must discard it on change. No multi-process consensus or durable in-flight job is claimed.
* `releaseAssessment` in `revalidation.js` remains a simulation-only transition. It accepts a hypothetical release and a caller-supplied report. Phase 8 reuses the strict v1 ticket and independent report schema. The host acquires and verifies its own release and measurement as described below.

### Dependency coverage and counterexamples

| Change | Decision and limit |
| --- | --- |
| Target removed, added, renamed, content or declarations changed | Recheck the affected baseline. An unrelated sibling file preserves registry inspection eligibility. Missing original bytes for a newly created target mean absence must still match. Linked issue eligibility retains the stronger complete applied-workspace digest. A new transitive dependency outside captured scope still needs a graph or full-snapshot check. |
| Guide, test, skill or snapshot | Root SKILL and applicable ancestor AGENTS scope, test-file fingerprint and exact assignments protect inspection. A changed test outside the affected behavior can conservatively invalidate a case. An unbound registry summary remains provider-independent under existing retrieval consent. Adding a skill to a bound assignment requires rechecking. |
| SDK or host | `installedSdkCapabilities.js` reuses schema-checked `installedAuthoringContracts.js`, package identity, export keys, import/require paths, file presence and per-entrypoint TypeScript declarations. Host-only inventory is non-enumerable. A surviving root DOM cannot satisfy `import {DOM as Local} from '@anikitenko/fdo-sdk/ui'`. A type-only symbol cannot rescue a value. Ambiguous entrypoints, unsupported SDK namespace/default/dynamic access and parse failure withhold. No frontend bundle execution. The v3 SDK fingerprint binds runtime bytes and resolved provenance. Static availability still cannot prove runtime behavior. |
| Policy, contract, environment | Registry provenance, host, SDK fingerprint, package and lock/config digests gate registry applicability. Adaptive receipt policy, protected test digest, compiled contract and runtime stamp remain authoritative. A version bump triggers a check. It never proves a defect fixed. |
| Provider, model, route or context | Destination, assignment and context limits remain dispatch-time checks. Switching assistants cannot carry consent. The retained technical observation has no authoritative model version, so the projection returns null. Do not attribute an SDK failure to a model. Future provider-specific claims require a separately scoped route, context and verification stamp. |
| Revocation and expiry | Rebuild links from current curated revisions. Resolve included ancestry, exact guide digest, strategy and retry references. Missing, cyclic, incomplete, external or changed ancestry cannot produce roots. Forget/cleanup removes credit and invalidates captures. Generated project guides are separate developer files. Removal requires explicit reviewed reversal. Supersession links remain relative to surviving records. Permanent suppression after removing a superseder would require an approved tombstone policy. |

### Patches B and B.1 · SDK identity and the last dispatch check

The B.2 checkpoint used SDK 1.16.1. The knowledge integration pins SDK 1.17.0. B.1 advances the SHA-256 domain from `fdo-installed-sdk/v2` to `fdo-installed-sdk/v3`. Earlier extraction could miss indirect loader use even when the installed bytes were identical. The public capability schema, 64-hex digest, encrypted records, v1/v2 dependency schemas and host-target wrapper keep their wire shapes. No row is rewritten. An old fingerprint cannot certify a current match. This conservative installation-wide comparison also withholds earlier root-only repairs after UI-only drift. The original claim remains historical. Guide stamps and checkpoints using the prior fingerprint go through their existing review or recovery paths. A changed fingerprint never establishes a fix.

1. Hash the root bundle, manifest, contract artifacts, declaration paths and bytes, published authoring inventory and schema, validation status, entrypoint availability, import and require bytes, and resolved names by role. The host still applies its workspace contract hash. The search cache independently checks declaration and entrypoint bytes on lookup. Both use ordered conditional targets for the import and require roles, including nested conditions and early defaults. Only regular files at canonical paths within the selected SDK root qualify. A symlink to identical bytes loses credit. The host also checks its actual CommonJS resolution against the fresh manifest.
2. Resolve exact package, export key, specifier, declared paths and original public name. Trace TypeScript aliases and wildcard re-exports through inventoried modules. Explicit exports take precedence. Every type-only edge erases the value on its path. Conflicting wildcard origins cannot establish a binding. Intersect runtime declarations with published metadata, parsed ESM and CommonJS exports and, for root values, the actual host export set. The syntax parser credits outer ESM bindings, the published webpack entry and straight-line CommonJS writes. Replacement detaches the old exports alias, deletion withdraws that key and unsupported mutation withholds proof. Workspace capture follows lexical Node loader bindings including renamed and string-literal imports. Unresolved loader access makes the existing dependency record incomplete. Unknown shapes cannot establish values. No UI module is loaded. A bounded process cache holds public name sets by format and byte digest only. A serialized capability summary lacks the authoritative inventory.
3. Match baseline sources, scoped guides and tests on retrieval. For a verified applied snapshot, require the existing full candidate digest and verification gates, then check the stored SDK bindings and skills separately. This permits a guide edited by that exact repair. An edited, additional or missing guide after verification changes the candidate. No check can substitute a matching root export for a missing UI export.
4. During preparation, resolve the positive dependency walk from the selected revision, including intermediate contributors. Keep the reference, a private digest of contributor IDs, case and strategy revisions and deadlines, and the earliest expiry. Discovery-only retry identities add no dependency. A library grant retains its own validity and single-use rules.
5. For every attempt, refresh the memory token and capture asynchronously. At the existing synchronous transport commit, `verify` checks the bound editor, source generation and file bytes, installed fingerprint, exact active assignment, destination, budget, live graph and deadlines. At or beyond the earliest deadline the request fails before reservation and POST. A retry gets the same checks. No stale excerpt is automatically edited or reauthorized. The binding stays in host memory. The payload contains the approved bounded excerpt.

Environment matching uses exact basenames at workspace depth for `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `bun.lockb`, `.fdoignore`, `tsconfig.json` and `tsconfig.<name>.json`. Nested package manifests count. The root manifest remains subject to each operation's own checks, including dependencies, development dependencies and SDK compatibility for structural advice. A full workspace digest still covers every file. A filename containing “lock” alone has no special role.

For debugging, compare the two host fingerprints, the requested specifier and role, declaration and runtime availability, then the minimum contributor deadline and exact revision. Count actual protected request bodies separately from previews, local preparation and provider metadata calls. The source generation here belongs to the sending editor. Patch C separately guards inspection results across bound peers. Synchronous hashing and compiler inspection cost time on each protected attempt. Filesystem reads cannot provide an atomic multi-file SDK installation snapshot.

### SDK 1.17.0 knowledge integration

The host uses the same installed SDK directory for the validator, declaration index, authoring API and optional guide. Electron development uses the staged runtime under `dist/main/node_modules`. The packaged host uses its unpacked counterpart. A missing export never causes a second installation to be searched.

The qualified archive has SHA-256 `a6b67da15938389a237f0ba66a9c7dd6efd72b2bf4e39540a735872e6abd8a1a`. The npm lock records its SHA-512 integrity. The release consumer and quality checks verified the generated snapshot against all nine required behaviors and three workflows. `sdkKnowledgeContract.js` pins that public receipt, the schemas, authoring API and SDK contents. Recomputing ordered claim decisions and the source receipt binds the reviewed semantics, including receiver roles, outcomes and step order. Future releases require fresh review of those anchors. A locally recomputed receipt alone is insufficient.

Only a valid generated v2 graph enters optional selection. Missing, stale, ungenerated, unsupported, inconsistent or oversized guides leave the authoring API available. The reader checks declaration spans against UTF-8 bytes. Source and test spans refer to the reviewed SDK revision and are not executed. The knowledge index excludes the raw guide, schema and maintainer notes from free text retrieval.

The existing v3 fingerprint additionally binds the selected root and raw knowledge and schema digests. The comparison is installation-wide and conservative. Records remain inspectable and are never rewritten on SDK change. For each selected concept, admission measures the full provider envelope with its declarations, rules, ordered recipes and citations. Required evidence and response reserves take priority. A group that cannot fit is omitted. The transport rechecks selection freshness and completeness, including on retries. Debug with the release hashes, selected record IDs and measured request sizes. Avoid recording prompts, package paths or workspace text.

#### Offline qualification of the installed guide

The native test `tests/e2e/sdk-knowledge.spec.js` captures Ollama chat POST bodies after admission. Each row below represents a single synthetic request. Input estimates use the complete admission envelope and, separately, the captured request size rounded up at three bytes per token. They are estimates, not provider token counts. The response reserve stays at 6,144 tokens. Development and the unsigned macOS arm64 package returned identical selected group hashes for both positive requests.

| Task | Admission with guide | Admission without guide | Wire with guide | Wire without guide |
| --- | ---: | ---: | ---: | ---: |
| DOMText paragraph and span | 15,642 | 15,319 | 15,637 | 15,314 |
| JSON storage retry | 17,064 | 14,329 | 17,059 | 14,324 |

- `dom-text:ca124c8808d4ce86` selected `sym:.:DOMText`, including `createPText` and `createSpanText`. The four references include `ev-5308515007630ff950edf0b0` at `dist/@types/DOMText.d.ts` bytes 41–3841. There are no grammar rules or recipes for this concept.
- `storage:c9699cc6933e9b96` selected five rules, two ordered recipes and sixteen distinct references. `storage:p31a59cb890cc56f` covers acquisition and a persistent write. In `storage:pf072656191bb56e` the failed flush rejects, a new set queues another write, and the next flush resolves after writing. `PluginRegistry.useStore` is static. `sym:.:StoreWithLifecycle` is type-only. Its `StoreType.set` and optional `StoreLifecycle.flush` describe instance operations.
- Storage evidence includes `ev-574cb2ef6a7e50e4f0950fc8` at `dist/@types/types.d.ts` bytes 14048–14108, `ev-26212e09dd83f70338495e8f` at `src/StoreJson.ts` bytes 8230–8349, `ev-acd5367fb014da249762593f` at bytes 7114–7507 of the same file, and `ev-f450dd5136003c5060a5926e` at `tests/StoreJson.lifecycle.test.ts` bytes 1026–1772.
- The 21,600-token control retained the DOMText contract and omitted the entire optional group. Unrelated requests included no groups. The development test uses a disposable SDK copy to exercise warm replacement, removal, invalid JSON, stale and unsupported data while the complete staged copy remains available. These checks qualify selection and transport only.

#### K.1 retrieval modes and dispatch qualification

- **Explicit bindings.** Resolve SDK names, aliases and namespace references to entrypoint-specific authoring IDs before admitting declarations. A request for the UI `DOM` binding keeps `sym:./ui:DOM`. It cannot acquire `sym:.:DOM` or the root-only concept `dom:cac612d4d6e0de8f` by spelling. A root binding can select both root records.
- **Exact members.** Build an owner index from public authoring members. Overloads share an owner ID. Imports and qualified receivers constrain candidates. A unique owner becomes required even without imports. Ambiguous bare names such as `createClassFromStyle` abstain. Case matters. Lower-case prose needs an identifier signal such as a call, backticks, qualification or a standalone name.
- **Optional lookup.** Existing concept IDs, published terms and scoped recipe matching remain available. Symbol matches use the resolved identity. The request “Render a paragraph and an inline span” alone selects no DOMText contract or concept. There is no inferred synonym or synthetic rule.
- **Freshness.** A captured installation identity accompanies mandatory contracts even without selected optional groups. Preparation and each wire or CLI check compare the current selected root and byte identity and require complete admitted text. A mismatch stops that attempt. No fallback to another installation or automatic re-preparation occurs.

Development Electron captured one mocked chat POST per row with a 6,144-token response reserve. The helper prompt was “Use createPText and createSpanText.” Both complete signatures were present in all three helper requests.

| Mode | Admission estimate | Wire estimate | Optional group |
| --- | ---: | ---: | --- |
| Helpers, 32,768 context | 15,639 | 15,634 | `dom-text:ca124c8808d4ce86` |
| Helpers, guide removed | 15,316 | 15,311 | None |
| Helpers, 21,600 context | 15,316 | 15,311 | None |
| Plain description | 14,317 | 14,313 | None |

The helper group matched direct `sym:.:DOMText` selection byte for byte. Its citations were `ev-00d116de9cc7c280a0a10291`, `ev-5308515007630ff950edf0b0`, `ev-63e790bd437574c0fe72af6d` and `ev-8aa5b66e32ae0e7dc5adc83e`.

Separate mocked OpenRouter IPC tests used a routing rejection and a 15,304-token input estimate. Before K.1 all six cases sent two POSTs each. Removing the declaration after selection and before dispatch now sends zero. Removal after the first POST with the guide absent or omitted, same-size replacement and a switch to an identical second installation each stop at one. The unchanged retry still sends two.

### What counts as independent

```text
A ── retry A₂ ── resume with incomplete trace    one eligible discovery A
└── linked guide → later task D                 D inherits A
B and C with independent complete traces        three roots at threshold 3
another passing named check                     validation only
forget A → A₂ and D lose credit                  B and C remain
same text for another operation                 separate family
```

`evidenceJournal`, `dispatchEvidence` and `combineEvidence` retain host-side origins and bounded edges. Retrieved, previewed and cited stages are separate from inclusion. A missing dispatch trace can still describe a directly checked result, but cannot create a discovery. The shared `evidenceGraph` checks live revisions. Its summary resolves ancestors and joins identity aliases before counting. `evidenceSummary` is the historical wrapper. A root must qualify for the claim. Historical summaries can display competing confirmations. Active lookups and suggestions additionally exclude contradictions. `checkedBehavior` deduplicates named acceptance callbacks by claim and syntax. Candidate validations deduplicate independent proof contract, assertion and protected tests. Rerunning the same check does not create a fresh validation identity. Untracked manual paraphrases cannot be reliably detected.

`failureGroups.js` recognizes one owned finding, a closed feature or an unshadowed AST operation. A failed suite without assertion identity is insufficient. The projection reuses those groups, split/wrong attribution and historical counterexamples. Verified Adaptive Repair has a separate identity from proof kind, contract, original scope and assertion. Their common cause defaults to **unknown**. A normalization repair is evidence of a problem in that task. There is no automatic product diagnosis.

| Identity | Lifetime and counterexample |
| --- | --- |
| Applicability key | Exact retained dependencies, environment and verification inputs for an entry. An altered target can invalidate one case while its family survives. Eligibility is recomputed, never inferred from a key match. |
| Family and variant | Scope and structured operation or proof seed, split discriminator, then version and context stamps. Variant keys include host, SDK digest, policies, environment, tests, skills, targets, imports and scoped guides. Family ID hashes a separate namespace and deterministic anchor. It excludes counts and membership. Matching error strings are never keys. |
| Reviewed equivalence | Pure host-side input `{version:1, decision:'equivalent', variants:[...]}` joins exact known variants of one seed. Require unique, non-overlapping sets. Sort for a deterministic anchor. Only the host converts matching protected decisions into this input. New members or changed stamps require another review. Old versions and successes remain visible without granting present eligibility. |
| Occurrence, discovery, validation | Count distinct hashed tasks, live qualifying origin components and distinct checks separately. Counterexamples can reflect changed conditions. A successful workaround does not establish absence of the underlying failure. A threshold controls visibility only. |
| Portable identity | A new feedback report UUID, version-bearing fingerprint, effective group and repository publication key belong to the feedback system. None may be used as an independence score. |

The local assessment distinguishes FDO/Gateway defect, SDK/API gap, documentation gap, model limitation, project mistake, preference and unknown. Require a synthetic reproduction on the affected build plus an independent oracle before treating recurrence as a confirmed defect. Preserve negative runs and disputed diagnoses. Never auto-add external contributors' counts.

## Improvement Discovery · local phases 4–6

The [offline matrix](IMPROVEMENT_DISCOVERY_MATRIX.md) was frozen before implementation. The [operator path](DEVELOPER_FEEDBACK.md#review-an-improvement-opportunity-locally) uses the existing editor and companion. No scheduler, background SDK scan, new IPC channel or separate database is required.

### Phase 4 · what a review means

The host computes candidates from checked records using the existing applicability classifier, issue receipts, failure groups and evidence graph. Qualification requires current applicability and complete origin evidence. A root with a historical registry observation can support discovery. It carries no present verification claim. A current independent repair receipt confirms the measured repair alone. A developer's attribution always remains a hypothesis. Even three distinct workarounds or a critical severity cannot establish a defect. See the [paired K.2 attribution exercise](IMPROVEMENT_ATTRIBUTION.md) for the evidence needed to distinguish a host-side admission error from a wrong answer, project mistake or unknown cause.

The stable seed and exact variant key precede the local family ID. A reviewed union uses the lexicographically first variant as its anchor. Membership growth within a variant retains its ID but retires the prior decision. Joining or separating variants can change the anchor. No portable ID, publication identity or model label is inferred. The model remains unknown. A passing control under different conditions stays visible as competing evidence. Only eligible controls with matching conditions and resolved provenance can add recoveries or named checks. Recoveries deduplicate by retained identity component. They never add roots to a failed-operation family.

`improvementReview.js` validates a strict workspace document v1 with scope, capture, threshold, sharing and bounded decisions. A decision holds version 1, sorted variant keys, parallel stamps, reviewed flag, cause, severity, dismissal and snooze deadline. At most 64 unique keys can be referenced across disjoint decisions. Each stamp includes the variant key and sorted member and counterexample IDs with exact retained data, current assessments, expiry and identity-component membership. Even a disabled replay outside the family can connect two previously separate roots. A missing, changed or overlapping variant supplies no bridge. The projection withholds a decision whenever its stamps do not match. Writing an unrelated family preserves decisions for retained disjoint variants, including temporarily inapplicable assignments. Explicit withdrawal removes the selected decision. Only matching structural seeds can be joined. A join clears previous diagnoses and dismissal. A later assessment applies to the merged set.

```text
current variants → compare exact versions → explicit equivalence → unassessed union
          ↓                                           ↓
save hypothesis + severity ← current membership and eligibility
          ↓
dismiss / snooze → restore             withdraw → separate, unassessed variants
          ↓
changed pins → prior decision inapplicable → fresh inspection required
```

### Scope, migration and rollback

* The first explicit settings or review write adds a nullable `workspaces.discovery` BLOB in the existing worker transaction. The database stays at user version 4. Reading alone performs no discovery migration. The same OS protection as workspace memory covers this small document. Entry payloads, subscriptions, grants, proof revisions and retention deadlines are untouched. A write compares the existing workspace token, enabled capture and deadline, then rotates the token. No new source slot is allocated.
* Missing policy or a different capture starts at three roots with local export off. A malformed protected document makes inspection unavailable. Ordinary memory controls remain available. Disabling or restarting learning, configuring memory, forgetting, clearing, retention changes, cleanup and expiry pruning retire the policy with the capture. This deliberately resets **all** decisions and export settings in that workspace, including otherwise independent assessments. It never erases the surviving independent observations. No longer-lived tombstones track deleted alias bridges.
* Rollback was exercised with synthetic opaque rows via the actual `6f6b09b` and current database modules. Nine checks passed, including stale and expired write refusal, transactional rollback of a failed first write, byte-preserving reads, unchanged entry deadline, the extra seventh workspace column and access by the earlier reader. An older learning toggle changes capture but leaves the unknown BLOB behind. The new reader requires matching capture before applying it. This was a SQLite compatibility test, without a full older packaged binary or OS-key migration.

### Phase 5 · inspect and decide

`memoryEvolution` returns the current threshold, export setting, token and a frame-local inspection nonce beside the projection. Settings accept 1–64 roots. A temporary inspection override cannot authorize an action. Each family carries versions, severity, assessment, competing evidence, unresolved reasons, recoveries and local source links. The view uses existing FDO sections, disclosures, status badges, metrics, inputs and buttons. One inspector expands at a time. Dismissal and a snooze of up to 24 hours affect attention only. Restore is explicit. Inspect source leads to the existing history and forget controls. Snooze status is evaluated on rendering or refresh.

`ipc/improvementDiscovery.js` accepts only strict `improvementSettings`, `improvementReview`, `improvementDraft` and `improvementExport` commands on the bound memory channel. The host holds one volatile inspection per editor, scoped to its storage session, main frame and current document. It compares a digest of the input files, assistant, policy, installed SDK, assigned skills, full projection and protected state after rereading the worker. The stamp is local. A renderer cannot submit a family definition, report object or synthetic receipt. Source changes, issue or evidence events, writes, capture rotation and lifecycle cancellation retire the applicable inspection. Redock requires a fresh read. Independent windows do not inherit each other's nonce. The existing generation and expiry checks cover asynchronous reads. Settings and review reuse workspace compare-and-swap. Opening a section never writes a review, creates a feedback store or contacts a provider. Normal worker expiry pruning still applies.

### Phase 6 · reviewed local export

1. An opted-in developer selects a qualifying family or one exact eligible root. Manual mode records one case even below threshold. It cannot inherit sibling verifications. Disabled learning, unverified ancestry, dismissal, snooze and denied export remain gates.
2. `improvementReport.js` creates a v1 observation using the existing parser and fingerprint. Eleven closed publishing operations and two independent repair kinds have synthetic templates. The host emits measured counts, a proposed regression check and any supported workaround. Only a single unambiguous numeric public version per product is included. Local IDs, file contents, raw observations and identity digests stay out. Explanation and reproduction edits use a limited public English vocabulary, 512 characters per field. Validation rotates the preview key and preserves the report UUID and creation time. Security findings follow the private route.
3. Approval selects one exact host-held preview. The native file chooser is followed by another full projection and generation check. Cancelling saves nothing. A failed write leaves the draft available. Unsaved edits survive a reload within the mounted workspace as a separate reference. Approval never survives invalidation. The report and its temporary key have no persistence guarantee across navigation, closing or restart.
4. The host re-parses and compares exact bytes, checks expiry before and after acquiring the local feedback transaction and exclusively links a complete private file. The existing store records `reported`. Repeated completed requests for the same preview reuse the result. Busy requests cannot interrupt an open picker. A conflicting destination or ID fails. The filesystem link and SQLite commit are separate crash boundaries. If interrupted, inspect the chosen file and local store before retrying. A fresh export from a newly created draft can have a different UUID. External copies are outside memory retention.

For example, a reviewed single timer observation can produce `schemaVersion=1`, `source=human`, `category=other`, `component=publishing`, `severity=high`, `evidence.errorCode=DANGEROUS_RUNTIME_API` and `evidence.fixture=synthetic-v1-window.clearTimeout`. The proposed comparison checks the diagnostic with and without an inert browser reference. The synthetic steps have unknown reproduction confidence. A receiver imports an observation, then independently measures it.

### D.1 · decision, document and export boundaries

* **Decision scope.** A review replaces only decisions overlapping the selected variants. Keys missing from the retained inventory can be pruned. Assistant-specific assessments belong to the current projection. Withholding A while inspecting B cannot erase A. Actual revision changes keep old stamps inapplicable. Capture rotation still retires the complete workspace document. No stored schema changed.
* **Document scope.** The main process rotates a per-owner generation at cross-document main navigation start, main navigation commit and renderer loss. The commit also fences a read started between start and commit. The IPC handler captures frame and generation before awaiting the draft scope, checks the session and offer before reserving a ticket and tests current ownership at each asynchronous boundary. Same-document and subframe navigation retain the session. A matching URL and a reused Electron frame cannot revive the previous document's approval. A cancelled picker retains a preview only while its binding remains valid.
* **Two local outcomes.** Exclusive file installation precedes feedback commit. Before a successful link there is no store-only recovery. After a link, SQLite busy indicates a blocked transaction. Other failures, including a lost acknowledgement after a successful commit, return an unknown store outcome. Neither message asserts the current contents of the path or the absence of an existing row. The original command returns the partial outcome on replay. A separate approval includes the new host-issued recovery key, rechecks the live selection and deadline and calls the existing idempotent v1 save on the exact preview. A further failure rotates the key. A successful retry acknowledges the local row alone. No recovery code reopens the destination or scans the filesystem.
* **Crash boundary.** The pending state lives only with one host preview. A crash after linking may leave a file with or without a committed report. A crash during staging can also leave private temporary bytes. No automatic retry or cleanup of user destinations occurs. Inspect the selected file and the original report ID in the local store as described in the [operator instructions](DEVELOPER_FEEDBACK.md#recover-a-partial-local-export).

#### D.1 offline qualification

The independent Discovery manifest SHA-256 was `9dcec43a704af44a478f99886fdbfd3b5374e51471dbf8a25eba12fe4304b542`. The unchanged registered and unit scripts passed 29/34 before the patch and 34/34 after it. Native discovery went from 3/4 to 4/4. The cases overlap.

| Script | Before → after | Observed boundary |
| --- | --- | --- |
| family | 4/5 → 5/5 | The disjoint dismissal survived. Changed revisions, withdrawal, forgetting and exact restoration retained their established behavior. |
| extras | 4/6 → 6/6 | With the same stamp on returning to assistant A, both assessment and dismissal survived a review by B. Repository tests additionally reopened SQLite and checked that disabling and re-enabling the source retired the old decision. |
| exp | 12/14 → 14/14 | A replacement frame lost access. The locked commit left exactly one JSON file and zero rows. The response identified the partial save. Replaying the file approval returned the same pending outcome. |
| last and val | 8/8 and 1/1 → unchanged | Late worker results remained gated. The named validation supplied no discovery vote. |
| native | 3/4 → 4/4 | The cancelled-command replay used the same frame object. Two picker opens and an unintended export became one original picker, zero new pickers and no file. A separate reload during the picker also withheld export. |
| portable | Passed on the guided native output | MCP accepted v1. Two CLI imports left one reported row, zero reviews and zero submissions. |

The automatic and guided native fixtures used four and five mocked setup requests respectively. Each moved from one eligible root to three, then back to two after forgetting A. The guided fixture restored copied ancestry in a disposable profile. Both logged zero additional fetches and browser handoffs. Separate registered tests used real read locks, intact, edited and replaced destinations and an invalidated retry. A fault injected after a real commit simulated a lost acknowledgement. Reconciliation reused the one committed row and never installed a second file.

The D.1 repository run passed 1,408/1,408 Jest tests across 66 suites with no skips, 31/31 feedback, CLI and MCP tests, 6/6 native Electron memory cases and 10/10 design gallery tests. No setup-hook timeout reproduced. The new native lock case counted two picker opens (cancel and export), zero extra picker opens on store recovery, one mocked setup request, zero additional fetches and zero browser handoffs. The original 204 controls passed again. The production build retained two renderer size warnings.

### Original local qualification ledger

The [frozen acceptance matrix](IMPROVEMENT_DISCOVERY_MATRIX.md) has SHA-256 `d4f1f44ae356ef5eab4a29277138bba03445e0a50dc9f572a8e57f535dc3bbaa`. The counts below describe synthetic fixtures and mocked providers. Selections overlap.

| Boundary | Observations |
| --- | --- |
| Focused Jest | 1,391/1,391 passed in 66 suites with no skips. The 20 memory suites contained 380 tests, 37 unit suites contained 939 and nine editor suites contained 72. These include 33 failure-group, 44 registered inspection, 15 opportunities component, 11 portable report and six attribution tests. The two affected renderer suites also passed 24/24 after a final label and grammar adjustment. |
| Retained rows | A, retry, replay, incomplete resume and linked guide gave five observations across four tasks and one eligible root. B and C brought the group to seven observations, three roots and one unresolved case. A similarly worded timer problem formed the second family. A passing control remained visible. Forget A and reopen SQLite left B and C at two of three. A separate restored fixture with a synthetic named check and its replay gave one validation, one recovery and still one discovery. |
| Review | The initial two registered tests failed on absent review state and actions. The real worker now restores explicit decisions, revokes stale actions across peers and leaves the other scope usable. A disposable SDK-version variant merged only after review. The old version supplied no vote. Withdrawal separated the variants and disabling a member retired the bridge. A retained alias outside a family collapsed two roots into one and retired the assessment. |
| Concurrency | The first export race selection passed six of eight. A replacement session wrongly accepted a previous draft and a double-click interrupted the first write. The session nonce and busy check now reject both stale and concurrent attempts before reserving an inspection. All eight passed. During the picker, restart, peer edit, forget, sharing revocation, expiry and an issue change each yielded zero exports and zero feedback store creation. |
| Threshold export | Three independent synthetic registry failures became one opportunity. A reviewed documentation hypothesis produced one v1 report. Forgetting A withdrew qualification and policy after restart, retained B and C and left the existing report untouched. An inspection override alone could not authorize a below-threshold draft. |
| Editor and companion | Five native memory cases passed on the production build. In the new case, one mocked setup chat generated a trace. Inspection, assessment and export added zero fetches and zero browser handoffs. The developer enabled local export once, saved one project assessment by keyboard in the companion, redocked, reloaded in the editor and selected one root. Cancellation left zero feedback files. A second choice exported the exact preview. Entry histories and the timer source stayed identical. The test substitutes the native picker. The companion used 200% zoom and reduced motion with no horizontal overflow of the form or main pane. Ten offline design gallery tests covered both schemes and narrow reference layouts. There was no manual screen-reader audit. |
| Portable contract | The file from the native test validated in the built CLI without creating the receiving store. Two imports created one report. Inspection returned the same v1 body, status `reported`, revision zero and empty reviews and issues. Feedback and issue template tests passed 15/15, CLI 10/10 and MCP 6/6. No preview, search, submission or reconciliation takes place in the new editor workflow. |
| Attribution | Six offline controls passed. One POST per simulated old host, current host, root-only request, dual request and wrong mock response gave five physical mocked chat POSTs. The three local checks used no provider. The independent K.2 bundle separately exercised two mocked attempts in each of nine cases. These fixtures contributed no production discoveries. |
| Build | Main and preload compiled. The production renderer emitted asset-size and entrypoint-size warnings. Installed and staged SDK directories matched the qualified 1.17.0 package. Jest loads the existing feedback store as native ESM under VM modules. The v1 contract, store implementation and benchmark criteria are unchanged. |

The authenticated scripts and their manifests were left unchanged. A.3/B passed 88/88, K.1 passed 47/47, K.2 passed 9/9 and C passed 53/53 (30 grants, 20 registered inspections and 3 native cases). Seven supplemental B.2 tests passed in the repository. The original scripts select cases by name, so unrelated Jest rows appear as skipped. The B.2 controls have no separate external checksum manifest.

| Bundle | SHA-256 of SHA256SUMS |
| --- | --- |
| A.3/B | `6aa61d4a401680e948ab393e0c5c86215d237b64337725a5e57b96b3d33669fa` |
| K.1 | `f24645974b379791e39bfc39671695dde23006df5b5f5af8a2b3c09131ff2819` |
| K.2 | `971802f2da9cfeb2c8a7bdf46113604fddfc81480782b9cb5e15c23812531b05` |
| C | `baa1aa24bf154f85998e4061579aa336522592b34010af55910be857711ce26b` |

Reproduce the focused offline selection with installed dependencies and an isolated profile. Use Bash or Zsh brace expansion. The native cases require a local desktop.

```sh
node scripts/run-jest.cjs --maxWorkers=2 --runTestsByPath tests/memory/*.test.js \
  tests/unit/{adaptive-repair,ai-coding-theme-preload,ai-gateway,ai-gateway-metrics,ai-gateway-tasks,cli-staged-generation,coding-admission}.test.js \
  tests/unit/{coding-context,coding-evidence,coding-memory,decision-memory,fdo-sdk-knowledge,improvement-attribution,improvement-report}.test.js \
  tests/unit/{independent-verification,installed-authoring-contracts,installed-sdk-capabilities,installed-sdk-validation,library-grant-ipc,memory-inspection-ipc,plugin-authoring-contract}.test.js \
  tests/unit/{plugin-issue-evidence-ipc,plugin-issue-ipc,plugin-issue-learning,plugin-issue-queue,plugin-issue-repair-brief,plugin-issue-verification,protected-verification}.test.js \
  tests/unit/{registration-decorator-contract,regression-context,repair-flow,repair-history,repair-observations,repair-outcomes,repair-ranking}.test.js \
  tests/unit/{sdk-admission-ipc,sdk-knowledge-v2}.test.js \
  tests/components/editor/{AiAssistantWindow,EngineeringLibrary,GuidanceReview,ImprovementOpportunities,KnowledgeWorkspace,MemoryCapacity,MemoryHealth,PluginIssueLearning,PluginIssueRepairBrief}.test.jsx
node scripts/build-workspace-cli.cjs
node --test services/feedback/{feedback,issue-template}.test.mjs services/plugin-mcp/server.test.mjs tests/cli/workspace-cli.test.cjs
npm run build
FDO_E2E_LIVE_AI=0 npm run test:e2e -- tests/e2e/{ai-coding-memory,memory-inspection,improvement-discovery}.spec.js --workers=1
npm run test:design
```

## Phase 7 · Reviewed GitHub publication and reconciliation

Built on `22dcdc28` and the local D.1 workflow. The [offline matrix](PHASE7_OFFLINE_MATRIX.md) fixes the test boundaries. The editor and companion expose one API transport. They cannot open prefilled forms, comment, edit, delete or initiate follow-up requests. The independent Developer Insights example can open its own browser form. Opening it transfers the form fields and is an unverified handoff outside this ledger. It has no access to a publication approval or fallback API writer here.

```text
eligible local selection → approve D.1 export → reported v1 + encrypted selection receipt
                                              ↓ separate receiving review with evidence
                                    confirmed or accepted → inspect → choose repo + purpose
                                              ↓ exact short-lived preview + explicit consent
                lookup → suggestions only     link → GET issue → associated
                submit → commit pending → dispatch once → verified 201 → submitted
                              ↓ interruption, timeout, malformed success, recording failure
                           pending → reviewed reconcile + GET → exact current match → associated
                              ↳ missing, changed or inconclusive → keep pending
```

### Who authorizes what

* `improvementDiscovery.js` reprojects the current selection under the original owner, document, frame, scope, capture, source, SDK, skill assignments, token and inspection contract before every action. Selection requires current local sharing, retained eligible roots and either threshold qualification or the reviewed manual root. Opening Memory & Knowledge does not open SQLite feedback, contact GitHub or invoke a model.
* The same feedback transaction as an explicit desktop export or D.1 recovery records `desktop_receipts(reportId, family, payload)`. The OS-protected v1 payload contains the manual choice if any and a stamp over report, physical profile, workspace scope and capture, candidate, cause, severity, review, threshold, variant keys and revision stamps, roots, contrary cases, recoveries and checks. A separately domain-bound family hash uses profile, scope and structural seed. These local values stay out of portable JSON, issue fields and search. Deleting the report cascades its receipt. Prior exports, portable imports and CLI-only observations lack this host binding and cannot borrow a workspace's authority. Independent local review through the CLI remains possible.
* `services/feedback/github.mjs` requires confirmed or accepted status with the matching latest review evidence. Security, isolation and private observations remain excluded. A local assessment, replay, successful export, copied report or new occurrence conveys no maintainer status. The CLI review is an operator attestation on a trusted local OS account. It does not authenticate a remote maintainer or prove that the cited test was run.
* The editor's two allowed destinations require explicit choice. The API preview digest binds physical profile, transport, method, purpose, endpoint including issue number or query, repository, ordered public payload, canonical report, current effective fingerprint, revision, review history and applicable reservation. The desktop substitutes a single-use random nonce scoped to the D.1 binding, report, candidate, route and host permission. Its deadline is the earlier of five minutes or evidence expiry. Cancel, replacement, stale selection, permission change and navigation require another preview. CLI approval requires the matching five-minute preview and an explicit operator invocation. It never reuses desktop approval. Public fields are the existing bounded subset of the v1 report, with a public fingerprint and category/repository labels. A user must still check exact text for sensitive content.
* `services/feedback/store.mjs` selects the explicit directory, then `FDO_FEEDBACK_STORE`, then the operator's `~/.fdo-feedback`. The launcher resolves the default before filtering the child environment. Persistent MCP requires its explicit absolute directory and project. It can save and inspect scoped observations. The existing MCP template tool returns local draft text and a static form URL without opening it. Submission still returns `APPROVAL_REQUIRED`. Its default in-memory session has no durable publication state. Approval includes `feedback_profile.id`, canonical main database path, device and inode. A database substitution, copy or move invalidates that binding. Only explicit local export or other existing store operations may initialize the profile. Publication commands require an existing store.

### Durable identity, races and recovery

Schema v5 extends the existing `submissions(repo,fingerprint,url)` ledger in the same transaction as migration. Each new row pins a random key, originating report UUID and SHA-256 of its exact stored body, report revision, approval digest, issue payload digest and state. The payload digest compares title and Markdown exactly and the full sorted label names. Reconciliation reconstructs the payload with the original public marker and requires its stored digest even after regrouping. The report itself can be pruned. A digest cannot reconstruct missing content.

`submission_aliases` indexes each durable key by case-normalized UUID, observed effective groups and local structural family. `report_aliases` and `report_publications` join live rows without creating new identities on read. A recursive union pins reachable members during reservation, import, receipt installation and both sides of grouping. Splitting or renaming cannot release an earlier reservation. Prior aliases may conservatively block genuinely distinct future reports. A merged group with several reservations retains each history. When no unique originating entry can be selected the operation stops. Destination is part of the boundary. A new repository requires its own explicit approval. Receipt, report and review deletion never cascade into the reservation. Portable files contain none of these joins.

1. The writer uses `BEGIN IMMEDIATE` to check the exact preview and commit a pending intent. A second short transaction rechecks the intent, report, current evidence, deadline and permissions and starts the physical request under the same writer lock. No lock spans the network wait. Requests disable redirects, set a timeout and bound streaming JSON reads to 2 MiB. A known result is read locally. An unresolved attempt prevents another create.
2. Before any invocation a failed check can release just that key. Explicit HTTP 401, 403, 404, 422 or 429 rejection permits a new manual attempt. Uncertain transport, malformed or incomplete 201, other responses, failed settlement or process death leave the durable guard. Crashing between reserve and dispatch can therefore leave a pending action even if no request left. There is no automatic retry or expiry-based release.
3. Only a matching direct 201 for a real issue with canonical repository URL, HTML URL, issue number, title, body and labels can record `submitted`. A delayed receipt settles only its original profile and pending key. A GET can associate an issue while the POST response is outstanding. A matching direct 201 for that same key upgrades the state to submitted. A different earlier link survives in `associatedUrl` for investigation. Other reports sharing the reservation display related history or related pending status. They acquire neither a verified association nor a creation claim. Reopening a verified result reuses its URL. No browser opening is required.
4. Search discloses repository and fingerprint to GitHub. Return up to ten suggestions with total when known and incomplete/truncated flags. Empty or stale results cannot remove a reservation. Explicit link validates a user-chosen existing issue by GET and records a local association only when no reservation exists. Reconcile uses the original report, marker and payload digest, checks the exact issue number, both URLs, non-PR shape, title, body and labels and rechecks consent and review after the read. Even an exact copy proves only the current association. Mismatches stay pending for human investigation. Neither route posts a comment.
5. Migration keeps v1 reports and v4 rows. Old URLs are historical (`legacy`), old null entries remain pending. There is no invented payload digest, review or original authorship. Retained group markers, automatic signatures and deterministic separate markers can protect old rows. Arbitrary historic regroupings never recorded in v4 cannot be recovered. An older writer refuses v5. Back up the closed profile before migration. Rolling back a snapshot discards newer duplicate guards, so do not send from a restored copy without investigating intervening activity.

The bound is one unresolved or recorded submission per known logical identity and destination in one cooperating ledger. A separate directory, another machine, manually opened form, deleted profile, backup or previously unseen signature is independent. No global exactly-once claim follows. The existing 1,000-report, 128-review, 2,000-reservation and SQLite page ceilings still apply. Check `feedback inspect` for revision, review, original report, key, state and URL. Compare the canonical store, effective group and selected destination first. Never log credentials, raw remote bodies or private selection metadata. Keep pending records intact during investigation.

### Phase 7 offline qualification

The frozen matrix SHA-256 is `b2fa18547dcf178369f2a08d299bd87ff3a8c8b85bae911f6db9d23c240ac801`. All issue numbers and URLs below refer to injected HTTP fixtures. No test used a GitHub endpoint, account, live provider or hosted workflow.

* **Before implementation** the new service controls passed 2/10 on `22dcdc28`. Only PR and wrong-number rejection held. Eight failures covered approval binding, regrouping after a lost response, changed body with a copied marker, title, labels, repository, URL and review revocation during the GET. Nine initial renderer probes failed because the publication controls were missing, with 16 existing controls green. An intermediate run also reproduced association winning a race with a late 201, both for the same URL and an independently linked URL. A related report could overstate its own evidence. The three regression tests failed before the final correction.
* **Review and eligibility** use the real storage worker and registered memory IPC in `tests/unit/memory-inspection-ipc.test.js`. The twelve added cases cover no-store inspection, an unreviewed export, forged commands, missing receipt, reload, peer invalidation, review revision or revocation, credential change, purpose or destination drift, cancel, expiry, profile switch and a held worker response. No unauthorized fetch or reservation. D.1 busy-commit recovery retains one reported UUID without approval. The five renderer suites passed 51/51 and the offline design gallery passed 10/10.
* **Store and transport** passed 61/61 tests across feedback, CLI and MCP. This includes seven ledger cases, 22 publication-service cases and the built CLI approval case. Two separate writers acquired one reservation. An interrupted upgrade left v4 intact. Reopening a migrated pending database with the actual `22dcdc28` store refused the downgrade before any callback. Subsequent v5 inspection matched exactly. The older sparse mock issue responses now include actual repository, URL, title, body and labels, and the review fixtures include the review event. Incomplete receipts remain covered as negative cases.
* **Built CLI** used an isolated profile. Wrong-purpose, expired and bare digest commands made zero requests. The approved SDK search and submission made one GET and one POST. Regrouping followed by reopening returned the same synthetic `anikitenko/fdo-sdk#31` with no additional request. Only API actions use the inner built CLI with an offline fetch preload, because the outer launcher filters preloads. Review, import, inspect, preview and profile-selection controls exercise the actual launcher.
* **Native editor and companion** use `tests/e2e/feedback-publication.spec.js`. Three mocked coding setup responses generated three independent synthetic timer observations. The local assessment and one picker produced one reported v1 row at revision 0. CLI preview was refused. Explicit review produced confirmed revision 1. Cancel left zero reservations. One action sent one POST whose bytes matched the displayed JSON and CLI preview, including `Review window.clearTimeout in the publishing check`, `DANGEROUS_RUNTIME_API`, `dev-feedback` and `bug`. A concurrent IPC replay and separate CLI attempt made zero additional POSTs. The mock returned 201 with an unreadable body. Reimport, regroup and accepted review at revision 3 preserved the original pending key, revision 1 and digests.
* **Restart** opened the same profile in a fresh Electron process. Inspection made zero requests. One approved lookup GET returned an incomplete empty result. One approved issue GET matched the original payload at synthetic `https://github.com/anikitenko/fdo/issues/8123`. The original key became associated. Desktop and CLI reopened it with zero further POSTs. Across the scenario there were zero browser opens, unexpected transfers or CLI fetches. The compiled stdio MCP server validated v1, returned `APPROVAL_REQUIRED` and exposed zero unassigned reports to the configured project.

The final in-band repository run passed 135/135 across `memory-inspection-ipc`, `improvement-report`, `improvement-attribution`, `coding-memory` and `failure-groups`. During parallel build and qualification, earlier runs had 10 setup-hook timeouts in 71 tests and then one setup-hook timeout in 83 tests. The final run used the existing timeouts and assertions. The initial Playwright option assertion also reported an enabled option while its DOM had the disabled attribute. The native test now checks the DOM disabled property, concurrent execute denial and actual POST counts.

The three repository Electron tests passed on the final build, including the manual and blocked-commit cases. The original automatic fixture again went from one root to three and back to two after forgetting A. Its guided portable output passed MCP validation. Two imports into an empty profile left one reported observation, zero reviews and zero submissions.

| Preserved controls | Selected passes | SHA-256 of the original manifest |
| --- | --- | --- |
| A.3 and B | 88/88 | `6aa61d4a401680e948ab393e0c5c86215d237b64337725a5e57b96b3d33669fa` |
| B.2 | 7/7 | Repository supplemental selection, no separate external manifest available |
| K.1 | 47/47 | `f24645974b379791e39bfc39671695dde23006df5b5f5af8a2b3c09131ff2819` |
| K.2 | 9/9 | `971802f2da9cfeb2c8a7bdf46113604fddfc81480782b9cb5e15c23812531b05` |
| C | 53/53 including three native cases | `baa1aa24bf154f85998e4061579aa336522592b34010af55910be857711ce26b` |
| Discovery | 38/38 including four native cases | `9dcec43a704af44a478f99886fdbfd3b5374e51471dbf8a25eba12fe4304b542` |

All 36 external files verified before and after. Counts use the tests selected by each script. Name-filtered unrelated tests are outside these denominators. The production Webpack build succeeded with renderer asset and entrypoint size warnings. Phase 8 and #147 remain separate. No model-quality conclusion follows from these synthetic results.

### Patch E.1 · Approval retirement and complete reads

The CLI launcher buffers a possible issue preview in both output modes and checks decoded values before emitting any part of it. A sensitivity match withholds the preview and its approval. A fresh invocation can have different environment values. Before an API action, the built CLI sends the local preview back to the launcher over the private child IPC channel for the same check. Only a positive decision permits continuing. The normal digest, expiry and transaction checks still run after that boundary. The launcher's environment values stay local to the comparison.

The registered memory handler checks document, frame and inspection ownership first. It then detaches the matching offer synchronously before the worker projection. Execution owns that detached offer until completion. Errors and later restoration of the old environment cannot return the nonce. A tagged replacement can supply `replaces` to target a specific approval. An obsolete nonce cannot retire a new one. An ordinary prepare from the current selection starts a new preview. A replacement that collides with a held execution retires it before dispatch and requires a fresh prepare after the check finishes.

**Cancellation boundary.** A matching cancellation during the held check returns `cancelled: true` and fences dispatch. A stale cancellation that fails projection still consumes the matching offer. The request wrapper marks the execution dispatched immediately before calling fetch. From that point cancellation is refused, including while awaiting the response. A late refusal or an obsolete cancellation cannot release a reservation or suppress a valid receipt. Inspect the ledger for the outcome.

GitHub lookup, link and reconciliation require HTTP 200 and a complete representation. Range metadata or a multipart range invalidates even a 200. Streamed JSON is bounded, decoded strictly and compared with the declared length when the stream is unencoded. A valid search response can still describe incomplete or truncated results. Neither an inconclusive search nor a failed read settles an intent. Schema v5, the single POST writer and the established non-creation rules are unchanged.

**Offline qualification.** Publication oracle manifest `ce72d8715bf92107a508565d049079a712398ea69776a67d5279f07434058bd3` passed all four runners. The sensitive human preview went from one mismatched mocked POST to zero. Both public profiles submitted their exact preview once. Registered IPC improved from 6/10 to 10/10. Stale execute, cancellation, replacement and cancellation during a held check each left zero requests and zero reservations. Both 202 and 206 reads left their original intent pending. The two native cases each lost one mocked POST response. After restart, two reads established an association with synthetic issue 8123 without resubmission. Withdrawing a root in the other case left two roots and a pending reservation.

The focused selection passed 273/273 (260 existing and 13 new), with 242/242 earlier controls. The v1–v4 fixtures passed upgrade, rollback and downgrade checks. These results qualify local coordination and simulated transport only.

## Phase 8 · Authorized release revalidation

The first supported boundary is FDO's **host publishing feature checker**. A parenthesized feature guard in a TypeScript plugin can be misclassified as an unconditional use of `pluginDoctorReport`. Requiring the feature in the manifest clears the error but needlessly excludes hosts without it. The independent question is whether the original optional use now passes while a genuinely unguarded call still requires a declaration. The SDK remains 1.17.0. This experiment measures the host scanner only.

### Authority and trust

There is **no qualified public release pair** in this checkpoint. Normal installations show an unavailable reason. The only maintainer decision is a synthetic control compiled into `src/ipc/releaseChecks.js` with the expected repository, synthetic issue 8156, operation, review ID, original oracle and both artifact identities. Only an explicitly unpackaged host with `FDO_E2E=1`, `FDO_E2E_RELEASE_CONTROL=1` and the matching isolated `FDO_E2E_USER_DATA_DIR` can select it. The synthetic ledger must be the profile's own feedback directory. A version label, edited workspace manifest, arbitrary local build, issue closure, URL, matching marker or caller-supplied result cannot add a release to this set. Qualifying a public pair requires a separate maintainer decision with independently reproduced regression, artifact provenance and published build digests. No download, update or workspace execution path exists here.

```text
host registry failure + applied host-checked repair (preserved)
  → discovery variant + explicit local FDO attribution
  → selected desktop report → authorized evidence review → exact submitted v5 receipt
  + pinned maintainer release decision + original snapshot
  → suggestion → approve baseline → affected failure + workaround success → linked / withheld
  → select exact fixed build → eligible → separate approval → checking
    ├─ all protected controls pass on two original runs → retired for measured build
    ├─ incomplete, failed or timed out → unresolved / withheld
    └─ cancelled, stale, interrupted or storage conflict → discard, no result credit
```

* The local report must still match its protected selection receipt, original family, exact variant, attribution decision, selected root on the same baseline, and supporting success. A single-case report must select that root explicitly. Cross-version or ambiguous attribution is unsupported. The successful source must be independently eligible, checked, scoped, applied, complete v2, and resolve the one actual feature finding. The registry recomputes both baseline and candidate. Issue-linked plugin lessons and unrelated named tests have different oracles.
* The read-only feedback check requires one exact submitted receipt, current confirmed/accepted evidence at that submission revision, original report UUID, profile identity, public issue URL, reconstructed approval and payload digest. A pending, legacy, related or associated row cannot supply the proof. Later report revisions including a local status change to resolved require a newly qualified binding. The maintainer decision is separate from feedback status. Synthetic tests use the real review and submission path with mocked transport. Inspection never initializes the feedback store.
* The original review can be compared after linking by reconstructing its pre-hold assessment on an ephemeral copy. Only the release gate sees this comparison. All normal consumers see the hold. The exact link binds scope and capture, lesson UUID and revision, last protected outcome, strategy, attribution, guides, local decision and variant stamp, assistant, policy, report, publication and review digests. An edit, withdrawal, expired ancestor or missing original fails closed.
* `improvementRelease` uses the existing frame-bound memory channel. The host consumes the inspection once, reprojects it and creates a v1 ticket with a fresh host UUID. The user supplies only the selection, original snapshot, existing context, explicit approval and a cancellation correlation UUID. The permission digest also binds document inspection, action and exact installation generation. The earlier issue approval cannot start the check. Active execution expires at the earlier of the workspace evidence deadline and 15 seconds. The child has at most 3 seconds.
* The storage worker supplies the identity of the opened memory file and original encrypted envelope. The host holds short read transactions on feedback and memory across synchronous child launch. Neither stays locked while awaiting output. It checks the live bindings again, reprojects through the worker, then holds feedback read-only across the final memory transaction. The memory CAS checks the opened file identity, schema, enabled state, token, capture, expiry and exact prior ciphertext. It runs the last synchronous host gate before commit. A lock, failed callback or stale read cannot enqueue a write to finish after teardown.
* Document and scope retirement abort the active signal. Assistant assignment changes, invalidating peer events, a newer same-scope inspection, source changes, closed windows, learning or sharing withdrawal, forget and restart retire pending authority. Only the exact outstanding request can be cancelled. Cancellation before the synchronous commit prevents credit. There is no durable job or resume. A new review must issue a new request. On crash reopen memory to inspect the committed side of SQLite's transaction. No issue mutation is coupled to the memory commit.

### Independent artifact and measurement

`scripts/build-release-control.cjs` bundles the existing registry checker and TypeScript parser twice into isolated standalone artifacts. The second build unwraps parenthesized conditions in memory. The live registry policy and SDK files stay untouched. Builds with different bytes fail selection. The input vocabulary, three ordered criteria, expected diagnostics, including exact locations, and the distinct workaround control stay in the host.

| Identity | SHA-256 |
| --- | --- |
| Affected 0.0.1-synthetic | `ff9eca7e318edec76b91a953a932d9ccfbf7b5106e2ad3c7b656b1544523ca9d` |
| Fixed 0.0.2-synthetic | `8685c0d11fc54e6e91ed1480953bb2c4735e7d682164dcf371a5d66457a569c7` |
| Protected oracle fdo-feature-guard-v1 | `42ceec3e31b93c3fd77ae22c7fd1262707f0863995ccc3b78cc58d0675690d85` |
| Two-file original | `8c2ee05d559051b9077c3821c072cf0b31a8a02efb93fff5587503a961fa4b0d` |
| Two-file manifest workaround | `85c9226a4c91b956d5d0097fa14fd3a5b5ec65f6f8bba1b7f602ea685b2b41e8` |

The host checks the exact workspace revision including any additional files and reconstructs the sole allowed manifest change. The child receives only closed synthetic inputs and the already hashed bytes of the selected scanner on stdin. No project paths, project code, user-defined test, expected result or credential is passed. The installer checks a regular file under a real directory, a 4 MiB cap, inode, size and digest. The host pins directory and file change stamps across execution to catch replacement and restoration. Node runs in permission mode with native addons disabled, a 128 MiB old-space cap, bounded output (16 KiB per stream), timeout and abort. This is an allowlisted scanner, never a sandbox for arbitrary packages.

| Ordered criterion (one case each) | Affected original | Affected staged | Fixed original, twice |
| --- | --- | --- | --- |
| Parenthesized guard stays optional · boundary | Failed with MISSING_FEATURE | Passed with explicit declaration | Passed with no declaration |
| Unguarded call requires declaration · property | Passed | Passed | Passed |
| Direct guard stays optional · differential | Passed | Passed | Passed |

The second row requires the expected error. A checker that accepts everything fails this control. The runner binds the measured report to the invocation's signal and digest in a one-use, non-serializable receipt. A mutation, clone or byte-identical prior execution cannot replace that result. The host verifies the independent report schema, runner, reason, runtime environment, build, oracle revision, exact baseline and staged identities, each criterion name, kind, position, case count and both outcomes. The only permitted failing baseline is the first affected criterion. The fixed build runs the original twice without the manifest addition. The host never interprets a successful unrelated test or the fixed artifact's presence alone as retirement.

### Persistence, influence and debugging

`entry.release` is an optional v1 field inside the original encrypted memory envelope. It stores the binding, synthetic flag, target and maintainer decision, original affected measurement, status and optional latest fixed measurement or failure reason. Measurements include host request UUID, completion time, ticket digest, installation identity, artifact version and digest, and the measured independent report. Suggested, eligible, checking and discarded are transient. Linked, unresolved and retired are durable. The view determines whether an old measurement applies to this exact artifact and environment. An unknown future build cannot inherit a pass. A missing prerequisite never restores reuse.

Linking explicitly suspends influence. It does not record a fix. The common evidence graph excludes the linked source and positive dependents from retrieval, ranking, review, guidance, grants and validation credit. The write drops its grant, rotates the workspace token, invalidates both surfaces and retains unrelated cases. No extra observation, task, independent root or new repair revision is created. Existing project guidance and source are never edited. The source history, slot, capture, timestamps and expiry remain unchanged. Forgetting follows the existing retention rules and leaves the independent feedback ledger intact.

Memory stays at SQLite schema 4 and feedback at 5. Old rows have no link and receive no backfill. A pre-Phase-8 strict envelope reader can refuse an affected workspace. Back up a closed profile before upgrading. Downgrade by restoring a compatible pre-link backup, never by stripping the hold from the current record. Restoring a copied feedback database cannot transfer a review or permission.

For diagnosis compare the selected issue/review and lesson revision first, then source, manifest, SDK and installation, followed by the oracle and per-criterion outcomes. A stale command requires reload and renewed approval. A tool failure may leave only the bounded unresolved reason. The local identities are sensitive correlation data. They never enter a provider prompt or portable report. This design assumes trusted host code, OS protection and normal SQLite writers. It does not defend against an administrator replacing the host, altering trusted pins or restoring the entire machine. Rechecking a different defect class requires its own qualified boundary. In particular a host scanner cannot certify an SDK runtime fix.

### Offline evidence on the Phase 7 checkpoint

The offline implementation builds on `c71373b3b9a407a179eefb2e7cc9e8f455fd7aee` with SDK 1.17.0. The native editor and companion rehearsal ran on Electron 45.2.1 with embedded Node 24.22.1. The command-line tests used Node 24.22.3. The editor included its scaffold alongside the public fixture, so its complete original revision was `5ed87e5223ea50ba054cd143371277815a234ecb34da1545de6cce2faf786cfd` and the manifest-only candidate was `bfe0ed426faa38352ec3ae28f5434b3ed8ef97a0c50d438b809a0ea5af713fd1`. The test independently recomputed both, observed the child-process launch arguments and compared the exact retained history and issue receipt across restart.

| Check | Observed evidence |
| --- | --- |
| Native release rehearsal | One receipt-backed discovery, one separate three-revision workaround. The manual report began reported, a local CLI evidence review made it accepted, and one explicitly approved **mock** issue submission produced a synthetic submitted receipt. Setup used one mocked chat, one picker and one mocked issue POST. Linking and rechecking launched two scanner children in total, six scanner inputs each. Reopening showed retired with no new launches, provider, picker, browser, issue or unknown requests. |
| Registered IPC | A ranked registry result and reviewed strategy became withheld on link and remained unavailable after retirement. Another timer repair stayed ranked. Restart preserved the exact affected measurement and all three repair revisions. Forget removed the target and left the submitted ledger row intact. Peer changes, expiry, cancellation, withdrawal, changed artifact, substituted checks and restart discarded results or left unresolved evidence. |
| Adversarial development controls | A byte-identical result replayed by a substituted host function initially retired the case. The per-execution receipt now refuses it. An unbounded SQLite deadline was accepted in the first CAS implementation. Non-finite values now fail before opening the writer. |
| Storage | Real SQLite tests cover v3 upgrade, v4 retention and slot preservation, future-version rejection, replaced storage, denied launch, competing locks, rollback and independent scopes. There is no downgrade claim for a new encrypted envelope on a legacy binary. |
| Regression boundaries | Original A.3/B, B.2, K.1, K.2, C and Discovery controls passed 88 + 7 + 47 + 9 + 53 + 38. The Phase 7 lost-response native control retained one mocked POST and two GETs across competing CLI/MCP access and restart. The separate withdrawal kept the unresolved reservation. The original E.1 semantic replay places MockAgent upstream of the raw-byte reader. Its 16 cases and the 19 real loopback E.3 checks passed. No original probe or manifest changed. |

**Qualification scope.** The combined run passed 567/567 tests in 26 suites with no skips. It included 28 release control tests, 31 real storage tests, 12 registered IPC and activation tests, 53 UI tests in the two changed component suites and 443 additional memory, gateway, independent verification and renderer tests. The native release case in `tests/e2e/feedback-publication.spec.js` passed separately. The production main, preload and renderer built successfully with two bundle-size warnings. Rebuilding main after the missing-host guard produced SHA-256 `c454121e831b1b9925072d3d854aca28b0825b939f00fafbfd21373678519732`.

The prior controls are separate selections with overlap. All 52 files in seven original manifests and the three supplemental B.2 source pins verified. Phase 7 feedback and transport passed 63 + 19 tests. Original publication IPC passed 10/10, E.1 CLI 6/6 and IPC 5/5. The E.1 adapter replay preserved 13 pending and three associated outcomes. The CLI and ledger scripts passed, including rollback and downgrade. The separate historical publication dependency list `reviewed-files.sha256` snapshots pre-E.1 code above `22dcdc2`. Nine of its 19 source/build pins still match, including all three B.2 files. Seven tracked paths already differed at `c71373b3`, the two CLI artifacts already differed on entry, and this phase extended the repository native spec. The independent scripts and manifests stayed intact. The original non-native oracle runs preceded the final fail-closed check for an unavailable Electron app object. The 567-test selection, all nine earlier native cases and the release rehearsal used the final guard. No live issue, live inference or released SDK remediation was exercised in this phase.

## Phase 9 · One workspace, two surfaces

The [operator guide](AI_CODING_AGENT.md#read-memory--knowledge) and [native qualification record](MEMORY_KNOWLEDGE_QUALIFICATION.md) accompany the accepted Phase 8 base `965a56ac`. This is a renderer change. Host IPC, the protected runner, feedback v1, SDK 1.17.0 and the storage formats are unchanged.

```text
active editor document ─────────────── companion portal
         │                                    │
         └───────────── CodingMemory ─────────┘
                   read → token + retained revisions
                               │
           host memoryEvolution (one inspection at a time)
                 ┌─────────────┼─────────────────────┐
             Overview     Memory evidence      Improvement opportunities
             local counts   why + checks         family → local assessment
                             source → review      ↓ explicit selection
                                or forget        v1 draft → local save → reported
                                                 ↓ independent evidence review
                                           precise preview → action → v5 receipt
                                                 │
                               separate host release decision + local consent
                                    affected check → hold → fixed check
```

**Hierarchy and denominators.** The old entry screen started on a single source map. The new overview leads to memory management, inspection and family review. A draft or explicit deep link keeps its destination. The map, inbox, learning analytics, history, strategies, failures and retention remain available. Off and unavailable states lead to workspace controls, without enabling anything. Retained entries count the local records returned by `read`. Occupied slots use the host count and capacity. Repair counts use only latest revisions with an outcome. A matching historical observation can be a rejection. Needs review includes required, contradicted, unresolved or unavailable cases and offered release actions. These categories can overlap. Active families exclude dismissed and snoozed candidates. The numerator uses host `included`, which counts eligible roots at the workspace threshold. Task occurrences, distinct validations, recoveries, contrary successes and unresolved observations remain separate. A manual selection contributes no extra discovery.

**One projection.** Switching inspection pages obtains a fresh host snapshot. Filtering and disclosing its details do no work outside React. The renderer correlates the read token, case ID and exact latest revision. Missing or unrecognized assessments stay unavailable. `confirmed` means an independent receipt in the current projection, never confirmation of a product defect. A historical registry check has no such claim. The timeline shows recorded checks, update dates, dependency completeness, source and candidate identities, policy and skill revisions. It cannot invent a verification timestamp from an edit. Long digests and JSON remain local, selectable and keyboard accessible.

**Retirement.** A durable release record pauses reuse even if an older map or strategy entry suggests otherwise. Only a matching live `releaseChecks` item in phase `retired` displays the current measured verdict. The inspector retains the previous build, date and outcome if the current installation is unsupported. The original criterion names, affected, workaround and replacement measurements and exact host identities appear under **Check details**. Review of the affected build and execution on a fixed build use separate dialogs. Only the host supplies `action`. The synthetic rehearsal is the sole supported checker. No new public enrollment or background execution is introduced.

**Lifetimes and debugging.** A portal can remain mounted across a source change without rendering. Peer IPC previously retired the host command while the owner could keep an enabled reconciliation preview. Both surfaces now subscribe to the same local VirtualFS, snapshot and policy notifications as the existing lesson invalidation. The original IPC remains the authority and sends its original peer notifications. The active inspection also listens for issue/evidence and peer invalidation, compares local inputs at command and reply, and stays retired across a return to identical input. A reload drops the old inspection before awaiting a read. The inbox separately retains its selected ID, so a missing proposal cannot silently redirect approval. A changed assistant, policy or workspace hides earlier results. Existing retention timers, host expiry checks and document generations remain in force. There is no polling. A silent external change to a store or installation requires refresh for display and must pass the host check on use.

**Privacy and consent.** A report ID is an explicit local lookup. Desktop selection still requires the original eligible evidence, profile, protected receipt and sharing decision. Import alone cannot create that receipt. Local assessment, report review and GitHub status have separate labels. An expiring purpose-bound preview shows the exact outgoing or comparison fields and endpoint. Replacement retires its predecessor. Changed selection, stale execution or denied access cannot leave an actionable previous success. A dispatched request can already be pending after the renderer goes away. Inspect the existing report in its original profile and reconcile by number. There is no alternate writer or automatic retry. See [Developer feedback](DEVELOPER_FEEDBACK.md#review-a-saved-report-in-memory--knowledge).

**Migration and rollback.** No new database, persistent UI preference, subscription grant or background migration is required. Returning to the accepted Phase 8 binary preserves memory v4, feedback v5, encrypted release holds and public receipts. Restart ends transient approvals. The earlier pre-Phase-8 downgrade restriction still applies. Use a closed backup for incompatible readers. Do not delete an unresolved reservation or remove a hold to restore access.

## Patch C · Durable eligibility and cross-window invalidation

### #3 · Reviewed strategy grants

```text
applied revision + reviewed strategy + complete independent lineage
  → current applied-workspace check → preview → explicit approval
  → protected contribution on the original row
subscribed destination + eligible request
  → catalog → host reopens exact source → reconstruct grant
  → explicit excerpt consent → reread both sides → prepare
  → each physical attempt rereads both sides → synchronous verification → one send
```

`engineeringLibrary.js#strategyGrant` constructs the same record for publication and consumption. Publication also requires `strategyProblem` on the actual applied candidate, including its SDK inventory, skills and registry check. A recipient has a different workspace. It must match the operation and compatibility stamp and cannot vouch for the original applied snapshot.

* The protected v1 timer/pagination and v2 read grants retain their existing shapes. The `conditions` digest is now SHA-256 over the JSON tuple `['strategy-grant/v1', stamp, fields, revision, entry.strategy]`. The fields include the grant contract version and read stamp where applicable, source scope and ID, case and strategy revisions, strategy ID, origin, technique, audience, detail choice, template digest and exact expiry. The decoded latest revision includes the applied outcome, dependency envelope and lineage. Schema decoding fixes field order. This digest binds existing OS-protected records. It does not authenticate an untrusted database on its own.
* A positive requires complete v2 dependencies, targets, supported technique, passed checks, curated independent evidence, exact reviewed case and strategy, contract restriction, current policy and no live supersession, inherited repair or conflicting local evidence. The existing evidence graph checks deadlines and ancestry. An included parent makes the case dependent even if the parent is available. An absent parent cannot make it independent. Destination skill revisions and exact SDK requirements are checked against the current inventory. A bound source assignment is resolved by its stored assistant digest.
* The worker returns published rows from enabled foreign scopes with the source token. Only the host can reopen a source for support checks. It compares the token and exact protected contribution bytes and derives the live graph from the bounded source workspace. This adds a source read for each candidate checked, after consent and before transport. No source scope, case, identifier, code or private history is returned to the receiving renderer. Domain matches take precedence over global matches. Only one excerpt can win.
* Source and destination write epochs change before enqueue and after completion. Explicit source invalidation retires pending permissions. At each asynchronous boundary the host checks the current subscription, memory state, source support and authority. The existing final synchronous gate checks the captured epochs, review, deadline, skills, SDK, current editor, destination, local-only rules and actual budget before provider dispatch. A consumed permission cannot be replayed on a routing retry. A new preparation needs a new decision. A denied or omitted excerpt may leave an ordinary request eligible.
* Learning controls future capture. Toggling it retires pending authority. Withdrawal, disabling workspace memory, status/review changes, deletion and expiry retain their existing durable semantics. The v3 verified-issue path still requires live host watches, capture and current independent evidence. Reading a strategy grant cannot replace those checks.

**Migration.** SQLite remains at version 4. No grant is rewritten, backfilled, renewed or given another slot. Unbound pre-C conditions cannot prove which exact source was approved. They remain visible as outgoing history to the owner and can be withdrawn. A new preview and explicit approval of an eligible current source are required to replace them. Outgoing history alone does not indicate current eligibility. The recipient subscription remains independent.

### #9 · Main-process inspection lifetime

```text
bound frame + storage session → reserve invocation order if draft key is pending
  → resolve exact workspace key → reject intervening retirement
  → join active scope generation → snapshot SDK and assignments
  → queued worker read → worker token/capture comparison
  → bind deadline → derive projection from current issues and evidence
  → compare environment, frame, owner and generation → return or discard
  → release reader
```

Patch C.1 orders inspections at IPC invocation. While a draft key is pending, the request records distinct scope keys invalidated during the wait. A newer `memoryEvolution` also retires earlier pending evolution requests for its exact key, even if it finishes before their draft replies arrive. Only a matching key discards the result. Peer display notifications wait for the same identity check. Reservations end on resolution, unbind or storage shutdown. No event history is persisted.

The generation is an ephemeral identity in the existing per-scope inspection map. It exists only while readers are active. A write or invalidation detaches the generation immediately. Completion of an older reader cannot detach a newer one. The newest `memoryEvolution` inspection wins within the scope. Concurrent `issueLearning` and `regressionHints` reads use that same scope lifetime without competing for the latest evolution slot. An ordinary read does not cancel them. A discarded issue projection cannot register a live source watch.

| Authoritative event | Protection |
| --- | --- |
| Bound editor reports `sourceChanged` or `lessonSourceChanged` | Retire the whole scope's outstanding inspections and library permissions. Keep per-window source counters and the existing distinction between editor and lesson invalidation. |
| Issue or evidence store commits | The bound store's existing notification path retires inspections through a main-process window event. The renderer cannot choose the scope. |
| Memory write, capture change, permission or retention | Cancel at enqueue. For enabled captured reads the worker compares the actual token and capture, including pruning. At delivery reject at or beyond the earliest retained deadline. |
| SDK or assignment change | Compare installed root and artifact byte identity and relevant assigned skill revisions across the read. Include linked issue assistants. The classifier still applies the actual SDK and dependency checks. |
| Detach, redock, close, rebind or storage shutdown | Detach the affected generation. A companion portal uses the editor's binding. It receives no additional permission. Old handlers and replaced owners cannot serve fresh work. |
| Unrelated workspace | Keep its generation, permissions and pending results. A common display name does not establish scope identity. |

Bound peers receive an inspection-only invalidation on the existing memory notification channel for source changes and closed bindings. The preload separates this signal from storage writes. Issue-learning displays and regression hints clear their local result and reject delayed responses. This signal carries no evidence and performs no automatic refresh. Existing issue, evidence and memory notifications still support fresh reads.

**Limits and debugging.** This is a point-in-time contract in one desktop host. There is no filesystem watcher, polling service, multi-process writer protocol or durable authority lease. Supported mutations use the host queue. Out-of-band replacement after the last worker comparison is outside that guarantee. A worker operation may perform its existing due-expiry pruning. Inspect the operation, scope equality, owner lifetime, token comparison, deadline and stage of cancellation using synthetic data. Count consent prompts, physical POSTs and complete protected excerpts separately. Never log private source bytes or raw scope identifiers.

### Patch C qualification

**#3, retained support.** On the accepted K.2 tree the SQLite restart matrix failed 6 of 7 selected cases (32 out of scope). A previously approved pagination excerpt survived in the destination prompt after the source dependencies were restored to v1, even though the source refused a new preview. The unchanged control passed. After the correction all seven passed, including missing parent, changed origin, superseded case, changed strategy revision and changed dependency digest. A separate test opens an unbound pre-C contribution, checks preservation of the review and expiry, then obtains a fresh explicit approval. The library suite passed 40/40.

**#3, transport.** `library-grant-ipc.test.js` uses registered memory, coding and answer handlers, the real storage worker, synthetic protection and mocked Electron windows. It counts the complete reviewed template in actual OpenRouter chat request bodies. A simulated routing rejection triggers the normal retry path. On the original ten cases the baseline failed five, with 8 protected sends in 18 POSTs. On those same 14 logical requests Patch C made 21 POSTs, three protected. The increase in ordinary POSTs comes from requests that can now retry without a lesson.

| Change | Baseline total / protected POSTs per request | Patch C total / protected |
| --- | --- | --- |
| Restart with legacy dependencies, missing ancestor or superseded review | 1 / 1 each | 2 / 0 each, zero consent previews |
| Restore incompatible source while consent is open | 1 / 1 | 2 / 0 |
| Restore incompatible source after inclusion | 1 / 1 | 0 / 0 |
| Valid unchanged approval, or withdrawal after first POST | 1 / 1 each | 1 / 1 each, zero replays |
| Refusal or unrelated request | 2 / 0 each | 2 / 0 each |

The expanded suite passed 15/15 with 21 logical requests, 13 consent previews and 29 physical chat POSTs. Only three carried the excerpt, each with its own approval. No private source marker or case ID appeared. Changing source skills after inclusion or reaching exact expiry stopped before the first POST. Removing destination membership without rotating its token allowed only ordinary traffic during consent and stopped all traffic after inclusion. A fresh approval still allowed one new protected send. Reopening disabled source memory preserved history without reviving publication.

**#9, inspection.** The registered-handler baseline passed the requester and unrelated controls and failed the peer edit (2/3). The expanded worker suite passed 22/22, including overlapping reads, a late token reply, close, rebind, detach, redock, storage restart, real issue and evidence commits, capture and permission changes, expiry, assistant isolation and SDK root replacement. The renderer regression checks clearing a displayed result and rejecting a delayed reply.

The Electron baseline returned stale `included:true` on all three peer events (source, lesson source and close). The production-build rerun used two editors sharing a draft and a third, fresh same-name draft. After one mocked setup chat receipt, each race held delivery of the real worker reply, awaited the window event, released the reply and inspected the result. In order, the unrelated edit kept the historical positive, requester edit and peer edit were discarded, peer lesson edit was discarded, peer edit during final `captureState` delivery was discarded and peer close was discarded. That is 0 stale positives in 5 invalidated reads. Four peer notifications arrived and the fresh control succeeded. Inspection used eight reads and seven token checks. The retained state was identical, with no mutation operation, provider request, renderer HTTP request, browser handoff or feedback store creation.

**Compatibility.** The supported v1 and v3 SQLite upgrade fixtures, rollback and unsupported future-schema checks passed. Six isolated reader/writer runs also used actual SQLite copies, synthetic protection and the relevant source modules loaded from the saved K.2 checkpoint, Patch C or `b451b01d`. Patch C read the K.2 source and subscription but withheld its unbound contribution. On downgrade K.2 read the new history and subscription but withheld the new contribution. The older main reader could read the subscription but reported the v2 source unavailable. Patch C reopened its own copy and still matched the current grant. Read checks left the database bytes unchanged. These are module-level compatibility checks. They do not qualify a packaged application downgrade.

**Integration.** Focused offline Jest passed 1,304/1,304 across 60 suites with no skips. Separate runs passed 88/88 A.3/B, 47/47 K.1 and 9/9 K.2 with all 17 manifest entries verified before and after. The seven repository B.2 cases passed separately and overlap the focused selection. There is no separate signed B.2 manifest. Native Electron passed the inspection case and 16/16 related memory, repair, resume, gateway and SDK cases. The production build passed with two renderer size warnings. Both installed and staged SDK trees matched the qualified 1.17.0 package. All providers were mocked. These checks measure eligibility, transport and snapshot lifetime only.

## Patch A · Evidence eligibility and counting

```text
retained observations ── identity keys ── connected components for deduplication
         │                                    │
         └── live revision + required parents ─┼── matching cases and vetoes
                   │                          │
                   └── independent proofs ────┼── support, test hints, ranking
                       complete traced roots ─┴── candidate threshold
```

Each operation builds a bounded local graph. Counting has no effect on the permission, budget, dispatch or verification policy. Never use a component identifier to authorize retrieval or substitute for a referenced revision.

| Question | Evidence contract and counterexample |
| --- | --- |
| Can the result describe its own check? | `available` checks retained status, exact positive revisions, expiry, supersession, feedback, contradictions and actual included edges. An applied host-checked 5→0 result on the same task can describe the five-finding baseline even after superseding 17→5. The same result with an explicit included edge to the superseded revision fails. Losing a receipt cannot erase known included evidence. |
| Can a negative result veto structural advice? | `availableCounterexample` allows the terminal rejected, reversed or stale result to count against a matching strategy. It still requires intact ancestry. `matchesLegacyVeto` preserves complete v1 evidence under the matching pattern contract, environment, SDK fingerprint, host, policy, other sources, tests, scoped guidance and assignments. Exact v2 bindings remain necessary for positive reuse. The broader reviewed read, pagination and contribution safeguards are unchanged. |
| Is a verified retry still supported? | `issueLearning` first computes the current evidence and review for every linked issue. Each verified replay requires a matching proof or trace identity and recursively resolves its exact pin, even without a trace. A missing grandparent, changed revision, reopen or restriction withdraws dependent engineering results and passing hints. Local issue history survives. `independent` additionally excludes assists, copies and included guidance from independent support and transfer. |
| How many votes? | `evidenceIdentity.js` joins distinct namespaces for task, trace origin and aliases, verified experiment lineage and generation dispatch. Join before filtering to avoid a restricted bridge creating a new vote. `resolve` needs a complete trace and follows retry pins even on direct passes. Every path in a diamond must resolve, even a second edge to a cached node. Missing revisions never compare equal. The graph caches successful and failed walks separately for each purpose. |
| How are measurements used? | Hints count once per component, exact test version and polarity. A failure and pass can coexist. Engineering support counts eligible components under the existing lesson key. The host keeps local joins private, deduplicates ranking rows by experiment and dispatch digest, and sends measured steps through the existing age, method, issue and family rules. Issue and occurrence counts can exceed independent support. |
| Does a failure suppress library lookup? | `failureGroups` retains historical members. `matchingFailures` rechecks each exact current case and its ancestry separately, preserving the existing diagnostic owner exception. It rebuilds case references, counts and group revision for surviving members. A v1 sibling cannot hide a matching v2 member. An orphan alone leaves the library fallback available under its own gates. The local candidate retains the exclusion reason. |

Patch A added optional `lineage.aliases` on the existing v1 trace. It holds up to 96 additional opaque origins from the journal and repeated acceptance. Overflow marks the trace incomplete. No SQL migration, retrospective reconstruction, retention refresh or new grant is involved. Missing links in historical records cannot be recovered. If all records connecting two identities are physically removed, there is no separate alias registry or tombstone. Existing exact pins still fail closed. Later patches address SDK inventory, dispatch fingerprinting, grant eligibility and peer-window invalidation separately.

### Patch A.2 · Receipt gaps and representative selection

The v1 lineage envelope accepts one additional optional literal, `edgesComplete: true`. It means that a receipt was missing and every **known** trace and edge was retained within the existing bounds. In that state `complete` stays false. The marker allows a directly checked and applied edit to describe its own result after all included edges resolve. It supplies no independent origin, transfer eligibility or substitute for a required receipt. An older incomplete trace without the marker stays unresolved. There is no backfill or deadline change. A strict older reader may reject a newer envelope.

| Boundary | Current rule |
| --- | --- |
| Acceptance and reacceptance | Merge the existing candidate first, then the incoming trace and siblings. A missing receipt can never discard B's use of P when A is accepted again. An explicitly incomplete trace, external input or overflow cannot acquire the new marker through merging. |
| Positive and negative traversal | Require complete v2 dependencies on included repair parents for current positive evidence. A complete v1 parent can still participate in a conservative negative chain. Historical contradictions remain inspectable. Only a current exact counterexample can invalidate a linked positive, and a structural veto across cases must satisfy the negative record's own pattern and dependency checks. |
| Duplicate issue receipts | Join verified issue and attempt IDs along with existing aliases before choosing a representative. Prefer independent evidence, then apply current restrictions, review and provenance with a deterministic ID tie break. An eligible duplicate can still be restricted against its exact receipt. It has no positive review or sharing authority. |
| Seven-day scoring window | Both library lookup and the scorer join structurally valid retained measurements, select the newest representative, then apply the strict age limit. An aged bridge can demonstrate common identity while supplying zero votes. Future timestamps and invalid records are excluded. Physical deletion of the only bridge remains deferred. No tombstones or retention expansion. |

## Design for Debuggability

Start with the scope and a fresh read. Keep full identifiers local. Reproduce with a synthetic workspace and a temporary store, never a copied private database. In an authorized editor, this inspection uses the existing preload channel.

```js
const result = await window.electron.aiCodingAgent.memory({
    op: 'memoryEvolution', files, assistantId, repairPolicy, threshold: 3
});
```

Use the editor's canonical path/content snapshot and resolved policy. Omit optional fields only when inapplicable. A stale response is discarded. Do not poll or attach private results to diagnostics. No new logging or analytics are installed.

| Symptom | Local check | Safe response |
| --- | --- | --- |
| Empty list | Check editor binding, capture state, read error, pruning and limits. Look for unclassified or incomplete outcomes in evaluations. | Leave learning off if declined. Do not infer absence of defects. |
| Previously confirmed case withheld | Compare the current entry revision and reason with source, candidate, policy, SDK inventory, skill set and tests. Check developer close event, latest attempt, verification key and receipt age. | Retain history. Recheck only through existing authorized review. Never manufacture a receipt. |
| Many cases but one root | Join by exact id and revision. Inspect `retryOf`, included stages, guide digest, strategy revision, trace completeness and assists. Compare occurrences, unresolved and validations separately. | Break incorrect attribution with existing split/wrong review. A repeated retry is expected to add no credit. |
| Similar failures remain separate | Compare closed operation, ownership and variant keys locally. Look for differing tests, SDKs, assignments and incompatible success conditions. | Keep separate until explicit review. Do not patch a hash or relax the threshold to establish causality. |
| Inspection disagrees with sharing | Check stricter source, protected verification, strategy review, subscriptions, watch validity, effective permission and destination. | Preserve the stricter veto. A candidate is not authorization. |

**UX direction.** Keep one compact list in Memory & Knowledge. Show the original result, present applicability and time of last eligible verification separately. Explain each exclusion with its source revision, affected version, threshold, conflicting cases and uncertainty. Keep review, correction, dismiss, snooze, forget and manual report separate from recheck and export. Disable expensive or unavailable actions with an explanation. Use the existing design system, keyboard focus return and announced status in both editor and companion. No background provider, remote search or experiment on open.

**Cost and risks.** Bound work by existing envelope, source and edge limits. Build SDK capabilities and workspace revision once per inspection, plus a dependency index per distinct assignment. Rebuild links in quadratic time and resolve bounded graphs per group. Dense overlapping groups can multiply traversal and serialization. SDK declaration loading, file hashing and synchronous host reads can dominate. Measure cold/warm p50 and p95, retained bytes and invalidation lag at maximum occupancy before enabling automatic UI refresh. Avoid caching a positive verdict across generations. Prefer coalesced reads and discard stale work. Handle a damaged encrypted record as unavailable. Hashes can identify small projects through guessing and are never portable redaction. No claim about live model quality, native machine-wide interception or actual release remediation follows from these fixtures.

## Proposed GitHub sub-issues

These are proposals only. Dependencies refer to this foundation and the numbered rows. Keep existing protected verification, grants, retention and frozen acceptance criteria in every phase.

| Order and scope | Depends on | Acceptance and invariant | Production-path test |
| --- | --- | --- | --- |
| 1. Bind inspection to a native change generation (implemented in Patch C) | Foundation | Deliver invalidation for issue/evidence changes, source, skills, SDK, expiry and capture changes across both windows. Bind the returned snapshot to its generation. Never reuse old positives or extend retention. | Hold the worker read open, change one input in a peer or during restart, then release. Verify stale discard, unrelated target continuity and zero transport. |
| 2. Complete dependency coverage and migration | 1 | Add scoped transitive inputs, provider-specific stamps only where relevant and version labels for third-party verification tools. Make old evidence inspectable through upgrade and downgrade. Missing inventories remain unresolved. | Exercise actual installed root/UI aliases, a changed runtime file with unchanged declarations, unrelated workspace changes and archived v1 fixtures through the worker. |
| 3. Execute authorized rechecks and record decisions | 1, 2 | Bind an explicit budget, permission, expiry, cancellation and host result to each ticket. Persist only an approved bounded result with existing token compare-and-swap. Distinguish confirmed, contradicted, unresolved, superseded and refused. No automatic retries. | Pause an independent run, revoke access, expire a parent, restart and replay late completion against a newer check. Assert zero stale writes and unchanged authority. |
| 4. Review local families and cause (local slice implemented) | 1, existing measured evidence | Approve exact variant bridges with stable family anchors, split, revoke and re-review. Keep occurrence, discovery, validation, successes, cause and unknowns separate. No merge by text or external counts. | Replay A, retry, guide, B, C, unrelated operation and contrary build. Change a reviewed variant, delete A and restart. Verify graph and counterexample details. |
| 5. Present and manage opportunities (implemented) | 4 | Provide threshold preference, uncertainty, severity, available workaround, dismiss/snooze, forget and manual single-case selection. A review never changes code or permissions. | Exercise editor and companion, keyboard and announcements, learning off, stale views and no provider or feedback store writes on open. |
| 6. Build a minimized feedback v1 draft (local export implemented) | 4, 5 | Reuse v1 parsing and local review. Require editable synthetic steps, validated allowlist, redaction, private security routing, exact export consent and reported status on import. | Seed private strings and paths, round-trip through the CLI on two isolated stores and verify unchanged MCP gates. Denial and oversize input produce no external writes. |
| 7. Reconcile publication through the existing ledger (implemented, offline) | 6 | Bind exact report, revision, title, body, labels, repository and transport. Preserve one logical publication across regrouping. Track handoff, pending and confirmed separately. Never infer absence or payload equality. | Fake search truncation, offline and auth failure, concurrent clicks, body edits with copied markers and process death after POST. No duplicate creation. |
| 8. Close the release loop (qualified synthetic host boundary) | 3, 4, 7 | Link maintainer reproduction, regression and shipped build. Only a fresh passing independent control without the workaround allows reviewed retirement. Forget must not edit public history. | Use two isolated builds, same oracle, wrong baseline, revoked permission, unrelated bump and inconclusive check. Verify actual retained state and no automatic code changes. |
| 9. Qualify both windows and rollout | 5–8 | Freeze new offline fixtures independently of #147. Report grouping precision and misses, invalidation latency, privacy exposures, accessibility and retention with exact denominators. Define disable and recovery procedures. | Run real frame-bound IPC, mocked providers, upgrade fixtures and interrupted recovery across both windows. Report exclusions and failures separately. |

**Phase 10.** See the [offline qualification and operator guide](MEMORY_EVOLUTION_QUALIFICATION.md) for the fixed corpus, compatibility, latency and remaining gates. A writer receiving its own refreshed memory view needs a separate inspection notice only if the document previously received a derived view. That display flag is cleared on notification or navigation. It carries no authority. Manual assistive technology acceptance (#146), any real public release pair, and #147 live qualification remain separate.

**Maintainer choices.** Review the conservative capture-wide reset and temporary draft lifetime. Decide whether supersession warrants a deletion-surviving tombstone, when historical cross-version roots can support visibility, and how to scope provider-specific claims. Approve downgrade compatibility, recheck consent, budgets and release provenance before enabling a public release control. Approve operational token provisioning and any future transport or exceptional manual recovery procedure before deployment. The current default is no automatic action.

## Original foundation evidence ledger

All counts are separate runs with overlapping coverage. Synthetic host receipts in Jest are distinct from the native observations below. Full-suite runs occurred during implementation and have different denominators. No assertions were relaxed.

| Invariant | Reproduction and result |
| --- | --- |
| Only live ancestry gets credit | In `tests/memory/failure-groups.test.js` the first version left one discovery after disable, expiry, deletion or wrong attribution. Moving retry edges into the shared resolver closed all four restart failures. The fixture covers A, retry, copied dispatch, incomplete resume, linked guide, B and C, same diagnostic for another operation and conflicting success. Three roots become two after forgetting A. `evidence-lineage.test.js` also exercises actual context assembly, consent, guide linking, provider switch, restart, cycles and an additional distinct validation with no additional discovery. |
| Changes trigger reevaluation | `failure-groups.test.js` exercises distinct targets, unrelated file, test, guide, tsconfig, SDK, host, policy and assignment changes, old schema restart and interrupted acceptance. Missing assistant binding and missing SDK fail closed. Label capture initially lost the original version after upgrade. The build label now survives restart alongside its fingerprint. |
| No stale influence | Initial `dependencies.test.js` retrieval cases failed 4/4 and `repair-strategies.test.js` failed 3/3. A second adversarial set exposed stale review, fresh guidance from a missing parent and duplicate issue support after forgetting. All now pass. `repair-outcomes.test.js` protects a remaining historical confirmation beside a contrary link. `cli-staged-generation.test.js` protects consented cross-provider use of unbound historical evidence. |
| Exact SDK entrypoint | Initial `sdk-entrypoints.test.js` failed 11/11, including a ranked UI alias with only the root survivor. Later red controls covered stale declarations, computed access, malformed inventory and missing runtime file. All 14 now pass using both synthetic capabilities and installed SDK declarations. |
| Identity and uncertainty | Reversing the same equivalence set initially changed the family ID. Sorted anchors fix the order dependence. The test keeps old and new variants separate before explicit equivalence, rejects a missing variant and IPC-supplied reviews, retains a contrary success and counts only the applicable root. |
| Delayed work and release | Tests overlap inspection, newer inspection, source invalidation and queued learning revocation. A paused SQLite read resumes against changed issue evidence. `revalidation.test.js` simulates 12 changed ticket fields plus positive and negative release controls, including altered proof, no generation, old workaround still present and inconclusive results. This is a pure state test. |
| Native read boundary | The baseline Electron bundle rejected both new inspections. `ai-coding-memory.spec.js` uses synthetic editor snapshots with real memory IPC, checks unchanged local token, no monitored coding/test IPC, renderer HTTP, main fetch or browser handoff. `ai-gateway-recovery.spec.js` exercises a real linked normalization flow under scripted transport, one complete root and validation, then zero of each on reopening with the same local ID. |

### Reproduce offline

Use a clean disposable checkout or copy, installed dependencies, isolated profile and no provider environment. The repository's full Jest suite runs local sockets and temporary Git fixtures. Its prompt-ablation test also rewrites two generated reports, so isolate the checkout. Do not regenerate sealed evidence. Use `node scripts/run-jest.cjs` directly to avoid the npm pretest build.

```sh
node scripts/run-jest.cjs --runInBand tests/memory/ \
  tests/unit/{coding-memory,plugin-issue-learning,independent-verification,adaptive-repair,decision-memory,ai-gateway,ai-gateway-metrics,ai-gateway-tasks,installed-sdk-validation,installed-sdk-capabilities,installed-authoring-contracts,repair-ranking,cli-staged-generation,repair-outcomes,coding-evidence,coding-admission,fdo-sdk-knowledge,plugin-authoring-contract}.test.js
node --test services/feedback/feedback.test.mjs
node_modules/.bin/tsc --noEmit --skipLibCheck --types node --target esnext --module nodenext --allowImportingTsExtensions services/plugin-mcp/*.mts services/feedback/*.mts
npm run build
FDO_E2E_LIVE_AI=0 NODE_OPTIONS="--require=$PWD/tests/e2e/helpers/offlineRegistry.cjs" \
  npm run test:e2e -- tests/e2e/{ai-coding-memory,ai-memory-benchmark,ai-gateway-resume,ai-gateway-recovery,plugin-issue-repair}.spec.js \
  --grep 'ai-coding-memory.spec|ai-memory-benchmark.spec|ai-gateway-resume.spec|verified normalization|skill revision|a verified lesson follows' \
  --workers=1 --retries=0
```

| Check | Observed outcome |
| --- | --- |
| Initial sandboxed broad Jest during development | 7,927 passed, 67 failed, 13 skipped of 8,007. 636 suites passed, 18 failed, one skipped. Native sockets, process and file-watch restrictions affected this run. The two memory-related failures involved historical confirmation and CLI skill isolation. |
| Broader offline Jest with native access, isolated HOME, two workers | 8,002 passed, 3 failed, 13 skipped of 8,018. 652 suites passed, 3 failed, one skipped. Git native workspace watcher and web export exceeded five seconds. CLI staged generation exposed the unbound-skill compatibility regression. No unrelated code changes. |
| Serial rerun after correction | All 48 tests in those three suites passed with unchanged timeouts and assertions. This is a separate rerun. The complete suite was not rerun after final edits. |
| Targeted iteration | An intermediate 31-suite run had 457 passes and 20 failures in four suites after computing contradiction links inside the generic resolver. Explicitly passing derived links on raw internal reads preserved the established caller contract. The focused rerun passed 170/170, followed by 204/204 including the compatibility cases. |
| Feedback and static checks | 14/14 feedback tests passed with fake transport. The feedback and plugin MCP TypeScript check passed. The shell application is JavaScript without a root TypeScript project. Main, preload and renderer compiled with two renderer size warnings. Production main was rebuilt after later host edits. |
| Final targeted Jest | 590/590 passed in 37/37 suites, zero failures or skips. Includes all memory suites, the SDK label restart case and the gateway selection above. |
| Final real Electron IPC with scripted transport | 12/12 selected tests passed, zero failures, skips or retries across five specs. Isolated profiles and offline registry fixture. Includes the affected SDK version label, root and validation assertions. The side-effect counters cover the named boundaries only. |

The full offline test run regenerated the existing prompt-ablation report and summary. Both were restored to their pre-run contents. No changes remain under benchmarks or sealed evidence. The three broad failures and the serial rerun are deliberately reported separately.

## Patch A verification ledger

Before editing production code, the following independent selections reproduced the five reported behaviors. Counts overlap. The tests use temporary SQLite stores, synthetic checks and host receipts, and a mock OS protection codec. The graph and scoring controls also use small in-memory fixtures.

| Boundary | Observed before correction | Expected after correction |
| --- | --- | --- |
| #64 direct repair | 2 failed, 11 passed in the first repair-outcomes run. Both trace variants returned zero results against five findings after reopen. | One exact result, none for 17 findings, no additional root. Explicit included parents still block on supersession, expiry, deletion or revision drift. |
| Legacy negative evidence | 5 failed, 13 passed in strategy-review. Rejected, reversed and wrong legacy records lost vetoes. Forgetting a required parent also left a v2 veto. | Both versions require applicable evidence. Independent successes survive unrelated negatives. |
| No-trace chain and copied measurements | 7 failed, 42 passed across plugin-issue-learning and repair-ranking. After A was forgotten, C still passed through B and contributed an extra hint. One dispatch produced three roots, votes and passes. The journal lost an alias. A late join supplied three scoring votes instead of two. | Resolve all pinned links, including current issue evidence and reviews. Preserve history, keep independent controls and count connected observations once. |
| Current matching | Both selected failure-group tests failed, 17 filtered out. The orphan prevented the library lookup and a mixed group yielded zero current cases. | One permitted fallback lookup with zero dispatches, and one matching member of the mixed group. Exclusions remain visible on inspection. |
| Graph controls | 1 failed, 6 passed in evidence-lineage. The intact diamond already passed. Two absent revisions incorrectly compared equal. | Check every incoming revision. A retained diamond also exercises disable and re-enable, forget, restart and read-only inspection. |

Subsequent adversarial tests caught a stale group reference, an orphaned failed retry, a missed join in ranking, a restricted join inflating discovery, a lost receipt masking inherited evidence and a legacy chain losing its veto. The first expanded Jest run passed 882 of 883 with the ranking join still red. The extra tests exercise the shipped host functions. Rewriting an old pin or v1 payload in test SQLite simulates retained state, without describing it as a native migration.

The expanded selection adds `coding-context`, `repair-flow`, `repair-history`, `repair-observations`, `regression-context`, `protected-verification` and `plugin-issue-verification` to the unit list above. The Electron selection uses the same five specs and scripted transport as the original foundation run.

| Patch A final check | Result |
| --- | --- |
| Focused memory, gateway and production-path Jest | 886/886 passed in 44/44 suites, zero failures and skips. |
| Native Electron with isolated profile, offline registry and mocked transport | 12/12 passed, zero failures, skips or retries. Three memory, four recovery, two resume, two memory benchmark and one plugin issue repair. The inspection test observed zero monitored inference, experiment, browser, fetch and renderer network calls, with the memory token unchanged. |
| Static and build | Production main webpack build, service TypeScript check and tracked whitespace check passed. The service check covers the plugin MCP and feedback TypeScript files. The changed JavaScript host was built and exercised through Electron. |
| Scope | No whole-repository Jest rerun for Patch A. The original foundation totals above belong to an earlier tree. The native results cover the selected paths. The synthetic graph permutations were exercised in Jest. |

## Patch A.2 verification ledger

The two pre-production test selections ran 15 new cases across five suites. Ten failed and five controls passed. The name filter excluded 110 existing tests. Counts below describe these same selections.

| Counterexample | Reproduced before production edits |
| --- | --- |
| #64 receipt matrix | 1 of 4 failed. A missing receipt for 17→5 followed by a receipt for 5→0 hid the direct result. |
| A→B→A with B inheriting P | 2 of 4 failed. Without a final receipt, the successful A remained retrievable and the rejected A added a discovery and matched. Both suppressed fallback after forgetting P. |
| Same issue, attempt and dispatch under two task IDs | 2 of 2 failed. Reading the replay first dropped support, ranking and discovery to two and reduced passing hints to two on restriction. Reading the independent row first prevented restricting the duplicate. |
| Structural contradiction | 2 of 2 failed. A historical link to an orphaned v1 or v2 negative blocked independent structural advice after a restart. |
| Restored parent missing dependencies | 1 of 1 failed. Retrieval returned the dependent result while the positive control remained available. |
| Seven-day bridge | 2 of 2 failed. The scorer split one identity at the cutoff and counted three tasks instead of two. The library selected the old bridge ahead of fresh measurements and supplied one scoring task instead of two. |

A subsequent duplicate-acceptance regression first observed a spurious revision increment after a receipt gap. The final merge preserves the marker and the original revision. The first graph rerun passed 159/160. Its prior synthetic diamond had no dependencies at all. The positive fixture now uses captured dependencies with the original assertions unchanged. The restored-envelope test separately covers the missing-data case.

The SQLite tests use synthetic local receipts and mock OS protection. They reopen the actual database, including simulated legacy payloads and measurement ages. The direct age-boundary test uses the deterministic scorer fixture. Native IPC is verified separately through the existing isolated five-spec selection.

| Patch A.2 check | Result |
| --- | --- |
| New counterexamples | 16/16 selected passed, including duplicate acceptance. The name filter excluded 110 tests. Without the filter all 126/126 in these five suites passed. |
| Expanded Patch A selection | 902/902 passed in 44/44 suites, zero failures and skips. This includes the 886 original cases and the 16 new cases. No whole-repository Jest run for A.2. |
| Build and checks | Production main webpack build, service TypeScript check, ten host JavaScript syntax checks and whitespace check passed. |
| Initial Electron run alongside Jest | 11/12 passed, one failed, zero skipped or retried. The decision-resume case reported an interrupted system read (`EINTR`) during Apply at `ai-gateway-resume.spec.js:94`. The cause was not established. |
| Electron rerun after Jest | 12/12 passed in a fresh isolated profile, zero failures, skips or retries. Same production main bundle, specs, assertions and timeouts. Both runs passed the inspection test with zero observed calls to the monitored provider, experiment, network and handoff boundaries. |

### Patch B verification

The initial name-filtered run had 27 failures, four passes and 170 filtered cases in four suites. The additional knowledge-cache and structural manifest probes failed 3/3 before their fixes. Two more controls reproduced type-only wildcard erasure and misuse of serialized capabilities. These development runs overlap. The source-generation control was added after the same-editor guard was implemented.

| Observation | Before correction | Final evidence |
| --- | --- | --- |
| Installed SDK | Runtime and authoring artifact changes could leave the digest unchanged. Missing UI files could remove the entrypoint while a prepared digest still matched. | Disposable copies of the installed 1.16.1 package exercise ESM, CommonJS, declaration aliases, type-only exports, authoring data and schema. Retained SQLite cases exercise the registry through the root entry and issue learning through UI. The registry scanner's existing UI import restriction stays in place. |
| Applied guide | The SDK change alone and guide change alone passed developer verification. Combined, the same edits lost credit. | The combined case survives restart. Missing developer verification, a different guide, an extra guide or changed runtime withholds credit. |
| Transport | Removal, byte drift and ancestor expiry each allowed two protected POSTs. Changing the runtime during a rejected first POST allowed another POST. | The production Smart Mode handler, context, authorization and provider adapter use synthetic editor receipts and a mocked HTTP endpoint. Removal, byte drift, deadline and same-editor source change each yield zero POSTs. Retry drift yields one before the change and zero afterward. The valid rejection-and-retry control yields two. Every captured protected body contains the bounded 17-to-zero registry summary. No serialized entrypoint inventory appears. |
| Retention | A prepared child was still sendable at its grandparent's expiry. | A reopened SQLite chain remains usable one millisecond before that deadline even with an earlier unrelated expiry. Equality blocks. A changed ancestor revision or changed source also blocks. SQLite tests use synthetic receipts and a local test codec. |

The SDK admission harness makes its existing host module-directory mock selectable for the copied package and restores the default after each test. No change to transport, 32k limits, evidence selection, benchmark scoring or frozen fixtures is required. The first intermediate focused run passed 935/941 while fixes were in progress. Two library error-message assertions, one unbound CLI skill control, two knowledge-cache assertions and one structural dependency assertion failed. The final focused run passed 944/944 across 44 suites, including every test name from the 912-case A.3 baseline and 26/26 in the offline memory benchmark suite. SDK admission passed 98/98 separately. No Jest skips or retries were needed for those final results. The full production build passed with renderer asset and entrypoint size warnings.

The rebuilt Electron app passed 15/15 selected tests in six specs, one worker, no retries or skips, using an isolated profile, offline registry and scripted providers. The original 12-case selection was extended with the three cases in `ai-publishing-gateway.spec.js`. Its positive control observed three requests before consent and the approved 18-to-zero excerpt in request four, excluding the previous private answer. The runtime-swap and injected-deadline POST counts above come from the Jest handler harness. The native run did not modify the installed package.
