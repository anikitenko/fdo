/** @jest-environment node */
import Module from 'node:module';
import {copyMemorySdk} from '../helpers/installedMemorySdk';
import {installedSdkCapabilities} from '../../src/utils/sdk/installedSdkCapabilities';
import {memoryEvolution} from '../../src/utils/persistence/memoryEvolution';
import {checkedBehavior} from '../../src/utils/persistence/evidenceLineage';
import {updateDiscovery} from '../../src/utils/persistence/improvementReview';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {matchingFailures} from '../../src/utils/persistence/failureGroups';
import {registryPolicyRevision} from '../../src/utils/persistence/repairOutcomes';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const source = content => ({path: '/private.ts', content});
const files = content => [...Object.entries(publishingFixture()).map(([name, text]) =>
    ({path: '/' + name, content: text})), source(content)];
const original = 'window.clearTimeout(0)';
let db, memory, sdk, directory, capture, assigned;
function open() {
    db = openCodingMemoryDatabase(path.join(directory, 'cases.sqlite'));
    memory = createCodingMemory({request: db.execute}, {publish: checkPublishingWorkspace,
        sdk: () => sdk, host: () => '1', skills: () => assigned});
}
const read = () => memory('one', {op: 'read'});
const send = async command => memory('one', {token: (await read()).token, ...command});
beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'failures-'));
    sdk = 'a'.repeat(64);
    assigned = [];
    open();
    await send({op: 'configure', enabled: true});
    capture = (await send({op: 'learning', enabled: true})).capture;
});
afterEach(() => {
    db.close();
    fs.rmSync(directory, {recursive: true, force: true});
});
async function record(task, content, publishing = 'failed', assistantId = 'first', trace) {
    const receipt = await memory('one', {op: 'accepted', task, capture, step: 'repair', before: files(original),
        changes: [source(content)], assistantId, scoped: true, protectedTests: true}, {trace});
    const {id, revision} = await memory('one', {op: 'checked', id: receipt.id, revision: receipt.revision,
        capture, checks: {publishing}, rejected: publishing !== 'passed'});
    if (publishing === 'passed') await memory('one', {op: 'applied', id, revision, capture, files: files(content)});
    return id;
}
test('only the group with the complete current skill revisions applies, regardless of assignment order', async () => {
    const build = {name: 'build', content: 'Check output'};
    const deploy = {name: 'deploy', content: 'Review artifacts'};
    const none = await record('none', 'window.clearTimeout(1)');
    assigned = [build];
    const one = await record('one', 'window.clearTimeout(1)');
    assigned = [build, deploy];
    const both = await record('both', 'window.clearTimeout(1)');
    const state = await read();
    expect(state.failures).toHaveLength(3);
    const lookup = {state, sdk, host: '1', files: files(original), intent: 'Fix publishing failure',
        targets: ['/private.ts'], publish: checkPublishingWorkspace};
    const matches = skills => matchingFailures({...lookup, skills}, registryPolicyRevision)
        .flatMap(group => group.cases.map(item => item.id));

    expect(matches([])).toEqual([none]);
    expect(matches([build])).toEqual([one]);
    expect(matches([deploy, build])).toEqual([both]);
    expect(matches([deploy])).toEqual([]);
    expect(matches([build, {...deploy, content: 'Updated instructions'}])).toEqual([]);
    expect(matches([build, deploy, {name: 'test', content: 'Check coverage'}])).toEqual([]);
});

test('group verified operations across restart, preserve exceptions and withdraw corrected evidence', async () => {
    const a = await record('a', 'window.clearTimeout(1)');
    expect(await record('a', 'window.clearTimeout(1)')).toBe(a);
    const retry = await record('a', 'window.clearTimeout(2)');
    db.close();
    open();
    const b = await record('b', 'window["clearTimeout"](1)', 'failed', 'second');
    const unrelated = await record('c', 'window.setTimeout(cb, 5)');
    await record('d', '"window.clearTimeout(1)"');
    await record('e', 'window.clearTimeout(1)', 'unavailable');
    await record('f', 'window.clearTimeout(1); window.setTimeout(cb, 5)');
    const state = await read();
    expect(state.failures).toHaveLength(2);
    const group = state.failures.find(g => g.operation === 'window.clearTimeout');
    expect(group).toMatchObject({version: 1, kind: 'incomplete repair', occurrences: 2, counterexamples: []});
    expect(group.cases.map(c => c.id).sort()).toEqual([a, b, retry].sort());
    expect(state.failures.find(g => g.operation === 'window.setTimeout').cases).toEqual([{id: unrelated, revision: 2}]);
    const lookup = {state, sdk, host: '1', files: files(original), intent: 'Fix publishing failure',
        targets: ['/private.ts'], publish: checkPublishingWorkspace};
    expect(matchingFailures(lookup, registryPolicyRevision)).toEqual([group]);
    expect(matchingFailures({...lookup, files: [...files(original), {path: '/AGENTS.md', content: 'changed'}]},
        registryPolicyRevision)).toEqual([]);
    sdk = 'b'.repeat(64);
    const good = await record('g', 'clearTimeout(0)', 'passed');
    expect(matchingFailures({...lookup, state: await read(), sdk}, registryPolicyRevision)).toEqual([]);
    expect((await read()).failures.find(g => g.operation === group.operation).counterexamples)
        .toEqual([expect.objectContaining({id: good, changed: true})]);
    expect((await send({op: 'attribute', id: b, attribution: 'split'})).failures).toHaveLength(3);
    expect((await send({op: 'attribute', id: b, attribution: 'wrong'})).failures).toHaveLength(2);
    await send({op: 'feedback', id: retry, feedback: 'wrong', correction: ''});
    expect((await send({op: 'forget', id: a})).failures.map(g => g.operation)).toEqual(['window.setTimeout']);
    expect((await send({op: 'forget', id: unrelated})).failures).toEqual([]);
});

test('separate task occurrences from independent evidence and invalidate missing ancestry', async () => {
    const trace = {origin: randomUUID(), version: 1, complete: true, edges: []};
    const id = await record('first', 'window.clearTimeout(1)', 'failed', 'first', trace);
    const inherited = {...trace, origin: randomUUID(), edges: [
        {id, revision: 2, kind: 'repair', stages: ['retrieved', 'included']},
    ]};
    await record('second', 'window["clearTimeout"](2)', 'failed', 'second', inherited);
    expect((await read()).failures).toMatchObject([{occurrences: 2, discoveries: 1}]);
    expect((await send({op: 'forget', id})).failures).toMatchObject([{occurrences: 1, discoveries: 0}]);
});

test('newly introduced registry prerequisites stay separate from a prohibited global', async () => {
    const before = files('clearTimeout(0)');
    const manifest = before.find(f => f.path === '/package.json');
    const entry = before.find(f => f.path === '/index.ts');
    const changes = [{...manifest, content: manifest.content + '\n'},
        {...entry, content: entry.content + "\nimport {defineRenderOnLoadActions} from '@anikitenko/fdo-sdk';\ndefineRenderOnLoadActions({});"}];
    const {id, revision} = await memory('one', {op: 'accepted', capture, task: 'manifest', step: 'repair',
        before, changes, scoped: true, protectedTests: true});
    await memory('one', {op: 'checked', id, revision, capture, checks: {publishing: 'failed'}, rejected: true});
    expect((await read()).failures).toMatchObject([{kind: 'violated precondition',
        operation: 'renderOnLoadDeclarativeActions', diagnostic: 'MISSING_FEATURE'}]);
});

const evolution = (overrides = {}) =>
    memory('one', {op: 'memoryEvolution', files: files(original), assistantId: 'first', ...overrides});
const origin = () => ({version: 1, complete: true, origin: randomUUID(), edges: []});
const failed = (task, trace = origin(), n = 1) =>
    record(task, 'window.clearTimeout(' + n + ')', 'failed', 'first', trace);

const project = state => memoryEvolution(state, {
    files: files(original), assistantId: 'first', policy: registryPolicyRevision,
    services: {host: () => '1', sdk: () => sdk, skills: () => assigned},
}).candidates[0];

test('one synthetic named check and its replay validate a recovery without inventing discoveries', async () => {
    const a = await failed('a');
    const trace = origin();
    const positive = await record('control', 'clearTimeout(0)', 'passed', 'first', trace);
    const replay = await record('replay', 'clearTimeout(0)', 'passed', 'first', trace);
    db.close();
    open();
    const state = await read();
    expect(project(state).validations).toEqual([]);
    // Model a separately measured named callback on the restored observations.
    // No test execution or new measurement is authorized by this projection.
    const criteria = [{id:'one',description:'zero survives',testFile:'/a.test.js',testName:'zero'}];
    const validations = checkedBehavior([
        {path:'/SKILL.md',content:'<!-- fdo-acceptance -->\n~~~json\n'+JSON.stringify(criteria)+'\n~~~'},
        {path:'/a.test.js',content:"import {test} from 'node:test'; test('zero', () => assert.equal(run(0), 0));"},
    ], {tests:'passed',acceptance:'passed'});
    expect(validations).toHaveLength(1);
    for (const id of [positive,replay]) {
        state.entries.find(e=>e.id===id).history.at(-1).outcome.validations = validations;
        const view = project(state);
        expect(view.roots).toEqual([{id:a,revision:2}]);
        expect(view.validations).toHaveLength(1);
        expect(view.recoveries).toHaveLength(1);
        expect(view.included).toBe(false);
    }
    expect((await evolution()).candidates[0].validations).toEqual([]);
    // The current positive control cannot count as a recovery for a
    // different installed version that has not been reviewed as equivalent.
    state.entries.find(e=>e.id===a).history.at(-1).outcome.sdk = 'b'.repeat(64);
    expect(project(state)).toMatchObject({contrary:[{changed:true},{changed:true}],recoveries:[],validations:[]});
});

test('a retained alias outside the family can retire a review without changing member revisions', async () => {
    const a = origin(), b = origin();
    const first = await failed('first',a);
    await failed('second',b);
    const state = await read();
    const before = project(state);
    expect(before.roots).toHaveLength(2);
    state.discovery = updateDiscovery({decisions:[]},[before],{op:'improvementReview',id:before.id,
        action:'review',cause:'project',severity:'high'});
    expect(project(state).reviewed).toBe(true);
    const bridge = structuredClone(state.entries.find(e=>e.id===first));
    bridge.id = randomUUID();
    const row = bridge.history.at(-1);
    row.status = 'disabled';
    row.outcome.lineage.aliases = [b.origin];
    state.entries.push(bridge);
    const after = project(state);
    expect(after.cases).toEqual(before.cases);
    expect(after.roots).toHaveLength(1);
    expect(after).toMatchObject({reviewed:false,cause:'unknown'});
});

test('local discovery keeps retries, resume, copied guidance, independent tasks and conflicts distinct', async () => {
    const trace = origin();
    const a = await failed('a', trace);
    await failed('a', origin(), 2);
    await failed('copy', trace);
    const digest = 'd'.repeat(64);
    const {token} = await read();
    await memory('one', {op: 'linkGuidance', token, id: a}, {guide: {id: a, token, revision: 2, digest}});
    db.close();
    open();
    await failed('resume', {...origin(), complete: false});
    const inherited = {
        ...origin(),
        edges: [{id: a, revision: 2, kind: 'guidance', derived: digest, stages: ['included']}],
    };
    await failed('guided', inherited);
    const first = await evolution();
    expect(first).toMatchObject({
        version: 1,
        candidates: [
            {
                included: false,
                threshold: 3,
                roots: [{id: a}],
                cause: 'unknown',
                occurrences: 4,
                reasons: ['below threshold'],
            },
        ],
    });
    const b = await failed('b');
    const c = await failed('c');
    await record('similar', 'window.setTimeout(cb, 5)', 'failed', 'first', origin());
    const good = await record('good', 'clearTimeout(0)', 'passed', 'first', origin());
    const state = await read();
    const result = await evolution();
    expect(result.candidates).toHaveLength(2);
    const group = result.candidates.find((row) => row.id === first.candidates[0].id);
    expect(group).toMatchObject({
        included: true,
        contrary: [{id: good}],
        reasons: ['threshold met', 'counterexamples present'],
    });
    expect(group.roots.map((r) => r.id).sort()).toEqual([a, b, c].sort());
    expect(group.cases).toHaveLength(7);
    expect(group.unresolved).toHaveLength(1);
    expect(JSON.stringify(result)).not.toMatch(/private\.ts|window\.clearTimeout\(0\)|cb, 5/);
    expect(await read()).toEqual(state);
    await send({op: 'forget', id: a});
    db.close();
    open();
    const remaining = (await evolution()).candidates.find((row) => row.id === group.id);
    expect(remaining.roots.map((r) => r.id).sort()).toEqual([b, c].sort());
    expect(remaining.included).toBe(false);
    expect((await evolution({threshold: 2})).candidates.find((row) => row.id === group.id).included).toBe(true);
    expect(await evolution({threshold: 0})).toHaveProperty('error');
    await send({op: 'learning', enabled: false});
    expect(await evolution()).toMatchObject({candidates: []});
});

test('per-entry applicability is read-only, scoped and separate from the historical finding', async () => {
    const a = await failed('a');
    const describe = async (input) => (await evolution(input)).evaluations.find((row) => row.id === a);
    const unrelated = {path: '/other.ts', content: 'export const unrelated=true'};
    expect(await describe({files: [...files(original), unrelated]})).toMatchObject({
        applicability: 'matching',
        revalidation: 'historical',
    });
    for (const file of [
        source(original + ' '),
        {path: '/tsconfig.json', content: '{}'},
        {path: '/tests/new.ts', content: 'test()'},
        {path: '/AGENTS.md', content: 'guide'},
    ]) {
        expect(await describe({files: [...files(original).filter((f) => f.path !== file.path), file]})).toMatchObject(
            {applicability: 'changed', revalidation: 'required'},
        );
    }
    assigned = [{name: 'extra', content: 'private'}];
    expect(await describe()).toMatchObject({reason: 'assigned skills changed'});
    assigned = [];
    sdk = 'b'.repeat(64);
    expect(await describe()).toMatchObject({applicability: 'changed', reason: 'SDK changed'});
    expect((await evolution()).candidates[0].roots).toHaveLength(0);
    sdk = 'a'.repeat(64);
    await send({op: 'attribute', id: a, attribution: 'wrong'});
    expect((await evolution()).candidates).toEqual([]);
    expect(await describe()).toMatchObject({revalidation: 'withdrawn'});
});

test('version equivalence is explicit, order independent and preserves contrary evidence without recertifying', async () => {
    await failed('old');
    sdk = 'c'.repeat(64);
    await failed('new');
    const success = await record('success', 'clearTimeout(0)', 'passed', 'first', origin());
    const state = await read();
    const project = (reviews) =>
        memoryEvolution(
            state,
            {
                files: files(original),
                policy: registryPolicyRevision,
                assistantId: 'first',
                services: {host: () => '1', sdk: () => sdk, skills: () => []},
            },
            reviews,
        ).candidates;
    const distinct = project([]);
    expect(distinct).toHaveLength(2);
    const variants = distinct.map((row) => row.versions[0].key);
    const review = {version: 1, decision: 'equivalent', variants};
    expect(project([{...review, decision: 'proposed'}])).toHaveLength(2);
    expect(project([{...review, variants: [variants[0], 'removed']}])).toHaveLength(2);
    const joined = project([review]);
    expect(joined).toHaveLength(1);
    expect(joined[0].versions).toHaveLength(2);
    expect(joined[0].roots).toHaveLength(1);
    expect(joined[0].contrary.map((r) => r.id)).toEqual([success]);
    expect(project([{...review, variants: [...variants].reverse()}])).toEqual(joined);
    expect(await evolution({reviews: [review]})).toHaveProperty('error');
});

test.each(['disabled', 'expired', 'forgotten', 'wrong'])(
    'a %s root cannot leave independent retries after restart',
    async (reason) => {
        const a = await failed('task');
        await failed('task', origin(), 2);
        if (reason === 'expired') {
            const sql = new DatabaseSync(path.join(directory, 'cases.sqlite'));
            sql.prepare('UPDATE entries SET expires=1 WHERE id=?').run(a);
            sql.close();
        } else if (reason === 'disabled') await send({op: 'status', id: a, disabled: true});
        else if (reason === 'forgotten') await send({op: 'forget', id: a});
        else await send({op: 'attribute', id: a, attribution: 'wrong'});
        db.close();
        open();
        expect((await read()).failures[0].discoveries).toBe(0);
        expect((await evolution()).candidates[0]).toMatchObject({roots: [], unresolved: [expect.anything()]});
    },
);

test('legacy envelopes remain readable and cannot invent a qualified discovery after restart', async () => {
    const id = await failed('legacy');
    const sql = new DatabaseSync(path.join(directory, 'cases.sqlite'));
    const record = JSON.parse(Buffer.from(sql.prepare('SELECT payload FROM entries WHERE id=?').get(id).payload));
    for (const {outcome} of record.history) {
        delete outcome.evolution;
        outcome.dependencies.version = 1;
    }
    record.schema = 1;
    sql.prepare('UPDATE entries SET payload=? WHERE id=?').run(Buffer.from(JSON.stringify(record)), id);
    sql.close();
    for (let i = 0; i < 2; i++) {
        db.close();
        open();
        expect((await read()).entries[0]).toMatchObject({schema: 1, id});
        expect((await evolution()).evaluations[0].revalidation).toBe('unresolved');
        expect((await evolution()).candidates[0].roots).toEqual([]);
    }
});

test('a superseding read, source invalidation or queued permission change discards the pending projection', async () => {
    await failed('fresh');
    const command = {op: 'memoryEvolution', files: files(original), assistantId: 'first'};
    const {token} = await read();
    const call = (receipt) => memory('one', command, receipt);
    const first = call();
    const latest = call();
    expect(await first).toHaveProperty('error');
    expect((await latest).candidates[0].roots).toHaveLength(1);
    let current = true;
    const stale = call({current: () => current});
    current = false;
    expect(await stale).toHaveProperty('error');
    const inFlight = call();
    const revoke = memory('one', {op: 'learning', enabled: false, token});
    expect(await inFlight).toHaveProperty('error');
    await revoke;
    expect((await call()).candidates).toEqual([]);
});

test('an omitted or substituted assistant cannot hide a revoked skill assignment', async () => {
    await failed('bound');
    for (const assistantId of [undefined, 'other']) {
        const result = await evolution({assistantId});
        expect(result.evaluations[0].revalidation).toBe('unresolved');
        expect(result.candidates[0].roots).toEqual([]);
    }
});

test('one target changes while the other stays eligible, host and policy mismatches require checks', async () => {
    const a = await failed('scoped');
    const other = {path: '/separate.ts', content: original};
    const before = files('clearTimeout(0)').concat(other);
    const saved = await memory(
        'one',
        {
            op: 'accepted',
            capture,
            task: 'separate',
            step: 'repair',
            scoped: true,
            protectedTests: true,
            before,
            changes: [{...other, content: 'window.clearTimeout(4)'}],
        },
        {trace: origin()},
    );
    const b = await memory('one', {
        op: 'checked',
        capture,
        id: saved.id,
        revision: saved.revision,
        checks: {publishing: 'failed'},
        rejected: true,
    });
    const state = await read();
    const services = {host: () => '1', sdk: () => sdk, skills: () => []};
    const inspect = (overrides = {}) =>
        memoryEvolution(state, {
            files: before,
            policy: registryPolicyRevision,
            assistantId: 'first',
            services,
            ...overrides,
        });
    const result = inspect();
    expect(result.evaluations.find((row) => row.id === a)).toMatchObject({revalidation: 'required'});
    expect(result.evaluations.find((row) => row.id === b.id)).toMatchObject({revalidation: 'historical'});
    expect(result.candidates.flatMap((row) => row.roots)).toEqual([{id: b.id, revision: b.revision}]);
    for (const update of [{policy: 'new'}, {services: {...services, host: () => '2'}}])
        expect(inspect(update).evaluations.every((row) => row.revalidation === 'required')).toBe(true);
    const missing = inspect({
        services: {
            ...services,
            validator: () => {
                throw Error('missing SDK');
            },
        },
    });
    expect(missing.evaluations.every((row) => row.revalidation === 'unresolved')).toBe(true);
    expect(missing.candidates.flatMap((row) => row.roots)).toEqual([]);
});

test('an interrupted check remains unverified through restart, and a stale result cannot overwrite a revision', async () => {
    const saved = await memory(
        'one',
        {
            op: 'accepted',
            capture,
            task: 'unfinished',
            step: 'repair',
            scoped: true,
            protectedTests: true,
            before: files(original),
            changes: [source('window.clearTimeout(3)')],
        },
        {trace: origin()},
    );
    db.close();
    open();
    expect(await evolution()).toMatchObject({evaluations: [{revalidation: 'unresolved'}], candidates: []});
    await send({op: 'status', id: saved.id, disabled: true});
    expect(
        await memory('one', {
            op: 'checked',
            capture,
            id: saved.id,
            revision: saved.revision,
            checks: {publishing: 'failed'},
            rejected: true,
        }),
    ).toEqual({});
    expect((await evolution()).candidates).toEqual([]);
});

test('the installed SDK label stays attached to the affected build after upgrades and restart', async () => {
    const sdkIdentity = jest.fn(() => ({fingerprint: sdk, sdkVersion: '1.16.1'}));
    memory = createCodingMemory({request: db.execute}, {
        publish: checkPublishingWorkspace, host: () => '1', sdk: () => sdk, sdkIdentity, skills: () => [],
    });
    await failed('version');
    const prior = sdk;
    sdk = 'b'.repeat(64);
    db.close();
    open();
    expect((await evolution()).candidates[0].versions).toMatchObject([
        {host: '1', sdk: prior, sdkVersion: '1.16.1', model: null},
    ]);
    expect(sdkIdentity).toHaveBeenCalledTimes(1);
});

const lookup = state => ({state, files: files(original), intent: 'Fix publishing failure', targets: ['/private.ts'],
    host: '1', sdk, publish: checkPublishingWorkspace});

test.each(['inherited', 'retry'])('an orphaned %s failure remains history without blocking library fallback after restart', async kind => {
    await send({op: 'subscribe', audiences: ['Global']});
    const parent = await failed('first');
    const child = kind === 'retry' ? await failed('first', origin(), 2) : await failed('inherited', {...origin(), edges: [
        {id: parent, revision: 2, kind: 'repair', stages: ['included']},
    ]});
    await send({op: 'forget', id: parent});
    db.close();
    open();
    const state = await read();
    expect(state.failures).toMatchObject([{discoveries: 0, cases: [{id: child}]}]);
    const primary = {provider: 'ollama', model: 'fixture', id: 'first', contextLength: 32000};
    const library = jest.fn((token, query) => memory.library('one', token, query));
    const ask = jest.fn(), inspect = jest.fn(), dispatch = jest.fn();
    const prepare = createCodingContext({...lookup(state), primary, read, library, ask, inspect, dispatch,
        current: () => true, validator: {capabilities: {fingerprint: sdk}}});
    const prompt = 'Repair the rejected export';
    expect((await prepare({assistant: primary, prompt, outputTokens: 500})).prompt).toBe(prompt);
    expect(library).toHaveBeenCalledTimes(1);
    expect(inspect.mock.calls[0][0].failures).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect((await evolution()).candidates[0]).toMatchObject({
        roots: [], unresolved: [{id: child, reason: 'unresolved ancestry'}],
    });
    expect(await read()).toEqual(state);
});

test('one historical v1 dependency cannot hide a matching v2 failure in the same group', async () => {
    const legacy = await failed('old');
    const current = await failed('current');
    const good = await record('good', 'clearTimeout(0)', 'passed', 'first', origin());
    const sql = new DatabaseSync(path.join(directory, 'cases.sqlite'));
    const envelope = JSON.parse(Buffer.from(sql.prepare('SELECT payload FROM entries WHERE id=?').get(legacy).payload));
    for (const {outcome} of envelope.history) {
        delete outcome.evolution;
        outcome.dependencies.version = 1;
    }
    sql.prepare('UPDATE entries SET payload=? WHERE id=?').run(Buffer.from(JSON.stringify(envelope)), legacy);
    sql.close();
    db.close();
    open();
    const state = await read();
    expect(state.failures).toMatchObject([{occurrences: 2}]);
    const match = (overrides = {}) => matchingFailures({...lookup(state), ...overrides}, registryPolicyRevision);
    const active = match();
    expect(active).toMatchObject([{occurrences: 1, discoveries: 1, cases: [{id: current, revision: 2}]}]);
    const strategy = state.entries.find(entry => entry.id === good).strategy;
    expect(active[0].counterexamples).toEqual([{id: good, revision: 3, changed: false,
        strategy: {id: strategy.id, revision: strategy.revision}}]);
    expect(active[0].revision).not.toBe(state.failures[0].revision);
    expect(match({files: files('window.clearTimeout(8)')})).toEqual(active);
    expect(match({files: files('window.setTimeout(cb, 5)')})).toEqual([]);
    expect(matchingFailures(lookup(state), 'other')).toEqual([]);
    expect(match({host: 'other'})).toEqual([]);
    expect(match({sdk: 'b'.repeat(64)})).toEqual([]);
    expect(match({files: [...files(original), {path: '/tsconfig.json', content: '{}'}]})).toEqual([]);
    expect(match({skills: [{name: 'new', content: 'changed'}]})).toEqual([]);
    expect(await read()).toEqual(state);
});

test('a retained failure cannot be matched using an earlier group revision or beyond its deadline', async () => {
    const id = await failed('record');
    const {failures} = await read();
    await send({op: 'status', id, disabled: true});
    const state = await send({op: 'status', id, disabled: false});
    expect(state.failures[0].cases[0].revision).toBeGreaterThan(failures[0].cases[0].revision);
    const current = lookup(state);
    expect(matchingFailures(current, registryPolicyRevision)).toEqual(state.failures);
    expect(matchingFailures({...current, state: {...state, failures}}, registryPolicyRevision)).toEqual([]);
    const now = state.capacity.records[0].expires;
    expect(matchingFailures({...current, now}, registryPolicyRevision)).toEqual([]);
});

test('a repeated acceptance preserves its second origin and exact retry pin across restart', async () => {
    const originalTrace = origin(), replay = origin();
    const parent = await failed('original', originalTrace);
    expect(await failed('original', replay)).toBe(parent);
    db.close();
    open();
    const copy = await failed('copy', replay);
    const state = await read();
    const stored = id => state.entries.find(e => e.id === id).history.at(-1);
    expect(stored(parent).outcome.lineage).toMatchObject({origin: originalTrace.origin, aliases: [replay.origin]});
    expect(stored(copy).outcome.evolution.retryOf).toEqual({id: parent, revision: stored(parent).revision});
    expect((await evolution()).candidates[0].roots).toEqual([{id: parent, revision: stored(parent).revision}]);
    await send({op: 'forget', id: parent});
    db.close();
    open();
    expect((await evolution()).candidates[0]).toMatchObject({roots: [], unresolved: [{id: copy}]});
});

test.each([[true,true], [true,false], [false,true], [false,false]])(
    'A.2 reaccepting A after B used P preserves ancestry (passed %s, receipt %s)', async (passed, received) => {
        await send({op:'subscribe', audiences:['Global']});
        const parent = await failed('parent');
        const content = passed ? 'clearTimeout(0)' : 'window.clearTimeout(2)';
        const a = await record('retry', content, 'failed', 'first', origin());
        const edge = {id:parent, revision:2, kind:'repair', stages:['included']};
        await failed('retry', {...origin(), edges:[edge]}, 3);
        expect(await record('retry', content, passed ? 'passed' : 'failed', 'first', received ? origin() : undefined)).toBe(a);
        await send({op:'forget', id:parent});
        db.close();
        open();
        const state = await read();
        const saved = state.entries.find(e=>e.id===a);
        const final = saved.history.at(-1).outcome;
        const primary = {provider:'ollama', model:'fixture', id:'first', contextLength:32000};
        const library = jest.fn(), ask = jest.fn(), dispatch = jest.fn();
        const prepare = createCodingContext({...lookup(state), primary, read, library, ask, inspect:jest.fn(), dispatch,
            current:()=>true, validator:{capabilities:{fingerprint:sdk}}});
        await prepare({assistant:primary, prompt:'Repair the rejected export', outputTokens:500});
        expect({inherited:final.lineage.edges, retrievable:retrieveRepairs(lookup(state)).length,
            confirmations:saved.confirmations || 0, matches:matchingFailures(lookup(state), registryPolicyRevision).length,
            discoveries:(await evolution()).candidates.flatMap(group=>group.roots).length,
            fallback:library.mock.calls.length, previews:ask.mock.calls.length, dispatches:dispatch.mock.calls.length})
            .toEqual({inherited:[edge], retrievable:0, confirmations:0, matches:0, discoveries:0,
                fallback:1, previews:0, dispatches:0});
        expect(await read()).toEqual(state);
    });

test('Patch B only environment inputs invalidate a retained failure across restart', async () => {
    const id = await record('environment', 'window.clearTimeout(1)');
    db.close();
    open();
    const state = await read();
    const matches = path => matchingFailures({state, sdk, host:'1', intent:'Fix publishing failure', targets:['/private.ts'],
        files:[...files(original), {path, content:'export const noop = 1;'}], publish:checkPublishingWorkspace},
        registryPolicyRevision).flatMap(g => g.cases.map(c => c.id));
    const paths = ['/clock.ts', '/src/blocked.ts', '/docs/lock-notes.md', '/package-lock.json', '/yarn.lock',
        '/pnpm-lock.yaml', '/nested/bun.lockb', '/npm-shrinkwrap.json', '/nested/package.json', '/tsconfig.build.json'];
    expect(paths.map(matches)).toEqual([[id], [id], [id], [], [], [], [], [], [], []]);
});

function prepareReference(state, snapshot = files(original)) {
    const primary = {provider:'openai', id:'first', model:'fixture', contextLength:32000};
    return createCodingContext({files:snapshot, targets:['/private.ts'], intent:'Fix publishing failure',
        primary, configured:()=>primary, read:async()=>state, current:()=>true, localOnly:()=>false, host:'1',
        validator:{capabilities:{fingerprint:sdk}}, ask:async()=>true, inspect:jest.fn(), publish:checkPublishingWorkspace})
        ({assistant:primary, prompt:'Fix publishing failure', outputTokens:500});
}

test('Patch B inherited deadline and exact revision survive SQLite restart without pinning unrelated rows', async () => {
    const trace = parent => ({version:1, origin:randomUUID(), complete:true, edges:parent ?
        [{id:parent, revision:2, kind:'repair', stages:['included']}] : []});
    const root = await record('root', 'window.clearTimeout(1)', 'failed', 'first', trace());
    const middle = await record('middle', 'window.clearTimeout(2)', 'failed', 'first', trace(root));
    const child = await record('verified', 'clearTimeout(0)', 'passed', 'first', trace(middle));
    const unrelated = await record('other', 'window.clearTimeout(3)', 'failed', 'first', trace());
    const deadline = Date.now() + 600000;
    db.close();
    const sqlite = new DatabaseSync(path.join(directory, 'cases.sqlite'));
    sqlite.prepare('UPDATE entries SET expires=? WHERE id=?').run(deadline, root);
    sqlite.prepare('UPDATE entries SET expires=? WHERE id=?').run(deadline - 1000, unrelated);
    sqlite.close();
    open();
    const state = await read();
    const pending = await prepareReference(state);
    expect(pending.prompt).toContain('Prior local registry');
    expect(state.capacity.records.find(r=>r.id===child).expires).toBeGreaterThan(deadline);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(deadline - 1);
    try {
        pending.verify(1000);
        clock.mockReturnValue(deadline);
        expect(() => pending.verify(1000)).toThrow(/expired/i);
    } finally { clock.mockRestore(); }
});

test.each(['revision', 'source'])('Patch B prepared %s must still match at the last check', async mode => {
    const parent = await record('parent', 'window.clearTimeout(1)', 'failed', 'first',
        {version:1, origin:randomUUID(), complete:true, edges:[]});
    await record('child', 'clearTimeout(0)', 'passed', 'first', {version:1, origin:randomUUID(), complete:true,
        edges:[{id:parent, revision:2, kind:'repair', stages:['included']}]});
    db.close();
    open();
    const state = await read(), snapshot = files(original);
    const result = await prepareReference(state, snapshot);
    expect(result.prompt).toContain('Prior local registry');
    await result.revalidate();
    result.verify(1000);
    if (mode === 'revision') state.entries.find(e=>e.id===parent).history.at(-1).revision++;
    else snapshot.at(-1).content += ' ';
    expect(() => result.verify(1000)).toThrow(/changed|expired/i);
});

test('Patch B runtime-only drift withdraws retained SDK evidence across restart', async () => {
    const {dist} = copyMemorySdk(directory);
    const resolve = Module.createRequire(path.join(directory, 'host.cjs'));
    const installed = () => installedSdkCapabilities(resolve, require('@anikitenko/fdo-sdk'));
    const previous = installed();
    sdk = previous.fingerprint;
    const repair = "import {DOM as Local} from '@anikitenko/fdo-sdk'; clearTimeout(0);";
    const id = await record('before', repair, 'passed');
    db.close();
    open();
    const lookup = async capabilities => retrieveRepairs({state:await read(), files:files(original), host:'1',
        sdk:capabilities.fingerprint, capabilities, targets:['/private.ts'], intent:'Fix publishing failure',
        publish:checkPublishingWorkspace});
    expect(await lookup(previous)).toMatchObject([{revision:id+'/3'}]);
    fs.appendFileSync(path.join(dist,'fdo-sdk.mjs'), '\n// runtime revision');
    const current = installed();
    const stale = await lookup(current);
    sdk = current.fingerprint;
    const control = await record('after', 'clearTimeout(0)', 'passed');
    db.close();
    open();
    expect(await lookup(current)).toMatchObject([{revision:control+'/3'}]);
    expect((await read()).entries).toHaveLength(2);
    expect(stale).toEqual([]);
});
