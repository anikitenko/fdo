/** @jest-environment node */
import {createHash} from 'node:crypto';
import {
    PLUGIN_ISSUE_ACTIVITY_KINDS,
    PLUGIN_ISSUE_APPROVAL_TRANSITIONS,
    PLUGIN_ISSUE_DEFAULTS,
    PLUGIN_ISSUE_ERROR,
    PLUGIN_ISSUE_IPC,
    PLUGIN_ISSUE_OPS,
    PLUGIN_ISSUE_SCHEMA_VERSION,
    PLUGIN_ISSUE_STATUSES,
    PLUGIN_ISSUE_STORE_DIRNAME,
    PLUGIN_ISSUE_TRANSITIONS,
    canTransitionPluginIssue,
    isPluginIssueApprovalTransition,
    isPluginIssueGetTarget,
    isPluginIssueRelativePath,
    normalizePluginIssueOptionalText,
    pluginIssueCommandSchema,
    pluginIssueRecordSchema,
    pluginIssueEditorIdentity,
    pluginIssueStoreKeyParts,
    pluginIssueDraftId,
} from '../../src/utils/persistence/pluginIssueContract';

const issueId = '11111111-1111-4111-8111-111111111111';
const evidenceId = '22222222-2222-4222-8222-222222222222';
const attemptId = '33333333-3333-4333-8333-333333333333';
const taskId = '44444444-4444-4444-8444-444444444444';

const record = (overrides = {}) => ({
    schema: PLUGIN_ISSUE_SCHEMA_VERSION,
    id: issueId,
    number: 1,
    title: '0.1 + 0.2 shows 0.30000000000000004',
    priority: 'normal',
    source: 'manual',
    relativePaths: ['index.ts'],
    status: 'open',
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    evidenceRefs: [],
    attempts: [],
    activity: [{sequence: 1, at: 1, actor: 'developer', kind: 'created', revision: 1, commandId: 'create-1'}],
    ...overrides,
});

test('schema version, defaults, store directory and IPC names stay stable', () => {
    expect(PLUGIN_ISSUE_SCHEMA_VERSION).toBe(1);
    expect(PLUGIN_ISSUE_STORE_DIRNAME).toBe('plugin-issues');
    expect(PLUGIN_ISSUE_DEFAULTS).toEqual({status: 'open', priority: 'normal', source: 'manual'});
    expect(PLUGIN_ISSUE_IPC).toEqual({COMMAND: 'plugin-issues', CHANGED: 'plugin-issues-changed'});
    expect(PLUGIN_ISSUE_OPS).toEqual([
        'list', 'get', 'create', 'edit', 'transition',
        'linkEvidence', 'unlinkEvidence', 'linkAttempt', 'updateAttempt', 'clearTaskLink', 'queue',
    ]);
    expect(PLUGIN_ISSUE_ERROR).toMatchObject({
        DENIED: 'denied', INVALID: 'invalid', NOT_FOUND: 'not_found', CONFLICT: 'conflict',
        ILLEGAL_TRANSITION: 'illegal_transition', STALE_APPROVAL: 'stale_approval', IO_FAILED: 'io_failed',
    });
});

test('title-only records default to open and keep missing observations distinct from empty ones', () => {
    const missing = pluginIssueRecordSchema.parse(record());
    expect(missing).not.toHaveProperty('observed');
    expect(missing).not.toHaveProperty('expected');
    const empty = pluginIssueRecordSchema.parse(record({observed: '', expected: ''}));
    expect(empty.observed).toBe('');
    expect(empty.expected).toBe('');
    expect(normalizePluginIssueOptionalText(undefined)).toBeUndefined();
    expect(normalizePluginIssueOptionalText(null)).toBeNull();
    expect(normalizePluginIssueOptionalText('')).toBe('');
    expect(normalizePluginIssueOptionalText('  видно  ')).toBe('видно');
});

test('Unicode titles survive validation and blank titles are rejected', () => {
    expect(pluginIssueRecordSchema.parse(record({title: 'Сума 0.1 + 0.2'})).title).toBe('Сума 0.1 + 0.2');
    expect(pluginIssueCommandSchema.parse({op: 'create', commandId: 'c1', title: '  小数  '}).title).toBe('小数');
    expect(() => pluginIssueCommandSchema.parse({op: 'create', commandId: 'c1', title: '   '})).toThrow();
});

test('relative paths reject traversal, absolute locations and empty segments', () => {
    expect(isPluginIssueRelativePath('src/index.ts')).toBe(true);
    expect(isPluginIssueRelativePath('index.ts')).toBe(true);
    for (const value of ['/etc/passwd', 'C:\\Windows\\notepad.exe', '../secret', 'src/../index.ts', 'src//index.ts', 'src/\0index.ts', '']) {
        expect(isPluginIssueRelativePath(value)).toBe(false);
    }
});

test('store keys use plugin id plus workspace generation or home, never a display name', () => {
    const homeGeneration = home => createHash('sha256')
        .update(JSON.stringify(['installed', 'rose', home])).digest('hex');
    expect(pluginIssueStoreKeyParts({pluginId: 'rose', editorWorkspaceId: 'gen-1', home: '/plugins/rose'})
        ).toEqual(['installed', 'rose', 'gen-1']);
    expect(pluginIssueStoreKeyParts({pluginId: 'rose', home: '/plugins/rose-a'}))
        .toEqual(['installed', 'rose', homeGeneration('/plugins/rose-a')]);
    expect(pluginIssueStoreKeyParts({
        pluginId: 'rose', editorWorkspaceId: homeGeneration('/plugins/rose-a'), home: '/plugins/rose-a',
    })).toEqual(pluginIssueStoreKeyParts({pluginId: 'rose', home: '/plugins/rose-a'}));
    expect(pluginIssueStoreKeyParts({pluginId: 'rose', home: '/plugins/rose-b'}))
        .toEqual(['installed', 'rose', homeGeneration('/plugins/rose-b')]);
    expect(pluginIssueStoreKeyParts({pluginId: '', home: '/plugins/rose'})).toBeNull();
    expect(pluginIssueStoreKeyParts({displayName: 'Rose Calculator', home: '/plugins/rose'})).toBeNull();
    expect(pluginIssueStoreKeyParts({pluginId: 'rose'})).toBeNull();
});

test('draft editors get a host sandbox identity and installed plugins keep registry identity', () => {
    const installed = pluginIssueEditorIdentity({
        id: 'rose', home: '/plugins/rose', editorWorkspaceId: 'gen-1', metadata: {name: 'Rose Calculator'},
    }, 'Rose Calculator');
    expect(installed).toEqual({
        id: 'rose', home: '/plugins/rose', editorWorkspaceId: 'gen-1', metadata: {name: 'Rose Calculator'},
    });
    const draft = pluginIssueEditorIdentity(null, 'Rose Calculator', 'draft-gen-1');
    expect(draft).toMatchObject({id: 'rose-calculator', home: 'sandbox:rose-calculator', editorWorkspaceId: 'draft-gen-1'});
    expect(pluginIssueStoreKeyParts({
        pluginId: draft.id, editorWorkspaceId: draft.editorWorkspaceId, home: draft.home,
    })).toEqual(['installed', 'rose-calculator', 'draft-gen-1']);
    expect(pluginIssueEditorIdentity(null, '')).toBeNull();
    expect(pluginIssueEditorIdentity(null, 'Rose Calculator')).toBeNull();
});

test('allowed transitions include pause, request changes, verified closure and reopen', () => {
    expect(PLUGIN_ISSUE_STATUSES).toEqual([
        'open', 'queued', 'in_progress', 'paused', 'needs_review', 'verified', 'closed',
    ]);
    expect(canTransitionPluginIssue('open', 'queued')).toBe(true);
    expect(canTransitionPluginIssue('in_progress', 'paused')).toBe(true);
    expect(canTransitionPluginIssue('paused', 'in_progress')).toBe(true);
    expect(canTransitionPluginIssue('needs_review', 'in_progress')).toBe(true);
    expect(canTransitionPluginIssue('verified', 'in_progress')).toBe(true);
    expect(canTransitionPluginIssue('needs_review', 'closed')).toBe(true);
    expect(canTransitionPluginIssue('verified', 'closed')).toBe(true);
    expect(canTransitionPluginIssue('closed', 'open')).toBe(true);
    expect(canTransitionPluginIssue('closed', 'verified')).toBe(false);
    expect(canTransitionPluginIssue('closed', 'closed')).toBe(false);
    expect(canTransitionPluginIssue('open', 'verified')).toBe(false);
    expect(canTransitionPluginIssue('in_progress', 'closed')).toBe(false);
    expect(PLUGIN_ISSUE_TRANSITIONS.closed).toEqual(['open']);
});

test('approval transitions require a current verified revision', () => {
    expect(PLUGIN_ISSUE_APPROVAL_TRANSITIONS).toEqual([
        {from: 'needs_review', to: 'verified'},
        {from: 'needs_review', to: 'closed'},
        {from: 'verified', to: 'closed'},
    ]);
    expect(isPluginIssueApprovalTransition('needs_review', 'verified')).toBe(true);
    expect(isPluginIssueApprovalTransition('needs_review', 'closed')).toBe(true);
    expect(isPluginIssueApprovalTransition('verified', 'closed')).toBe(true);
    expect(isPluginIssueApprovalTransition('closed', 'open')).toBe(false);
    expect(pluginIssueCommandSchema.parse({
        op: 'transition', commandId: 'close-1', id: issueId, expectedRevision: 3,
        to: 'closed', verifiedRevision: 3,
    }).verifiedRevision).toBe(3);
});

test('editor identity keeps an installed plugin and binds a draft to its persisted generation', () => {
    expect(pluginIssueEditorIdentity({id: 'rose', home: '/tmp/plugin', editorWorkspaceId: 'gen-1'}, 'Rose Calculator', 'ignored')).toEqual({
        id: 'rose', home: '/tmp/plugin', editorWorkspaceId: 'gen-1', metadata: undefined,
    });
    expect(pluginIssueDraftId('Rose Calculator')).toBe('rose-calculator');
    const draft = pluginIssueEditorIdentity(null, 'Rose Calculator', 'draft-gen-1');
    expect(draft).toEqual({
        id: 'rose-calculator',
        home: 'sandbox:rose-calculator',
        editorWorkspaceId: 'draft-gen-1',
        metadata: {name: 'Rose Calculator'},
    });
    expect(pluginIssueEditorIdentity(null, 'Rose Calculator', 'draft-gen-1')).toEqual(draft);
    expect(pluginIssueEditorIdentity(null, 'Rose Calculator', 'draft-gen-2').editorWorkspaceId).toBe('draft-gen-2');
    expect(pluginIssueEditorIdentity(null, 'Rose Calculator')).toBeNull();
    expect(pluginIssueEditorIdentity(null, '', 'draft-gen-1')).toBeNull();
    expect(pluginIssueStoreKeyParts({
        pluginId: draft.id, editorWorkspaceId: draft.editorWorkspaceId, home: draft.home,
    })).toEqual(['installed', 'rose-calculator', 'draft-gen-1']);
});

test('get requires exactly one of id or number and commands reject forged identity fields', () => {
    expect(isPluginIssueGetTarget({op: 'get', id: issueId})).toBe(true);
    expect(isPluginIssueGetTarget({op: 'get', number: 1})).toBe(true);
    expect(isPluginIssueGetTarget({op: 'get'})).toBe(false);
    expect(isPluginIssueGetTarget({op: 'get', id: issueId, number: 1})).toBe(false);
    expect(() => pluginIssueCommandSchema.parse({
        op: 'create', commandId: 'c1', title: 'Decimal sum', pluginId: 'other-plugin',
    })).toThrow();
    expect(() => pluginIssueCommandSchema.parse({
        op: 'list', pluginId: 'other-plugin', storeKey: 'forged',
    })).toThrow();
    expect(() => pluginIssueCommandSchema.parse({
        op: 'edit', commandId: 'e1', id: issueId, expectedRevision: 1, title: 'Updated', path: '/tmp/issues.json',
    })).toThrow();
});

test('evidence and attempt references keep metadata only and preserve a cleared task link', () => {
    const parsed = pluginIssueRecordSchema.parse(record({
        evidenceRefs: [{id: evidenceId, kind: 'screenshot', capturedAt: 2, snapshot: true, revisionAtCapture: 1}],
        attempts: [{
            id: attemptId, taskId, taskLink: 'cleared', status: 'stopped',
            issueRevisionAtStart: 1, createdAt: 2, updatedAt: 3,
        }],
        activity: [
            {sequence: 1, at: 1, actor: 'developer', kind: 'created', revision: 1},
            {sequence: 2, at: 2, actor: 'host', kind: 'task_cleared', revision: 2, attemptId},
        ],
    }));
    expect(parsed.evidenceRefs[0]).not.toHaveProperty('bytes');
    expect(parsed.attempts[0]).toMatchObject({taskId, taskLink: 'cleared'});
    expect(PLUGIN_ISSUE_ACTIVITY_KINDS).toContain('task_cleared');
    expect(() => pluginIssueRecordSchema.parse(record({
        evidenceRefs: [{id: evidenceId, kind: 'screenshot', capturedAt: 2, snapshot: true, path: '/Users/me/shot.png'}],
    }))).toThrow();
});
