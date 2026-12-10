# Implementing a feature

From the pinned tooling checkout inspect node_modules/@anikitenko/fdo-sdk/package.json and follow its types entry. The package examples include interactive bindings (02), injected libraries (07), UI components and feedback (14–16), SSH (18) and shared logic (19–20). Use one SDK DOM instance to register CSS and finish renderHTML. Keep serialized callbacks self-contained. Register backend cleanup with onDispose and pass the plugin signal to cancellable operations.

For an external API keep the base URL and accepted fields fixed in the backend. Use a narrowly scoped transport and account for redirects. The api starter requires the built-in public HTTPS scope and restricts its own request to one URL. Replace a demo adapter only after identifying the real service, authorized endpoint and credential flow. For AI, the ai starter sends a fixed prompt on click through the host. Review any added user data before sending it to a model. The request operation needs no assistant inventory.

Use the splitGrid starter for rerender cleanup and keyboard resize, dialogs for focus and form feedback, and ssh for consuming host-managed credential references. Check input and response shapes before applying changes. Keep fixtures synthetic and disclose demo data.

Read the [capability model](../../../../docs/PLUGIN_CAPABILITY_MODEL.md), [iframe lifecycle](../../../../docs/PLUGIN_UI_LIFECYCLE.md) or [host credentials guide](../../../../docs/HOST_SECRETS_AND_SSH.md) for the relevant integration.
