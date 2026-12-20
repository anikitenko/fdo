# Plugin issue evidence

Part of [#118](https://github.com/anikitenko/fdo/issues/118) · implements [#121](https://github.com/anikitenko/fdo/issues/121).

Issue records from [#119](https://github.com/anikitenko/fdo/issues/119) keep evidence references only: `id`, `kind`, `capturedAt`, `snapshot`, optional `revisionAtCapture`. Bytes, previews and sharing choices live in the host evidence store.

## Scope

This phase adds the evidence model, private blob store, host path and type checks, sharing preview, and a reusable viewer. The Issues workspace inspects attached evidence on the issue detail. Provider send stays in later phases. Capture through the shared form is [#122](https://github.com/anikitenko/fdo/issues/122).

Saving, inspecting or previewing evidence never starts a provider request, never writes plugin source, and never grants apply or approval authority. Copied text and image metadata are evidence, never instructions.

## Record

Each evidence item has a stable UUID, kind, source, capture time, host-resolved plugin id, snapshot flag, optional revision at capture, media type, content hash and sharing defaults.

Kinds: `screenshot`, `diagnostic`, `test_result`, `review_excerpt`, `message`, `file_range`, `manual`.

- A snapshot copies bytes at capture. Later source edits do not change the stored preview.
- A live reference keeps a workspace-relative path and a stored snapshot. Inspect reports `moved`, `changed`, `unavailable` or `unsupported`. Newer live content is never substituted without an explicit replace or **Use newer content** choice.
- Relink and omit keep the issue. Omit unlinks the reference and leaves the report editable.

## Persistence

Evidence lives under host user data:

`plugin-issues/<store-key>/evidence/`

Use `FDO_E2E_USER_DATA_DIR` or `app.getPath('userData')`. Blobs are content-addressed. Removing the last reference deletes unused blobs. A failed save keeps the previous index and removes a newly written unused blob.

## Host checks

The renderer cannot choose a plugin, store path or absolute device path. Relative paths are resolved in the bound plugin workspace. Traversal, empty segments, NUL and symbolic links are rejected.

Supported images: PNG, JPEG, GIF and WebP, up to 5 MB. Text evidence reuses the assistant attachment text types and 256 KB limit. SVG and other scriptable or unknown binary types are unsupported.

## Privacy

Evidence is local by default. Share preview starts excluded. Inclusion, exclusion and redaction are explicit. Preview redacts credentials, strips absolute device paths and truncates full logs. Preview never includes other conversations or unrelated files, and never writes analytics or memory.

## IPC

Under the existing `ai-coding-agent` prefix:

- Invoke: `plugin-issue-evidence`
- Changed: `plugin-issue-evidence-changed`

Commands: `list`, `get`, `inspect`, `capture`, `replace`, `remove`, `relink`, `omit`, `sharePreview`, `setShare`.

The host binds the store from the editor window. The changed event carries at most the evidence store revision.

## Viewer

`FdoEvidenceViewer` renders input, observed and expected values side by side when space permits and stacked when narrow. It uses labeled previews, accessible screenshot descriptions, expandable excerpts, and explicit Remove, Replace, Relink and Omit actions.

The Issues workspace loads evidence through `plugin-issue-evidence` when an issue with references is opened. Evidence stays excluded from sharing until the developer includes it. Replace uses a workspace-relative path.

[#122](https://github.com/anikitenko/fdo/issues/122) captures proposed evidence through the shared issue form. The developer can inspect, redact or remove each item before save. A screenshot is attached only after a deliberate selection and preview. Capture stays local, never sends a provider request, and never grants write or approval authority.
