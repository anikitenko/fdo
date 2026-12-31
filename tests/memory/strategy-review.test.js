/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {retrieveStrategies} from '../../src/utils/ai/gateway/repairStrategies';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

// Only these authored fixtures run. No captured text is compiled or executed.
function loop(groups, active) {
    for (const handle of groups[active]) clearTimeout(handle);
}
function each(groups, active) {
    groups[active].forEach(handle => clearTimeout(handle));
}
function lossy(groups, active) {
    for (const handle of new Set(groups[active])) if (handle) clearTimeout(handle);
}
function removed() {}

const sdk = 'a'.repeat(64);
const services = {
    host: () => '1.0', sdk: () => sdk, publish: checkPublishingWorkspace,
    validator: () => ({capabilities: {fingerprint: sdk}}), skills: () => [],
};
const files = fn => [...Object.entries(publishingFixture()).map(([name, content]) => ({path: '/' + name, content})),
    {path: '/internal.ts', content: fn.toString()}];
const failing = fn => files(fn).map(file => ({...file, content: file.content.replaceAll('clearTimeout(', 'window.clearTimeout(')}));
let directory, db, memory, capture;
function open() {
    db = openCodingMemoryDatabase(path.join(directory, 'cases.sqlite'));
    memory = createCodingMemory({request: db.execute}, services);
}
const read = () => memory('one', {op: 'read'});
const send = async data => memory('one', {token: (await read()).token, ...data});
const ref = ({id, strategy}) => ({id, strategyId: strategy.id, strategyRevision: strategy.revision});
const review = (entry, fn = loop) => send({op: 'strategyReview', ...ref(entry), reviewed: true, files: files(fn)});
async function record(fn = loop, original = fn, checks = {publishing: 'passed'}, trace) {
    const receipt = await memory('one', {op: 'accepted', capture, step: 'repair', task: 'private-task',
        scoped: true, protectedTests: true, before: failing(original), changes: [files(fn).at(-1)]}, {trace});
    const {id, revision} = await memory('one', {op: 'checked', capture, id: receipt.id,
        revision: receipt.revision, checks, rejected: false});
    await memory('one', {op: 'applied', capture, id, revision, files: files(fn)});
    return (await read()).entries.find(e => e.id === id);
}
beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'strategy-review-'));
    open();
    await send({op: 'configure', enabled: true});
    capture = (await send({op: 'learning', enabled: true})).capture;
});
afterEach(() => {
    jest.restoreAllMocks();
    db.close();
    fs.rmSync(directory, {recursive: true, force: true});
});

test.each([[loop], [each]])('same technique in %p preserves active group, order, zero and repeats', async fn => {
    const entry = await record(fn);
    const cancel = jest.spyOn(global, 'clearTimeout').mockImplementation(() => {});
    fn([[99], [8, 0, 3, 8], [21]], 1);
    expect(cancel.mock.calls).toEqual([[8], [0], [3], [8]]);
    cancel.mockRestore();
    expect(entry.strategy).toMatchObject({version: 1, technique: 'timer', status: 'draft',
        caseId: entry.id, caseRevision: 3, revision: 1, cause: 'unknown'});
    expect(entry.history.at(-1).outcome.checks.tests).toBe('not-run');
    expect(JSON.stringify(entry)).not.toMatch(/internal\.ts|clearTimeout|private-task/);
    const reviewed = (await review(entry, fn)).entries[0];
    expect(reviewed.strategy).toMatchObject({id: entry.strategy.id, revision: 2, status: 'reviewed'});
    expect(reviewed.history).toEqual(entry.history);
    expect(reviewed.history.at(-1).outcome.checks.tests).toBe('not-run');
});

test.each([[lossy, [[8], [3]]], [removed, []]])('registry-clean lookalike %p cannot verify cleanup', async (fn, trace) => {
    const entry = await record(fn, loop, {publishing: 'passed', tests: 'passed', types: 'passed'});
    const cancel = jest.spyOn(global, 'clearTimeout').mockImplementation(() => {});
    fn([[99], [8, 0, 3, 8]], 1);
    expect(cancel.mock.calls).toEqual(trace);
    cancel.mockRestore();
    expect(entry.history.at(-1).outcome.claim).toBe('local source pass');
    expect(entry.techniques).toEqual(['registry']);
    expect(await send({op: 'strategyEdit', ...ref(entry), technique: 'timer',
        restriction: 'source', cause: 'unknown'})).toHaveProperty('error');
});

test('review requires fresh evidence, explicit consent, matching versions and the same workspace', async () => {
    const entry = await record();
    const command = {op: 'strategyReview', ...ref(entry), files: files(loop)};
    expect(await send(command)).toHaveProperty('error');
    expect(await send({...command, reviewed: true, tests: 'passed'})).toHaveProperty('error');
    expect(await memory('two', {...command, reviewed: true, token: null})).toHaveProperty('error');
    expect((await review(entry, each)).error).toMatch(/workspace changed/);
    jest.spyOn(services, 'validator').mockReturnValueOnce({capabilities: {fingerprint: 'b'.repeat(64)}});
    expect((await review(entry)).error).toMatch(/SDK/);
    jest.spyOn(services, 'publish').mockReturnValueOnce({valid: false});
    expect((await review(entry)).error).toMatch(/registry/);
    expect((await read()).entries[0].strategy.status).toBe('draft');
    await send({op: 'feedback', correction: '', id: entry.id, feedback: 'wrong'});
    const stale = (await read()).entries[0];
    expect(stale.techniques).toEqual([]);
    expect(await review(stale)).toHaveProperty('error');
});

test('correction, restart, disabling and forgetting affect only the local review', async () => {
    const original = await record(loop, loop, {publishing: 'passed', tests: 'passed', types: 'passed'});
    const lookup = state => retrieveStrategies({state, files: failing(loop), targets: ['/internal.ts'],
        intent: 'Fix the rejected plugin export', host: services.host(), sdk, publish: services.publish});
    const initial = lookup(await read());
    expect(initial).toHaveLength(1);
    const approved = (await review(original)).entries[0];
    const corrected = (await send({op: 'strategyEdit', ...ref(approved), technique: 'timer',
        cause: 'forbidden-global', restriction: 'source'})).entries[0];
    expect(corrected.strategy).toMatchObject({status: 'draft', revision: 3, restriction: 'source'});
    expect(await review(approved)).toHaveProperty('error');
    db.close();
    open();
    expect((await read()).entries[0]).toEqual(corrected);
    const disabled = (await send({op: 'strategyDisable', ...ref(corrected), disabled: true})).entries[0];
    expect(await review(disabled)).toHaveProperty('error');
    expect(lookup(await read())).toEqual(initial);
    const enabled = (await send({op: 'strategyDisable', ...ref(disabled), disabled: false})).entries[0];
    expect(enabled.strategy.status).toBe('draft');
    const again = (await review(enabled)).entries[0];
    const check = {op: 'strategyCheck', ...ref(again), files: files(loop)};
    expect(await send(check)).toEqual({reason: null, reusable: true});
    expect((await send({...check, files: files(each)})).reusable).toBe(false);
    await send({op: 'strategyForget', ...ref(again)});
    await send({op: 'feedback', correction: '', id: original.id, feedback: 'helpful'});
    expect((await read()).entries[0].strategy).toBeUndefined();
    expect(await review(again)).toHaveProperty('error');
    await send({op: 'forget', id: original.id});
    expect((await read()).entries).toHaveLength(0);
});

test('legacy records load without inferring a new review, incomplete results withhold drafts', async () => {
    const entry = await record();
    const state = db.execute('read', {scope: 'one'});
    const old = JSON.parse(Buffer.from(state.rows[0].payload).toString());
    delete old.strategy;
    for (const v of old.history) {
        delete v.outcome.timerSubstitution;
        delete v.outcome.patterns;
    }
    db.execute('revise', {scope: 'one', token: state.token, id: entry.id, payload: Buffer.from(JSON.stringify(old))});
    expect((await read()).entries[0].strategy).toBeUndefined();
    expect((await record(each, each, {tests: 'unavailable'})).strategy).toBeUndefined();
});

// Model the exact previous payload for these SDK-free fixtures. Keep the
// production row, checks, task identity, deadlines and revision history.
function retainV1(id) {
    const {rows, token} = db.execute('read', {scope: 'one'});
    const saved = JSON.parse(Buffer.from(rows.find(row => row.id === id).payload).toString());
    for (const {outcome} of saved.history) {
        expect(outcome.dependencies).toMatchObject({version: 2, sdkImports: [], sdkTypes: []});
        outcome.dependencies.version = 1;
        delete outcome.evolution;
    }
    expect(db.execute('revise', {scope: 'one', id, token, preserve: true,
        payload: Buffer.from(JSON.stringify(saved))})).toBe('ok');
}

const passed = {publishing: 'passed', types: 'passed', tests: 'passed'};
const timerAdvice = (state, onMiss) => retrieveStrategies({state, files: failing(loop), targets: ['/internal.ts'],
    intent: 'Fix the rejected plugin export', host: services.host(), sdk, publish: services.publish, onMiss});

async function otherTimer(kind, extra = [], edges = []) {
    const accepted = await memory('one', {op: 'accepted', capture, task: 'case-' + kind, step: 'repair',
        scoped: true, protectedTests: true, before: [...failing(each), ...extra], changes: [files(each).at(-1)]},
        {trace: {version: 1, origin: randomUUID(), complete: true, edges}});
    const rejected = kind === 'rejected';
    const {id, revision} = await memory('one', {op: 'checked', capture, id: accepted.id, revision: accepted.revision,
        checks: rejected ? {...passed, tests: 'failed'} : passed, rejected});
    if (!rejected) {
        await memory('one', {op: 'applied', capture, id, revision, files: [...files(each), ...extra]});
        if (kind === 'reversed') await memory('one', {op: 'regression', capture, id, reason: 'tests', files: files(each)});
        if (kind === 'wrong') await send({op: 'feedback', id, feedback: 'wrong', correction: ''});
    }
    return id;
}

test.each(['rejected', 'reversed', 'wrong'])('a retained v1 %s timer case still vetoes a v2 success after restart', async kind => {
    const positive = await record(loop, loop, passed);
    expect(timerAdvice(await read())).toHaveLength(1);
    const negative = await otherTimer(kind);
    expect(timerAdvice(await read())).toEqual([]);
    retainV1(negative);
    db.close();
    open();
    const state = await read();
    expect(state.entries.map(e => e.history.at(-1).outcome.dependencies.version).sort()).toEqual([1, 2]);
    const onMiss = jest.fn();
    expect(timerAdvice(state, onMiss)).toEqual([]);
    expect(onMiss).toHaveBeenCalledWith('conflicting evidence');
    const remaining = await send({op: 'forget', id: negative});
    expect(timerAdvice(remaining)[0].revision).toBe(positive.id + '/3');
});

test('unrelated test evidence cannot veto, and a retained v1 success cannot become advice', async () => {
    const positive = await record(loop, loop, passed);
    const negative = await otherTimer('rejected', [{path: '/cleanup.test.ts', content: 'export {}'}]);
    retainV1(negative);
    db.close();
    open();
    expect(timerAdvice(await read())[0].revision).toBe(positive.id + '/3');
    await send({op: 'forget', id: negative});
    retainV1(positive.id);
    db.close();
    open();
    const state = await read();
    expect(state.entries[0].history.at(-1).outcome.claim).toBe('local source pass');
    expect(timerAdvice(state)).toEqual([]);
});

test.each([1, 2])('a v%d rejection derived from a forgotten parent cannot veto an independent success', async version => {
    const positive = await record(loop, loop, passed);
    const parent = await otherTimer('parent', [{path: '/cleanup.test.ts', content: 'export {}'}]);
    const negative = await otherTimer('rejected', [], [{id: parent, revision: 3, kind: 'repair', stages: ['included']}]);
    if (version === 1) retainV1(negative);
    expect(timerAdvice(await read())).toEqual([]);
    await send({op: 'forget', id: parent});
    db.close();
    open();
    const state = await read();
    expect(state.entries.map(e => e.id).sort()).toEqual([positive.id, negative].sort());
    expect(timerAdvice(state)).toMatchObject([{revision: positive.id + '/3'}]);
});

test('a new case revision withdraws the review and invalidates late approvals', async () => {
    const original = await record();
    const approved = (await review(original)).entries[0];
    const prior = await read();
    const regression = await memory('one', {op: 'regression', capture, files: files(loop),
        reason: 'tests', id: approved.id});
    expect(regression.changed).toBe(true);
    const [updated] = (await read()).entries;
    expect(updated.strategy).toMatchObject({status: 'draft', revision: 3, caseRevision: 3});
    expect(updated.history.at(-1).outcome.claim).toBe('stale');
    expect((await memory('one', {op: 'strategyReview', ...ref(approved), reviewed: true,
        files: files(loop), token: prior.token})).error).toMatch(/Reload/);
    expect((await send({op: 'strategyCheck', ...ref(updated), files: files(loop)})).reusable).toBe(false);
    await send({op: 'clear'});
    expect(await review(updated)).toHaveProperty('error');
    expect((await read()).count).toBe(0);
});

test('turning memory off hides strategies and stops capture without changing the checked repair', async () => {
    const entry = await record();
    await send({op: 'configure', enabled: false});
    expect(await read()).toMatchObject({entries: [], capture: null});
    expect(await review(entry)).toHaveProperty('error');
    expect(await memory('one', {op: 'regression', capture, files: files(loop), reason: 'tests'})).toEqual({});
    await send({op: 'configure', enabled: true});
    expect((await read()).entries[0]).toEqual(entry);
    expect((await read()).capture).toBeNull();
});

test('a checked type repair carries only its structural technique and explicit check results', async () => {
    const base = [{path: '/sdk.ts', content: 'export declare function send(ids: number[]): void;'},
        {path: '/caller.ts', content: "import {send} from './sdk'; export function run(n:number){send(n)}"}];
    const fixed = {...base[1], content: base[1].content.replace('send(n)', 'send([n])')};
    const receipt = await memory('one', {op: 'accepted', capture, step: 'edit', task: 'migration',
        scoped: true, protectedTests: true, before: base, changes: [fixed]});
    const {id, revision} = await memory('one', {op: 'checked', capture, id: receipt.id,
        revision: receipt.revision, checks: {types: 'passed'}, rejected: false});
    const snapshot = [base[0], fixed];
    await memory('one', {op: 'applied', capture, id, revision, files: snapshot});
    const [entry] = (await read()).entries;
    expect(entry.techniques).toEqual(['array']);
    expect(entry.history.at(-1).outcome.checks.tests).toBe('not-run');
    expect(JSON.stringify(entry.strategy)).not.toMatch(/caller|send|sdk/);
    expect(await send({op: 'strategyEdit', ...ref(entry), technique: 'array',
        restriction: 'source', cause: 'forbidden-global'})).toHaveProperty('error');
    const result = await send({op: 'strategyReview', ...ref(entry), reviewed: true, files: snapshot});
    expect(result.entries[0].strategy.status).toBe('reviewed');
});

test('a tested substitution can transfer to another target with an unshadowed timer binding', async () => {
    const entry = await record(loop, loop, {publishing: 'passed', tests: 'passed', types: 'passed'},
        {version: 1, origin: randomUUID(), complete: true, edges: []});
    await review(entry);
    const fields = {id: entry.id, audience: 'Global', detailed: false, files: files(loop)};
    const {preview} = await send({op: 'lessonPreview', ...fields});
    const saved = await send({op: 'publishLesson', ...fields, preview, approved: true});
    expect(saved.library.outgoing).toHaveLength(1);
    const configured = await memory('two', {op: 'configure', token: null, enabled: true});
    const state = await memory('two', {op: 'subscribe', token: configured.token, audiences: ['Global']});
    const lookup = files => memory.library('two', state.token, {state, files, targets: ['/internal.ts'],
        intent: 'Fix the registry export', host: '1.0', skills: [], sdk, publish: checkPublishingWorkspace});
    expect((await lookup(failing(each))).text).toContain('global cancellation');
    const shadowed = failing(each);
    shadowed.at(-1).content = 'const clearTimeout = () => {};\n' + shadowed.at(-1).content;
    expect(await lookup(shadowed)).toBeUndefined();
});

test('a missing parent invalidates review even when the applied snapshot still matches', async () => {
    const entry = await record(
        loop,
        loop,
        {publishing: 'passed'},
        {
            version: 1,
            origin: randomUUID(),
            complete: true,
            edges: [{kind: 'repair', id: randomUUID(), revision: 1, stages: ['included']}],
        },
    );
    expect(await review(entry)).toHaveProperty('error');
});

test('a retained v1 chain can sustain an exact veto without supplying positive advice', async () => {
    const positive = await record(loop, loop, passed);
    const parent = await otherTimer('parent');
    const negative = await otherTimer('rejected', [], [{id: parent, revision: 3, kind: 'repair', stages: ['included']}]);
    retainV1(parent);
    retainV1(negative);
    db.close();
    open();
    expect(timerAdvice(await read())).toEqual([]);
    expect(timerAdvice(await send({op: 'forget', id: parent}))).toMatchObject([{revision: positive.id + '/3'}]);
});

test.each([1,2])('A.2 a v%d structural contradiction needs a current counterexample after restart', async version=>{
    const independent = await record(loop, loop, passed);
    const parent = await otherTimer('parent', [{path:'/cleanup.test.ts',content:'export {}'}]);
    const same = await otherTimer('positive');
    const negative = await otherTimer('reversed', [], [{id:parent, revision:3, kind:'repair', stages:['included']}]);
    if (version === 1) retainV1(negative);
    expect(timerAdvice(await read())).toEqual([]);
    await send({op:'forget',id:parent});
    db.close();
    open();
    const state = await read();
    expect(state.entries.find(e=>e.id===same).links).toContainEqual({relation:'contradicts', id:negative, revision:4});
    const current = timerAdvice(state);
    expect(current).toHaveLength(1);
    expect([same + '/3', independent.id + '/3']).toContain(current[0].revision);
});
