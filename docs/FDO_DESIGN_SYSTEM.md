# FDO Design System for the AI Coding Assistant

The AI Coding Assistant is the first FDO surface to use this design. A developer should be able to see what is running, what needs a decision and what the next action will change. Keep those answers visible as the workspace moves between the editor and companion window.

## Try the components

With the project dependencies installed, run `npm run design:gallery` and open `test-results-design/gallery/index.html`. This single file works offline. It includes the same React components, BlueprintJS v6 styles, icons and scoped theme as the assistant. Sample data lives under [tests/design](../tests/design). The application has no gallery route or sample provider.

1. Activate the timer with Enter. Read a submitted answer and close the popover with Escape.
2. Try Light, Dark and System. Stop and resume the example. Check keyboard focus and the hover and disabled states.
3. Use **Find a file** with the arrow keys and Enter. Clear the goal to hear the associated validation message.
4. Expand **Changed files**, copy the code and compare the results for a completed check and a check that never ran. Approve the example and reset it.
5. In **Section navigation**, shrink the window and open **More**. Use the arrow keys, Home and End to move through the choices. Escape returns focus to **More**. Choose a section and confirm its full label stays visible.
6. Open the **Context menu** sample with Shift+F10. Use the arrow keys to skip unavailable actions. Choose Delete, inspect the target and cancel the confirmation.

Run `npm run test:design` with Playwright Chromium available. It builds the file, tests it in both color schemes and at 360 CSS pixels, and writes screenshots to `test-results-design/verification`.

## Empty states

Use `FdoEmptyState` on BlueprintJS v6 surfaces. Name what is missing, explain why it matters in one sentence and offer the next useful action close to the explanation. Use sentence case, the shared typography and theme tokens. Reserve teal for the primary action and the violet highlight for the assistant mark. A first visit is neutral.

| Variant | When to use it | Interaction |
| --- | --- | --- |
| `select` | A field or picker has no available choices | Replace the control with a compact, labelled explanation. Keep the source of the choices clear. Restore the real picker when choices arrive. |
| `list` | A collection has no entries | Use one quiet row. Keep the list toolbar available and show its create action only once. |
| `block` | A review or results panel has no content yet | Use a padded, bounded surface. Explain what will appear here and what starts it. |
| `search` | A query or filter excludes available entries | Preserve the query and filters. Offer **Clear search** when it can help, return focus to the field and keep other filters. |
| `setup` | The first task requires configuration | Present the two-tone assistant mark and one primary action. Show the exact Settings path. Keep independent local workflows available as secondary actions. |

An empty selector with a fake option, a full-page warning for an unused feature, a blank bordered panel, and several copies of the same action are anti-patterns. Keep loading, access restrictions and failed requests distinct. Use `FdoProgress` while loading and `FdoNotification` with a recovery action on failure.

Use a heading appropriate to the section or a short inline label in a picker. Decorative marks stay hidden from assistive technology. Announce changing results once in the parent status region. Keep static onboarding silent and preserve keyboard focus. Allow text and actions to wrap, with full-width setup buttons in a narrow container. Check **Empty states** in the gallery in both themes and the assistant at 200% zoom.

## Visual separation and autocomplete

**Three or more sections without visible separation are an anti-pattern.** Group related fields together. Give each distinct subject a heading and a visible boundary in both themes. Use a padded surface with a subtle outline for independent groups, or dividers between related rows. Leave room on both sides of the boundary for text, actions and keyboard focus. A change in font weight or color alone is insufficient. Keep one scroll owner and verify that the action bar never covers instructions.

- **Full picker** — use the existing `@` and `$` menus in the composer when developers need to browse context, attachments or skills.
- **Compact autocomplete** — for a single-purpose field, show matching choices directly below the input. Keep focus in the field. Use the arrow keys to move, Enter or a click to accept, Escape to dismiss and Tab to leave. In a multiline path field, replace only the active line. Allow free text and preserve other paths. A suggestion never attaches, reads or sends the file.

## Contract designer

Use **Agent settings → Contracts** or the command palette. Group the module, export and seed together. Give each criterion its own boundary and separate cases inside it. Reuse the compact file autocomplete, typed fields and one primary action per step. The coverage list uses dividers and explicit outcome labels. Violet identifies private knowledge and teal marks the next action.

Keep compiled inputs and answers out of the displayed report. Show aggregate counts, local scope, revision and preview outcomes. Preserve the distinction between previewing a module and verifying a repair. Confirm replacement with the workspace and target visible. At 200% zoom, stack controls and wrap labels without creating a second vertical scroll area.

## Recognizing files and actions

A developer scanning a project tree should be able to find the implementation, the UI, the tests and the project settings before reading every suffix. Use [FDO Icons](../packages/fdo-icons/README.md) in the Project Explorer. Use the same filename resolver everywhere a file appears. Render the icon at 20 px in a normal row and check it again at 16 px in compact layouts. Keep the filename visible. A decorative image next to it has an empty alt attribute.

- **Shape first.** Use the full 24-unit grid. Give each family a distinctive silhouette and use diagonal cuts from the FDO mark. Logic has an open mark, a JSX or TSX component has a split panel and a separate violet diamond, declarations have brackets, and tests have a flask. The manifest is a parcel and a lockfile is a padlock. Specialized names such as `AGENTS.md` and `render.test.tsx` take precedence over their final extension.
- **Color reinforces meaning.** Teal and violet connect the set to FDO. A small set of supporting hues distinguishes file families. An open folder changes its front edge as well as its color. Preserve the artwork in both themes and on selected rows. Avoid CSS inversion, identical documents with tiny abbreviations, and color-only distinctions.
- **Actions are controls.** Use a single foreground color inherited from the control. Give icon-only buttons a specific accessible name and a visible keyboard focus state. Keep the filter inside its field and clear of the input text. Don't assign destructive intent to an icon alone.

Run `npm run gallery --prefix packages/fdo-icons` and open `packages/fdo-icons/gallery.html`. Compare the example project at 16 and 20 px in both themes and search for compound filenames. After editing the sources, run `npm test --prefix packages/fdo-icons` and `node scripts/generate-file-icons.cjs`. Check the generated assets with `node scripts/generate-file-icons.cjs --check`. Record source and inventory changes in `third_party`. Redistribute the standalone package with its [MIT notice](../packages/fdo-icons/LICENSE).

## Context menus

**Anti-pattern — an undifferentiated command list.** A menu fails this rule when it contains three or more distinct command groups with no visible boundary between them. Count the different purposes in the list. Rename, Move and Duplicate form one group. A list that runs from creating a file through organizing it to deleting it needs boundaries. A destructive command always gets its own divider, even in a shorter list.

**The opposite anti-pattern is fragmenting the list.** Giving every row a card, heading or border makes it harder to scan. Use one continuous menu surface with a shared icon column, aligned verbs and a trailing column for platform shortcuts. Use a short inset divider with space on both sides at each change of purpose. Give groups accessible names. Leave visible headings out of compact menus when the verbs already make the groups clear.

Use `FdoContextMenu` at the pointer and `FdoMenuSurface` inside an anchored popover. Both build on BlueprintJS v6. The single header identifies the target with its actual file or folder icon and name. Show the parent path once. Keep commands in a single scrolling region. Hide shortcut hints before they crowd a label. Use teal for hover, a visible keyboard outline for focus, and the danger color for destructive commands. An ellipsis signals a further decision. Deletion still requires confirmation.

- **Explorer** groups creation, file operations and deletion. Preserve the order as availability changes. Protected targets keep unavailable actions visibly disabled.
- **Editor** puts code and editing commands first. Keep file rename separate from symbol rename and display the appropriate shortcut.
- **Source Control** keeps opening and comparing a file together. Discard belongs below a divider and stays hidden for staged changes.
- **Keyboard** supports Shift+F10 and the context-menu key. Focus starts on the first enabled command. Up and Down wrap, Home and End jump, and typing locates a command. Enter or Space activates it. Escape closes without executing. Return focus to the invoking control unless an action opens a new surface.

Verify long filenames, protected files, narrow windows, dense menus near a viewport edge, keyboard-only invocation, cancellation and focus handoff. Keep the menu in the scheme of its owning surface.

## Contextual guidance

Use `FdoGuidance` for Smart Mode previews, selection guidance and shortcut hints. Keep the title and values in the local foreground color. Use the body token for labels and express intent with the icon, subtle tint and border. Separate three or more facts into named rows. At narrow widths stack each label above its value. The note can update while the developer types without announcing every keystroke.

Hard-coded dark fills, lowered opacity on small text and inherited Blueprint intent colors on tinted backgrounds are anti-patterns. Test both themes inside a dark editor. Require at least 4.5∶1 for the title, labels and values and 3∶1 for the meaningful icon. See the [light](assets/adaptive-repair/smart-mode-light.png) and [dark](assets/adaptive-repair/smart-mode-dark.png) samples.

## Confirmations

Use `FdoConfirmation` for a consequential choice. It uses BlueprintJS v6 through `FdoDialog` for the portal and keyboard behavior. Give the heading, explanation and footer distinct spacing. Explain which workspace or file will change, what will be lost and what remains. Give the confirmation button a precise verb. Reserve the danger treatment for destructive actions.

For **Reset workspace conversation**, pair a speech bubble with a reset arrow. A generic trash can suggests deleting the workspace. For a manifest edit, use a file symbol and identify the proposed change. Avoid unstyled alerts and ambiguous **OK** buttons.

The alert dialog announces its heading and description. Start focus on **Cancel**, keep Tab inside the dialog, let Escape cancel and return focus to the trigger. An outside click must never approve the action. Stack actions when space is tight. Test cancellation and confirmation with a keyboard in the owning window.

## Conversation navigation

Show **Jump to latest** only while there is content below the reader, beyond the 24 px follow threshold. Hide the entire control when the transcript fits or the reader catches up, including during active work. The execution monitor still shows progress. A floating control with no destination, one that creates its own overflow, or one that covers a fixed action is an anti-pattern.

Keep the shortcut inside the transcript above the monitor or composer, with zero layout height. While working, show three teal dots. Hover reveals the arrow in the same hit area and moving away restores the dots. After work stops, show the arrow while the reader is still away. Keep the keyboard focus ring, respect reduced motion and stop the pulse for pending decisions. Enter, Space or click jumps to the latest message and focuses the transcript. Hover alone never scrolls.

Keep thread markers in a left gutter beside long conversations. Use horizontal strokes of increasing length near the current request. Use teal for the current turn. Start with 24 px between marker centers, then gradually tighten the spacing after six turns or when the transcript is short. Stop at 12 px on a mouse or trackpad, leaving 10 px between strokes. Allow the rail to scroll at that minimum. Keep 24 px targets on touch devices. Never shrink the preview controls. Hover or keyboard focus opens a compact preview beside the marker. Show the request on one line, up to three lines from its own reply, and the turn position. Keep code payloads and intermediate questions out of the excerpt. An unanswered turn must never borrow the next reply.

Keep the gap to the preview traversable. Click the request or press Enter on the marker to jump. Arrow keys, Home and End explore turns without moving the conversation. Tab reaches **Bookmark thread**. Space toggles it and Escape dismisses the preview and returns focus. A violet dot marks a bookmarked turn, independent of the teal current turn. Bookmarks stay with local task history and expire when the turn is removed or the conversation resets. Keep the card inside the visible transcript at 200% zoom in both windows.

### Adaptive recovery

Keep one evolving [repair card](../src/components/editor/RepairActivity.jsx) in Conversation. Give the action, measured checks and workspace state their own lines in a single polite status region. Place the passive timer and buttons outside it. Reserve teal for the primary action and violet for knowledge. Use words for failure, denied permission, discarded drafts and historical evidence. Never substitute a guessed percentage for measured work.

Keep evidence in the existing destinations. Agent execution owns the timeline, settings explain authority, Review owns file changes, and Learning analytics links measurements to the review inbox. Group status, evidence and controls with breathing room. Give long paths and translated controls space to wrap. Preserve one reading pane and return keyboard focus to the point of entry. Avoid a second progress banner, repeated host prompts, controls that imply approval and inline evidence strings that run together.

The [reference examples and test procedure](ADAPTIVE_REPAIR_EXPERIENCE.md) cover the editor, monitor and separate window.

### Suggested next message

After an answer, the empty composer may preview one local follow-up. Keep this text separate from the draft and exclude it from requests and saved history. **Right Arrow** or **Use** inserts editable text. **Escape** dismisses it for the turn. Tab, Shift+Tab, text composition and context pickers keep their own keyboard behavior. Never turn an approval, a pending question or text from a model into a suggested instruction.

## SDK plugin surfaces

Use the [component gallery](../tests/e2e/sdk-ui-components.spec.js) and its [scoped style map](../tests/fixtures/sdk-ui-gallery.cjs) as an example for sandboxed plugins. Host Blueprint styles do not cross the iframe boundary. Register the styles with the SDK's DOM collector and keep them local to the plugin root.

A wall of edge-to-edge controls, unlabelled fields, exposed test counters and unstyled disclosure triangles are design anti-patterns. Use distinct surfaces for activity, preferences and actions. Retain keyboard semantics and visible focus, group secondary buttons and give the primary action a full row at narrow widths. Never repurpose internal revision markers as visible copy.

Use the same starter button treatment for unstyled preview controls, deployed actions and SDK confirmations. Give adjacent controls room to wrap, use teal for the primary action and keep Cancel visually secondary. Preserve custom button classes and the plugin's layout when styling in Live UI.

A white SDK notification on a dark starter and a line of touching action buttons are anti-patterns. The [blank template](../src/components/editor/utils/templates/starterStyles.js) scopes toast colors and controls to its shell. Give action feedback its own space and a readable disabled state. Test the authored result after deployment, including a full queue and automatic dismissal.

See the [light gallery](assets/sdk-gallery/light.png) and [360 px dark gallery](assets/sdk-gallery/dark-narrow.png). After building FDO, regenerate both with `FDO_GALLERY_CAPTURE=1 npm run test:e2e -- tests/e2e/sdk-ui-components.spec.js --workers=1`. The fixture exercises real SDK controls. Its styles are opt-in and do not change existing plugins.

## Plugin Factory reference

In the offline gallery, switch **Issue examples** between **Populated**, **Empty** and **Load error**. Use Retry, keyboard navigation, Queue and Back to issues in both themes. Check [the acceptance matrix](PLUGIN_FACTORY_ACCEPTANCE.md) for the editor, companion and task monitor.

- Keep one scroll owner per pane. In a short editor, allow the list header and filters to scroll with the issues. An issue row must contain its title, priority, source and status without overlapping the next row.
- Use teal for the primary decision and violet for queue and knowledge indicators. Keep status text visible. Pair a disabled confirmation with an accessible reason close to the decision. Keep approval, Apply and verification distinct.
- In the monitor and sidebar, use a short action such as **Clarify outcome**. Keep the complete reason, current item and next item inside Queue. Preserve focus and reading position when returning to a selected issue.
- At 360 CSS pixels and 200% zoom, check keyboard reachability, wrapping and return paths. Use the existing System, Light and Dark controls. Gallery accessibility assertions supplement a manual screen reader pass.

## Visual reference

The screenshots show isolated test workspaces and deterministic provider responses. They capture the Electron surfaces and the separate [Light component gallery](assets/assistant/gallery-light.png).

| Editor monitor | Companion window |
| --- | --- |
| ![Editor showing a running task and elapsed-time button](assets/assistant/task-monitor.png) | ![Conversation summarizing the proposed change to two files](assets/assistant/finops-conversation.png) |
| [Review the zero-cost fix and its checks](assets/assistant/finops-review.png) | [Inspect a sharing decision at 200% zoom](assets/assistant/sharing-zoom.png) |
| [Check the guide, files and run settings](assets/assistant/plugin-guide.png) | [Inspect a proposed rule and its evidence](assets/assistant/knowledge-review.png) |

## Layout and language

- **Editor** — the tab opens or focuses the companion window and leaves a task monitor. Shift-click to work inline. If the window cannot open, use the inline workspace. Docking restores the selected task, scroll position and draft.
- **Tasks** — group by Needs you, In progress, Drafts and Completed. Stopped is neutral. Reuse an untouched draft of the requested type. Offer **Dismiss empty draft** only for an unused task. Never discard a prompt, attachment, pending decision or saved history to make space.
- **Recovery** — if the last saved request has no reply, show **Unfinished** under **Needs you** and open Conversation. Start with review enabled. Never replay a request or revive a previous approval on reload.
- **Conversation** — show the request and reply, a concise result and a single next action. For long histories, use short vertical markers in a separate left gutter. Resting opacity is 0.5 and hover or keyboard focus raises it to 1. Give the current turn a longer teal mark and every turn a readable preview. Use one tab stop, arrow keys, Home and End to explore, then Enter or Space to jump. Never use selection borders as markers. When recovery is offscreen, offer a shortcut at the composer. Keep all jumps within the active task. Keep assistant selection editable in Agent settings. Expand submitted answers in Live activity. A background question must leave the editor usable.
- **Assistant errors** — explain what happened to the failed step and whether a provider request was sent. Keep technical diagnostics in a disclosure. Distinguish input overflow from output and rate limits. A metadata refresh must not invalidate the assistant selection. Check the actual destination again before dispatch.
- **Review context** — prioritize continuing with the current assistant. Show the last measured input, estimated allowance, reply reserve and affected file when available. Preserve the request and explicit file scope. Start with optional history and diagnostics off. Offer dependency excerpts for a repair while keeping full workspace validation. Resume saved findings only against the unchanged workspace. Editing the task starts a fresh request with automatic apply off.
- **One-request summary** — preview the saved evidence available for summarization. Send recent validated history and saved findings only after an explicit choice. Treat the editable result as untrusted evidence. Keep the current task, source, approved file paths, SDK checks and required host instructions separate. Require acceptance before using the summary and a separate confirmation to send the coding request. Preserve prior turns. On another overflow, keep the edits, explain how to narrow further and never loop. Offer a different assistant only when one is available.
- **Linked repair** — show **Workspace unchanged** while generating the first draft. Only a recorded workspace revision for the current attempt can support an Applied or independently corrected label. Keep the [repair actions unobstructed](assets/adaptive-repair/running-repair.png) while work is running.
- **Saved repair** — offer **Review context** before another provider request. Keep completed files and pending developer decisions across restarts. Show the next file or question. Keep staged source in the proposal inspector, out of the conversation reply.
- **Progress actions** — keep short labels such as **Stop summary** on one line at their natural width. Let status text wrap or move the action to the next row. Never apply a fixed toolbar width to a text action. Verify at 200% zoom.
- **Message context** — use one picker above the Conversation composer in both layouts. Keep keyboard focus in the prompt, show the active option and use the paperclip as a shortcut to Attachments. Use violet for assigned skills, teal for workspace files and selections, and a paperclip or thumbnail for device files. Show removable chips and a local request preview. Enter accepts a highlighted item without sending a request. Keep paths and file contents out of the editable prompt unless the developer explicitly inserts text.
- **Execution progress** — Conversation owns vertical scrolling. Pin the current stage, elapsed time and **Details** above the composer. Keep the full timeline in Agent execution and the editor’s Live activity popover. Follow incoming turns at the bottom, preserve the reading position when scrolled up and provide **Jump to latest**. Do not duplicate questions in the pinned strip. Provide **Back to conversation** in both detail views and restore the reading position. Leave at least 8 px above and below editable text and 10 px on each side of an answer field.
- **Editor tab strip** — keep the same baseline, padding and hit areas across Problems, Build, Test and AI Coding Assistant. Put panel-specific spacing inside each panel. Use a bottom indicator for selection and a complete inset outline for keyboard focus.
- **Task sections** — expose the current destination with `aria-current="page"`. Reserve pressed states for toggles. Show the file count beside Review and describe the checks that ran and those still pending. Leave stale results out of the navigation.
- **Plugin guide** — show the destination, editable guide, planned files, autonomy, collaboration mode and model recipients together. Use the settings captured for this run. Keep focus on Check compatibility while it runs and announce its result. Only explicit approval can start implementation.
- **Review** — show the selected file and line changes. Keep validation, revision requests, discard, apply and undo here. Recheck the workspace before applying or restoring. Label applied changes explicitly. A saved response alone never grants permission to write.
- **Checks and Agent execution** — link to evidence for this attempt. Keep earlier attempts separate. In Context, switching requests must replace the entire file list and remove unrelated reports, citations and checks. A passed build says nothing about an unexecuted test. Distinguish stopped, pending, failed and completed work.
- **Memory & Knowledge** — lead with the proposed rule, its destination and who it affects. Follow with evidence, limits and approval. Keep the full diff and source revisions available on demand. Changing the target clears consent. If the selected proposal disappears, ask for another selection. An unsaved note stays in the current editor session.

Use **AI Coding Assistant** in user-facing text. Existing filenames, IPC identifiers, logging prefixes and stored preferences retain their compatibility names.

### Task names

Raw routing directives, JSON, approval answers and clipped prompt prefixes are an anti-pattern for task names. Derive a short local label from the first substantive user request. Use the same label in the heading, task list, compact picker, Commands, settings and Live activity. Keep it stable when the developer types a follow-up. The heading and sidebar allow two lines before truncation.

For example, a repair scoped to `/index.ts` with the goal “Keep zero-cost AWS services visible” uses that goal as its title. **Repair scope · 1 file** exposes the path in Conversation. A file-only request becomes **Repair index.ts**. Exclude recognized secret values from the title. Rebuild labels from saved history without changing the original prompt, requesting a second model response or storing a separate copy.

When two goals produce the same label, append a safe, distinguishing filename such as **· index.ts** or a stable number. Resolve collisions across all tasks before grouping or filtering. Keep private paths out of selectors.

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

## Selection, focus and spacing

Use the shared [FDO styles](../src/components/common/FdoTokens.module.css) on top of BlueprintJS v6. The rules apply to components that compose `tokens` and their descendants, including assistant portals. Other Blueprint surfaces retain their own behavior. Use the same FDO scope when adopting this design elsewhere.

| Anti-pattern | FDO treatment |
| --- | --- |
| Pale warning text on a tinted background, including orange on cream when the editor and assistant use different themes | Use the local FDO ink for message text. Reserve semantic color for icons, borders and subtle backgrounds. Require at least 4.5∶1 text contrast and 3∶1 icon contrast against the actual surface in both themes. |
| Left or right rails around a selected element, including a clipped Blueprint focus outline after a click | Use a tinted surface and stronger text for a selected row. Give the current section a single short underline. Expose selection with `aria-current`, `aria-selected` or `aria-pressed` as appropriate. |
| Text touching a divider, underline or focus ring | Give each section label 12 px of padding on both sides, a 32 px minimum target height and 4 px between targets. Leave 8 px between the control and the baseline. |
| A gear or other unexplained icon wrapping onto a line by itself | Keep one row of labeled sections. Reserve room for the active section and **More**. When the task rail is hidden, put **Memory & Knowledge** and **Agent settings** in the same disclosure with full names. |
| A timer button nested inside a tab | Position the timer beside the assistant tab, outside the tablist. VoiceOver can skip a nested control even when it receives keyboard focus. Give the timer its own name and describe the elapsed time without announcing each tick. |
| Globally suppressing focus, blurring a clicked element or drawing a second ring inside a field | Suppress Blueprint's outside outline only on pointer-focused controls matching `:focus:not(:focus-visible)`. Preserve text-entry focus. Keep one complete keyboard ring visible inside scroll boundaries, including in forced colors. |

Selection persists when focus moves. Keyboard focus follows the developer. Check both states with a click, Tab, Shift+Tab and the arrow keys in both color schemes. At 200% zoom, every action must still be reachable in the dock and companion window. On the editor tab strip, explicitly pass `disabled={false}` for enabled tabs so Blueprint v6 includes them in arrow navigation.

[See the compact navigation and labeled More menu at 200% zoom](assets/assistant/compact-navigation.png).

## Component reference

Import named components from [src/components/common](../src/components/common). Keep task identity, IPC, persistence and authorization in the host.

| Component | Contract |
| --- | --- |
| `FdoSectionGroup` | Group one subject with a title, optional Blueprint icon, 12 px inset and a visible boundary. A group can also use the heading of its embedded disclosure or summary. |
| `FdoSectionNav` | Pass a named navigation region, labeled items, current value, change handler and receiving document. Optional utilities appear under **More**. Set `--fdo-nav-utilities: 0` while the same destinations are visible in a sidebar. |
| `FdoIconButton` | Supply an action label and a Blueprint icon. Use pressed state for toggles. |
| `FdoField` | Wrap one labelable control. Source, help and error extend its description. Pass a visible label that matches the accessible name. |
| `FdoMarkdown` | Render partial streams literally. Format complete responses with raw HTML parsing disabled. |
| `FdoCodeBlock` | Highlight recognized languages, preserve source and contain overflow. Copy uses the containing window and reports failure. |
| `FdoVerificationSummary` | Supply a report for the current attempt. Use the compact link for navigation or the full results with expandable evidence. |
| `FdoActionBar` | Supply an accessible group label, scope, secondary actions and one primary action. Use sticky placement only when there is room to keep the guidance and focused controls unobscured. |
| `FdoOptionList` | Use `compact` for inline suggestions. Supply filtered options, a selected index and a selection callback. The input owns focus and keyboard handling. Connect it to the list and use `fdoOptionId` for the active descendant. |
| `FdoApprovalPanel` | Keep evidence and scope next to the action bar. The caller revalidates the permission and destination. |
| `FdoTaskStatus` | Render a text label and semantic tone. Pass the status of the owning task. |
| `FdoMetric` | Name the measurement, period and denominator. Preserve zero and identify unavailable data. |
| `FdoElapsedTime` | Show elapsed time without a click target or a live announcement on each tick. |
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

### Checking a release candidate

1. With VoiceOver enabled on macOS, confirm the current section is announced as a destination. At 200% zoom, open More, move to Agent settings and press Escape. Choose Learning analytics in Memory & Knowledge. Return to the task and confirm focus returns to More. Open Commands from the prompt, then press Escape to return to the prompt.
2. Select text in the companion, dock the task and type over the selection. Use `AssistantInput` for controlled fields that travel between documents. It recreates a field created in the companion on its first return to the editor so Monaco can track focus. A draft, request or approval must survive this move.
3. Open Live activity from the keyboard. Focus should land on its named Close button. Escape returns to the timer. An automatic opening leaves typing uninterrupted. Check the plugin guide and listen for the compatibility result before approving. Inspect native roles and focus separately from listening to the actual announcements.
4. To opt in to [the live Codex test](../tests/e2e/ai-assistant-codex.live.spec.js), use a signed-in Codex CLI and a production build. Run the command below from the repository root. It uses a disposable editor profile, sends one synthetic FinOps question, opens the request in Context, docks the answer and checks that workspace files stayed unchanged. It can consume provider quota.

```sh
FDO_LIVE_CODEX_ASSISTANT=1 ./node_modules/.bin/playwright test tests/e2e/ai-assistant-codex.live.spec.js --workers=1 --retries=0
```
