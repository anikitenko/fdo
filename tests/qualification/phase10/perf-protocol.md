# Memory performance protocol v1

Source f2e6a9399593b974118ac5c2bdbfa75bdb76681d. Run from the repository root using Node 24, installed SDK 1.17.0 and `node tests/qualification/phase10/perf.cjs`. The driver seeds two temporary profiles once, then launches serial, fresh Jest processes with one profile per process. Record OS, architecture, CPU, memory, Node and SDK. No wall-clock acceptance threshold. Report untouched samples in ms and nearest-rank p50, p95 and max. No outlier removal, warmup exclusions or pooling across sizes. Fixture seeding and cleanup are outside operation timing.

## Synthetic input and fixed expectations

Use the release fixture's manifest and one /index.ts function calling window.clearTimeout(1). A passing change removes the window qualifier. A rejected change only changes the argument and leaves a real publishing finding. Each captured task uses an independent complete synthetic dispatch trace and the host's acceptance, checked and (only for passing repairs) applied transitions. Use an installed SDK, empty skills and no issue receipts. Real memory worker and SQLite, mocked Electron window/IPC shell and JSON OS-protection adapter. Random internal identifiers are immaterial.

| Size | Applied | Rejected | Authored facts | Retained sources | Slots | Expected matching historical evaluations | Expected independent discovery roots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Representative | 3 | 3 | 2 | 8 | 8 | 6 | 3 |
| Configured capacity | 50 | 12 | 2 | 64 | 32 | 62 | 12 |

Combine 18 then 16 passing entries in the larger fixture using ordinary confirmed offers before adding the rest. Check the two developer-reserved sources, 12-attempt limit and refusal of further creation at full capacity. Both projections must give one window.clearTimeout family above the default threshold (3 or more), with all applied observations separately visible as contrary cases. Retrieval must return one applied repair from this exact scope. A relevant edit must classify every repair as requiring revalidation. No workspace token change during reads and zero fetch calls. No claim of maximum payload bytes, file count, graph complexity or history depth.

## Timing boundaries

Five rounds in representative then capacity order. Each child measures its first iteration separately (cold process, n=5 per size), then four repeats (warm, n=20 per size). Caches and JIT state can carry across operations within a process. Cold does not flush OS disk caches. Record parent launch to child test readiness separately from host registration through first read, which includes worker and database startup. Warm reads use the existing worker. Capture protected adapter payload bytes from the host capacity view.

Run these operations in order on each iteration, timing each with a monotonic clock and validating outside timing.

1. Registered read, including host registration on the first iteration.
2. Full registered memoryEvolution inspection, including storage, environment guards, installed SDK, projection and inspection offer.
3. Standalone memoryEvolution on loaded state, including installed SDK validation and grouping.
4. retrieveRepairs on loaded state with the current SDK fingerprint, publishing intent, actual publishing check and /index.ts target.
5. Relevant source change classification over every retained outcome via classifyDependencyChange, including creation of the shared source index and environment digests. This is an applicability batch, not the separately authorized release scanner.

The operations overlap conceptually and are not additive. Assertions are functional checks, not further independent cases in suite totals. If a harness prerequisite fails, report it and preserve the expectations. Native UI response and protected child execution are qualified separately.
