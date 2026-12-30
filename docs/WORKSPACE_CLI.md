# FDO workspace CLI

The Node host runs the existing FDO command parser, starter templates, compiler, test runner and registry source checks on a filesystem workspace. It needs no display, desktop profile or OS signing identity. Pin the FDO tooling checkout to a reviewed commit and install its lockfile on the operating system that will run the CLI. Keep the tooling checkout separate from the plugin checkout.

## Install

From the FDO tooling checkout, using Node 24 and npm:

```sh
npm ci --ignore-scripts --no-audit
node scripts/build-workspace-cli.cjs
node dist/cli/fdo.cjs --json --version
# Optional standalone application export assets
node scripts/build-web-export-assets.cjs
```

Keep the checkout's node_modules and dist directories together. The lockfile installs the SDK and native esbuild package used by this CLI. Compiler inputs are the plugin's virtual source files and host-provided modules. Workspace package scripts and npm lifecycle hooks do not run. A plugin project can separately install locked development dependencies for its own tools.

## Commands

In the examples, `cli` is the absolute path to the generated Node launcher.

```sh
cli="$PWD/dist/cli/fdo.cjs"
work="$PWD/../release-console"
node "$cli" --json init "$work" --name release-console --display-name "Release Console"
node "$cli" --json validate "$work" > validation.json
node -p "JSON.stringify(require('./validation.json').data.capabilities)"
node "$cli" --json compile "$work"
node "$cli" --json test "$work" --timeout 30
node "$cli" --json validate "$work" --publishing
node "$cli" --json package "$work" --output source.zip > package-result.json
digest=$(node -p "require('./package-result.json').data.sha256")
node "$cli" --json verify source.zip --sha256 "$digest"
node "$cli" --json export "$work" --output application.zip --port 8080
```

| Command | Output and conditions |
| --- | --- |
| `init <path> [--name <id>] [--display-name <title>] [--template <name>]` | Creates the editor starter in a new or empty directory. See `init --help` for available templates. Returns created paths. |
| `validate <path>` | Builds in memory, checks metadata and compatibility, and reports source, entry point, requested capabilities and warnings. A null capability list means static inspection was inconclusive. |
| `validate <path> --publishing` | Applies registry preparation and static source/security checks. Returns validation errors, proposal and preparation notes. |
| `compile <path>` | Writes the CommonJS bundle at the validated manifest output, normally dist/index.cjs. Returns the absolute destination and compatibility data. |
| `test <path> [--timeout <seconds>]` | Runs bundled node:test files from a temporary copy. Returns file names, individual results, success, skipped status and captured output. Missing tests fail. The test timeout accepts 1–3600 seconds. Combined test stdout and stderr over 2 MiB terminates the test process with a failed result. |
| `package <path> -o <new.zip>` | Creates an unsigned development source ZIP after registry source preflight. Returns path, byte count, SHA-256, signing status and preflight report. It excludes generated code and common credential files. Use .fdoignore for local files such as .github/ in plugin repositories. |
| `verify <file> --sha256 <hex>` | Checks exact bytes against the caller's expected digest. Use an independently trusted digest when verifying a download. |
| `verify <file> --sha256 <hex> --certificate <public-chain.pem> --root <trusted-root.pem>` | Additionally checks the source ZIP structure, complete signed file inventory, leaf-first certificate chain, code-signing usage and RSA signature. Supply the expected publisher and root from a trusted channel. Offline verification cannot establish current revocation or publication status. |
| `export <path> -o <new.zip> [--port <port>]` | Creates the standalone application and Docker project using the desktop converter. Requires the generated export assets and policy-accepted source. The Node host starts with zero approved grants. Use the desktop's reviewed installation for exports requiring capability grants or shared-provider bindings. |
| `--version`, `--help`, `<command> --help` | Reports tool versions or command syntax. With JSON, version includes both CLI and SDK. |

Output paths are relative to the caller's working directory unless absolute. Create output directories in advance. Packaging and export require a new file on a filesystem supporting hard links.

## Automation contract

Pass `--json` to receive one UTF-8 JSON object on stdout. Stdin is closed. Check process status before consuming data. Successful operations and completed validation/test failures include `command` and `data`. Exceptions include `error.code` and `error.message`. The Node host adds `schemaVersion: 1`. Readers should accept additional fields within a schema version. The installed desktop CLI retains its original JSON envelope. [JSON Schema](../contracts/workspace-cli-v1.schema.json)

| Exit | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Command failed, including invalid workspace, failed tests, checksum mismatch or existing output |
| 2 | Invalid command syntax or launcher configuration |
| 124 | Overall deadline expired |
| 130 / 143 | Interrupted by SIGINT / SIGTERM on platforms delivering these signals |

Use `FDO_TIMEOUT_MS` for the whole process tree (default 300000, maximum 2147483647). Use `FDO_LOG_LEVEL=info` for host diagnostics on stderr, `error` for the default, or `quiet` to suppress worker diagnostics. JSON output is limited to 8 MiB. The launcher removes credential-bearing environment variables before launching the workspace host and redacts known secret values and common token formats from output. Keep secrets outside source and test fixtures. Use isolated CI runners for third-party code. Node permission controls restrict filesystem access and child process creation in tests. Native code, untrusted dependencies and hostile workloads require OS-level isolation.

## CI and release

The matrix workflow builds the pinned tooling, scaffolds a representative workspace, validates, compiles, tests, inspects capabilities, packages, checks integrity and uploads artifacts with read-only repository permissions. For an external plugin repository, check out the pinned FDO tooling into a separate directory and point the commands at the plugin checkout. Use the reported destination to upload a compiled bundle if required. [CI reference](../.github/workflows/plugin-workspace-cli.yml)

The release example is a separate manually dispatched workflow for a plugin repository. Configure required reviewers on the plugin-release environment, restrict deployments and runner access to trusted protected main, and provision a dedicated release runner with the installed desktop CLI and a registry-issued developer identity in OS-protected storage. Store only its public selector in the environment variable configuration named FDO_CERTIFICATE_SELECTOR. Keychain access can require the runner owner. Never run pull-request jobs on this runner. [Release workflow example](examples/plugin-release.yml)

`fdo sign list` reports selectors. `fdo sign archive <workspace> --certificate <selector> --output <new.zip>` checks and signs the source with that identity. Upload the signed archive through the authenticated registry account, review metadata and consent to publication there. The repository defines no unattended publication endpoint or scoped upload token. The production registry checks account ownership, signature and live status. Keep these operations in the release environment. [Registry signing](REGISTRY_SIGNING.md) · [Registry protocol](REGISTRY_PROTOCOL.md)

## Troubleshooting

- **UNSUPPORTED_SDK** — inspect the declared SDK dependency and compatibility range. Install the compatible pinned tooling or update and retest the plugin.
- **PUBLISHING_CHECK_FAILED** — inspect the findings, fix the source or exclude local-only files in .fdoignore, then retry validation with --publishing.
- **EEXIST** — choose a fresh artifact name, especially on CI retries.
- **CHECKSUM_MISMATCH / INVALID_SIGNATURE** — retrieve the trusted digest, publisher chain and archive from the same approved release.
- **EXPORT_BLOCKED** — review the converter's reported capability or portability blockers. Missing runtime assets require the optional asset build during installation.
- **HOST_ERROR** — rerun with FDO_LOG_LEVEL=info. Confirm that dependencies were installed for this OS and architecture, rebuild the launcher, and check both versions.
- **TIMEOUT** — inspect test output and per-test timeouts before increasing the overall deadline. A cancellation racing an artifact commit can leave a complete output. Verify its checksum before retrying.

The headless feedback command group accepts bounded observation files or stdin for create, import and validate. Use feedback --help for the full inventory. [Developer feedback, review and issue submission](DEVELOPER_FEEDBACK.md)

Use the same private absolute profile across desktop and CLI. The launcher resolves `FDO_FEEDBACK_STORE` or the user's `~/.fdo-feedback` before filtering the child environment. Explicit `feedback --store DIRECTORY` takes precedence. The portable v1 file does not transfer publication reservations. A persistent MCP server must be pointed at the same store explicitly and cannot approve publication.

For an independently confirmed or accepted observation, `feedback issue-preview ID --repo anikitenko/fdo --purpose lookup` prepares a local preview. Inspect the action and use its five-minute `approval` only for that exact action. The [operator guide](DEVELOPER_FEEDBACK.md#cli-approval-and-recovery) covers lookup, linking, submission and reconciliation. Inspect pending status before any further action. Never clear a pending reservation by switching stores or restoring a backup.

The feedback store defaults to ~/.fdo-feedback. For feedback commands, an explicit --store takes precedence over FDO_FEEDBACK_STORE. Use `--shared-project PROJECT` (or `--shared-project -` for the unassigned bucket) to export a project-scoped overview. Developer Insights separately reads public GitHub issues on request. [Plugin guide](../examples/developer-insights/README.md)
