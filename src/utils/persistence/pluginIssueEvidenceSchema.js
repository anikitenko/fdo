// On-disk envelope for plugin-issue evidence. Public issue records stay in
// pluginIssueContract.js. This module validates stored evidence and never writes.

import {createHash} from 'node:crypto';
import {z} from 'zod';
import {pluginIssueStoreKeySchema} from './pluginIssueSchema.js';
import {
    PLUGIN_ISSUE_EVIDENCE_SCHEMA_VERSION,
    pluginIssueEvidenceRecordSchema,
} from './pluginIssueEvidenceContract.js';

const receipt = z.strictObject({
    op: z.string().min(1),
    evidenceId: z.uuid().optional(),
    revision: z.int().positive().optional(),
    issueId: z.uuid().optional(),
    issueRevision: z.int().positive().optional(),
});

export const pluginIssueEvidenceEnvelopeSchema = z.strictObject({
    schema: z.literal(PLUGIN_ISSUE_EVIDENCE_SCHEMA_VERSION),
    storeKey: pluginIssueStoreKeySchema,
    revision: z.int().nonnegative(),
    items: z.array(pluginIssueEvidenceRecordSchema),
    receipts: z.record(z.string().min(1).max(64), receipt),
});

export const pluginIssueEvidenceDiskSchema = z.strictObject({
    data: pluginIssueEvidenceEnvelopeSchema,
    checksum: z.string().regex(/^[a-f0-9]{64}$/),
});

export function checksumPluginIssueEvidenceEnvelope(envelope) {
    return createHash('sha256').update(JSON.stringify(envelope)).digest('hex');
}

export function emptyPluginIssueEvidenceEnvelope(storeKey) {
    return {
        schema: PLUGIN_ISSUE_EVIDENCE_SCHEMA_VERSION,
        storeKey,
        revision: 0,
        items: [],
        receipts: {},
    };
}

export function validatePluginIssueEvidenceRecord(record) {
    const parsed = pluginIssueEvidenceRecordSchema.safeParse(record);
    return parsed.success ? parsed.data : null;
}

export function validatePluginIssueEvidenceEnvelope(envelope, storeKey) {
    const parsed = pluginIssueEvidenceEnvelopeSchema.safeParse(envelope);
    if (!parsed.success) return null;
    if (JSON.stringify(parsed.data.storeKey) !== JSON.stringify(storeKey)) return null;
    const ids = new Set();
    for (const item of parsed.data.items) {
        if (!validatePluginIssueEvidenceRecord(item)) return null;
        if (ids.has(item.id)) return null;
        ids.add(item.id);
    }
    return parsed.data;
}
