---
name: fdo-plugin-development
description: Scaffold, modify, test and release FDO plugins with the official workspace CLI, typed SDK, host capabilities and editor starter templates.
metadata:
  version: "1.0.0"
  cli: "1.0.7"
  sdk: "1.9.2"
---

Read the plugin's package.json and workspace SKILL.md. Identify the user action, expected result, data leaving the device, credentials, failure states and intended deployment target. On an existing workspace inspect the diff and preserve unrelated changes.

Use the editor's Create Plugin or the pinned workspace CLI's init command in a new directory. Choose view for presentation only, blank for a minimal backend action, utility for local logic, service for a mockable adapter, dashboard for metrics, api for scoped HTTPS, ai for an explicit host-routed request, or ssh for host-managed connections. Keep the generated SDK entry point even for a presentation-only view. Preserve source, main and fdo.compatibility. Compare CLI --json --version with the tested versions above and validate against the target host before changing a range.

Implement handlers in init with PluginRegistry.registerHandler. Validate unknown inputs in the backend. Render escaped HTML using the SDK DOM or public components. Bind controls with defineRenderOnLoadActions. Its callbacks execute in the iframe and cannot capture backend imports. Use window.createBackendReq with UI_MESSAGE and a matching handler and content. Display dynamic responses via textContent. Provide labelled controls, keyboard access, pending, empty, error and success feedback. Clean up timers, listeners and outstanding work on rerender or disposal.

Use the installed SDK declarations and examples to confirm signatures. Never invent APIs, import host internals or bypass a denied grant. Declare only operations the feature uses. Keep credentials in authorized host-managed storage and out of source, UI messages, fixtures and logs. Preserve authorization gates for external actions.

Test behavior, denied access, malformed input, empty results and binding targets. Use deterministic adapters. Run validate, compile and test with the workspace CLI or equivalent editor actions. Inspect capabilities and diagnostics, fix their source, then rerun. Update the workspace guide with changed contracts and setup. Report actual results and remaining untested paths.

For release, validate with --publishing, package unsigned source and verify its digest. Seek explicit authorization for signing with a selected identity and for registry submission. For standalone Docker projects run export and act on its portability report. Never manufacture grants to make export succeed.

With filesystem access consult [SDK and UI](references/implementation.md) or [delivery](references/delivery.md) as needed. Inside FDO use the supplied workspace and SDK context.
