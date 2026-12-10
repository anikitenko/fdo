# service-monitor development guide

## Purpose and user flow
A service adapter, environment selector, loading feedback and results. Starts with labelled demo data.
This is the Service monitor starter. All service results and metrics are explicitly labelled demo data; no external requests or credentials are used.

## Modules and contracts
- /index.ts owns plugin metadata, lifecycle, registered backend handlers and declarative renderOnLoad bindings. Instantiate the plugin at module scope.
- /render.tsx renders the interface. Keep action selectors and accessible labels consistent with bindings.
- /logic.ts owns independently testable behavior. Service Monitor keeps its demo adapter here.
- /styles.css contains standard CSS (not SCSS). Import its default style map and register entries on one SDK DOM instance and finish with that same instance’s renderHTML.
- /text.ts escapes plain text before inserting it into HTML.
- /starter.test.ts tests behavior and emitted styles.
- /package.json declares index.ts as source and dist/index.cjs as the deployment artifact. Never replace source with compiled code.
- Preserve package.json fdo.compatibility: it declares the supported FDO, SDK and host API ranges. Widen ranges only after verifying the plugin on those versions; a successful local build does not test older hosts.




## SDK conventions
Use supported @anikitenko/fdo-sdk APIs. DOM builders return HTML strings, not browser elements. Backend handlers receive unknown input: validate it before use. renderOnLoad bindings run in the iframe, so callbacks must not rely on backend closure variables. Preserve all CSS style entries and register them through DOM.createClassFromStyle.

## Extending and validating
Run Tests, then Build / Compile in the IDE. These instructions do not claim any tests have run for this workspace.
To connect a real service, replace the demo adapter, declare the required capabilities, and use the current host network/auth contracts. Request endpoint scope and credentials explicitly; never hard-code secrets or send requests from render(). Keep demo mode available for tests.

