/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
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
