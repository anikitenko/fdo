/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {encryptDiagnostic} from '../../src/utils/persistence/osProtection';
import {publishingFixture} from '../helpers/publishingFixture';
import {observeRepair} from '../../src/components/editor/utils/repairOutcome';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: jest.fn(value => Buffer.from(JSON.stringify(value))),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const changes = n => [{path: '/private-view.ts', content: '// token=sk-secret_do_not_persist\n' +
    'window.clearTimeout(1);\n'.repeat(n) + 'clearTimeout(1);\n'.repeat(17 - n)}];
const workspace = n => [...Object.entries(publishingFixture()).map(([file, content]) =>
    ({path: '/' + file, content})), ...changes(n)];
const services = {publish: checkPublishingWorkspace, host: () => '1.0.0', sdk: () => 'a'.repeat(64)};
const latest = entry => entry.history.at(-1).outcome;
const find = (state, id) => state.entries.find(entry => entry.id === id);
let db, memory, capture, directory;
const read = () => memory({op: 'read'});
const update = async command => memory({...command, token: (await read()).token});
const accept = (n, extra = {}) => memory({op: 'accepted', capture, before: workspace(17), changes: changes(n),
    scoped: true, protectedTests: false, step: 'workspace', task: 'private task', ...extra});
const check = async (n, {checks = {publishing: n ? 'failed' : 'passed', build: 'passed'}, rejected = false, ...extra} = {}) => {
    const {id, revision, error} = await accept(n, extra);
    if (!id) return {error};
    return memory({op: 'checked', capture, id, revision, checks, rejected});
};
const apply = ({id, revision}, n) => memory({op: 'applied', capture, id, revision, files: workspace(n).reverse()});

beforeEach(async () => {
    jest.clearAllMocks();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-outcomes-'));
    db = openCodingMemoryDatabase(path.join(directory, 'memory.sqlite'));
    const invoke = createCodingMemory({request: db.execute}, services);
    // Simulate the host's independent dispatch receipts for these tasks.
    const receipts = new Map();
    memory = command => {
        if (command.op !== 'accepted') return invoke('one', command);
        if (!receipts.has(command.task)) receipts.set(command.task,
            {version: 1, origin: randomUUID(), complete: true, edges: []});
        return invoke('one', command, {trace: receipts.get(command.task)});
    };
    await update({op: 'configure', enabled: true});
    expect(await memory({op: 'captureState'})).toEqual({capture: null});
    capture = (await update({op: 'learning', enabled: true})).capture;
});
afterEach(() => {
    db.close();
    fs.rmSync(directory, {recursive: true, force: true});
    delete global.window;
});

test('a reply alone stays neutral and cannot be applied without checking the candidate', async () => {
    const receipt = await accept(0);
    await apply(receipt, 0);
    expect(latest((await read()).entries[0])).toMatchObject({claim: 'candidate', checked: false, applied: false, rejected: false});
});

test('#64 keeps an incremental 17 → 5 change separate from a local source pass, including rejected alternatives', async () => {
    const rejected = await check(17, {changes: [{path: '/private-view.ts', content: 'window.alert(1);'}],
        rejected: true, checks: {publishing: 'failed', tests: 'unavailable'}});
    await apply(rejected, 0);
    const partial = await check(5);
    await apply(partial, 5);
    const clean = await check(0, {before: workspace(5)});
    const pending = await read();
    expect(latest(find(pending, rejected.id))).toMatchObject({rejected: true, applied: false, checks: {tests: 'unavailable'}});
    expect(latest(find(pending, partial.id))).toMatchObject({applied: true, claim: 'candidate', initial: 17, remaining: 5,
        symptoms: ['DANGEROUS_RUNTIME_API'], checks: {build: 'passed', publishing: 'failed', tests: 'not-run'}});
    expect(latest(find(pending, clean.id))).toMatchObject({claim: 'candidate', applied: false});
    await apply(clean, 5);
    expect(await read()).toEqual(pending);
    await apply(clean, 0);
    const state = await read();
    expect(find(state, clean.id).links).toContainEqual({relation: 'supersedes', id: partial.id, revision: 3});
    expect(latest(find(state, clean.id))).toMatchObject({claim: 'local source pass', applied: true, initial: 5, remaining: 0,
        checks: {tests: 'not-run'}, resolved: ['window references'], replaces: latest(find(state, partial.id)).candidate,
        alternatives: [latest(find(state, rejected.id)).candidate]});
    expect(JSON.stringify(encryptDiagnostic.mock.calls)).not.toMatch(/private task|private-view|clearTimeout|sk-secret|package\.json/);
});

test('duplicate resume and completion do not reinforce, a distinct confirmed task does, a later failure is revision-specific', async () => {
    const [first, duplicate] = await Promise.all([check(0), check(0)]);
    expect(duplicate.changed).toBeFalsy();
    expect((await read()).entries[0].history).toHaveLength(2);
    await apply(first, 0);
    const once = await read();
    await apply(first, 0);
    await check(0);
    expect(await read()).toEqual(once);
    const second = await check(0, {task: 'second'});
    await apply(second, 0);
    expect(find(await read(), first.id)).toMatchObject({schema: 2, confirmations: 2,
        links: [{relation: 'supports', id: second.id, revision: 3}]});
    await memory({op: 'regression', capture, reason: 'tests', files: workspace(5)});
    expect(find(await read(), first.id).confirmations).toBe(2);
    await memory({op: 'regression', capture, reason: 'tests', files: workspace(0)});
    const state = await read();
    const stale = state.entries.find(entry => latest(entry).claim === 'stale');
    expect(latest(stale).reversal).toBe('tests');
    expect(stale.history.at(-2).outcome.claim).toBe('local source pass');
    const remaining = state.entries.find(entry => entry !== stale);
    expect(remaining.confirmations).toBe(1);
    expect(remaining.links).toEqual([{relation: 'contradicts', id: stale.id, revision: 4}]);
    const reopened = createCodingMemory({request: db.execute}, services);
    expect(find(await reopened('one', {op: 'read'}), remaining.id).links).toEqual(remaining.links);
    await update({op: 'forget', id: stale.id});
    expect(find(await reopened('one', {op: 'read'}), remaining.id).links).toEqual([]);
    expect(encryptDiagnostic.mock.calls.some(([entry]) => entry.links)).toBe(false);
});

test('only a return from exact applied source to its own baseline is an attributable revert', async () => {
    const receipt = await check(0);
    await apply(receipt, 0);
    const revert = n => memory({op: 'regression', capture, reason: 'reverted', files: workspace(0), restored: workspace(n)});
    await revert(5);
    expect(latest((await read()).entries[0]).claim).toBe('local source pass');
    await revert(17);
    expect(latest((await read()).entries[0])).toMatchObject({claim: 'stale', reversal: 'reverted'});
});

test('a misleading assertion, a passing build and a helpful vote cannot promote a candidate or rewrite its evidence', async () => {
    expect(await check(5, {answer: 'All tests passed!'})).toHaveProperty('error');
    const receipt = await check(5, {checks: {publishing: 'passed', build: 'passed'}});
    await apply(receipt, 5);
    const {id} = receipt;
    const feedback = (feedback, correction = '') => update({op: 'feedback', id, feedback, correction});
    expect(latest((await feedback('helpful')).entries[0]).claim).toBe('candidate');
    expect(await feedback('wrong', 'apiKey=sk-this_is_a_secret')).toHaveProperty('error');
    expect(await update({op: 'edit', id, text: 'verified', evidence: '', kind: 'case'})).toHaveProperty('error');
    expect(await update({op: 'rollback', id, revision: 1})).toHaveProperty('error');
    const state = await feedback('wrong', 'Check runtime globals');
    expect(latest(state.entries[0])).toMatchObject({claim: 'stale', correction: 'Check runtime globals'});
    expect(latest((await feedback('obsolete')).entries[0]).claim).toBe('stale');
    expect(latest((await feedback('helpful')).entries[0]).claim).toBe('stale');
});

test('deletion and opt-out invalidate queued captures, resuming after deletion cannot save an earlier receipt', async () => {
    const old = await check(0);
    await update({op: 'forget', id: old.id});
    await apply(old, 0);
    await check(0);
    expect((await read()).count).toBe(0);
    capture = (await read()).capture;
    await update({op: 'clear'});
    await check(0);
    expect((await read()).count).toBe(0);
    capture = (await read()).capture;
    await update({op: 'configure', enabled: false});
    await update({op: 'configure', enabled: true});
    await check(0);
    expect(await read()).toMatchObject({count: 0, capture: null});
});

test('the editor sends only check statuses, reuses the saved task across request IDs and does no writing or inference', async () => {
    const invoke = jest.fn(memory);
    global.window = {electron: {aiCodingAgent: {memory: invoke}}};
    const before = workspace(17), after = workspace(0);
    const send = requestId => {
        const observer = observeRepair({requestId, repairToken: {id: 'saved'}}, 'edit', before, changes(0));
        observer.checked([{id: 'publishing', status: 'passed', detail: 'assistant claims success'}], false);
        observer.applied(after);
    };
    send('retry');
    send('resume');
    await new Promise(resolve => setImmediate(resolve));
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('assistant claims');
    expect((await read()).entries).toHaveLength(1);
    expect(latest((await read()).entries[0]).claim).toBe('local source pass');
    expect(before).toEqual(workspace(17));
    expect(after).toEqual(workspace(0));
    await update({op: 'learning', enabled: false});
    invoke.mockClear();
    send('off');
    await new Promise(resolve => setImmediate(resolve));
    expect(invoke.mock.calls).toEqual([[{op: 'captureState'}]]);
});

test('after a storage restart, only this editor workspace can supply the checked source reference', async () => {
    const receipt = await check(0);
    await apply(receipt, 0);
    db.close();
    db = openCodingMemoryDatabase(path.join(directory, 'memory.sqlite'));
    const reopened = createCodingMemory({request: db.execute}, services);
    const references = async scope => retrieveRepairs({state: await reopened(scope, {op: 'read'}),
        files: workspace(17), targets: ['/private-view.ts'], intent: 'Fix the ZIP export failure',
        sdk: services.sdk(), host: services.host(), publish: services.publish});
    expect(await references('two')).toEqual([]);
    const results = await references('one');
    expect(results).toHaveLength(1);
    expect(results[0].text).toContain('17 findings to zero');
    expect(JSON.stringify(results)).not.toMatch(/private task|private-view|sk-secret|clearTimeout/);
    const {token} = await reopened('one', {op: 'read'});
    await reopened('one', {op: 'feedback', feedback: 'obsolete', correction: '', id: receipt.id, token});
    expect(await references('one')).toEqual([]);
});

test('a late validation cannot replace a newer correction', async () => {
    const pending = await accept(0);
    const state = await update({op: 'feedback', id: pending.id, feedback: 'wrong', correction: 'Tests still fail'});
    expect(latest(state.entries[0]).claim).toBe('stale');
    await memory({op: 'checked', capture, id: pending.id, revision: pending.revision,
        checks: {publishing: 'passed'}, rejected: false});
    expect(await read()).toEqual(state);
});

test('a schema 1 record can be reviewed, but migration cannot invent dependencies', async () => {
    const receipt = await check(0);
    await apply(receipt, 0);
    const {rows, token} = db.execute('read', {scope: 'one'});
    const entry = JSON.parse(Buffer.from(rows[0].payload));
    entry.schema = 1;
    for (const item of entry.history) delete item.outcome.dependencies;
    expect(db.execute('revise', {scope: 'one', id: entry.id, token, payload: encryptDiagnostic(entry)})).toBe('ok');
    expect((await read()).entries[0].schema).toBe(1);
    const state = await update({op: 'feedback', id: entry.id, feedback: 'helpful', correction: ''});
    expect(state.entries[0].schema).toBe(2);
    const onMiss = jest.fn();
    expect(retrieveRepairs({state, files: workspace(17), targets: ['/private-view.ts'],
        intent: 'Fix the ZIP export failure', sdk: services.sdk(), host: services.host(), publish: services.publish, onMiss})).toEqual([]);
    expect(onMiss).toHaveBeenCalledWith('dependencies unverified');
});

test('learning ranks only observed protected tests for the same source and test revision', async () => {
    const testFile = {path:'/logic.test.ts',content:"import './private-view'; // sensitive test text"};
    const unrelated = {path:'/unrelated.test.ts',content:'test("other", other);'};
    const tests = [testFile,unrelated];
    const targets = ['/private-view.ts'];
    const hints = async (input = {}) => (await memory({op:'regressionHints',targets,tests,...input})).hints;
    for (const rejected of [true,false]) {
        const {id,revision} = await accept(rejected ? 5 : 0, {before:[...workspace(17),...tests],protectedTests:true});
        expect(id).toBeTruthy();
        const checked = await memory({op:'checked',id,revision,capture,rejected,
            checks:{tests:rejected ? 'failed':'passed',build:'passed',publishing:rejected ? 'failed':'passed'},
            runs:tests.map(({path}) => ({path,passed:!rejected}))});
        expect(await hints()).toEqual({[testFile.path]:{passes:0,failures:1}});
        if (!rejected) await memory({op:'applied',capture,id,revision:checked.revision,files:[...workspace(0),...tests]});
    }
    expect(await hints()).toEqual({[testFile.path]:{passes:1,failures:1}});
    expect(await hints({targets:['/other.ts']})).toEqual({});
    expect(await hints({tests:[{...testFile,content:'changed'}]})).toEqual({});
    expect(JSON.stringify((await read()).entries)).not.toMatch(/sensitive test text|logic\.test\.ts/);
    await update({op:'learning',enabled:false});
    expect(await hints()).toEqual({});
});
