# Adaptive repair experience

[Phase 10](https://github.com/anikitenko/fdo/issues/146) connects the [repair flow](AI_GATEWAY_ADAPTIVE_REPAIR.md) to the [FDO Design System](FDO_DESIGN_SYSTEM.md). The screenshots below use synthetic arithmetic tasks in isolated Electron profiles. Provider responses are scripted. The gateway, compiler, workspace tests, independent checks and issue state transitions run locally. These examples do not measure provider quality.

## Following the same attempt

| Surface | What to check |
| --- | --- |
| [Conversation in the companion](assets/adaptive-repair/conversation-window.png) | One card reports the latest comparable result. Moving the task leaves the [monitor](assets/adaptive-repair/repair-monitor.png) in the editor. The follow-up field is empty. |
| [Paused retry](assets/adaptive-repair/paused-retry.png) | Review the disagreement before requesting a change. The workspace is unchanged. |
| [Denied permission](assets/adaptive-repair/denied-permission.png) | Retry permission is off. No second call is made and Apply is unavailable. |
| [Changed strategy](assets/adaptive-repair/changed-strategy.png) | Repeated failures prompt a different approach. The timeline shows the answering model when the provider returned it. |
| [Restored candidate](assets/adaptive-repair/restored-candidate.png) | A regression discards the weaker draft. Its failed checks stay attached to the correct attempt. |
| [Validated proposal](assets/adaptive-repair/validated-proposal.png) | Visible and independent checks pass. Apply remains a developer decision. Stale evidence blocks closure. |
| [Recovery analytics](assets/adaptive-repair/recovery-analytics.png) | Two requests led to one validated proposal in this fixture. Open the retained evidence to inspect the matching lesson. |
| [Disabled learning](assets/adaptive-repair/disabled-learning.png) | The empty state explains recording and links to workspace memory. No recovery rate is invented. |

## Automated checks

Run from the repository root with development dependencies installed. The gallery is available offline at `test-results-design/gallery/index.html`. Open **Adaptive recovery** for the paused example. Choose **View execution** and expand **Verified strategy** to compare the decision with the default.

```sh
npm run test:design
node scripts/run-jest.cjs --maxWorkers=2 --runTestsByPath \
  tests/unit/repair-flow.test.js tests/unit/plugin-issue-repair-task.test.js \
  tests/unit/plugin-issue-learning.test.js tests/unit/repair-ranking.test.js \
  tests/components/editor/RepairActivity.test.jsx tests/components/editor/AiTaskWorkspace.test.jsx \
  tests/components/editor/AiCodingAgentPanel.test.jsx tests/components/editor/PluginIssueReview.test.jsx \
  tests/components/editor/KnowledgeWorkspace.test.jsx tests/components/editor/AssistantPolicy.test.jsx
npm run build
PLAYWRIGHT_BROWSER_CHANNEL=chromium npm run test:e2e -- \
  tests/e2e/evaluation-suites.spec.js tests/e2e/ai-gateway-recovery.spec.js \
  tests/e2e/ai-gateway-resume.spec.js tests/e2e/ai-assistant-policies.spec.js \
  tests/e2e/plugin-issue-repair.spec.js tests/e2e/ai-coding-memory.spec.js \
  tests/e2e/ai-assistant-window.spec.js --workers=1 --retries=0
```

The gallery tests use reduced motion, narrow and wide viewports, and a dark Blueprint parent around both assistant themes. Electron checks cover theme changes, the single card, keyboard return paths, the companion at 200% zoom, gating, verification, restored drafts, learning and unchanged provider call counts across a window switch.

### Local results on 22 December 2026

The wider regression run passed 1,672 tests across 65 Jest suites. The focused Jest command above is a subset. All 10 gallery tests and 27 Electron scenarios passed. After the Smart Mode color change the wider Jest run and gallery were repeated, along with four Electron scenarios covering [guidance in both themes](FDO_DESIGN_SYSTEM.md#contextual-guidance), restoring a candidate, independent verification and window handoff. The renderer build reported size warnings for assets and entrypoints.

## Manual accessibility record

On 22 December 2026 the macOS accessibility tree exposed **Linked repair**, the elapsed time, paused state, test counts, discarded draft, unchanged workspace, **View execution** and **Resume**. Keyboard focus was on **View execution**. The clock is outside the atomic status region. These observations establish what the app exposes to accessibility clients.

The first spoken check exposed a focus loss on Resume. The button disappeared and focus moved to the document. The repair card now moves lost focus to the updated status, while leaving focus on any other selected control. With macOS VoiceOver using its Ukrainian voice and English FDO labels, the repeated gallery walkthrough announced Resume, the restoration action, attempt two, seven of nine tests passing, the discarded draft and the unchanged workspace. The clock advanced without tick announcements. Pause, View execution, Back to conversation and the return to View execution were audible. VoiceOver was restored to off. The separate Back to issue path is covered by the Electron focus test. It was not part of the spoken gallery walkthrough.
