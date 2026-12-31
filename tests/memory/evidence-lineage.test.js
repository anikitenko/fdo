/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {checkedBehavior, dispatchEvidence, evidenceGraph, evidenceJournal, evidenceSummary, guideDigest,
    lineageSchema, repairEvidence} from '../../src/utils/persistence/evidenceLineage';
import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {proposeGuidance} from '../../src/utils/ai/gateway/guidanceProposals';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {repairContextFixture} from '../unit/fixtures/repairContext';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const trace = (...edges) => ({version: 1, complete: true, origin: randomUUID(), edges});
const using = e => ({kind: 'repair', id: e.id, revision: 1, stages: ['included']});
const outcome = e => e.history.at(-1).outcome;
function example(...parents) {
    return {id: randomUUID(), history: [{revision: 1, status: 'curated', outcome: {
        applied: true, task: randomUUID(), claim: 'local source pass', lineage: trace(...parents.map(using)),
    }}]};
}

test('chains, branches, two paths, copies, retries, independent work and contrary evidence', () => {
    const a = example(), b = example(a), c = example(b), d = example(a), e = example(c, d);
    const entries = [a, b, c, d, e];
    const summary = () => repairEvidence(entries, outcome(c));
    expect(summary()).toMatchObject({uses: 5, roots: [{id: a.id}], unresolved: []});
    const retry = example(), copy = example();
    outcome(retry).task = outcome(a).task;
    outcome(copy).lineage = structuredClone(outcome(a).lineage);
    // A retry or copied record must not bridge two already counted origins.
    entries.push(copy);
    expect(summary().roots).toHaveLength(1);
    entries.pop();
    entries.push(retry);
    expect(summary().roots).toHaveLength(1);
    entries.push(copy);
    expect(summary().roots).toHaveLength(1);
    entries.splice(-2);
    const independent = example();
    entries.push(independent);
    expect(summary().roots).toHaveLength(2);
    outcome(independent).claim = 'stale';
    expect(summary()).toMatchObject({roots: [{id: a.id}], contrary: [{id: independent.id}]});
    a.history[0].revision++;
    expect(summary()).toMatchObject({roots: [{id: a.id, revision: 2}]});
    expect(summary().unresolved).toHaveLength(4);
    entries.shift();
    expect(summary().roots).toEqual([]);
});

test('cycles, legacy, expired ancestors, supersession and incomplete dispatch never grant credit', () => {
    const a = example(), b = example(a), c = example(b), legacy = example(), resumed = example();
    outcome(a).lineage.edges.push(using(c));
    delete outcome(legacy).lineage;
    outcome(resumed).lineage.complete = false;
    const entries = [a, b, c, legacy, resumed];
    expect(evidenceSummary(entries, entries).roots).toEqual([]);
    expect(evidenceSummary(entries.reverse(), entries).roots).toEqual([]);
    outcome(a).lineage.edges = [];
    b.links = [{relation: 'supersedes', id: a.id, revision: 1}];
    expect(evidenceSummary(entries, entries).roots).toEqual([]);
    expect(evidenceSummary([b, c], [b, c]).roots).toEqual([]);
});

test('local inspection and declined preview are distinct from a supplied structural reference', () => {
    const a = example(), b = example();
    a.strategy = {id: randomUUID(), revision: 4};
    const revision = a.id + '/1';
    const capture = randomUUID(), journal = evidenceJournal();
    const record = action => dispatchEvidence({records: [{revision, action, sharing: 'ask', source: 'repair'}],
        previews: new Set([revision]), state: {entries: [a]}, guides: new Map(), citations: [],
        failures: [{revision: 'b'.repeat(64), cases: [{id: a.id, revision: 1}]}]});
    const declined = record('withheld');
    expect(lineageSchema.parse(declined).edges).toMatchObject([
        {kind: 'strategy', strategy: a.strategy, stages: ['retrieved', 'previewed']},
        {kind: 'failure', stages: ['retrieved', 'cited']},
    ]);
    outcome(b).lineage = declined;
    expect(evidenceSummary([a, b], [a, b]).roots).toHaveLength(2);
    journal.dispatch('request', capture, record('included'));
    journal.dispatch('request', capture, declined);
    expect(journal.read('request', randomUUID())).toBeUndefined();
    outcome(b).lineage = journal.read('request', capture);
    expect(evidenceSummary([a, b], [a, b]).roots).toEqual([{id: a.id, revision: 1}]);
    a.strategy.revision++;
    expect(evidenceSummary([a, b], [a, b]).unresolved).toEqual([{id: b.id, revision: 1}]);
    journal.clear();
    expect(journal.read('request', capture)).toBeUndefined();
});

test('a distinct passing callback validates only its named behavior', () => {
    const criteria = [{id: 'one', description: 'zero survives', testFile: '/a.test.js', testName: 'zero'}];
    const tests = n => [{path: '/SKILL.md', content: '<!-- fdo-acceptance -->\n~~~json\n' + JSON.stringify(criteria) + '\n~~~'},
        {path: '/a.test.js', content: "import {test} from 'node:test'; test('zero', () => assert.equal(run(" + n + "), 0));"}];
    const checks = {tests: 'passed', acceptance: 'passed'};
    const a = example(), b = example(a), c = example(a);
    outcome(a).validations = checkedBehavior(tests(0), checks);
    outcome(b).validations = checkedBehavior(tests(0), checks);
    outcome(c).validations = checkedBehavior(tests(2), checks);
    expect(checkedBehavior(tests(2), {...checks, acceptance: 'unavailable'})).toEqual([]);
    const summary = repairEvidence([a, b, c], outcome(a));
    expect(summary.roots).toHaveLength(1);
    expect(summary.validations).toHaveLength(2);
    expect(new Set(summary.validations.map(v => v.claim)).size).toBe(1);
    expect(JSON.stringify(summary)).not.toMatch(/zero|assert/);
});

test('approved guidance survives restart and a provider switch without multiplying discovery', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lineage-'));
    const ctx = repairContextFixture();
    const services = {host: () => ctx.host, sdk: () => ctx.sdk, skills: () => [],
        publish: ctx.publish, validator: () => ctx.validator};
    let db, memory;
    function open() {
        db = openCodingMemoryDatabase(path.join(dir, 'cases.sqlite'));
        memory = createCodingMemory({request: db.execute}, services);
    }
    open();
    try {
        const read = () => memory('one', {op: 'read'});
        const send = async (command, receipt) => memory('one', {token: (await read()).token, ...command}, receipt);
        await send({op: 'configure', enabled: true});
        let {capture} = await send({op: 'learning', enabled: true});
        const view = ctx.files.find(f => f.path === '/src/view.ts');
        const fixed = {...view, content: view.content.replaceAll('window.', '')};
        const after = () => ctx.files.map(f => f === view ? fixed : f);
        const journal = evidenceJournal();
        async function dispatch(task, provider, allow = true) {
            const primary = {provider, id: provider, model: 'fixture', contextLength: 32000};
            const assemble = createCodingContext({...ctx, read, primary, configured: () => primary, localOnly: () => false,
                ask: async () => allow, inspect: jest.fn(), dispatch: (key, trace) => journal.dispatch(task, key, trace)});
            const context = await assemble({assistant: primary, prompt: ctx.intent, outputTokens: 500});
            context.verify(Buffer.byteLength(context.prompt));
            expect(journal.read(task, capture)).toBeUndefined();
            context.dispatched();
            return context.prompt;
        }
        async function record(task) {
            const accepted = await memory('one', {op: 'accepted', task, capture, step: 'repair', before: ctx.files,
                changes: [fixed], scoped: true, protectedTests: true}, {trace: journal.read(task, capture)});
            const {id, revision} = await memory('one', {op: 'checked', id: accepted.id, revision: accepted.revision,
                capture, checks: {publishing: 'passed'}, rejected: false});
            await memory('one', {op: 'applied', capture, id, revision, files: after()});
            return (await read()).entries.find(e => e.id === id);
        }
        await dispatch('a', 'openai');
        const a = await record('a');
        expect(a.confirmations).toBe(1);
        const score = async () => retrieveRepairs({...ctx, state: await read(), now: 1})[0].score;
        const initial = await score();
        expect(await dispatch('b', 'codex-cli')).toContain('Prior local registry');
        const b = await record('b');
        expect(outcome(b).lineage.edges[0].stages).toEqual(['retrieved', 'previewed', 'included']);
        expect(await score()).toEqual(initial);
        const state = await read();
        const proposal = proposeGuidance({op: 'guidance', id: a.id, files: after(), token: state.token,
            destination: 'workspace', reverse: false, detailed: false}, state, services);
        expect(proposal.evidence.successes).toHaveLength(1);
        expect(proposal.evidence.uses).toBe(2);
        const guide = ctx.files.find(f => f.path === '/AGENTS.md');
        guide.content += proposal.delta;
        const digest = guideDigest(guide.content);
        const link = {op: 'linkGuidance', id: a.id};
        expect(await send(link)).toHaveProperty('error');
        await send(link, {guide: {id: a.id, token: state.token, revision: 3, digest}});
        db.close();
        open();
        expect(await dispatch('c', 'openai')).toContain('Run fdo validate');
        const c = await record('c');
        expect(outcome(c).lineage.edges).toContainEqual({kind: 'guidance', id: a.id, revision: 3,
            derived: digest, stages: ['retrieved', 'included']});
        expect(c.evidenceSummary).toMatchObject({uses: 3, roots: [{id: a.id}]});
        expect((await memory('two', {op: 'read'})).entries).toEqual([]);
        await send({op: 'forget', id: a.id});
        db.close();
        open();
        expect((await read()).entries.map(e => e.confirmations)).toEqual([0, 0]);
        expect(guide.content).toContain('fdo-guidance-v1');
        capture = (await read()).capture;
        await dispatch('d', 'openai');
        expect(journal.read('d', capture).complete).toBe(false);
        expect((await record('d')).confirmations).toBe(0);
        await send({op: 'configure', enabled: false});
        expect(await dispatch('off', 'openai')).not.toContain('Prior local registry');
        expect(journal.read('off', capture)).toBeUndefined();
    } finally {
        db.close();
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('a diamond needs both exact paths, including the path read after the cached ancestor', () => {
    const root = example(), left = example(root), right = example(root), child = example(left, right);
    const independent = example();
    const entries = [child, right, root, left, independent];
    const file = {path: '/timer.ts', content: 'window.clearTimeout(0)'};
    for (const entry of entries) outcome(entry).dependencies = captureDependencies([file], [file.path]);
    const check = expected => {
        for (const order of [entries, [...entries].reverse()]) {
            const graph = evidenceGraph(order);
            expect(graph.available(left)).toBe(true);
            expect(graph.available(child)).toBe(expected);
            expect(graph.available(independent)).toBe(true);
            expect(graph.resolve(child)).toEqual(expected ? new Set([root]) : null);
        }
    };
    check(true);
    outcome(right).lineage.edges[0].revision++;
    check(false);
    delete outcome(right).lineage.edges[0].revision;
    check(false);
    outcome(right).lineage.edges[0].revision = 1;
    right.history[0].revision++;
    check(false);
});

test('absent revisions never match each other or substitute for an exact current observation', () => {
    const a = example(), b = example(a);
    const stale = structuredClone(b);
    stale.history[0].revision++;
    delete a.history[0].revision;
    delete outcome(b).lineage.edges[0].revision;
    const graph = evidenceGraph([a,b]);
    expect([graph.available(a), graph.available(b), graph.available(stale), graph.resolve(b)])
        .toEqual([false, false, false, null]);
});
