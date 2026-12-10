# Validate and deliver

From the pinned tooling checkout set cli to the absolute path of dist/cli/fdo.cjs and work to the absolute plugin directory.

```sh
node "$cli" --json validate "$work"
node "$cli" --json compile "$work"
node "$cli" --json test "$work"
node "$cli" --json validate "$work" --publishing
node "$cli" --json package "$work" -o source.zip
```

Inspect data.capabilities for unexpected or inconclusive requests. Use a fresh output path on retries. Pass the returned SHA-256 to verify. A matching digest establishes integrity. Registry distribution also requires a trusted publisher identity. Perform authorized signing with the installed desktop CLI and review submission in the registry account.

Build the optional export assets before running export. A headless export begins with zero grants. Resolve portability blockers in a reviewed desktop installation for plugins that need grants. Treat missing provider configuration as an actionable deployment requirement.

See the [CLI commands and failure codes](../../../../docs/WORKSPACE_CLI.md), [signing procedure](../../../../docs/REGISTRY_SIGNING.md) and [Docker export guide](../../../../docs/WEB_APPLICATION_EXPORT.md).

At this toolkit version, ssh, gitSsh and splitGrid are desktop development starters. Registry preflight rejects browser globals in their separate UI helper modules and the Git starter's platform detection import. Their local builds and tests can succeed while packaging is blocked. For a distributable plugin choose a publication-tested starter or adapt the source and pass registry preflight. The registry also rejects reserved example IDs, so select a distinctive package name before packaging.
