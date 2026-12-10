# FDO Plugin Development Toolkit

Pin this FDO tooling checkout to a reviewed commit and keep it separate from your plugin workspace. The [development skill](skills/fdo-plugin-development/SKILL.md) records the toolkit release and exact tested CLI and SDK pair. Older plugins retain their declared compatibility ranges. Use a matching tooling release if validation reports an incompatible SDK.

## Start a workspace

From the tooling root with Node 24, install the locked dependencies and build the workspace CLI. Choose a template using the launcher's help.

```sh
npm ci --ignore-scripts --no-audit
node scripts/build-workspace-cli.cjs
cli="$PWD/dist/cli/fdo.cjs"
node "$cli" --json --version
node "$cli" init --help
node "$cli" --json init ../release-monitor --template service
```

Open the generated directory in your IDE. Give Codex or Claude Code the absolute path to the toolkit SKILL.md, the launcher path and the feature requirements. Ask the agent to follow the workspace AGENTS.md and report validation, compilation and test results. For recurring sessions reference the same skill path in existing agent configuration. Keep the pinned checkout accessible so relative reference links resolve.

In FDO open Settings → AI Extensions, import the toolkit SKILL.md or select the bundled skill from local discovery, enable it and assign it to a Codex coding assistant. Imported instructions are a snapshot. Reimport after upgrading the toolkit. FDO supplies the main instructions and the editor workspace guide. External file access is unnecessary for this mode.

For software factories, run the same launcher with --json, check its exit status before reading data and retain the source package digest. The [CLI contract](../docs/WORKSPACE_CLI.md) covers workspace validation, packaging, authorized release and Docker export.

## Contribute

Add a starter to the shared [template catalog](../src/utils/plugins/authoring/pluginTemplateCatalog.js) and editor generator. Include tests in the generated plugin for behavior and UI bindings, with fake inputs for external dependencies. Keep compatibility in the generated manifest. Explain each capability in the workspace guide. When updating the SDK or CLI, review the declarations and examples, update skill metadata, and run the toolkit and template suites in the workspace CLI workflow.

To reproduce the deterministic checks after building the launcher, run the following from the tooling root.

```sh
npm run test:unit -- --runInBand tests/unit/plugin-development-toolkit.test.js tests/unit/plugin-starter-templates.test.js tests/unit/cli-scaffold.test.js tests/unit/ai-extensions-ipc.test.js tests/unit/live-ui-static-preview.test.js
node scripts/build-web-export-assets.cjs
node --test tests/cli/workspace-cli.test.cjs
```

External agents can also use the [local FDO MCP server](../docs/PLUGIN_MCP_SERVER.md) for toolkit discovery and scoped starter operations.

For the reference plugin, IDE handoff, factory stages, provider setup and protected release workflow, see [Developing an FDO plugin outside the editor](../docs/EXTERNAL_PLUGIN_DEVELOPMENT.md).
