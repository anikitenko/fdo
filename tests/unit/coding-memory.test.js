/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {BrowserWindow, ipcMain} from 'electron';
import PluginORM from '../../src/utils/persistence/PluginORM';
import {bindCodingMemory, editorContextAccess, editorWorkspaceId, registerCodingMemory} from '../../src/ipc/codingMemory';
import {createCodingMemory, closeCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {encryptDiagnostic, decryptDiagnostic} from '../../src/utils/persistence/osProtection';
import {createCoreTaskStore, callAIGateway} from '../../src/utils/ai/gateway/coreTasks';
import {openObservabilityDatabase} from '../../src/utils/persistence/observabilityDatabase.cjs';

jest.mock('electron', () => ({BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn(() => [])}, ipcMain: {handle: jest.fn()}}));
jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: jest.fn(value => Buffer.from(JSON.stringify(value)).reverse()),
    decryptDiagnostic: jest.fn(data => JSON.parse(Buffer.from(data).reverse().toString())),
}));

const scope = 'workspace-one';
const note = {kind: 'decision', text: 'Prefer platform independent hints', evidence: 'view.ts / shortcut test'};
const create = {op: 'create', ...note};
const enable = {op: 'configure', enabled: true};
let dir, filename, db, run, now;
const open = () => {
    db = openCodingMemoryDatabase(filename);
    const memory = createCodingMemory({request: (action, input) => db.execute(action, input, now)});
    run = (data = {op: 'read'}, token = null, key = scope) =>
        memory(key, ['read', 'personalRead'].includes(data.op) ? data : {...data, token});
};
beforeEach(() => {
    jest.clearAllMocks();
    now = Date.now();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-memory-'));
    filename = path.join(dir, 'coding-memory.sqlite');
    open();
});
afterEach(async () => {
    db.close();
    await closeCodingMemory();
    fs.rmSync(dir, {recursive: true, force: true});
});

test('off by default, no backfill, separate protection and no reads/writes after disable', async () => {
    expect(await run()).toMatchObject({enabled: false, entries: []});
    expect(await run(create)).toHaveProperty('error');
    expect(encryptDiagnostic).not.toHaveBeenCalled();
    const state = await run(enable);
    const saved = await run(create, state.token);
    expect(fs.readFileSync(filename).toString()).not.toContain(note.text);
    expect(fs.readFileSync(filename).toString()).not.toContain(note.evidence);
    decryptDiagnostic.mockClear();
    const off = await run({op: 'configure', enabled: false}, saved.token);
    expect(off).toMatchObject({enabled: false, count: 1, entries: []});
    expect(await run(create, off.token)).toHaveProperty('error');
    expect(decryptDiagnostic).not.toHaveBeenCalled();
    db.close();
    open();
    expect(await run()).toEqual(off);
    expect((await run(enable, off.token)).entries).toEqual(saved.entries);
});

test('compare, correct, disable, restore as a new revision, cap history and forget permanently', async () => {
    let state = await run(create, (await run(enable)).token);
    const {id} = state.entries[0];
    state = await run({...note, op: 'edit', id, text: 'New guidance'}, state.token);
    state = await run({op: 'status', id, disabled: true}, state.token);
    state = await run({op: 'rollback', id, revision: 1}, state.token);
    expect(state.entries[0].history.at(-1)).toMatchObject({...note, status: 'disabled', revision: 4, supersedes: 3, restoredFrom: 1});
    for (let i = 0; i < state.limits.revisions; i++) {
        state = await run({...note, op: 'edit', id, text: 'Update ' + i}, state.token);
    }
    expect(state.entries[0].history).toHaveLength(state.limits.revisions);
    expect(await run({op: 'rollback', id, revision: 1}, state.token)).toHaveProperty('error');
    const empty = await run({op: 'forget', id}, state.token);
    expect(empty.entries).toEqual([]);
    expect(await run(create, state.token)).toHaveProperty('error');
    expect(await run({...note, op: 'edit', id}, empty.token)).toHaveProperty('error');
    db.close();
    open();
    expect((await run()).count).toBe(0);
});

test('a concurrent update and delayed save after clear cannot win with a stale token', async () => {
    const saved = await run(create, (await run(enable)).token);
    const change = {...note, op: 'edit', id: saved.entries[0].id};
    const results = await Promise.all(['a', 'b'].map(text => run({...change, text}, saved.token)));
    expect(results.filter(result => result.error)).toHaveLength(1);
    const current = await run();
    expect(current.entries[0].history).toHaveLength(2);
    await run({op: 'clear'}, current.token);
    expect(await run(create, current.token)).toHaveProperty('error');
    expect((await run()).entries).toEqual([]);
});

test('version one workspaces retain their encrypted notes and start with automatic capture off', async () => {
    const saved = await run(create, (await run(enable)).token);
    db.close();
    const legacy = new DatabaseSync(filename);
    legacy.exec(`DROP INDEX contributions;
        ALTER TABLE entries DROP COLUMN contribution;
        ALTER TABLE workspaces DROP COLUMN subscriptions;
        ALTER TABLE workspaces DROP COLUMN capture;
        ALTER TABLE workspaces DROP COLUMN policy;
        DROP INDEX expiration;
        ALTER TABLE entries DROP COLUMN slot;
        ALTER TABLE entries DROP COLUMN expires;
        CREATE INDEX expiration ON entries(updated);
        PRAGMA user_version = 1`);
    legacy.close();
    open();
    expect(await run()).toEqual({...saved, capture: null});
});

test('v3 upgrades preserve notes without authorizing any subscription or contribution', async () => {
    const saved = await run(create, (await run(enable)).token);
    db.close();
    const legacy = new DatabaseSync(filename);
    legacy.exec(`DROP INDEX contributions;
        ALTER TABLE entries DROP COLUMN contribution;
        ALTER TABLE workspaces DROP COLUMN subscriptions;
        PRAGMA user_version = 3`);
    legacy.close();
    open();
    expect(await run()).toEqual({...saved, library: {audiences: [], outgoing: []}});
});

test('migration is atomic, a failed revision leaves the original data and token intact', async () => {
    const saved = await run(create, (await run(enable)).token);
    const other = new DatabaseSync(filename);
    try {
        expect(other.prepare('PRAGMA user_version').get().user_version).toBe(4);
        other.exec("CREATE TRIGGER interrupt BEFORE UPDATE ON workspaces BEGIN SELECT RAISE(ABORT, 'sensitive error'); END");
        const failure = await run({...note, op: 'edit', id: saved.entries[0].id, text: 'Never committed'}, saved.token);
        expect(failure.error).toMatch(/unavailable/);
        expect(failure.error).not.toContain('sensitive');
        expect(await run()).toEqual(saved);
        other.exec('PRAGMA user_version=99');
        expect(() => openCodingMemoryDatabase(filename)).toThrow(/version/);
        expect(other.prepare('PRAGMA user_version').get().user_version).toBe(99);
    } finally { other.close(); }
});

test('OS protection failure, unrecognized inputs and damaged envelopes never yield plaintext', async () => {
    encryptDiagnostic.mockImplementationOnce(() => {throw new Error('private');});
    expect(await run(enable)).toEqual({error: expect.stringMatching(/unavailable/)});
    expect((await run()).enabled).toBe(false);
    const {token} = await run(enable);
    for (const bad of [{workspaceId: 'two'}, {text: ''}, {kind: 'instruction'}, {text: 'a'.repeat(2001)}, {evidence: 'apiKey=do-not-store'}]) {
        expect(await run({...create, ...bad}, token)).toHaveProperty('error');
    }
    const saved = await run(create, token);
    const other = new DatabaseSync(filename);
    other.exec("UPDATE entries SET payload=x'01'");
    other.close();
    expect(await run()).toMatchObject({entries: [], error: expect.stringMatching(/unavailable/)});
    expect((await run({op: 'clear'}, saved.token)).count).toBe(0);
});

test('capacity is explicit and retention also expires disabled entries and their evidence', async () => {
    let state = await run(enable);
    for (let i = 0; i < state.limits.entries; i++) state = await run(create, state.token);
    expect((await run(create, state.token)).error).toMatch(/full/);
    state = await run({op: 'configure', enabled: false}, state.token);
    now += state.limits.days * 86400000;
    const expired = await run();
    expect(expired.count).toBe(0);
    expect(expired.token).not.toBe(state.token);
    expect((await run(enable, expired.token)).entries).toEqual([]);
});

test('only the bound main frame can access memory and same-name editors keep different records', async () => {
    const entry = 'file:///FDO%20Desktop/index.html';
    registerCodingMemory(entry, dir);
    const invoke = ipcMain.handle.mock.calls.at(-1)[1];
    const editor = (home, fresh = false) => {
        const url = entry + '#/editor?data=same';
        const sender = {mainFrame: {url}, getURL: () => url, send: jest.fn()};
        const win = {__fdoEditorWindow: true, __fdoPluginId: 'same', webContents: sender, isDestroyed: () => false};
        bindCodingMemory(win, url, home ? {id: 'same', home} : null, fresh);
        return {sender, senderFrame: sender.mainFrame, win};
    };
    const a = editor('/a'), b = editor('/b');
    const send = (event, input) => {
        BrowserWindow.fromWebContents.mockReturnValue(event.win);
        return invoke(event, input);
    };
    const same = editor('/a');
    BrowserWindow.getAllWindows.mockReturnValue([same.win, a.win, b.win]);
    const ready = await send(a, {...enable, token: null});
    const saved = await send(a, {...create, token: ready.token});
    expect(saved.entries[0].history[0]).toMatchObject(note);
    const read = {op: 'read'};
    const access = editorContextAccess(a);
    expect(await access.read()).toEqual(saved);
    await send(a, {op: 'sourceChanged'});
    expect(access.current()).toBe(false);
    expect(await access.read()).toBeUndefined();
    expect(await send(b, read)).toMatchObject({enabled: false, entries: []});
    expect(await send(same, read)).toEqual(saved);
    expect(same.sender.send).toHaveBeenCalledWith('ai-coding-agent:memory-changed');
    expect(b.sender.send).not.toHaveBeenCalled();
    expect(a.sender.send).not.toHaveBeenCalled();
    expect(await send(b, {...read, scope: saved.entries[0].scope})).toHaveProperty('error');
    for (const denied of [{...a, senderFrame: {...a.senderFrame}}, {...a, win: null}, {...a, win: b.win}]) {
        expect(await send(denied, read)).toHaveProperty('error');
        expect(editorContextAccess(denied)).toBeUndefined();
    }
    const draft = editor(null, true);
    const initial = await send(draft, {...enable, token: null});
    const first = await send(draft, {...create, token: initial.token});
    const revised = await send(draft, {...note, op: 'edit', text: 'Revised decision',
        id: first.entries[0].id, token: first.token});
    expect(await editorWorkspaceId(draft, 'different')).toBeUndefined();
    expect(await editorWorkspaceId({...draft, senderFrame: {...draft.senderFrame}}, 'same')).toBeUndefined();
    const registry = path.join(dir, 'plugins.json');
    const key = await editorWorkspaceId(draft, 'same');
    expect(key).toBeTruthy();
    for (const home of ['/plugins/same_sandbox_same', '/plugins/same']) {
        new PluginORM(registry).addPlugin('same', {name: 'Same'}, home, 'index.js', true, [], key);
        const reopened = editor(home);
        bindCodingMemory(reopened.win, reopened.senderFrame.url, new PluginORM(registry).getPlugin('same'));
        expect(await send(reopened, read)).toEqual(revised);
    }
    expect(fs.readFileSync(registry, 'utf8')).not.toContain(note.text);
    expect(await send(editor(null), read)).toMatchObject({enabled: true, count: 1});
    expect(await send(editor(null, true), read)).toMatchObject({enabled: false, count: 0});
    expect(await send(editor(null), read)).toMatchObject({enabled: false, count: 0});
    a.senderFrame.url += 'other';
    expect(await send(a, read)).toHaveProperty('error');
});

test('clearing Gateway traces and memory are independent and neither changes the pending task', async () => {
    const traces = openObservabilityDatabase(path.join(dir, 'observability.sqlite'));
    const tasks = createCoreTaskStore(path.join(dir, 'tasks'));
    const owner = ['editor', scope];
    const task = callAIGateway(tasks, owner, {op: 'create', request: 'Repair', revision: 'v1', pending: ['verify']});
    try {
        traces.execute('batch', [{kind: 'trace', value: {id: 'trace', createdAt: now, sessionId: 'editor',
            name: 'AI Gateway task', status: 'accepted', payload: Buffer.from('opaque'), destination: null}}]);
        const saved = await run(create, (await run(enable)).token);
        const cleared = await run({op: 'clear'}, saved.token);
        expect(traces.execute('gateway-clear')).toBe(1);
        expect(await run()).toEqual(cleared);
        const off = await run({op: 'configure', enabled: false}, cleared.token);
        traces.execute('gateway-clear');
        expect(await run()).toEqual(off);
        expect(tasks.inspect(owner)).toEqual(task);
    } finally { traces.close(); }
});

test('inbox choices are private to the source revision and cannot create an approval or extend retention', async () => {
    const decision = {kind: 'decision', shortcut: 'neutral', text: 'Neutral toolbar labels', context: 'Editor',
        rationale: 'Portability', alternatives: 'Detect platform', evidence: 'View test', applies: 'Toolbar', reconsider: 'Native APIs'};
    const {token} = await run(enable);
    const first = await run({op: 'review', reviewed: true, decision}, token);
    const id = first.entries[0].id;
    const choice = {op: 'guidanceChoice', choice: 'private', revision: 1, id};
    expect(await run({...choice, choice: 'applied'}, first.token)).toHaveProperty('error');
    expect(await run({...choice, revision: 2}, first.token)).toHaveProperty('error');
    expect(await run(choice, first.token, 'other')).toHaveProperty('error');
    now += 60000;
    const hidden = await run(choice, first.token);
    expect(hidden.entries[0].history).toEqual(first.entries[0].history);
    expect(hidden.capacity.records[0].expires).toBe(first.capacity.records[0].expires);
    expect(await run({...choice, choice: 'reopened'}, first.token)).toHaveProperty('error');
    db.close();
    open();
    const saved = await run();
    expect(saved.entries[0].reviews).toEqual([{action: 'private', revision: 1, updated: expect.any(Number)}]);
    const changed = await run({op: 'review', reviewed: true, decision, id}, saved.token);
    expect(await run(choice, changed.token)).toHaveProperty('error');
    expect((await run({op: 'forget', id}, changed.token)).entries).toEqual([]);
});

test('review is mandatory for structured entries and workflows preserve fields through rollback', async () => {
    const decision = {kind: 'workflow', text: 'Check the shortcuts', context: 'Editor', rationale: 'Portability',
        alternatives: 'Detect platform', evidence: 'view.spec.ts', applies: 'Shortcut rendering', reconsider: 'Native APIs',
        preconditions: 'SDK installed', steps: 'Check labels', checks: 'Run view tests', stop: 'Missing manifest'};
    const {token} = await run(enable);
    const review = {op: 'review', decision, reviewed: true};
    expect(await run({...create, kind: 'workflow'}, token)).toHaveProperty('error');
    expect(await run({...review, reviewed: false}, token)).toHaveProperty('error');
    expect(await run({...review, decision: {...decision, steps: ''}}, token)).toHaveProperty('error');
    const first = await run(review, token);
    const id = first.entries[0].id;
    expect(await run({...create, op: 'edit', id}, first.token)).toHaveProperty('error');
    const second = await run({...review, id, decision: {...decision, steps: 'Check both labels'}}, first.token);
    const restored = await run({op: 'rollback', revision: 1, id}, second.token);
    expect(restored.entries[0].history.at(-1)).toMatchObject({decision, revision: 3, restoredFrom: 1});
    expect(fs.readFileSync(filename).toString()).not.toContain('view.spec.ts');
});

test('explicit personal presets have a separate token, contain no project fields and never populate a workspace', async () => {
    const update = {op: 'personalSave', shortcut: 'both'};
    expect(await run({...update, text: 'private project'})).toHaveProperty('error');
    const saved = await run(update);
    expect(saved).toEqual({personalToken: expect.any(String), shortcut: 'both'});
    expect(await run({op: 'personalRead'}, null, 'two')).toEqual(saved);
    expect((await run(enable)).entries).toEqual([]);
    expect((await run(enable, null, 'two')).entries).toEqual([]);
    expect(await run(update)).toHaveProperty('error');
    expect(await run({...update, shortcut: null}, saved.personalToken)).toMatchObject({shortcut: null});
});
