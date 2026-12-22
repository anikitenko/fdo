'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { run, plan, prompt, trial } = require('./run.cjs');
const { catalog, modules } = require('../../src/utils/ai/gateway/synthesis/programs.cjs');
const { suite } = require('../../src/utils/ai/gateway/synthesis/oracles.cjs');
const { synthesize, publicSeed } = require('../../src/utils/ai/gateway/synthesis/search.cjs');

test('all initial policies reach a typed, replayable program with disjoint final grading', async () => {
    const report = await run('--offline');
    assert.equal(report.verified, 36);
    assert.equal(report.recovered, 27);
    for (const domain of Object.keys(catalog)) {
        const rows = report.rows.filter((row) => row.domain === domain);
        assert.equal(new Set(rows.map((row) => row.start.join(''))).size, 4);
        const initial = suite(domain, publicSeed);
        const held = suite(domain, report.heldSeed, initial.cases);
        assert.deepEqual(initial, suite(domain, publicSeed));
        assert.deepEqual(held, suite(domain, report.heldSeed, initial.cases));
        const inputs = new Set(initial.cases.map((row) => JSON.stringify(row.args)));
        assert.ok(held.cases.length && held.cases.every((row) => !inputs.has(JSON.stringify(row.args))));
        const correct = rows.filter((row) => row.evaluated === 1);
        assert.equal(correct.length, 1);
        for (const row of rows) {
            assert.equal(row.status, 'verified');
            assert.equal(row.examples, initial.cases.length);
            assert.equal(row.heldOut, held.cases.length);
            assert.equal(row.evaluated, row.witnesses.length + 1);
            const replay = [...row.start];
            for (const { index, axis } of row.witnesses) {
                assert.equal(initial.cases[index].axis, axis);
                replay[axis] = 1 - replay[axis];
            }
            assert.deepEqual(replay, correct[0].start);
        }
    }
});

test('a response can only select policies and gets no cases, grade or prior transcript', async () => {
    for (const id of Object.keys(catalog)) {
        const view = prompt(id);
        assert.deepEqual(Object.keys(view).sort(), ['choices', 'goal', 'signatures', 'task']);
        const valid = { first: view.choices.first[0], second: view.choices.second[1] };
        assert.deepEqual(plan(id, valid), [0, 1]);
        assert.equal(plan(id, { ...valid, files: {} }), undefined);
        assert.equal(plan(id, { ...valid, first: 'process.exit()' }), undefined);
        assert.throws(() => modules(id, [0, 'function(){}']));
        assert.equal((await trial(id, {}, () => ({}))).status, 'invalid');
        assert.equal(
            (
                await trial(id, {}, () => {
                    throw Error('unavailable');
                })
            ).status,
            'transport',
        );
    }
    await assert.rejects(run('--unknown'));
});

const results = () =>
    suite('history', publicSeed).cases.map((_, i) => ({
        name: 'probe-' + i,
        file: '/properties.test.ts',
        passed: true,
    }));
test('ambiguous, skipped, truncated and infrastructure failures do not guide search', async () => {
    for (const tamper of [
        (r) => r.results.pop(),
        (r) => (r.results[0].name = 'probe-1'),
        (r) => (r.results[0].file = '/wrong.ts'),
        (r) => (r.results[0].skipped = true),
        (r) => (r.results[0].todo = true),
        (r) => (r.timedOut = true),
        (r) => (r.success = false),
        (r) => {
            r.success = false;
            r.results[0].passed = false;
        },
    ]) {
        const report = { success: true, results: results() };
        tamper(report);
        const row = await synthesize('history', [0, 0], () => report);
        assert.equal(row.status, 'inconclusive');
        assert.deepEqual(row.witnesses, []);
        assert.equal(row.files, undefined);
    }
});
test('admission precedes every replay and repeated plans terminate without a winner', async () => {
    let calls = 0;
    const fail = () => {
        calls++;
        const rows = results();
        rows[0].passed = false;
        rows[0].failureKind = 'assertion';
        return { success: false, results: rows.reverse() };
    };
    const denied = await synthesize('history', [0, 0], fail, () => calls === 0);
    assert.equal(calls, 1);
    assert.equal(denied.status, 'stopped');
    assert.equal(denied.files, undefined);
    const cycle = await synthesize('history', [0, 0], fail);
    assert.equal(cycle.evaluated, 2);
    assert.equal(cycle.status, 'stopped');
    assert.equal(cycle.files, undefined);
});
test('a failed held-out check never steers a new plan or dispatch', async () => {
    let calls = 0,
        runs = 0;
    const host = {
        check: () => ({ success: true }),
        execute: (files) => {
            const count = JSON.parse(
                JSON.parse(files['/properties.test.ts'].match(/const rows=JSON\.parse\((.+)\);/)[1]),
            ).length;
            const rows = Array.from({ length: count }, (_, i) => ({
                name: 'probe-' + i,
                file: '/properties.test.ts',
                passed: true,
            }));
            if (++runs > 1) Object.assign(rows[0], { passed: false, failureKind: 'assertion' });
            return { success: runs === 1, results: rows };
        },
    };
    const result = await trial('glob', host, ({ choices }) => {
        calls++;
        return { first: choices.first[0], second: choices.second[0] };
    });
    assert.equal(result.status, 'failed');
    assert.equal(calls, 1);
    assert.equal(runs, 2);
    assert.deepEqual(result.witnesses, []);
});

test('a public pass cannot break a tie or override a denied challenge after a measured failure', async () => {
    for (const mode of ['tie', 'denied', 'missing']) {
        let calls = 0;
        const result = await synthesize(
            'history',
            [0, 0],
            (files) => {
                calls++;
                if (calls === 1) return { success: true, results: results() };
                const evidence = JSON.parse(
                    JSON.parse(files['/properties.test.ts'].match(/const rows=JSON\.parse\((.+)\);/)[1]),
                );
                assert.deepEqual(evidence, [suite('history', publicSeed).cases[0]]);
                return { success: true, results: mode === 'tie' ? results().slice(0, 1) : [] };
            },
            () => !calls || mode !== 'denied',
            { failedDraft: true },
        );
        assert.equal(calls, mode === 'denied' ? 1 : 2);
        assert.equal(result.status, { tie: 'ambiguous', denied: 'stopped', missing: 'inconclusive' }[mode]);
        assert.equal(result.files, undefined);
    }
});
