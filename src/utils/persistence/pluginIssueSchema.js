// Store-only envelope for plugin issues. The public record shape stays in
// pluginIssueContract.js. This module validates on-disk state and never writes.

import {createHash} from 'node:crypto';
import {z} from 'zod';
import {
    PLUGIN_ISSUE_SCHEMA_VERSION,
    pluginIssueRecordSchema,
} from './pluginIssueContract.js';

export const pluginIssueStoreKeySchema = z.tuple([
    z.literal('installed'),
    z.string().trim().min(1),
    z.string().trim().min(1),
]);

// Compact receipts keep the committed fields needed to replay a command.
// Activity stays on the live issue so receipts do not duplicate history.
export const pluginIssueReceiptIssueSchema = pluginIssueRecordSchema.omit({activity: true});

const receipt = z.strictObject({
    op: z.string().min(1),
    issueId: z.uuid().optional(),
    revision: z.int().positive().optional(),
    issue: z.union([pluginIssueRecordSchema, pluginIssueReceiptIssueSchema]).optional(),
});

const queue = z.strictObject({
    revision: z.int().positive(),
    session: z.uuid(),
    status: z.enum(['draft', 'running', 'paused', 'complete', 'stopped']),
    reason: z.string(),
    entries: z.array(z.strictObject({
        id: z.uuid(),
        number: z.int().positive(),
        revision: z.int().positive(),
        result: z.enum(['pending', 'verified', 'interrupted', 'skipped']),
        attemptId: z.uuid().optional(),
        reason: z.string().optional(),
    })),
}).refine(value => new Set(value.entries.map(entry => entry.id)).size === value.entries.length);

export const pluginIssueEnvelopeSchema = z.strictObject({
    schema: z.literal(PLUGIN_ISSUE_SCHEMA_VERSION),
    storeKey: pluginIssueStoreKeySchema,
    nextNumber: z.int().positive(),
    issues: z.array(pluginIssueRecordSchema),
    queue: queue.optional(),
    receipts: z.record(z.string().min(1).max(64), receipt),
});

export const pluginIssueDiskSchema = z.strictObject({
    data: pluginIssueEnvelopeSchema,
    checksum: z.string().regex(/^[a-f0-9]{64}$/),
});

export function hashPluginIssueStoreKey(storeKey) {
    return createHash('sha256').update(JSON.stringify(storeKey)).digest('hex');
}

export function checksumPluginIssueEnvelope(envelope) {
    return createHash('sha256').update(JSON.stringify(envelope)).digest('hex');
}

export function emptyPluginIssueEnvelope(storeKey) {
    return {
        schema: PLUGIN_ISSUE_SCHEMA_VERSION,
        storeKey,
        nextNumber: 1,
        issues: [],
        receipts: {},
    };
}

export function parsePluginIssueStoreKey(storeKey) {
    const parsed = pluginIssueStoreKeySchema.safeParse(storeKey);
    return parsed.success ? parsed.data : null;
}

export function validatePluginIssueRecord(record) {
    const parsed = pluginIssueRecordSchema.safeParse(record);
    if (!parsed.success) return null;
    const sequences = parsed.data.activity.map(item => item.sequence);
    if (sequences.some((value, index) => value !== index + 1)) return null;
    if (parsed.data.activity.at(-1)?.revision !== parsed.data.revision) return null;
    return parsed.data;
}

export function validatePluginIssueEnvelope(envelope, storeKey) {
    const parsed = pluginIssueEnvelopeSchema.safeParse(envelope);
    if (!parsed.success) return null;
    if (JSON.stringify(parsed.data.storeKey) !== JSON.stringify(storeKey)) return null;
    const numbers = new Set();
    const ids = new Set();
    for (const issue of parsed.data.issues) {
        if (!validatePluginIssueRecord(issue)) return null;
        if (numbers.has(issue.number) || ids.has(issue.id)) return null;
        numbers.add(issue.number);
        ids.add(issue.id);
    }
    const maxNumber = parsed.data.issues.reduce((max, issue) => Math.max(max, issue.number), 0);
    if (parsed.data.nextNumber !== maxNumber + 1) return null;
    return parsed.data;
}
