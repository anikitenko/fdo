# Service monitor

Choose staging or production and refresh to see the demo API and worker status. Staging shows a worker in maintenance. The adapter runs in the plugin backend and needs zero capabilities or credentials. The environment selection applies to the current request.

Copy this directory, including hidden files, to the root of a Git repository. Install the pinned FDO tooling in a sibling checkout. From the plugin directory run these commands with Node 24, setting FDO to the absolute tooling checkout path.

```sh
cli="$FDO/dist/cli/fdo.cjs"
node "$cli" --json validate .
node "$cli" --json compile .
node "$cli" --json test . --timeout 30
node "$cli" --json validate . --publishing
```

The included GitHub workflow runs these checks and uploads an unsigned archive with its digest. Review the source diff and the workflow before merging. After accepting the exact revision, a release owner may authorize signing on a protected runner and separately consent to publication in the registry. See docs/EXTERNAL_PLUGIN_DEVELOPMENT.md and docs/examples/plugin-release.yml in the pinned tooling checkout for setup. Read AGENTS.md and SKILL.md before editing.
