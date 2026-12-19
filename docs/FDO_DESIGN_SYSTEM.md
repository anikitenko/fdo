# FDO Design System for the AI Coding Assistant

The AI Coding Assistant is the first FDO surface to use this design. A developer should be able to see what is running, what needs a decision and what the next action will change. Keep those answers visible as the workspace moves between the editor and companion window.

## Try the components

With the project dependencies installed, run `npm run design:gallery` and open `test-results-design/gallery/index.html`. This single file works offline. It includes the same React components, BlueprintJS v6 styles, icons and scoped theme as the assistant. Sample data lives under [tests/design](../tests/design). The application has no gallery route or sample provider.

1. Activate the timer with Enter. Read a submitted answer and close the popover with Escape.
2. Try Light, Dark and System. Stop and resume the example. Check keyboard focus and the hover and disabled states.
3. Use **Find a file** with the arrow keys and Enter. Clear the goal to hear the associated validation message.
4. Expand **Changed files**, copy the code and compare the results for a completed check and a check that never ran. Approve the example and reset it.

Run `npm run test:design` with Playwright Chromium available. It builds the file, tests it in both color schemes and at 360 CSS pixels, and writes screenshots to `test-results-design/verification`.

## Visual reference

The screenshots show isolated test workspaces and deterministic provider responses. They capture the Electron surfaces and the separate [Light component gallery](assets/assistant/gallery-light.png).

| Editor monitor | Companion window |
| --- | --- |
| ![Editor showing a running task and elapsed-time button](assets/assistant/task-monitor.png) | ![Conversation summarizing the proposed change to two files](assets/assistant/finops-conversation.png) |
| [Review the zero-cost fix and its checks](assets/assistant/finops-review.png) | [Inspect a sharing decision at 200% zoom](assets/assistant/sharing-zoom.png) |

## Layout and language

- **Editor** — the tab opens or focuses the companion window and leaves a task monitor. Shift-click to work inline. If the window cannot open, use the inline workspace. Docking restores the selected task, scroll position and draft.
- **Tasks** — group by Needs you, In progress, Drafts and Completed. Stopped is neutral. Reuse an untouched draft of the requested type. Offer **Dismiss empty draft** only for an unused task. Never discard a prompt, attachment, pending decision or saved history to make space.
- **Conversation** — show the request and reply, a concise result and a single next action. Expand submitted answers in Live activity. Task-specific approvals, the timer, cancellation and navigation must refer to the same task. A background question must leave the editor usable.
- **Review** — show the selected file and line changes. Keep validation, revision requests, discard, apply and undo here. Recheck the workspace before applying or restoring. Label applied changes explicitly. A saved response alone never grants permission to write.
- **Checks and Agent execution** — link to evidence for this attempt. Keep earlier attempts separate. A passed build says nothing about an unexecuted test. Distinguish stopped, pending, failed and completed work.
- **Memory & Knowledge** — surface the source, revision, destination and consequences of a decision. An unsaved note stays in the current editor session. If the source changes, compare the new revision with the draft before continuing. A missing source cannot be edited through a stale draft.

Use **AI Coding Assistant** in user-facing text. Existing filenames, IPC identifiers, logging prefixes and stored preferences retain their compatibility names.

### Task names

Raw routing directives, JSON, approval answers and clipped prompt prefixes are an anti-pattern for task names. Derive a short local label from the first substantive user request. Use the same label in the heading, task list, compact picker, Commands, settings and Live activity. Keep it stable when the developer types a follow-up. The heading and sidebar allow two lines before truncation.

For example, a repair scoped to `/index.ts` with the goal “Keep zero-cost AWS services visible” uses that goal as its title. **Repair scope · 1 file** exposes the path in Conversation. A file-only request becomes **Repair index.ts**. Exclude recognized secret values from the title. Rebuild labels from saved history without changing the original prompt, requesting a second model response or storing a separate copy.

![The task heading wraps the developer's goal beside the completed status](assets/assistant/scoped-task-title.png)

## Shared language and states

[Color and type tokens](../src/components/common/FdoTokens.module.css) are scoped to components. [AssistantDesign](../src/components/editor/AssistantDesign.module.css) applies them to the task workspace, monitor, companion window and portals. Keep other FDO screens independent. The System, Light and Dark picker is temporary. Move it to shared settings at the first rollout beyond the assistant, as tracked by [#116](https://github.com/anikitenko/fdo/issues/116). System follows Electron nativeTheme without changing the OS appearance or forcing an application theme.

| Role | Use |
| --- | --- |
| Title, heading, body, label | 19, 15, 13 and 12 px respectively. Use heading elements for navigation and reserve monospace for technical content. |
| Spacing and targets | Use the 4, 8, 12 and 16 px steps. Prefer 32 px controls and 28 px compact controls. Wrap action rows before losing the primary action. |
| Primary and knowledge | Teal for the main action and assistant questions. Violet for knowledge, user answers and explicit settings overrides. |
| Warning, failure, destructive | Pair a status word with a semantic icon or description. Name the consequence. Keep a safe way to cancel. |
| Interaction | Preserve visible focus and hover contrast in both schemes. Expose pressed, expanded, busy and disabled state. A shortcut follows the same guard as its button. |
| Narrow windows | Use a compact picker. Let long paths wrap or scroll within code and diff regions. Keep the consent scope and actions reachable at 200% zoom. Respect reduced motion. |

## Component reference

Import named components from [src/components/common](../src/components/common). Keep task identity, IPC, persistence and authorization in the host.

| Component | Contract |
| --- | --- |
| `FdoIconButton` | Supply an action label and a Blueprint icon. Use pressed state for toggles. |
| `FdoField` | Wrap one labelable control. Source, help and error extend its description. Pass a visible label that matches the accessible name. |
| `FdoMarkdown` | Render partial streams literally. Format complete responses with raw HTML parsing disabled. |
| `FdoCodeBlock` | Highlight recognized languages, preserve source and contain overflow. Copy uses the containing window and reports failure. |
| `FdoVerificationSummary` | Supply a report for the current attempt. Use the compact link for navigation or the full results with expandable evidence. |
| `FdoActionBar` | Supply an accessible group label, scope, secondary actions and one primary action. Use sticky placement for long reviews. |
| `FdoOptionList` | Supply filtered options, a selected index and a selection callback. The input owns focus and keyboard handling. Connect it to the list and use `fdoOptionId` for the active descendant. |
| `FdoApprovalPanel` | Keep evidence and scope next to the action bar. The caller revalidates the permission and destination. |
| `FdoTaskStatus` | Render a text label and semantic tone. Pass the status of the owning task. |
| `FdoMetric` | Name the measurement, period and denominator. Preserve zero and identify unavailable data. |
| `FdoActivityTimer` | Supply elapsed milliseconds and a stable action label. The host owns timekeeping and the Blueprint popover. Describe the duration without announcing each tick. |

Use `FdoMessageBubble` and `FdoQuestionAnswer` for full and compact turns. Use the shared section, empty state, dialog, notification and progress components for feedback. Avoid native details/summary elements and nested actions inside disclosure triggers. Keep the panel mounted to preserve edits. An uncontrolled row reads `defaultOpen` at mount and when its `resetKey` changes. A controlled row delegates state to its parent.

```jsx
<FdoDisclosure summary="Changed files" variant="compact"
    expanded={open} onExpandedChange={setOpen}>
    <FileList files={files} />
</FdoDisclosure>
```

## Keyboard and permission boundaries

**Cmd/Ctrl+K** opens Commands in the assistant. Use arrows and Enter to select, Escape to return, and **Alt/Option+J** to move to the next task that needs attention. Keep IME composition and ordinary editor typing untouched. Enter sends a prompt when a selection menu is closed. Shift+Enter inserts a line break. Tab selects a suggested skill.

Resolve settings one field at a time from Global → Workspace → Task. Pin a value to retain it even when it matches the parent. Inherit removes the override. The running task keeps its configuration. Sharing consent is specific to the recipient and run. A guide approval, a provider request and a workspace write are separate decisions.

See the [reliability guide](AI_CODING_RELIABILITY.md) for detailed checks and [recovery instructions](AI_CODING_AGENT.md) for interrupted work. Replay [AWS FinOps](../tests/e2e/ai-finops.spec.js) and [candidate comparison](../tests/e2e/ai-candidate-review.spec.js) after a production build. Use isolated profiles and deterministic provider responses. Keep simulation out of production code.

Before reusing these controls on another screen, test both window documents, an unavailable provider, long content, keyboard focus return, zoom and a screen reader. Verify that changing the target invalidates stale consent. Keep the new screen's business logic out of the shared components.
