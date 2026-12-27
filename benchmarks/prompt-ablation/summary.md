# Offline Prompt Ablation Evaluation

- Overall classification: **inconclusive**
- Baseline SHA-256: `2435e1b83401c720d1ccb33c25b3267e0d3022580e085475faad25591458bc0e`
- SDK: `1.16.1`
- Fixture IDs: `focused-named-export-repair-v1`
- Baseline outbound prompt: 10292 Unicode code points (10293 UTF-8 bytes)
- Discovered blocks: 16; protected: 16; candidates: 0; variants run: 0
- Reviewed factual mappings: 1; blocked/inconclusive mappings: 1
- Synthetic control: 2 exact mapped spans discovered; 2 offline variants passed; real FDO candidate count: 0
- Mock provider dispatches: 1; live model requests: 0; paid services: 0
- Combined-candidate test: untested

- Gateway predicate audit: `validateGeneratedPluginFiles` **verified** on independent valid/invalid fixtures; candidate replacement coverage: **not-established**. Focused replay validator callbacks are injected harness mocks returning empty errors; they are not production predicate evidence.
The offline fixed response checks prompt delivery, structured response shape and approved file/request scope. An `offline-candidate` requires a later fixed-model live evaluation; this report does not establish model behavior or quality equivalence.

## Variants
- No real FDO candidate passed exact replacement and coverage checks; no production prompt block was omitted.

## Synthetic positive control
- **offline-candidate**; source: `The installed SDK identifies QuickActionMixin as a runtime export from @anikitenko/fdo-sdk.`; replacement: `sym:.:QuickActionMixin`; 10564 → 10473 Unicode code points (-91); exact non-candidate prompt text and focused-repair invariants passed.
- **offline-candidate**; source: `The installed SDK identifies QuickActionMixin as a runtime export from @anikitenko/fdo-sdk.`; replacement: `sym:.:QuickActionMixin`; 10564 → 10473 Unicode code points (-91); exact non-candidate prompt text and focused-repair invariants passed.

## Negative controls
- `required-sdk-contract-removal`: **regression**; Removing the complete SDK evidence made the required-contract invariant fail before mock dispatch.
- `protected-block-removal`: **protected**; Only a discovered duplicated-guidance candidate may be omitted.
- `missing-replacement-contract`: **inconclusive**; The mapped SDK replacement contract is absent or invalid.
- `invalid-replacement-metadata`: **inconclusive**; The replacement metadata does not exactly match the reviewed SDK contract location and facts.
- `similar-but-different-clause`: **protected**; No exact source-anchored candidate clause occurs in the assembled prompt.
- `mixed-security-permission-clause`: **protected**; The mapped span contains security, permission, scope, or imperative instructions.
- `unproven-production-predicate`: **inconclusive**; The claimed production predicate lacks a matching verified valid/invalid control and mapping-specific coverage.
