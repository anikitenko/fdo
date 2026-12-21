# Plugin Factory acceptance

This is the repeatable evidence map for [#118](https://github.com/anikitenko/fdo/issues/118) and [#128](https://github.com/anikitenko/fdo/issues/128). Use the [assistant guide](AI_CODING_AGENT.md), [repair and review guide](PLUGIN_FACTORY_REPAIR.md), [reliability checks](AI_CODING_RELIABILITY.md) and [design reference](FDO_DESIGN_SYSTEM.md) alongside the tests.

## Reproduce offline

Use a local development install with Electron and Playwright Chromium available. Record the commit, OS, architecture and tool versions with the results. The broader regression suite creates temporary Git repositories, launches processes and listens on loopback. Build the workspace CLI before running the CLI tests.

```sh
git rev-parse HEAD
npm run build
node scripts/build-workspace-cli.cjs
node scripts/run-jest.cjs --maxWorkers=3
npm run test:design
npm run test:e2e -- tests/e2e/plugin-issue-*.spec.js --workers=1 --retries=0
```

The integrated Electron case uses an isolated profile, a synthetic Rose Calculator workspace and a separate AWS FinOps editor. It replaces the model settings and plan handler. The application owns the queue, persistence, editor, review, snapshots and test execution. The test does not contact an AI provider. Keep live runs separate and report the route, revision, scope, actual request count and any human input.

## Evidence by epic criterion

| #118 outcome | Repeatable evidence | Inspect |
| --- | --- | --- |
| 1. Capture and isolation | [Acceptance](../tests/e2e/plugin-issue-acceptance.spec.js) and [capture](../tests/e2e/plugin-issue-capture.spec.js) | Preview report and screenshot, unsent draft, editor selection, offline restart, and manual, failed build, failed test, conversation and saved finding sources. AWS has its own zero-cost issue. Compare search, linked tasks, brief, history, queue, learning and source files. |
| 2. Triage and consent | [Workspace](../tests/components/editor/PluginIssuesWorkspace.test.jsx), [brief](../tests/components/editor/PluginIssueRepairBrief.test.jsx), [gateway guide](../tests/e2e/plugin-issue-guide.spec.js) and acceptance | Edit criteria, prioritize, inspect the destination and scope. A constrained required context blocks confirmation with an accessible reason. An unselected screenshot stays local. Check the text-only route and stale destination. |
| 3. Ordered queue | [Companion and monitor](../tests/e2e/plugin-issue-queue.spec.js) and [queue store](../tests/unit/plugin-issue-queue.test.js) | Preview, reorder, exclude later additions, gate the next item, pause, skip and stop. Check competing clients, revision conflicts and clarification. One dispatch in the companion scenario. |
| 4. Recovery | [Restart](../tests/e2e/plugin-issue-restart.spec.js), [repair task](../tests/unit/plugin-issue-repair-task.test.js) and acceptance | A pending second request is interrupted. The restarted queue is paused. Explicit resume sends only the unfinished file. Check late replies, failed providers, changed inputs and fresh consent. |
| 5. Review and verification | [Repair scenarios](../tests/e2e/plugin-issue-repair.spec.js), [review](../tests/components/editor/PluginIssueReview.test.jsx) and [verification](../tests/unit/plugin-issue-verification.test.js) | Review reproduction, changes, criteria and tests. Exercise cancelled approval, blocked Apply, fresh feedback, undo, manual checks, explicit close and reopen. A regression preserves both attempts and makes prior evidence historical. |
| 6. Verified learning | [Learning](../tests/unit/plugin-issue-learning.test.js) and the verified lesson case in the repair scenarios | Check eligibility against the current evidence and policy, then change the workspace or reopen. Follow the source issue from the lesson. Count issues separately from attempts. |
| 7. Interaction and presentation | [Gallery](../tests/design/gallery.spec.cjs), acceptance, companion and repair scenarios | Check the visual matrix below. See the [visual comparisons](#visual-comparisons) and native accessibility observations below. |

For storage and authorization failures see [store recovery](../tests/unit/plugin-issue-store.test.js), [evidence store](../tests/unit/plugin-issue-evidence-store.test.js) and [evidence IPC](../tests/unit/plugin-issue-evidence-ipc.test.js). These exercise persistence failures, access from other windows and invalid evidence references without sending private data.

## Decimal scenario and counts

The acceptance case captures a display defect, edits criteria and queues a second decimal point issue. Capture and the constrained brief send zero requests. Count two intercepted plan calls before interruption, one on resume and two after **Request changes**. Verify unchanged source and snapshot history before Apply. One reviewed Apply creates a restore point followed by one result for both files. Run the plugin test on the applied source for `0.1 + 0.2` and `700 + 1`. These two examples exercise the workflow and do not prove a general rounding algorithm.

Record both checks and explicitly confirm the expected behavior. Verify and close, restore the defective source and reopen. The next brief must exclude the first issue's feedback and draft. Leave it unconfirmed. No additional dispatch or AWS edit is permitted.

## Visual and accessibility evidence

- Compare the generated images under `test-results-design/verification` at 1120 and 360 CSS pixels in Light and Dark. Inspect empty, populated, load error with Retry, capture, queue and review. Exercise System changes, reduced motion, focus indicators, overflow and feedback contrast.
- Retain the Electron output for capture, blocked context, queue preview and progress, paused repair, monitor, review, closed, reopened and invalidated evidence. The companion uses a 720-pixel window at 200% zoom to reach 360 CSS pixels. Verify that the primary decision stays reachable and that tabs, controls and labels have space at their edges.
- With VoiceOver, check issue order, title, movement controls, position announcement, return focus, clarification and verification in both surfaces. A reorder must preserve focus on the moved issue when the movement button becomes unavailable. Check spoken output directly. A DOM status assertion alone cannot confirm speech.
- Include results and outstanding manual checks with the PR. Keep the epic open until the evidence covers each criterion. Do not attach application profiles, raw provider logs or private user evidence.

## Visual comparisons

The [design system](FDO_DESIGN_SYSTEM.md#visual-separation-and-autocomplete) requires visible boundaries across three or more sections. The gallery checks group borders, insets and horizontal overflow. Compare **Issue details**, **Related files** and **Evidence** in Capture. In Review, verify the reproduction, outcome, attempt, criteria, checks, changed files and decision are visually distinct. Check that guidance stays readable above the actions.

In the gallery, add a new line below `src/history.js` and type `key`. Use Down and Enter to accept `src/keys.js`. Repeat with Escape and check that the partial line remains editable. The [capture tests](../tests/components/editor/PluginIssueCapture.test.jsx) also cover editing a middle line and excluding dependencies, invalid paths and duplicates. Electron exercises the preview dialog and both assistant layouts.

These captures use isolated fixtures. For keyboard testing, use Tab and Shift+Tab to move between controls, Enter or Space to act and the labeled return controls to go back. The queue title includes its position so a screen reader can report it even if a simultaneous focus change interrupts the live region.

| State | Desktop | Narrow |
| --- | --- | --- |
| Empty | [Light](assets/plugin-factory/desktop-empty.png) | [Dark](assets/plugin-factory/narrow-empty.png) |
| Populated | [Dark](assets/plugin-factory/desktop-populated.png) | [Light](assets/plugin-factory/narrow-populated.png) |
| Capture | [Preview in editor](assets/plugin-factory/capture.png) | [Inline file suggestions](assets/plugin-factory/narrow-capture.png) |
| Queued | [Inline](assets/plugin-factory/queued.png) | [Order](assets/plugin-factory/narrow-queue.png) |
| Paused | [Interrupted repair](assets/plugin-factory/paused.png) | [Companion, 200%](assets/plugin-factory/paused-360.png) |
| Error | [Context limit](assets/plugin-factory/context.png) | [Load error and Retry](assets/plugin-factory/narrow-load-error.png) |
| Review | [Inline](assets/plugin-factory/review.png) | [Failed checks](assets/plugin-factory/narrow-review.png) |
| Closed | [Inline](assets/plugin-factory/closed.png) | [Dark, 200%](assets/plugin-factory/closed-360-dark.png) |
| Reopened | [Inline](assets/plugin-factory/reopened.png) | [Light, 200%](assets/plugin-factory/reopened-360-light.png) |

Compare the [task monitor](assets/plugin-factory/monitor.png) with the [companion queue](assets/plugin-factory/queue-progress.png). They must identify the same current issue. The monitor shows the decision while the companion explains the next step. The gallery and full Electron screenshots are separate fixtures. The 200% captures use native Electron zoom.

## macOS accessibility observations

On 21 December 2026 the keyboard and spoken-output walkthrough used the isolated Electron build at `56d3c1f` on macOS 27.3 arm64 with VoiceOver and the system's Ukrainian voice. FDO labels were in English. The walkthrough used synthetic local issues. No speech recording, clipboard data, application profile or provider credentials are part of these fixtures.

1. In the editor, Tab from **Move #2 up** reached **Remove #2**, skipping the disabled down control. Shift+Tab and Enter moved the second issue to the top. The title retained focus. VoiceOver spoke the position, issue number, title, priority and clarification requirement. An earlier version only updated the live region, which could be interrupted by the focus change.
2. Opening the companion preserved the moved row and presented the plugin name. Tab traversed the remaining available controls in order. Starting the queue announced the repair brief and the need to confirm the expected outcome. **Confirm linked task** remained disabled. Tab reached **Back to issues**.
3. In a second fixture, **Verify and close** returned focus to the title and VoiceOver announced the closed attempt. Docking preserved that heading. Tab reached **Verification details**, **Changed files** and **Reopen issue**. Reopening returned focus to the title and disabled closure. A repeat in the companion confirmed the spoken open status and historical verification warning. VoiceOver was restored to off.

The offline gallery checks System changes, feedback contrast and keyboard navigation. The native review and queue cases also check the 360 CSS pixel layout at 200% Electron zoom. These observations cover the tested paths on macOS. They do not establish support for every assistive technology or platform.
