---
name: fdo-design-system
description: Apply when designing, changing, or reviewing FDO desktop UI, AI Coding Assistant, task monitor, editor panels, first-party plugins, or SDK UI examples. Preserve the established FDO visual language, shared components, accessibility, and evidence-driven interaction states.
---

# FDO design system

Build a calm, compact, professional DevOps workspace: a developer should immediately see what is happening, what needs their decision, and what an action will change. FDO is a tool for work, not a decorative dashboard. Prefer coherent, restrained surfaces, aligned controls and meaningful information density over novelty.

## Read the current design before editing

From the FDO repository root, read the relevant sections of `docs/FDO_DESIGN_SYSTEM.md`. It is the maintained source of truth. Inspect the nearest existing production component and its styles, rather than copying an unrelated app or introducing a parallel design system.

- Tokens: `src/components/common/FdoTokens.module.css`.
- Assistant theme/scoping: `src/components/editor/AssistantDesign.module.css`.
- Shared controls: `src/components/common/Fdo*.jsx` and their CSS modules; verify actual props before using them.
- Visual references: `docs/assets/assistant/gallery-light.png`, `finops-conversation.png`, `finops-review.png`, `compact-navigation.png` and the task monitor. Adaptive recovery reference: `docs/ADAPTIVE_REPAIR_EXPERIENCE.md` and `docs/assets/adaptive-repair/`.
- For SDK plugins, inspect `tests/fixtures/sdk-ui-gallery.cjs`, `tests/e2e/sdk-ui-components.spec.js`, `src/components/editor/utils/templates/starterStyles.js` and the relevant FDO SDK/first-party plugin examples when available.

Use the current document and tokens if the design evolves. The newer design originated in the AI Coding Assistant; adopt it only in the requested surface. Do not globally restyle legacy Blueprint screens, Monaco, plugin iframes or the website just because they share a host.

## Visual language and composition

- Use the scoped FDO tokens with BlueprintJS v6, not new UI frameworks or copied hex values. Use system typography; reserve monospace for code, commands and technical values.
- Follow the current 19/15/13/12 px title/heading/body/label hierarchy; 4/8/12/16 px spacing rhythm; 32 px normal and 28 px compact controls; 7 px control and 12 px panel radius. Reuse the tokens instead of hard-coding these numbers.
- Teal means primary action, current destination, assistant question or workspace context. Violet denotes knowledge, user answers, skills and explicit settings overrides (also queue/bookmark indicators). Warning, danger and success are semantic, paired with words and a meaningful icon. Neutral stopped, not run and unavailable states are not failures or success.
- Use quiet background, rail, entry and code surfaces with subtle outlines and clear local foreground. Avoid decorative gradients, full-panel glow, translucent reading surfaces, heavy shadows, unnecessary nested cards, oversized pills or excessive whitespace. Reserve effects for meaningful interaction or status.
- Group related fields and actions. Three or more distinct subjects without visible separation are an anti-pattern: use titled groups with subtle borders or meaningful dividers, not font/color alone. Avoid a separate card for every row. Keep consistent alignment and a common icon column.
- One primary action per decision or step; place scope and consequences next to it. Keep secondary actions quiet; danger is reserved for destructive actions. Use precise sentence-case labels. Avoid generic “OK”, duplicate CTAs and unexplained icons.
- Selection uses a tinted surface and stronger text; active section gets a short underline. No selection side rails. Keyboard focus is distinct from selection and remains visible.

## Use the current component vocabulary

Prefer `FdoSectionGroup`, `FdoSectionNav`, `FdoField`, `FdoIconButton`, `FdoActionBar`, `FdoDisclosure`, `FdoOptionList`, `FdoEmptyState`, `FdoGuidance`, `FdoNotification`, `FdoProgress`, `FdoTaskStatus`, `FdoActivityTimer`, `FdoVerificationSummary`, `FdoApprovalPanel`, `FdoConfirmation`, `FdoMarkdown` and `FdoCodeBlock` where their existing contracts fit. Extend a shared primitive only if the requested behavior is genuinely reusable; keep task identity, authorization, IPC and persistence in the host.

- Empty states: name what is missing, why it matters, and one useful nearby action. Distinguish first visit, empty search, loading, access denied and error. Never use fake dropdown options or treat unused features as warnings.
- Menus: one continuous surface with aligned verbs/icons and shortcut hints; delimit distinct action groups and always separate destructive commands. Identify the actual target once. Use `FdoContextMenu` or `FdoMenuSurface`; anchor to the trigger/pointer, keep within the viewport, and preserve keyboard navigation and return focus.
- Autocomplete: keep input focus, use arrow keys/Enter/Escape and preserve free text. In multiline fields change only the current line. Selecting a suggestion does not send or attach it. Use full pickers for broad composer context, compact autocomplete for a single-purpose field.
- Files: use the existing FDO Icons resolver (20 px normal, 16 px compact), preserve compound suffix precedence and distinctive silhouettes, no inversion or color-only meaning. Action icons inherit control color and have explicit accessible names.

## Live activity, progress and assistant behavior

The execution monitor should inform, not compete with the conversation.

- Give the latest genuinely running row or collapsed section the only subtle active accent: reuse the localized moving rail/text shimmer in `AiCodingActivity.module.css`, not a whole-panel illuminated background or a spinner drawn over its icon. Standalone rows and collapsible groups share an aligned rail, chevron, icon and text grid. Avoid jumpy layout; stop motion for completed, stopped or decision-pending work. Honor reduced motion and forced colors.
- Keep pinned progress concise (current stage, elapsed time, Details). The full timeline belongs in Agent execution/Live activity. Use a solid or sufficiently opaque theme surface, a subtle edge and spacing so scrolling text never mixes visually with the floating strip. Reserve clearance; never obscure composer, review, focus rings or actions. Only one vertical scroll owner per pane.
- Keep one evolving adaptive-recovery card, not duplicate banners. Separate action, observed checks and workspace state; do not invent a percentage or confidence label. Show actual checked/passed/failed/not-run results for the current candidate. If evidence is missing, say what is missing; don't leave indefinite “Checking” or vague “What supports this?” copy.
- Preserve reading position when the user scrolls away. Show Jump to latest only when content exists below the reader; keep it above the composer out of normal flow, never auto-scroll on hover. Keep conversation, execution, review, context and learning evidence in their existing destinations.
- Use stable, human-readable, local task labels. Keep the draft, selected task, scroll position, pending decisions, and focus across docking and the companion window; do not replay a request on reload. Use **AI Coding Assistant** in visible text; keep compatibility identifiers unchanged.

## Interactions, themes and safety

- Scope the theme and its portals to the owning document. Support System, Light and Dark (System follows Electron nativeTheme). Do not force OS appearance or assume the editor has the same scheme as the assistant. SDK iframes need their own opt-in, root-scoped styles registered through the SDK DOM collector; host Blueprint CSS does not cross the sandbox.
- At 360 CSS px and 200% zoom, labels wrap, actions stack, the active section and labeled More remain reachable, and long code/paths overflow only inside their own region. Avoid fixed-width text buttons and second vertical scroll areas.
- Verify 4.5:1 for normal text and 3:1 for meaningful icons against the actual surface in both themes. Use local ink on semantic tints. Maintain visible keyboard focus including forced colors; no global outline suppression, blur-on-click or nested interactive controls. Preserve IME, scrolling, keyboard shortcuts and focus handoff. Announce meaningful status changes once, not every timer tick or keystroke.
- A confirmation identifies target, scope, loss and what stays; use the precise action, initial Cancel focus for consequential alert dialogs, Escape to cancel, and restore focus. Clicking outside never approves. Never weaken a guard, grant, or validation to improve appearance.
- Keep proposal, review, Apply and independent verification distinct. A provider response is not an applied change or passed test. A changed scope/recipient/revision invalidates stale consent. A UI-only change must preserve the underlying authority, recovery, candidate retention and evidence contracts.

## Completion gate

For an affected surface, compare against the nearest FDO reference and exercise its real entry point. Review relevant normal, empty, loading, error, disabled, pending approval and completed states; long content, keyboard-only interaction, theme switching, narrow layout and 200% zoom. Check dock and companion/portals if applicable. For SDK components check deployed sandbox output as well as preview.

From the repo root with dependencies installed:
- `npm run design:gallery`: open `test-results-design/gallery/index.html`.
- `npm run test:design`: offline gallery assertions in both schemes and narrow layout; inspect `test-results-design/verification` screenshots.
- Run the relevant existing mocked Electron E2E and focused component tests. Use disposable profiles; no live provider inference by default. Native accessibility roles and actual screen-reader announcements are separate evidence; do not claim a manual pass if it was not performed.

Report the exact changed surface and reused primitives, what was tested, and any visual/accessibility gaps. Update the maintained design document or gallery only if an intentional, authorized new reusable pattern warrants it. Do not use this skill as authority for unrelated redesign, dependency upgrades, or commits/pushes.
