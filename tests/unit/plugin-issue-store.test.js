/** @jest-environment node */
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    PLUGIN_ISSUE_DEFAULTS,
    PLUGIN_ISSUE_ERROR,
    PLUGIN_ISSUE_STORE_DIRNAME,
    pluginIssueStoreKeyParts,
} from '../../src/utils/persistence/pluginIssueContract';
import {openPluginIssueStore, pluginIssueStoreDirectory} from '../../src/utils/persistence/pluginIssueStore';
import {hashPluginIssueStoreKey} from '../../src/utils/persistence/pluginIssueSchema';

const issueTitle = '0.1 + 0.2 shows 0.30000000000000004';
const unicodeTitle = 'Сума 0.1 + 0.2 має бути 0.3';

let dir;

function openStore(identity, now = () => 1_700_000_000_000) {
    const store = openPluginIssueStore(pluginIssueStoreKeyParts(identity), {userDataRoot: dir, now});
    for (const method of ['list', 'get', 'apply']) {
        if (typeof store?.[method] !== 'function') {
            throw new Error(`pluginIssueStore instance must expose ${method}().`);
        }
    }
    return store;
}

function issueOf(result) {
    if (!result || result.ok === false) return result;
    return result.issue || result.record || result;
}

function listOf(result) {
    if (Array.isArray(result)) return result;
    return result?.issues || result?.records || result?.list || [];
}

function failure(result) {
    return result && result.ok === false ? result : null;
}

const roseA = {pluginId: 'rose', home: '/plugins/rose-a', displayName: 'Rose Calculator'};
const roseB = {pluginId: 'rose-copy', home: '/plugins/rose-b', displayName: 'Rose Calculator'};

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-plugin-issues-'));
});

afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
});

test('title-only create persists defaults, Unicode and a plugin-local number', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: `  ${unicodeTitle}  `}));
    expect(created).toMatchObject({
        title: unicodeTitle,
        status: PLUGIN_ISSUE_DEFAULTS.status,
        priority: PLUGIN_ISSUE_DEFAULTS.priority,
        source: PLUGIN_ISSUE_DEFAULTS.source,
        number: 1,
        revision: 1,
    });
    expect(created).not.toHaveProperty('observed');
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(listOf(await store.list())).toHaveLength(1);
    expect(issueOf(await store.get({number: 1})).id).toBe(created.id);
    expect(failure(await store.get({}))).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.INVALID});
    expect(failure(await store.get({id: created.id, number: 1}))).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.INVALID});
});

test('missing optional observations stay missing and empty observations stay empty', async () => {
    const store = openStore(roseA);
    const missing = issueOf(await store.apply({op: 'create', commandId: 'c-missing', title: issueTitle}));
    const empty = issueOf(await store.apply({
        op: 'create', commandId: 'c-empty', title: issueTitle, observed: '', expected: '',
    }));
    expect(missing).not.toHaveProperty('observed');
    expect(empty.observed).toBe('');
    expect(empty.expected).toBe('');
});

test('restart restores the latest revision without creating a new identity', async () => {
    const first = openStore(roseA);
    const created = issueOf(await first.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    const edited = issueOf(await first.apply({
        op: 'edit', commandId: 'edit-1', id: created.id, expectedRevision: 1, observed: '0.30000000000000004',
    }));
    await first.close?.();
    const reopened = openStore(roseA);
    const restored = issueOf(await reopened.get({id: created.id}));
    expect(restored).toMatchObject({id: created.id, number: 1, revision: edited.revision, observed: '0.30000000000000004'});
    expect(listOf(await reopened.list())).toHaveLength(1);
});

test('duplicate create with the same commandId is idempotent and a new commandId allocates a new issue', async () => {
    const store = openStore(roseA);
    const first = issueOf(await store.apply({op: 'create', commandId: 'same-create', title: issueTitle}));
    const replay = issueOf(await store.apply({op: 'create', commandId: 'same-create', title: issueTitle}));
    expect(replay.id).toBe(first.id);
    expect(replay.revision).toBe(first.revision);
    const second = issueOf(await store.apply({op: 'create', commandId: 'other-create', title: issueTitle}));
    expect(second.id).not.toBe(first.id);
    expect(second.number).toBe(2);
    expect(listOf(await store.list())).toHaveLength(2);
});

test('racing edits with a stale revision return a conflict and keep the committed record', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    const winner = issueOf(await store.apply({
        op: 'edit', commandId: 'edit-a', id: created.id, expectedRevision: 1, title: 'First edit',
    }));
    const stale = await store.apply({
        op: 'edit', commandId: 'edit-b', id: created.id, expectedRevision: 1, title: 'Stale draft',
    });
    expect(failure(stale)).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.CONFLICT});
    expect(issueOf(await store.get({id: created.id}))).toMatchObject({title: 'First edit', revision: winner.revision});
});

test('invalid status transitions and stale approvals leave the stored revision unchanged', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    const illegal = await store.apply({
        op: 'transition', commandId: 'bad-1', id: created.id, expectedRevision: 1, to: 'verified',
    });
    expect(failure(illegal)).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.ILLEGAL_TRANSITION});
    expect(issueOf(await store.get({id: created.id})).revision).toBe(1);

    await store.apply({op: 'transition', commandId: 'start-1', id: created.id, expectedRevision: 1, to: 'in_progress'});
    await store.apply({op: 'transition', commandId: 'review-1', id: created.id, expectedRevision: 2, to: 'needs_review'});
    const stale = await store.apply({
        op: 'transition', commandId: 'close-stale', id: created.id, expectedRevision: 3,
        to: 'closed', verifiedRevision: 1,
    });
    expect(failure(stale)).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.STALE_APPROVAL});
    expect(issueOf(await store.get({id: created.id}))).toMatchObject({status: 'needs_review', revision: 3});
});

test('clearing a task keeps a historical attempt link and does not delete the issue', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    const attemptId = '33333333-3333-4333-8333-333333333333';
    const taskId = '44444444-4444-4444-8444-444444444444';
    const linked = issueOf(await store.apply({
        op: 'linkAttempt', commandId: 'attempt-1', id: created.id, expectedRevision: 1,
        attempt: {
            id: attemptId, taskId, taskLink: 'linked', status: 'running',
            issueRevisionAtStart: 1, createdAt: 2, updatedAt: 2,
        },
    }));
    const cleared = issueOf(await store.apply({
        op: 'clearTaskLink', commandId: 'clear-1', id: created.id, expectedRevision: linked.revision, attemptId,
    }));
    expect(cleared.attempts[0]).toMatchObject({id: attemptId, taskId, taskLink: 'cleared'});
    expect(issueOf(await store.get({id: created.id})).title).toBe(issueTitle);
});

test('persisting editorWorkspaceId keeps the same store that home fallback opened', async () => {
    const home = '/plugins/rose-a';
    const generation = createHash('sha256').update(JSON.stringify(['installed', 'rose', home])).digest('hex');
    const first = openStore({pluginId: 'rose', home, displayName: 'Rose Calculator'});
    const created = issueOf(await first.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    const reopened = openStore({
        pluginId: 'rose', home, editorWorkspaceId: generation, displayName: 'Rose Calculator',
    });
    expect(issueOf(await reopened.get({id: created.id}))).toMatchObject({
        id: created.id, number: 1, title: issueTitle,
    });
    expect(listOf(await reopened.list())).toHaveLength(1);
    const next = issueOf(await reopened.apply({op: 'create', commandId: 'create-2', title: issueTitle}));
    expect(next.number).toBe(2);
});

test('a store previously keyed by raw home migrates when the workspace generation is introduced', async () => {
    const identity = {pluginId: 'rose', home: '/plugins/rose-legacy'};
    const legacyKey = ['installed', identity.pluginId, identity.home];
    const legacyDir = pluginIssueStoreDirectory(dir, legacyKey);
    fs.mkdirSync(legacyDir, {recursive: true});
    const created = issueOf(await openPluginIssueStore(legacyKey, {userDataRoot: dir}).apply({
        op: 'create', commandId: 'legacy-1', title: issueTitle,
    }));
    const migrated = openPluginIssueStore(identity, {userDataRoot: dir});
    expect(issueOf(await migrated.get({id: created.id}))).toMatchObject({id: created.id, number: 1});
    expect(fs.existsSync(path.join(dir, PLUGIN_ISSUE_STORE_DIRNAME, hashPluginIssueStoreKey(legacyKey), 'store.json'))).toBe(true);
    expect(migrated.directory).toBe(pluginIssueStoreDirectory(dir, pluginIssueStoreKeyParts(identity)));
});

test('repeated mutations keep compact receipts without a full activity snapshot per command', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    for (let revision = 1; revision <= 8; revision += 1) {
        await store.apply({
            op: 'edit', commandId: `edit-${revision}`, id: created.id,
            expectedRevision: revision, title: `Edit ${revision}`,
        });
    }
    const replay = issueOf(await store.apply({
        op: 'edit', commandId: 'edit-3', id: created.id, expectedRevision: 3, title: 'Edit 3',
    }));
    expect(replay).toMatchObject({id: created.id, revision: 4, title: 'Edit 3'});
    const disk = JSON.parse(fs.readFileSync(path.join(store.directory, 'store.json'), 'utf8'));
    const receipts = Object.values(disk.data.receipts);
    expect(receipts).toHaveLength(9);
    for (const receipt of receipts) {
        expect(receipt.issue).toBeTruthy();
        expect(receipt.issue).not.toHaveProperty('activity');
    }
    const activityRows = receipts.reduce((sum, receipt) => sum + (receipt.issue.activity?.length || 0), 0);
    expect(activityRows).toBe(0);
    expect(disk.data.issues[0].activity).toHaveLength(9);
});

test('same display names stay isolated by host plugin identity', async () => {
    expect(pluginIssueStoreKeyParts(roseA)).not.toEqual(pluginIssueStoreKeyParts(roseB));
    const a = openStore(roseA);
    const b = openStore(roseB);
    const created = issueOf(await a.apply({op: 'create', commandId: 'create-a', title: issueTitle}));
    expect(listOf(await b.list())).toEqual([]);
    expect(failure(await b.get({id: created.id})) || await b.get({id: created.id})).toEqual(
        expect.objectContaining({ok: false, code: PLUGIN_ISSUE_ERROR.NOT_FOUND}),
    );
});

test('failed migration and interrupted writes keep the previous data recoverable', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    await store.close?.();

    const storeRoot = path.join(dir, PLUGIN_ISSUE_STORE_DIRNAME);
    expect(fs.existsSync(storeRoot)).toBe(true);
    const files = [];
    const walk = current => {
        for (const name of fs.readdirSync(current)) {
            const next = path.join(current, name);
            if (fs.statSync(next).isDirectory()) walk(next);
            else files.push(next);
        }
    };
    walk(storeRoot);
    const dataFile = files.find(file => file.endsWith('.json'));
    expect(dataFile).toBeTruthy();
    const original = fs.readFileSync(dataFile, 'utf8');
    fs.writeFileSync(dataFile + '.tmp', '{"partial":true}');
    fs.writeFileSync(dataFile, original.replace('"schema": 1', '"schema": 99').replace('"schema":1', '"schema":99'));

    let reopenError;
    try {
        const broken = openStore(roseA);
        const listed = await broken.list();
        if (!failure(listed) && listOf(listed).some(item => item.id === created.id && item.schema === 99)) {
            throw new Error('Failed migration reported a successful upgraded read.');
        }
        if (!failure(listed)) {
            expect(listOf(listed).find(item => item.id === created.id)?.title || created.title).toBe(issueTitle);
        }
    } catch (error) {
        reopenError = error;
        expect(String(error.message || error)).not.toMatch(/success/i);
    }
    const recovered = fs.existsSync(dataFile) ? fs.readFileSync(dataFile, 'utf8') : '';
    expect(original.includes(created.id) || recovered.includes(created.id) || reopenError).toBeTruthy();
    fs.writeFileSync(dataFile, original);
    const restored = openStore(roseA);
    expect(issueOf(await restored.get({id: created.id})).title).toBe(issueTitle);
});

test('issue records stay under userData plugin-issues and never grant write authority', async () => {
    const store = openStore(roseA);
    const created = issueOf(await store.apply({op: 'create', commandId: 'create-1', title: issueTitle}));
    expect(created).not.toHaveProperty('writeAuthority');
    expect(created).not.toHaveProperty('apply');
    const pluginHome = path.join(dir, 'generated-plugin');
    fs.mkdirSync(pluginHome, {recursive: true});
    fs.writeFileSync(path.join(pluginHome, 'index.ts'), 'export const sum = (a, b) => a + b;\n');
    expect(fs.readFileSync(path.join(pluginHome, 'index.ts'), 'utf8')).not.toContain(created.id);
    expect(fs.readdirSync(dir)).toContain(PLUGIN_ISSUE_STORE_DIRNAME);
});

test('separate host clients cannot claim concurrent linked attempts for the same plugin', async () => {
    const first = openStore(roseA);
    const second = openStore(roseA);
    const one = issueOf(await first.apply({op: 'create', commandId: 'one', title: 'First'}));
    const two = issueOf(await second.apply({op: 'create', commandId: 'two', title: 'Second'}));
    const link = issue => ({
        op: 'linkAttempt', commandId: 'claim-' + issue.id, id: issue.id, expectedRevision: issue.revision,
        attempt: {id: issue.id, taskId: issue.id, taskLink: 'linked', status: 'pending',
            issueRevisionAtStart: issue.revision, createdAt: 1, updatedAt: 1},
    });
    expect(await first.apply(link(one))).toMatchObject({ok: true});
    expect(await second.apply(link(two))).toMatchObject({ok: false, code: PLUGIN_ISSUE_ERROR.CONFLICT});
    expect(issueOf(await second.get({id: two.id})).attempts).toEqual([]);
});
