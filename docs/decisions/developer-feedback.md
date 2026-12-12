# Local developer feedback and independent review

FDO owns the versioned observation format so a checkout, the workspace CLI, an MCP client and a future issue tracker can exchange the same evidence. Issue fields, labels and tokens belong to destination adapters. Git worktrees and plugin installations have separate lifetimes from findings. A private, account-owned SQLite database therefore uses the same built-in driver as desktop observability without sharing its schema, profile secrets or retention policy.

Importing a report grants no verification authority. The receiving maintainer reproduces it against a fixture or reviews supporting evidence before changing local status. Counting repeated observations preserves friction signals but cannot establish independent verification. Correcting a group changes the local relationship and keeps each observation intact.

Diagnostic collection and publication are separate because collecting local versions, reading a report and sending its contents have different audiences and authorization requirements. The CLI supports bounded snapshots and a digest of an exact issue preview. The default MCP process has session-only artifact access. An operator can enable project-scoped store access at process launch. An assistant can suggest an editable finding through its existing skills. No change to Guard, signing or runtime grants is required.

After review, a maintainer links the observation to normal platform development, tests a fix, releases it, updates authoring guidance and records regression verification. Platform feedback carries no authority to run a command, modify the SDK or schedule work.

## Developer feedback on GitHub

The maintainer triages public plugin feedback in GitHub Issues. The versioned CLI and MCP observation contracts remain available for private team review. Developer Insights reads the public repository directly with the SDK’s HTTPS capabilities. Only an explicit load or discussion action requests data. A label identifies feedback across title edits. The plugin has no local store selection, host feedback service or polling timer. A GitHub issue’s state describes its public workflow.

The plugin and GitHub issue form share field IDs. The developer edits locally, then explicitly opens the prefilled URL in their browser and submits using their own GitHub identity. The URL contains the entered fields. Security reports use the private reporting policy. The [earlier SDK gap report](../examples/feedback/live-service-finding.json) documents a private-store prototype.

Desktop distributions include the same stdio server and version-matched toolkit resources as the source launcher. Using the installed executable avoids a second dependency installation and gives clients a process they can stop when the session ends.
