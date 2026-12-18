# When FDO can reuse coding memory

[Phase 14](https://github.com/anikitenko/fdo/issues/89) covers local registry source repairs and reviewed workspace choices. The host makes the decision before sending a prompt. Switching models does not transfer consent.

## Example from the ZIP export repair

A previous repair cleared 17 registry findings about browser globals. A new request targets the same failing file. FDO first checks that the earlier repair was actually checked, applied and still enabled. It compares the current failure with the saved baseline and checks the named SDK imports used by the successful change. It then runs the local registry checker against the workspace being sent.

| Evidence today | Local result | Effect |
| --- | --- | --- |
| Matching source, dependencies, policy and in-scope registry findings | Confirmed | A short historical result can be previewed for this assistant |
| An SDK binding required by the repair has disappeared | Disproved | Withhold the reference |
| A symbol changed, a test changed, a skill was revoked, the SDK or policy changed, or a check is unavailable | Unresolved | Withhold until independently verified |
| Another directory's guidance changed and the scoped evidence still matches | Unaffected | Continue normal checks |
| A reviewed shortcut conflicts with applicable instructions or the request | Developer review | Show the conflict locally and omit the prior choice |

**Confirmed** describes the applicability of a historical local source result. It gives no assurance about a new patch, deployment, signing or runtime behavior. A change in a hash alone cannot establish correctness. The gateway keeps the phase 12 requirement for the entire non-Markdown source baseline to match. A moved or rewritten failure needs additional evidence under [phase 16](ai-memory-evaluation.md).

## Evidence and revisions

- Schema 2 stores dependency references inside the same OS-protected, workspace-bound record as the lesson. The references use SHA-256 digests of touched paths, source contents, top-level JavaScript or TypeScript declarations, named SDK value and type imports, test files, guidance and assigned Codex skill names and contents. The SDK fingerprint also covers declarations, runtime, manifest and host contract. Check outcomes, FDO version and registry policy accompany the repair.
- FDO checks root and ancestor `AGENTS.md` files and the plugin's root `/SKILL.md`. A new or deleted applicable guide also counts as a change. A plain starter guide stays local. Missing or invalid evidence for a stamped guide prevents reuse. Reviewed workspace choices use project guidance and host constraints. Automatic captures conservatively include the assigned skill set available at acceptance. This can withhold a repair after an unused assignment changes. FDO never restores a revoked assignment.
- The host derives support, contradiction and supersession links from current enabled revisions in this workspace. It builds a temporary lookup index for each request from protected records. No independent database, stored excerpt cache or persistent vector index needs repair. A failed decryption blocks reuse. Reopening rebuilds relationships from surviving records. Old records remain readable and upgrade on the next write. Unknown dependencies remain unverified after a vote or format upgrade.
- The **Coding context** report shows the revision, local assessment and reason for the current lookup. Reading a lesson does not extend its retention or append a revision. Applied checks, reversals, feedback and corrections are durable revision evidence. Use **Mark wrong** or **Mark obsolete** with a correction, review a changed choice, or repeat a repair through normal validation. These actions cannot rewrite approved guides or grant permissions.

## Dispatch and deletion

After a preview, FDO rereads the active revision and checks access and the workspace token. Before transport it checks expiry, editor validity, SDK fingerprint, destination and assigned skills. A snapshot switch or an edit during the request invalidates prepared context. A new request or resume assembles evidence again. Routed drafts withhold references. Late validation cannot restore a forgotten entry or replace a newer revision.

Run `npm run test:memory-benchmark -- --silent` for scripted comparisons and consent checks. Run `node scripts/run-jest.cjs --runInBand tests/unit/repair-outcomes.test.js` for protected history, restart, migration and late-result cases. These checks use fixtures and do not measure live-model accuracy.
