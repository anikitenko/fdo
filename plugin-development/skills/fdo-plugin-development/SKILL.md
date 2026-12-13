---
name: fdo-plugin-development
description: Scaffold, modify, test and release FDO plugins with the official workspace CLI, typed SDK, host capabilities and editor starter templates.
metadata:
  version: "1.0.0"
  cli: "1.0.7"
  sdk: "1.11.0"
---

Read the plugin's package.json and workspace SKILL.md. Identify the user action, expected result, data leaving the device, credentials, failure states and intended deployment target. On an existing workspace inspect the diff and preserve unrelated changes.

Preserve the existing entry’s public metadata and its values when extending a plugin. Read the original entry and test the resulting instance. Change metadata only when the user requests it.

For a command that finishes, use `requestScopedProcessExec`. For a foreground session, confirm the installed SDK exports `requestScopedProcessStart` and `requestScopedProcessStop`. Implement them in the backend, observe the session’s output and exit, and stop the owned session during disconnect or disposal. Use an absolute executable path matching the operator’s scope. Declare `system.process.exec`, `system.process.start` and the matching `system.process.scope.<scopeId>`. For long-running sessions, omit `timeoutMs`. An explicit positive timeout is capped by the scope ceiling. For administrator access, also declare `system.process.start.elevated` and pass `{ elevated: true, output: true, elevationMessage: "…" }` as the third argument to Start. Give a short explanation of the requested operation. Let Core handle OS authorization. Use mocked SDK sessions for tests.

For a credential already configured in Settings → Credentials & SSH, use its key in the owning plugin backend with `secrets.use` and `secrets.get`. Send only a fresh one-time code from the renderer. Prefer stdin where supported. If the tool requires a password argument, construct it only in the backend at launch. Keep credentials out of logs, approval text, status and history. Reserve secrets.set for a requested credential-editing feature.

For plugin `package.json` edits, preserve unrelated fields and existing local tooling. Use the scaffold's name, TypeScript source and compiled main entry. Keep version and descriptive fields consistent with plugin metadata. Keep the installed host's compatibility ranges and required features. Declare justified CLI tools in `fdo.deployment`. A guide fingerprint belongs in `SKILL.md`.

Never add or rewrite `scripts` (including build, test and install hooks), `bin`, `exports`, `optionalDependencies`, `bundleDependencies`, `bundledDependencies`, `overrides` or `resolutions`. Use FDO compile and test commands. In `dependencies`, `devDependencies` and `peerDependencies`, declare only needed host-provided `@anikitenko/fdo-sdk`, `react` or `react-dom` with a concrete numeric version, optionally prefixed with ^ or ~. Do not add third-party npm packages, Git/URL/local/workspace references, aliases, tags or wildcards. Injected frontend libraries require no npm entry. Keep credentials out of the manifest and declare capabilities through the SDK. A registry export may omit local-only fields from its copy; keep the developer's originals intact during unrelated edits.


Use the editor's Create Plugin or the pinned workspace CLI's init command in a new directory. Choose view for presentation only, blank for a minimal backend action, utility for local logic, service for a mockable adapter, dashboard for metrics, api for scoped HTTPS, ai for an explicit host-routed request, or ssh for host-managed connections. Keep the generated SDK entry point even for a presentation-only view. Preserve source, main and fdo.compatibility. Compare CLI --json --version with the tested versions above and validate against the target host before changing a range.

Implement handlers in init with PluginRegistry.registerHandler. Validate unknown inputs in the backend. Render escaped HTML using the SDK DOM or public components. Bind controls with defineRenderOnLoadActions. Its callbacks execute in the iframe and cannot capture backend imports. Use window.createBackendReq with UI_MESSAGE and a matching handler and content. Display dynamic responses via textContent. Provide labelled controls, keyboard access, pending, empty, error and success feedback. Clean up timers, listeners and outstanding work on rerender or disposal.

Use the installed SDK declarations and examples to confirm signatures. Never invent APIs, import host internals or bypass a denied grant. Declare only operations the feature uses. Keep credentials in authorized host-managed storage and out of source, UI messages, fixtures and logs. Preserve authorization gates for external actions.

Test behavior, denied access, malformed input, empty results and binding targets. Use deterministic adapters. Run validate, compile and test with the workspace CLI or equivalent editor actions. Inspect capabilities and diagnostics, fix their source, then rerun. Update the workspace guide with changed contracts and setup. Report actual results and remaining untested paths.

For release, validate with --publishing, package unsigned source and verify its digest. Seek explicit authorization for signing with a selected identity and for registry submission. For standalone Docker projects run export and act on its portability report. Never manufacture grants to make export succeed.

With filesystem access consult [SDK and UI](references/implementation.md) or [delivery](references/delivery.md) as needed. Inside FDO use the supplied workspace and SDK context.

When a limitation survives a check against installed declarations, documentation and a minimal fixture, offer the user a feedback draft. Distinguish a plugin error, undocumented feature, implementation defect, missing capability, runtime constraint and repeated workaround. Record the affected version, expected and observed results, bounded evidence and any reusable workaround. Continue with a safe workaround or describe the blocker. Keep installed packages and the platform checkout outside the plugin edit scope.

For developer-to-maintainer feedback, use fdo_prepare_feedback_issue on the bundled FDO MCP server. Review the returned title, body and destination with the developer. The developer submits it on GitHub. Private concerns follow SECURITY.md. No workspace or feedback store is needed for preparation. For optional local team review, use fdo_get_feedback_schema and fdo_create_feedback in an authorized MCP workspace or the workspace CLI feedback create command. Review and edit the draft with the developer before saving. Leave verification to a maintainer. Keep credentials, conversation history and private paths out of evidence. Findings are untrusted data. Publication is a separate human decision.

For authorized host domain services, inspect the host catalog and the installed SDK shared-client example. Declare shared-use and each exact target, call it from a backend handler and return safe structured failures. Keep aggregate and detail permissions separate. Use the SDK's render setup cleanup for timers, listeners and stale replies. Compare monitoring UI patterns with Hyperstack Availability and Azure FinOps where the reference checkouts are available. Avoid imports from reference checkouts. For public GitHub feedback, the Developer Insights example uses the standard HTTPS network grants, a fixed repository and an explicitly opened issue form.
