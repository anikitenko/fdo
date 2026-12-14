# Desktop Studio development guide

## Purpose and user flow
Choose one configured Codex coding assistant and assigned desktop MCP server, start an application session, and send requests. Keep the accessible autocomplete, quick picks and application list in sync with the editable target and the Terminal, Excel and PowerPoint starters. Match built-in suggestions and open session targets locally and preserve custom titles. Accept multiline requests directly. Starter buttons are optional. Only the host can approve a session. Keep permission for requested screenshots separate from text-only approval. Reset approval by cancelling the idle session handle. Core owns the temporary keyboard shortcut for every Allow once panel, including app launches and switches. Never register approval shortcuts in the iframe. Keep interaction opt-in. Keep dialog matching and double-click support independent of the application. Core retains approved failed requests for same-session retries. Never replay input from the conversation. Leave coordinate approval and target verification to Core. Preserve independent drafts, cancellation and disclosure before sharing images.

## Modules and contracts
- /index.ts declares the AI and desktop grants, instantiates the SDK plugin and binds /render.tsx to /view.ts.
- /render.tsx and /styles.css define the layout. /view.ts runs inside the iframe. Render assistant Markdown with text nodes and fixed elements, highlight fenced code with host Highlight.js, keep HTML and external content inert and clean up polling and sessions on disposal.
- The iframe calls the plugin handler desktop.session. The backend uses SDK 1.15 listAIDesktopChoices and openAIDesktopSession and retains one handle per conversation until close or disposal. Operations are list, open, send, status, cancel and close. Only Core can select a server, authorize a turn, dispatch a tool or provide activity counts. Core owns one stdio connection per session after approval. Keep bridges, tool budgets, element references, and snapshots scoped to a single turn. The status response includes host step labels, start timestamps and an end timestamp when finished. Keep command text, window contents and tool arguments out of the step history. Clear timers on completion and disposal. Never persist prompts or pass credentials through this API.
- /studio.test.ts checks the rendered controls. Core tests cover authorization, action review, context isolation and a real iframe deployment. See README.md for server prerequisites.
- /package.json declares index.ts as source and dist/index.cjs as the deployment artifact. Never replace source with compiled code.

## Plugin package.json
Plugin /package.json is the source manifest. Edit only fields required by the task. Preserve unrelated metadata and existing local tooling. A SKILL.md fingerprint update alone requires no package edit.
For a new plugin use the FDO scaffold: name, source (index.ts), main (dist/index.cjs), and fdo.compatibility from the installed host. Keep entry paths inside the plugin. Preserve existing entries unless changing the entry is requested. Optional version must match plugin metadata. Keep author, description, fdo.displayName, fdo.icon and fdo.category consistent with the plugin.
Preserve declared FDO/SDK/API ranges and required features. Declare necessary deployment tools under fdo.deployment using the host catalog. Use fdo.publishing.omitPackageFields only for supported export cleanup. Declare plugin capabilities in source and obtain grants through the host.
Only declare needed host-provided packages in dependencies, devDependencies, peerDependencies: @anikitenko/fdo-sdk, react, react-dom. Use a numeric x.y.z version, optionally with a prerelease and ^ or ~. Do not add third-party packages, latest, wildcards, Git/URL/file/workspace references or npm aliases. Use the injected frontend libraries without npm dependencies.
Never introduce or rewrite these fields in an AI plugin edit: scripts, bin, exports, optionalDependencies, bundledDependencies, bundleDependencies, overrides, resolutions. This includes npm start, build, test, preinstall and postinstall scripts. Use FDO compile/test tooling. Do not add credentials, grants or SDK fingerprints to the manifest. Leave host, installed SDK and generated export manifests outside the plugin edit.

## SDK conventions
Use supported @anikitenko/fdo-sdk APIs. DOM builders return HTML strings, not browser elements. Backend handlers receive unknown input: validate it before use. renderOnLoad bindings run in the iframe, so callbacks must not rely on backend closure variables. Preserve all CSS style entries and register them through DOM.createClassFromStyle.

## Extending and validating
Run FDO CLI validate, test and compile. Also run tests/unit/plugin-desktop-sessions.test.js and tests/e2e/desktop-studio.spec.js in Core when changing the protocol or permissions.
Keep tests meaningful when changing behavior and preserve unrelated functionality.
