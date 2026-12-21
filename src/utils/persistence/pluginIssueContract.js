// Shared Plugin Factory issue-store contract for #119.
// Storage, migrations, authorization, window sync and tests are separate tasks.
// This module defines identity, revision, transitions, evidence and attempt
// references, and the IPC command surface. It performs no I/O and grants no
// write, provider or approval authority.

import {createHash} from 'node:crypto';
import {z} from 'zod';

export const PLUGIN_ISSUE_SCHEMA_VERSION = 1;
export const PLUGIN_ISSUE_STORE_DIRNAME = 'plugin-issues';

export const PLUGIN_ISSUE_STATUSES = Object.freeze([
    'open', 'queued', 'in_progress', 'paused', 'needs_review', 'verified', 'closed',
]);
export const PLUGIN_ISSUE_PRIORITIES = Object.freeze(['low', 'normal', 'high']);
export const PLUGIN_ISSUE_SOURCES = Object.freeze([
    'manual', 'preview', 'build', 'test', 'conversation', 'review', 'screenshot',
]);
export const PLUGIN_ISSUE_ACTORS = Object.freeze(['developer', 'host']);
export const PLUGIN_ISSUE_ACTIVITY_KINDS = Object.freeze([
    'created', 'edited', 'transitioned', 'evidence_linked', 'evidence_unlinked',
    'attempt_linked', 'attempt_updated', 'task_cleared',
]);
export const PLUGIN_ISSUE_EVIDENCE_KINDS = Object.freeze([
    'screenshot', 'diagnostic', 'test_result', 'review_excerpt', 'message',
    'file_range', 'manual',
]);
export const PLUGIN_ISSUE_ATTEMPT_STATUSES = Object.freeze([
    'pending', 'running', 'paused', 'stopped', 'completed', 'failed',
]);
export const PLUGIN_ISSUE_TASK_LINK_STATES = Object.freeze(['linked', 'cleared', 'missing']);

export const PLUGIN_ISSUE_LIMITS = Object.freeze({
    title: 200,
    observation: 8000,
    path: 512,
    relativePaths: 32,
    evidenceRefs: 64,
    attempts: 64,
    activity: 4096,
    commandId: 64,
    reason: 2000,
});

export const PLUGIN_ISSUE_DEFAULTS = Object.freeze({
    status: 'open',
    priority: 'normal',
    source: 'manual',
});

export const PLUGIN_ISSUE_ERROR = Object.freeze({
    DENIED: 'denied',
    INVALID: 'invalid',
    NOT_FOUND: 'not_found',
    CONFLICT: 'conflict',
    ILLEGAL_TRANSITION: 'illegal_transition',
    STALE_APPROVAL: 'stale_approval',
    IO_FAILED: 'io_failed',
});

// Invoke and notify names reserved for task B. Do not reuse memory or gateway
// channels. The changed event carries no issue body, path or plugin payload.
export const PLUGIN_ISSUE_IPC = Object.freeze({
    COMMAND: 'plugin-issues',
    CHANGED: 'plugin-issues-changed',
});

export const PLUGIN_ISSUE_OPS = Object.freeze([
    'list', 'get', 'create', 'edit', 'transition',
    'linkEvidence', 'unlinkEvidence', 'linkAttempt', 'updateAttempt', 'clearTaskLink', 'queue',
]);

// Allowed next statuses. Pause and resume stay recoverable. Requesting changes
// returns a reviewed issue to in_progress and starts a linked attempt later.
// Verified closure may go needs_review → closed in one command. Reopen is
// closed → open only and never silently returns to closed.
export const PLUGIN_ISSUE_TRANSITIONS = Object.freeze({
    open: Object.freeze(['queued', 'in_progress', 'closed']),
    queued: Object.freeze(['open', 'in_progress', 'closed']),
    in_progress: Object.freeze(['paused', 'needs_review', 'queued']),
    paused: Object.freeze(['in_progress', 'queued', 'needs_review']),
    needs_review: Object.freeze(['in_progress', 'verified', 'closed', 'paused']),
    verified: Object.freeze(['closed', 'in_progress', 'needs_review']),
    closed: Object.freeze(['open']),
});

export const PLUGIN_ISSUE_APPROVAL_TRANSITIONS = Object.freeze([
    Object.freeze({from: 'needs_review', to: 'verified'}),
    Object.freeze({from: 'needs_review', to: 'closed'}),
    Object.freeze({from: 'verified', to: 'closed'}),
]);

const uuid = z.uuid();
const revision = z.int().positive();
const timestamp = z.int().nonnegative();
const commandId = z.string().trim().min(1).max(PLUGIN_ISSUE_LIMITS.commandId);
const title = z.string().trim().min(1).max(PLUGIN_ISSUE_LIMITS.title);
const observation = z.string().max(PLUGIN_ISSUE_LIMITS.observation);
const relativePath = z.string().trim().min(1).max(PLUGIN_ISSUE_LIMITS.path);

export const pluginIssueEvidenceRefSchema = z.strictObject({
    id: uuid,
    kind: z.enum(PLUGIN_ISSUE_EVIDENCE_KINDS),
    capturedAt: timestamp,
    snapshot: z.boolean(),
    revisionAtCapture: revision.optional(),
});

export const pluginIssueAttemptRefSchema = z.strictObject({
    id: uuid,
    taskId: uuid.nullable(),
    taskLink: z.enum(PLUGIN_ISSUE_TASK_LINK_STATES),
    status: z.enum(PLUGIN_ISSUE_ATTEMPT_STATUSES),
    issueRevisionAtStart: revision,
    createdAt: timestamp,
    updatedAt: timestamp,
});

export const pluginIssueActivitySchema = z.strictObject({
    sequence: z.int().positive(),
    at: timestamp,
    actor: z.enum(PLUGIN_ISSUE_ACTORS),
    kind: z.enum(PLUGIN_ISSUE_ACTIVITY_KINDS),
    revision,
    fromStatus: z.enum(PLUGIN_ISSUE_STATUSES).optional(),
    toStatus: z.enum(PLUGIN_ISSUE_STATUSES).optional(),
    attemptId: uuid.optional(),
    evidenceId: uuid.optional(),
    commandId: commandId.optional(),
    feedback: z.string().trim().max(PLUGIN_ISSUE_LIMITS.reason).optional(),
    workspaceRevision: z.string().min(1).max(128).optional(),
});

export const pluginIssueRecordSchema = z.strictObject({
    schema: z.literal(PLUGIN_ISSUE_SCHEMA_VERSION),
    id: uuid,
    number: z.int().positive(),
    title,
    observed: observation.optional(),
    expected: observation.optional(),
    priority: z.enum(PLUGIN_ISSUE_PRIORITIES),
    source: z.enum(PLUGIN_ISSUE_SOURCES),
    relativePaths: z.array(relativePath).max(PLUGIN_ISSUE_LIMITS.relativePaths),
    status: z.enum(PLUGIN_ISSUE_STATUSES),
    revision,
    createdAt: timestamp,
    updatedAt: timestamp,
    evidenceRefs: z.array(pluginIssueEvidenceRefSchema).max(PLUGIN_ISSUE_LIMITS.evidenceRefs),
    attempts: z.array(pluginIssueAttemptRefSchema).max(PLUGIN_ISSUE_LIMITS.attempts),
    activity: z.array(pluginIssueActivitySchema).max(PLUGIN_ISSUE_LIMITS.activity),
    verifiedRevision: revision.optional(),
});

const expectedRevision = {expectedRevision: revision};

export const pluginIssueCommandSchema = z.discriminatedUnion('op', [
    z.strictObject({op: z.literal('list')}),
    z.strictObject({
        op: z.literal('queue'), expectedRevision: z.int().nonnegative(),
        action: z.enum(['save', 'start', 'pause', 'resume', 'stop', 'remove']),
        selection: z.array(z.strictObject({id: uuid, revision})).optional(),
        id: uuid.optional(),
        issueRevision: revision.optional(),
    }),
    z.strictObject({op: z.literal('get'), id: uuid.optional(), number: z.int().positive().optional()}),
    z.strictObject({
        op: z.literal('create'), commandId, title,
        observed: observation.optional(), expected: observation.optional(),
        priority: z.enum(PLUGIN_ISSUE_PRIORITIES).optional(),
        source: z.enum(PLUGIN_ISSUE_SOURCES).optional(),
        relativePaths: z.array(relativePath).max(PLUGIN_ISSUE_LIMITS.relativePaths).optional(),
    }),
    z.strictObject({
        op: z.literal('edit'), commandId, id: uuid, ...expectedRevision,
        title: title.optional(),
        observed: observation.nullable().optional(),
        expected: observation.nullable().optional(),
        priority: z.enum(PLUGIN_ISSUE_PRIORITIES).optional(),
        source: z.enum(PLUGIN_ISSUE_SOURCES).optional(),
        relativePaths: z.array(relativePath).max(PLUGIN_ISSUE_LIMITS.relativePaths).optional(),
    }),
    z.strictObject({
        op: z.literal('transition'), commandId, id: uuid, ...expectedRevision,
        to: z.enum(PLUGIN_ISSUE_STATUSES),
        reason: z.string().trim().max(PLUGIN_ISSUE_LIMITS.reason).optional(),
        verifiedRevision: revision.optional(),
        attemptId: uuid.optional(),
        workspaceRevision: z.string().min(1).max(128).optional(),
    }),
    z.strictObject({
        op: z.literal('linkEvidence'), commandId, id: uuid, ...expectedRevision,
        evidence: pluginIssueEvidenceRefSchema,
    }),
    z.strictObject({
        op: z.literal('unlinkEvidence'), commandId, id: uuid, ...expectedRevision, evidenceId: uuid,
    }),
    z.strictObject({
        op: z.literal('linkAttempt'), commandId, id: uuid, ...expectedRevision,
        attempt: pluginIssueAttemptRefSchema, queueRevision: revision.optional(),
    }),
    z.strictObject({
        op: z.literal('updateAttempt'), commandId, id: uuid, ...expectedRevision,
        attemptId: uuid, status: z.enum(PLUGIN_ISSUE_ATTEMPT_STATUSES),
    }),
    z.strictObject({
        op: z.literal('clearTaskLink'), commandId, id: uuid, ...expectedRevision, attemptId: uuid,
    }),
]);

export function isPluginIssueGetTarget(command) {
    return Boolean(command?.id) !== Boolean(command?.number);
}

export function canTransitionPluginIssue(from, to) {
    return Array.isArray(PLUGIN_ISSUE_TRANSITIONS[from]) && PLUGIN_ISSUE_TRANSITIONS[from].includes(to);
}

export function isPluginIssueApprovalTransition(from, to) {
    return PLUGIN_ISSUE_APPROVAL_TRANSITIONS.some(item => item.from === from && item.to === to);
}

// Missing optional text stays missing. An explicit empty string is kept so a
// blank observation is distinct from an omitted field. Unicode is preserved.
export function normalizePluginIssueOptionalText(value) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') return value;
    return value.trim();
}

export function isPluginIssueRelativePath(value) {
    if (typeof value !== 'string') return false;
    const path = value.trim();
    if (!path || path.length > PLUGIN_ISSUE_LIMITS.path) return false;
    if (path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(path)) return false;
    if (path.includes('\0') || path.split(/[\\/]/).some(part => part === '..' || part === '')) return false;
    return true;
}

// Match coding memory: persist editorWorkspaceId when present, otherwise the
// hashed installed generation that registerEditorBuild later stores as that id.
export function pluginIssueWorkspaceGeneration({pluginId, editorWorkspaceId, home} = {}) {
    if (typeof editorWorkspaceId === 'string' && editorWorkspaceId.trim()) return editorWorkspaceId;
    if (typeof pluginId !== 'string' || !pluginId.trim()) return null;
    if (typeof home !== 'string' || !home.trim()) return null;
    return createHash('sha256').update(JSON.stringify(['installed', pluginId, home])).digest('hex');
}

export function pluginIssueLegacyHomeStoreKey({pluginId, home} = {}) {
    if (typeof pluginId !== 'string' || !pluginId.trim()) return null;
    if (typeof home !== 'string' || !home.trim()) return null;
    return ['installed', pluginId, home];
}

export function pluginIssueStoreKeyParts({pluginId, editorWorkspaceId, home} = {}) {
    if (typeof pluginId !== 'string' || !pluginId.trim()) return null;
    const generation = pluginIssueWorkspaceGeneration({pluginId, editorWorkspaceId, home});
    return generation ? ['installed', pluginId, generation] : null;
}

export function pluginIssueDraftId(name) {
    return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export const pluginIssueEditorSlug = pluginIssueDraftId;

// Installed plugins keep their registry identity. A template or unsaved draft
// still opens in a real editor window, so bind that window to a host-only
// sandbox identity. The renderer never supplies this id, home or generation.
// Draft stores use the persisted generation, not a hash of the reusable name.
export function pluginIssueEditorIdentity(plugin, draftName, draftGeneration) {
    if (plugin?.id && plugin.home) {
        return {
            id: plugin.id,
            home: plugin.home,
            editorWorkspaceId: plugin.editorWorkspaceId,
            metadata: plugin.metadata,
        };
    }
    const id = pluginIssueDraftId(draftName || plugin?.id);
    const generation = typeof draftGeneration === 'string' ? draftGeneration.trim() : '';
    if (!id || !generation) return null;
    return {
        id,
        home: 'sandbox:' + id,
        editorWorkspaceId: generation,
        metadata: {name: String(draftName || id)},
    };
}
