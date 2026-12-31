# Native desktop qualification · Phase 10

The four repository specs passed 13/13 in 152.84 s wall (exit 0, one worker, no skips or retries). The [recorded run](../../tests/qualification/phase10/native-actual-v1.json) lists each scenario with Playwright's rounded duration and the individual layout measurements. These are macOS Electron 45.2.1 windows in a local development build. User data and virtual projects were disposable. Model and issue responses were test doubles. The main process, renderer, SQLite workers, local CLI/MCP and explicitly authorized scanner children actually ran.

## Decision paths

| Suite | Cases | Observations |
| --- | ---: | --- |
| [AI Coding Assistant](../../tests/e2e/ai-coding-memory.spec.js) | 3 | Zero observed external calls, experiments or handoffs on inspection. Reload, author retention, restore, disable, forget, curated preview and import review exercised. |
| [Feedback and release](../../tests/e2e/feedback-publication.spec.js) | 7 | One lost 201 with one mocked POST, zero competing CLI requests and two explicit GETs after restart. Three separate release runs covered measurement, layout and stale notice withdrawal. Each required a link and a check, two real scanner children. The two owner/peer learning-off cases each preserved the unrelated draft and withdrew the affected preview with zero issue requests or reservations. The final layout case advanced from a reported row through explicit review, exact preview, cancellation, stale replay denial and a held send. |
| [Discovery](../../tests/e2e/improvement-discovery.spec.js) | 2 | Manual review and the commit-lock case each used one synthetic chat for setup and two file dialogs including cancellation. One review and one settings write were deliberate. No browser launch or extra requests. In the lock case one installed file and zero committed rows preceded explicit recovery to one reported row with the same bytes and UUID. |
| [Concurrent inspection](../../tests/e2e/memory-inspection.spec.js) | 1 | Hold the real worker reply, acknowledge the event, then release. The same-name independent workspace retained the positive result. Requesting edit, peer edit, peer lesson change, peer change at final capture read and peer close all discarded the obsolete result (5/5). Four peer notices arrived. Fresh inspection succeeded. One mock setup chat preceded measurement. No observed network activity or feedback store during inspection. |

In the read and cancel segment of the layout test the observed command counts were 5 reads, 9 memory projections, 1 capture read, 1 issue-learning projection and 2 each of local report inspection, preview preparation and cancellation. No additional commands occurred. Before and after, the captured memory token, network/picker counts, feedback file digest and ledger rows were equal. Subsequent deliberate actions and their traffic are separate. Command counts can vary with window scheduling. These are observations for this run.

## Both surfaces

[The 30 original captures](../MEMORY_KNOWLEDGE_QUALIFICATION.md#native-screenshot-index) match all 30 reference digests in the Phase 9 index. They document the selected reading positions. The current run generated a separate set in temporary output. Reusing the reviewed images avoids treating timestamp and identifier differences as design changes. The existing [layout checks](../../tests/e2e/helpers/memoryQualification.js) ran again against each new state.

| Surface | Captures | Measured pane widths, CSS px | Viewport widths, CSS px | Maximum excess width | Clipped controls |
| --- | ---: | --- | --- | ---: | ---: |
| Editor | 15 | 396, 1008 | 530, 1300 | 0 px | 0 |
| Companion | 15 | 360, 1010 | 360, 1010 | 0 px | 0 |

- Seven views per window at light 100% and dark 200% covered overview, repair inspector, opportunity, exact publication preview, pending reconciliation, revalidation and retirement. Two additional captures exercised emulated forced colors. All 30 had reduced motion enabled and zero active infinite animations. No excess beyond the existing one-pixel allowance. Local scrolling for exact payloads is intentional.
- Anchor foreground samples against ancestor surfaces ranged from 5.49∶1 to 16.07∶1. The pre-existing check requires at least 4.5. This samples one element per capture. It does not certify every pixel, focus order in every layout or speech.
- Keyboard tests traversed exact Markdown, JSON disclosure, copy, approval and cancel. Escape returned focus to the initiating control. Confirmation was initially disabled. The separate [Phase 9 replay](oracles.md#phase-9-after-the-notification-correction) verified stale warnings, withdrawn completion, disabled learning and exact preview lifetime in both surfaces.
- Native VoiceOver, spoken announcement quality and actual Windows high contrast remain open under #146. This did not exercise a Windows package or a signed installer.

## Reload and check timing

[The driver](../../tests/qualification/phase10/native.cjs) runs the pinned release scenario with its existing assertions and [a separate two-window test](../../tests/qualification/phase10/native.probe.cjs). The first launch failed to resolve the protected oracle module from the temporary spec. This occurred before the release test could launch Electron. The two-window test completed. The only driver change normalized both repository-relative module paths instead of the build script alone. The original wrapper SHA-256 was `8b05ade0dc018b07d756998dd745db28ff6febaf188650a71996ee23517ae22e`. The same scenario, inputs, probe, protection and assertions ran again. Both sets of reloads are preserved without pooling.

The timer starts in the renderer at programmatic activation of **Reload memory**. A DOM observer waits for detachment of the prior result and a new **3 of 3 roots**. Playwright checks visibility and the host count separately. There are 11 calls per size and surface, 44 timed reloads per run. The first is in an already open window. The remaining ten form the warm distribution. Nearest-rank p95 is the maximum for ten samples. These figures include IPC and rendering through the DOM update. They exclude physical display scanout, typing, OS assistive tools and the time a developer takes to decide. The native capacity test fills 32 slots with three rejected observations and 29 ordinary developer notes. The [host benchmark](performance.md) measures the separate limit of 64 retained sources.

| Run | Slots | Window | First ms | Warm p50 ms | Warm p95 ms | Max warm ms |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Initial | 3 | Editor | 127.2 | 124.8 | 168.1 | 168.1 |
| Initial | 3 | Companion | 134.7 | 128.2 | 177.9 | 177.9 |
| Initial | 32 | Editor | 142.1 | 182.2 | 226.0 | 226.0 |
| Initial | 32 | Companion | 164.9 | 130.3 | 155.0 | 155.0 |
| Replay | 3 | Editor | 150.2 | 131.5 | 147.6 | 147.6 |
| Replay | 3 | Companion | 156.2 | 131.7 | 154.8 | 154.8 |
| Replay | 32 | Editor | 143.3 | 143.5 | 158.8 | 158.8 |
| Replay | 32 | Companion | 136.0 | 149.2 | 168.7 | 168.7 |

App launch was 1,623.7 then 1,305.7 ms. Subsequent fixture preparation through approved local export took 7,797.5 then 5,908.8 ms. The release replay separately timed two explicitly authorized main-process calls from handler entry through resolution. Link measured 983.4 ms, check measured 1,063.5 ms, one sample each and exactly two real children. These wall times include host validation and persistence. No latency limit was set. The same synthetic release case also appears in the fixed native selection.

## What changed and when

Both two-window runs met the same expectations. Per run:

- Setup used three synthetic chat calls and one export picker. Source included a personal marker. Neither the exported report nor the issue preview contained it.
- During the monitored intervals, including comparison reads and window transitions, the scoped worker observer saw 156 reads and 150 capture-state calls. It saw no scoped mutations. The host counted 57 opportunity inspections through setup and monitoring, including the 44 timed calls. The memory token, two virtual source contents, portable JSON digest, feedback database digest and ledger rows matched before and after each surface. Zero additional chat, unknown fetch, picker, scanner, browser, issue POST or GET. The 29 explicit note creations happened between intervals. This measurement covers the observed interfaces and files with unexpired evidence. It is not an OS-wide disk or packet trace.
- Only after timing, reported status blocked preview. A separate explicit synthetic CLI confirmation enabled preparation. The approved payload matched one intercepted issue POST exactly, with zero GETs. The deterministic 201 produced a submitted row for synthetic issue 9810. Forgetting the first of three roots left 31 items and two of three required roots. Report and submission rows, key, approval, revision and URL were identical. No second request, no scanner, no real issue.
