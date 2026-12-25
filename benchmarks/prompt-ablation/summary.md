# Offline Prompt Ablation Evaluation

- Overall classification: **inconclusive**
- Baseline SHA-256: `2435e1b83401c720d1ccb33c25b3267e0d3022580e085475faad25591458bc0e`
- SDK: `1.16.1`
- Fixture IDs: `focused-named-export-repair-v1`
- Baseline outbound prompt: 10292 Unicode code points (10293 UTF-8 bytes)
- Discovered blocks: 16; protected: 16; candidates: 0; variants run: 0
- Mock provider dispatches: 1; live model requests: 0; paid services: 0
- Combined-candidate test: untested

The offline fixed response checks prompt delivery, structured response shape, approved file/request scope, and deterministic local validation only. An `offline-candidate` requires a later fixed-model live evaluation; this report does not establish model behavior or quality equivalence.

## Variants
- No eligible duplicated-guidance candidate was observed; no production prompt block was omitted.

## Negative controls
- `required-sdk-contract-removal`: **regression**; Removing the complete SDK evidence made the required-contract invariant fail before mock dispatch.
- `protected-block-removal`: **protected**; Only a discovered duplicated-guidance candidate may be omitted.
