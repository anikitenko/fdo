/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {repairContextFixture} from '../unit/fixtures/repairContext';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)).reverse(),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data).reverse()),
}));

const day = 86400000;
let db, file, now, memory, capture, ctx;
const read = (scope = 'a') => memory(scope, {op: 'read'});
const send = async (data, scope = 'a') => memory(scope, {token: (await read(scope)).token, ...data});
const note = {op: 'create', kind: 'fact', text: 'Private author text', evidence: 'private evidence'};
const policy = {verified: 30, attempts: 7, authored: 60};
function open() {
    db = openCodingMemoryDatabase(file);
    memory = createCodingMemory({request: (op, data) => db.execute(op, data, now)}, {
        host: () => ctx.host, sdk: () => ctx.sdk, publish: ctx.publish,
    });
}
beforeEach(async () => {
    now = Date.now();
    file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'capacity-')), 'memory.sqlite');
    ctx = repairContextFixture();
    open();
    await send({op: 'configure', enabled: true});
    capture = (await send({op: 'learning', enabled: true})).capture;
});
afterEach(() => {
    db.close();
    fs.rmSync(path.dirname(file), {recursive: true, force: true});
});

const repaired = () => ctx.files.map(f => f.path === '/src/view.ts' ?
    {...f, content: f.content.replaceAll('window.', '')} : f);
const start = () => memory('a', {op: 'accepted', task: randomUUID(), capture, step: 'repair', before: ctx.files,
    changes: repaired().filter(f => f.path === '/src/view.ts'), scoped: true, protectedTests: true},
    {trace: {version: 1, origin: randomUUID(), complete: true, edges: []}});
async function finish(receipt, rejected = false) {
    const {id, revision} = await memory('a', {op: 'checked', capture, id: receipt.id, revision: receipt.revision,
        rejected, checks: {publishing: 'passed', tests: rejected ? 'failed' : 'passed'}});
    if (!rejected) await memory('a', {op: 'applied', id, revision, capture, files: repaired()});
    return id;
}

test('developer reserve and an existing capture survive 32 occupied slots', async () => {
    const pending = await start();
    for (let i = 0; i < 29; i++) await send(note);
    expect((await start()).skipped).toMatch(/reserved/);
    await send({op: 'review', reviewed: true, decision: {kind: 'decision', text: 'Shortcuts', shortcut: 'both',
        rationale: 'Accessible', alternatives: 'Platform', evidence: 'Tests', context: 'UI',
        applies: 'Editor', reconsider: 'Native'}});
    await send(note);
    expect((await start()).skipped).toMatch(/full/);
    const state = await read();
    expect(state.count).toBe(32);
    expect(state.capacity.skipped).toMatch(/full/);
    expect(state.capacity.records.filter(r => r.decision)).toHaveLength(1);
    const id = await finish(pending);
    expect((await read()).capacity.records.find(r => r.id === id).kind).toBe('verified');
    expect((await read()).count).toBe(32);
    expect(fs.readFileSync(file).toString()).not.toMatch(/Private author text|private evidence|Shortcuts/);
});

test('consolidate only matching current cases, preserve roots and contrary evidence across undo, expiry and forget', async () => {
    const first = await finish(await start());
    now += day;
    const second = await finish(await start());
    const third = await finish(await start());
    const failed = await finish(await start(), true);
    const before = await read();
    const {ids, exceptions} = before.capacity.offers[0];
    expect(exceptions).toEqual([{id: failed, revision: 2, contrary: true}]);
    expect(await send({op: 'combine', ids: [first, failed], confirmed: true})).toHaveProperty('error');
    expect(await send({op: 'combine', ids})).toHaveProperty('error');
    const combined = await send({op: 'combine', ids, confirmed: true});
    expect(combined.count).toBe(2);
    expect(combined.capacity.records).toEqual(before.capacity.records);
    expect(combined.entries).toEqual(before.entries);
    expect(combined.entries.find(e => e.id === first).confirmations).toBe(3);
    db.close();
    open();
    expect((await read()).capacity.bundles).toEqual([ids]);
    expect((await send({op: 'separate', ids, confirmed: true})).count).toBe(4);
    await send({op: 'combine', ids, confirmed: true});
    await send({op: 'forget', id: third});
    expect(await send({op: 'separate', ids, confirmed: true})).toHaveProperty('error');
    expect((await read()).entries.find(e => e.id === first).confirmations).toBe(2);
    now += 89 * day;
    const remaining = await read();
    expect(remaining.capacity.bundles).toEqual([]);
    expect(remaining.entries.find(e => e.id === second).confirmations).toBe(1);
    expect(remaining.entries.find(e => e.id === first)).toBeUndefined();
    expect(remaining.capacity.records.every(r => r.soon)).toBe(true);
});

test('cleanup is scoped, confirmed, transactional and pinned to the preview token', async () => {
    await send({op: 'configure', enabled: true}, 'b');
    const peer = await send(note, 'b');
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push(await finish(await start(), true));
    expect((await start()).skipped).toMatch(/attempt limit/);
    const preview = await read();
    const command = {op: 'cleanup', ids, confirmed: true};
    const other = new DatabaseSync(file);
    try {
        other.exec(`CREATE TRIGGER stop_cleanup BEFORE DELETE ON entries WHEN OLD.id='${ids[1]}'
            BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
        expect(await send(command)).toHaveProperty('error');
        expect(await read()).toEqual(preview);
        other.exec('DROP TRIGGER stop_cleanup');
    } finally { other.close(); }
    await send({op: 'status', id: ids[0], disabled: true});
    expect(await send({...command, token: preview.token})).toHaveProperty('error');
    expect(await send(command)).toHaveProperty('error');
    expect(await send({...command, ids: [peer.entries[0].id]})).toHaveProperty('error');
    expect((await send({...command, ids: ids.slice(1)})).count).toBe(1);
    expect(await read('b')).toEqual(peer);
});

test('retention is opt-in and rollback, disable, reads and restart preserve original age', async () => {
    const id = (await send(note)).entries[0].id;
    await send({...note, op: 'edit', id, text: 'New version'});
    await finish(await start(), true);
    now += 8 * day;
    const before = await send({op: 'status', id, disabled: true});
    expect(before.count).toBe(2);
    expect(await send({op: 'retention', policy})).toHaveProperty('error');
    const changed = await send({op: 'retention', policy, confirmed: true});
    expect(changed.count).toBe(1);
    expect(changed.capacity.records[0].expires).toBe(now + 52 * day);
    db.close();
    open();
    const restored = await send({op: 'rollback', id, revision: 1});
    expect(restored.policy).toEqual(policy);
    expect(restored.capacity.records[0]).toMatchObject({disabled: true, expires: now + 52 * day});
    now += 52 * day;
    expect((await read()).count).toBe(0);
});
