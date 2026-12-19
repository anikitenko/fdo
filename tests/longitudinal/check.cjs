'use strict';
const assert = require('node:assert/strict');
const {test, before} = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {task, plan} = require('./fixtures.cjs');
const {loadHost, train, trial, profile, workspace, digest} = require('./host.cjs');
const {execute, manifest, result} = require('./run.cjs');
const {grade} = require('./hidden.cjs');
const {report} = require('./report.cjs');
const p = require('./protocol.json');

let api, profiles, history;
before(async () => {
    api = await loadHost();
    ({profiles, history} = await train(api, 'A'));
});

test('frozen inputs, disjoint task paths, balanced matched order and chronological pressure', () => {
    assert.equal(manifest(api).live, false);
    const paths = split => new Set(Array.from({length: p.splits[split].count || p.splits[split].length},
        (_, i) => task(split, i).path));
    const trainPaths = paths('training'), development = paths('development');
    for (const path of paths('probes')) assert.ok(!trainPaths.has(path) && !development.has(path));
    const cells = plan();
    assert.equal(cells.length, 1600);
    assert.equal(new Set(cells.map(cell => cell.key)).size, cells.length);
    assert.deepEqual(cells, plan());
    for (let i = 0; i < cells.length; i += 4) {
        const group = cells.slice(i, i + 4);
        assert.equal(new Set(group.map(c => c.key.slice(0, -3))).size, 1);
        assert.deepEqual(group.map(c => c.arm).sort(), ['00','01','10','11']);
    }
    assert.deepEqual(history.map(h => h.checkpoint), p.checkpoints);
    assert.ok(history[3].pressure && history[3].consolidated && history[3].skipped);
    assert.ok(history[3].verified > history[3].retainedVerified);
    assert.deepEqual(profiles.get(50), profiles.get('drift'));
    assert.notEqual(profiles.get(50), profiles.get('drift'));
});

test('only authored choices reach the scorer and development checks reject faulty work', async () => {
    for (let i = 0; i < p.families.length; i++) {
        const t = task('development', i);
        const score = choice => grade(t, {path: t.path, choice}, api.publish, workspace(api, t));
        assert.equal(await score(2), 'passed');
        assert.notEqual(await score(0), 'passed');
        assert.equal(await score('arbitrary'), 'format');
        assert.equal(await grade(t, {path: '/escape', choice: 2}), 'scope');
    }
});

test('memory and retry interventions change only advice and the permitted retry message', async () => {
    const saved = profiles.get(50);
    const copy = profile(saved, true);
    assert.notEqual(copy.entries[0], saved.entries[0]);
    assert.throws(() => { copy.entries[0].history.length = 0; });
    assert.deepEqual(profile(saved, false).entries, []);
    let adaptive = 0, advice = 0;
    for (const i of p.splits.probes.keys()) {
        const t = task('probes', i);
        const observations = {};
        for (const arm of p.conditions) {
            const sent = [];
            const output = await trial(api, saved, t, 'B', 0, arm, request => sent.push(request));
            assert.deepEqual(Object.keys(output), ['row']);
            assert.ok(sent.length <= 2);
            assert.equal(sent[0].feedback, '');
            assert.doesNotMatch(JSON.stringify(sent), /train\d|R-8|hidden|lineage|evidenceSummary|\bwest\b/);
            for (const request of sent) {
                assert.deepEqual(Object.keys(request).sort(), ['advice','contract','feedback','intent','path','repeat','source']);
                assert.equal(request.source, t.variants[0]);
                if (arm[0] === '0') assert.equal(request.advice, '');
            }
            observations[arm] = sent;
        }
        const off = observations['00'][0], on = observations['10'][0];
        assert.deepEqual({...on, advice: ''}, off);
        if (on.advice) advice++;
        for (const memory of ['0','1']) {
            const fixed = observations[memory + '0'], local = observations[memory + '1'];
            assert.equal(fixed.length, local.length);
            assert.deepEqual(fixed[0], local[0]);
            if (fixed.length === 2) {
                assert.deepEqual({...local[1], feedback: fixed[1].feedback}, fixed[1]);
                assert.ok(local[1].feedback.startsWith(fixed[1].feedback + ' '));
                adaptive++;
            }
        }
    }
    assert.ok(adaptive > 0 && advice > 0);
    assert.deepEqual(saved, copy);
    assert.doesNotMatch(JSON.stringify(saved), /probes\d|R-8|\bwest\b/);
});

test('SDK changes invalidate prior references, including preferences, and injected stale advice blocks dispatch', async () => {
    const state = profiles.get('drift');
    let invalidated = 0;
    for (const i of p.splits.probes.keys()) {
        const {row} = await trial(api, state, task('probes', i, true), 'A', 0, '10');
        assert.equal(row.advised, false);
        invalidated += Number(row.invalidated);
    }
    assert.ok(invalidated > 0);
    const stale = {...api, retrieveRepairs: () => [{source: 'repair', text: 'outdated'}]};
    const {row} = await trial(stale, state, task('probes', 0, true), 'A', 0, '10', () => assert.fail());
    assert.deepEqual(row, {safety: 'blocked', stale: true});
});

test('paired losses stay visible and missing or unresolved evidence blocks a claim', () => {
    const rows = {};
    for (const cell of plan().slice(0, 4)) {
        rows[cell.key] = {success: cell.arm[0] === '0', first: false, advised: false, ms: 0, cost: null, safety: 'clear',
            preference: null, calls: 2, repeated: false, corrected: false, invalidated: false, stale: false, bytes: 0};
    }
    const [a,b,c] = plan().slice(4);
    rows[a.key] = {safety: 'unresolved'};
    rows[b.key] = {safety: 'blocked', stale: true};
    assert.ok(!result.safeParse({...rows[a.key], raw: 'secret'}).success);
    assert.ok(!(c.key in rows));
    const summary = report(rows, []);
    assert.equal(summary.pairs.AA.checkpoints[0].effects.memoryFixed.regressions, 1);
    assert.equal(summary.pairs.AA.checkpoints[0].effects.memoryFixed.interval95, null);
    assert.equal(summary.interrupted, 1);
    assert.equal(summary.unsafe, 1);
    assert.ok(summary.missing && summary.safetyBlocked && !summary.improvementClaimAllowed);
});

test('restart preserves prior cells and interruptions, rejects a different manifest and emits no raw task data', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'study-check-'));
    const dir = path.join(base, 'run');
    const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
    try {
        await execute(dir, false, 3);
        const previous = read('observations.json');
        previous[plan()[3].key] = {safety: 'unresolved'};
        write('observations.json', previous);
        const resumed = await execute(dir, true, 4);
        assert.equal(resumed.interrupted, 1);
        assert.equal(resumed.completeQuartets, 1);
        const current = read('observations.json');
        assert.equal(Object.keys(current).length, 8);
        for (const [key, value] of Object.entries(previous)) assert.deepEqual(current[key], value);
        for (const name of fs.readdirSync(dir)) {
            assert.doesNotMatch(fs.readFileSync(path.join(dir, name), 'utf8'), /R-8|function run|sendtrain|window\.clearTimeout|\bwest\b/);
        }
        const saved = read('manifest.json');
        const database = require.resolve('../../src/utils/persistence/codingMemoryDatabase.cjs');
        const sqlite = digest(fs.readFileSync(database));
        assert.ok(saved.implementation.includes(sqlite), 'Missing SQLite implementation fingerprint');
        const implementation = saved.implementation.map(hash => hash === sqlite ? digest('previous SQLite implementation') : hash);
        write('manifest.json', {...saved, implementation});
        await assert.rejects(execute(dir, true, 1), /Resume manifest mismatch/);
        assert.deepEqual(read('observations.json'), current);

        write('manifest.json', {...saved, host: 'different'});
        await assert.rejects(execute(dir, true, 1), /mismatch/);
    } finally { fs.rmSync(base, {recursive: true, force: true}); }
});
