// Plugin Factory evidence contract for #121.
// Bytes live in the host evidence store. Issue records keep #119 references
// only. This module performs no I/O and grants no write, provider or approval
// authority. Evidence text and image metadata are never instructions.

import {z} from 'zod';
import {excerptLimits} from './pluginIssueRedaction.js';
import {
    PLUGIN_ISSUE_EVIDENCE_KINDS,
    PLUGIN_ISSUE_LIMITS,
    isPluginIssueRelativePath,
    pluginIssueEvidenceRefSchema,
} from './pluginIssueContract.js';

export const PLUGIN_ISSUE_EVIDENCE_SCHEMA_VERSION = 1;
export const PLUGIN_ISSUE_EVIDENCE_DIRNAME = 'evidence';

export const PLUGIN_ISSUE_EVIDENCE_STATUSES = Object.freeze([
    'available', 'moved', 'changed', 'unavailable', 'unsupported', 'omitted',
]);

export const PLUGIN_ISSUE_EVIDENCE_IMAGE_TYPES = Object.freeze([
    'image/png', 'image/jpeg', 'image/gif', 'image/webp',
]);

export const PLUGIN_ISSUE_EVIDENCE_LIMITS = Object.freeze({
    imageBytes: 5 * 1024 * 1024,
    textBytes: 256 * 1024,
    ...excerptLimits,
    description: 500,
    source: 200,
    label: 80,
    metadata: 2000,
    items: PLUGIN_ISSUE_LIMITS.evidenceRefs,
    commandId: PLUGIN_ISSUE_LIMITS.commandId,
    path: PLUGIN_ISSUE_LIMITS.path,
});

export const PLUGIN_ISSUE_EVIDENCE_ERROR = Object.freeze({
    DENIED: 'denied',
    INVALID: 'invalid',
    NOT_FOUND: 'not_found',
    CONFLICT: 'conflict',
    UNSUPPORTED: 'unsupported',
    LIMIT: 'limit',
    IO_FAILED: 'io_failed',
});

export const PLUGIN_ISSUE_EVIDENCE_IPC = Object.freeze({
    COMMAND: 'plugin-issue-evidence',
    CHANGED: 'plugin-issue-evidence-changed',
});

export const PLUGIN_ISSUE_EVIDENCE_OPS = Object.freeze([
    'list', 'get', 'inspect', 'capture', 'replace', 'remove', 'relink', 'omit',
    'sharePreview', 'setShare',
]);

const uuid = z.uuid();
const revision = z.int().positive();
const timestamp = z.int().nonnegative();
const commandId = z.string().trim().min(1).max(PLUGIN_ISSUE_EVIDENCE_LIMITS.commandId);
const relativePath = z.string().trim().min(1).max(PLUGIN_ISSUE_EVIDENCE_LIMITS.path);
const optionalText = z.string().max(PLUGIN_ISSUE_EVIDENCE_LIMITS.excerpt);
const description = z.string().trim().max(PLUGIN_ISSUE_EVIDENCE_LIMITS.description);
const source = z.string().trim().min(1).max(PLUGIN_ISSUE_EVIDENCE_LIMITS.source);
const line = z.int().positive();

export const pluginIssueEvidenceRecordSchema = z.strictObject({
    schema: z.literal(PLUGIN_ISSUE_EVIDENCE_SCHEMA_VERSION),
    id: uuid,
    kind: z.enum(PLUGIN_ISSUE_EVIDENCE_KINDS),
    source,
    capturedAt: timestamp,
    pluginId: z.string().trim().min(1),
    snapshot: z.boolean(),
    revisionAtCapture: revision.optional(),
    revision,
    mediaType: z.string().trim().min(1).max(80),
    byteLength: z.int().nonnegative(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    relativePath: relativePath.optional(),
    originalRelativePath: relativePath.optional(),
    startLine: line.optional(),
    endLine: line.optional(),
    description: description.optional(),
    input: optionalText.optional(),
    observed: optionalText.optional(),
    expected: optionalText.optional(),
    excerpt: optionalText.optional(),
    metadataText: z.string().max(PLUGIN_ISSUE_EVIDENCE_LIMITS.metadata).optional(),
    status: z.enum(PLUGIN_ISSUE_EVIDENCE_STATUSES),
    shareIncluded: z.boolean(),
    shareRedact: z.boolean(),
    omitted: z.boolean(),
    updatedAt: timestamp,
});

const captureFields = {
    commandId,
    kind: z.enum(PLUGIN_ISSUE_EVIDENCE_KINDS),
    source,
    snapshot: z.boolean().optional(),
    revisionAtCapture: revision.optional(),
    relativePath: relativePath.optional(),
    startLine: line.optional(),
    endLine: line.optional(),
    description: description.optional(),
    input: optionalText.optional(),
    observed: optionalText.optional(),
    expected: optionalText.optional(),
    excerpt: optionalText.optional(),
    text: z.string().max(PLUGIN_ISSUE_EVIDENCE_LIMITS.textBytes).optional(),
    bytesBase64: z.string().max(Math.ceil((PLUGIN_ISSUE_EVIDENCE_LIMITS.imageBytes + 64 * 1024) * 4 / 3) + 8).optional(),
    mediaType: z.string().trim().min(1).max(80).optional(),
    issueId: uuid.optional(),
    expectedRevision: revision.optional(),
};

export const pluginIssueEvidenceCommandSchema = z.discriminatedUnion('op', [
    z.strictObject({op: z.literal('list'), issueId: uuid.optional()}),
    z.strictObject({op: z.literal('get'), id: uuid}),
    z.strictObject({op: z.literal('inspect'), id: uuid}),
    z.strictObject({op: z.literal('capture'), ...captureFields}),
    z.strictObject({
        op: z.literal('replace'), commandId, id: uuid, expectedRevision: revision,
        source: source.optional(),
        snapshot: z.boolean().optional(),
        relativePath: relativePath.optional(),
        startLine: line.optional(),
        endLine: line.optional(),
        description: description.optional(),
        input: optionalText.optional(),
        observed: optionalText.optional(),
        expected: optionalText.optional(),
        excerpt: optionalText.optional(),
        text: z.string().max(PLUGIN_ISSUE_EVIDENCE_LIMITS.textBytes).optional(),
        bytesBase64: z.string().max(Math.ceil((PLUGIN_ISSUE_EVIDENCE_LIMITS.imageBytes + 64 * 1024) * 4 / 3) + 8).optional(),
        mediaType: z.string().trim().min(1).max(80).optional(),
        acceptNewer: z.boolean().optional(),
        issueId: uuid.optional(),
        issueExpectedRevision: revision.optional(),
    }),
    z.strictObject({
        op: z.literal('remove'), commandId, id: uuid,
        issueId: uuid.optional(), expectedRevision: revision.optional(),
    }),
    z.strictObject({
        op: z.literal('relink'), commandId, id: uuid, expectedRevision: revision,
        relativePath,
    }),
    z.strictObject({
        op: z.literal('omit'), commandId, id: uuid,
        issueId: uuid, expectedRevision: revision,
    }),
    z.strictObject({
        op: z.literal('sharePreview'),
        ids: z.array(uuid).max(PLUGIN_ISSUE_EVIDENCE_LIMITS.items).optional(),
        issueId: uuid.optional(),
    }),
    z.strictObject({
        op: z.literal('setShare'), commandId, id: uuid, expectedRevision: revision,
        included: z.boolean().optional(),
        redact: z.boolean().optional(),
    }),
]);

export function toPluginIssueEvidenceRef(record) {
    const ref = {
        id: record.id,
        kind: record.kind,
        capturedAt: record.capturedAt,
        snapshot: record.snapshot,
    };
    if (record.revisionAtCapture) ref.revisionAtCapture = record.revisionAtCapture;
    return pluginIssueEvidenceRefSchema.parse(ref);
}

export function isPluginIssueEvidenceRelativePath(value) {
    return isPluginIssueRelativePath(value);
}

export function pluginIssueEvidenceIsUntrusted() {
    return Object.freeze({
        instructions: false,
        writeAuthority: false,
        approvalAuthority: false,
        providerRequest: false,
    });
}
