# Registered memory performance · Phase 10

[Protocol and fixed expected counts](../../tests/qualification/phase10/perf-protocol.md) · [Raw observations](../../tests/qualification/phase10/perf-actual.json)

The run used the Phase 9 checkpoint f2e6a9399593b974118ac5c2bdbfa75bdb76681d with the local Phase 10 notification correction in `src/ipc/codingMemory.js` (SHA-256 `0245d47d940928cff6903056d20be505f7c30eb187940add1da297e98f922ee7`). Both sizes passed the preliminary seed checks before that correction. Those profiles were discarded before measurement. The final run created new databases with the same inputs and expectations.

Run `node tests/qualification/phase10/perf.cjs > /tmp/measurements.json` from the checkout root after building. The recorded run included `--pause` to let other jobs finish between setup and the first timed child. The driver uses a disposable home, no provider or publication services, the staged SDK 1.17.0, and the production memory modules loaded from source by Jest. The registered main-process handler, storage worker, SQLite, publishing validator, evidence classification, ranking and projections are real. The window and IPC shell are mocks. JSON serialization stands in for OS protection. These timings exclude Electron IPC transport, rendering, OS encryption and the separately authorized release scanner.

## Results

The qualification ran on macOS 27.3 (26C62), Apple M1 Pro arm64, 10 logical processors and 16 GiB RAM. Node was 24.22.3. The driver exited 0. Two seed runs and ten fresh measurement processes passed with no skips, for 50 iterations. These are repetitions of the same functional checks and are excluded from suite totals.

Both profiles held one operation family and two authored facts. The registered handler and standalone projection each returned the expected matching historical evaluations, independent roots and contrary observations. Retrieval returned one eligible applied repair each time. Changing the target argument required revalidation of every outcome. All measured reads retained the token and byte counts. No fetch calls occurred.

| Sources | Occupied slots | Evaluated outcomes | Independent roots | Contrary observations | Serialized payload bytes |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 8 | 6 | 3 | 3 | 44620 |
| 64 | 32 | 62 | 12 | 50 | 527940 |

At capacity, confirmed combinations of 18 and 16 equivalent passing repairs left their sources individually inspectable. The automatic capture after source 62 hit the developer reserve. Two explicit notes filled the remaining slots. A further note was refused. The 12-attempt cap is also tested separately in `tests/memory/memory-capacity.test.js`, where slots remain available.

## Elapsed milliseconds

Each cell is p50 / p95 / maximum, nearest rank. Five cold observations per size make p95 the maximum. Twenty warm observations per size make p95 the nineteenth value. Each fresh Node process used a single worker and performed four additional iterations. Within that process the operations ran in table order, so the standalone discovery call follows the full inspection and can reuse installed SDK caches. The OS file cache was not flushed.

| Sources | Operation | Cold | Warm |
| ---: | --- | ---: | ---: |
| 8 | Launch to test readiness | 1230.850 / 1894.413 / 1894.413 | — |
| 8 | Read¹ | 43.143 / 54.474 / 54.474 | 2.542 / 7.417 / 7.690 |
| 8 | Registered inspection | 480.130 / 546.450 / 546.450 | 148.759 / 206.732 / 237.894 |
| 8 | Discovery on loaded state | 97.718 / 126.020 / 126.020 | 85.413 / 95.404 / 143.740 |
| 8 | Retrieve one repair | 21.761 / 24.823 / 24.823 | 3.200 / 4.416 / 4.608 |
| 8 | Classify changed source² | 1.744 / 4.028 / 4.028 | 0.457 / 0.524 / 0.889 |
| 64 | Launch to test readiness | 1133.803 / 1207.146 / 1207.146 | — |
| 64 | Read¹ | 77.069 / 81.451 / 81.451 | 22.328 / 31.844 / 35.836 |
| 64 | Registered inspection | 503.654 / 556.634 / 556.634 | 170.655 / 204.361 / 206.472 |
| 64 | Discovery on loaded state | 98.461 / 106.759 / 106.759 | 91.769 / 112.758 / 152.349 |
| 64 | Retrieve one repair | 38.582 / 41.293 / 41.293 | 14.184 / 17.521 / 19.321 |
| 64 | Classify changed source² | 4.809 / 5.144 / 5.144 | 2.211 / 2.563 / 2.812 |

¹ The first read includes handler registration, worker creation and opening SQLite. Launch to test readiness measures the separate Node and Jest bootstrap. The warm read uses the same session.

² One applicability batch against a changed file, including shared index construction. The registered inspection includes its own storage and grouping work. Adding the rows would count overlapping operations twice.

The median warm read rose from 2.542 to 22.328 ms at full occupancy. Median warm inspection rose from 148.759 to 170.655 ms. The registered path includes SDK identity checks, reading the retained cases and building an inspection offer. These timings cannot isolate any one of those costs. They cover one small two-file workspace and the maximum supported retained source and slot counts, with ordinary short histories. They establish no latency target, production distribution, or upper bound for large files and dense dependency graphs.

