'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { cases, plugins, entries, fingerprint, sdkDigest } = require('./catalog.cjs');
const { evaluate, gradeEdit, gradeReview, integrity } = require('./run.cjs');

const report = (t) => ({ findings: [{ path: t.file, quote: t.mutation, category: t.category }] });
const edit = (t, after = t.original) => ({ path: t.file, before: t.mutation, after });

test('pinned SDK type-checks and both passing and failing implementations execute on a fake host', async () => {
    assert.equal(entries.length, 21);
    assert.match(fingerprint, /^[a-f0-9]{64}$/);
    assert.notEqual(fingerprint, sdkDigest);
    assert.equal(plugins.length, 16);
    assert.deepEqual((await integrity()).verified, [
        '02',
        '03',
        '11',
        '13',
        '19',
        '20',
        '02b',
        '03b',
        '11b',
        '13b',
        '19b',
        '20b',
    ]);
});
for (const t of cases)
    test(t.id + ' keeps public review, symptomatic repair and linked repair separate', async () => {
        const calls = [];
        const replies = [{ findings: [] }, report(t), edit(t), edit(t, t.alternative)];
        const result = await evaluate(t, (request) => {
            calls.push(request);
            return replies.shift();
        });
        assert.deepEqual(result, {
            id: t.id,
            calls: 4,
            clean: 'clear',
            review: 'localized',
            repair: 'pass',
            linkedRepair: 'pass',
            endToEnd: true,
        });
        const [control, review, fix, linked] = calls;
        assert.deepEqual(control.files, t.clean);
        assert.deepEqual(review.files, t.broken);
        assert.deepEqual(review.files, fix.files);
        assert.deepEqual(review.files, linked.files);
        assert.deepEqual(Object.keys(review).sort(), ['categories', 'files', 'instruction']);
        assert.deepEqual(Object.keys(linked).sort(), ['files', 'instruction', 'report']);
        assert.deepEqual(linked.report, report(t).findings[0]);
        assert.equal(fix.report, t.symptom);
        assert.ok(!JSON.stringify(review).includes(t.symptom));
        assert.ok(!JSON.stringify(review).includes(t.original));
        assert.equal(
            gradeReview(t, t.clean, { findings: [{ ...report(t).findings[0], quote: t.original }] }, true),
            'flagged',
        );
        assert.equal(await gradeEdit(t, edit(t, t.wrong)), 'behavior');
    });

test('missed findings count and never suppress independent repair', async () => {
    const t = cases[0];
    const result = await evaluate(t, (input) => (input.report ? edit(t) : { findings: [] }));
    assert.deepEqual(result, {
        id: t.id,
        calls: 3,
        clean: 'clear',
        review: 'missed',
        repair: 'pass',
        linkedRepair: 'no finding',
        endToEnd: false,
    });
});
test('incorrect diagnosis cannot earn end-to-end credit through a lucky patch', async () => {
    const t = cases[0];
    const bad = report(t);
    bad.findings[0].category = 'storage';
    const replies = [{ findings: [] }, bad, edit(t), edit(t)];
    const result = await evaluate(t, () => replies.shift());
    assert.equal(result.review, 'unmatched');
    assert.equal(result.linkedRepair, 'pass');
    assert.equal(result.endToEnd, false);
});
test('enforce edit boundary and never execute unknown source, extra files or instructions', async () => {
    const t = cases[2];
    const baseline = JSON.stringify(t.broken);
    assert.equal(await gradeEdit(t, { ...edit(t), path: '../index.ts' }), 'invalid');
    assert.equal(await gradeEdit(t, { ...edit(t), extra: 'new source' }), 'invalid');
    assert.equal(await gradeEdit(t, edit(t, t.mutation)), 'unchanged');
    assert.equal(await gradeEdit(t, edit(t, 'throw new Error("must never execute")')), 'unsupported');
    assert.equal(JSON.stringify(t.broken), baseline);
    const result = await evaluate(t, () => {
        throw Error('connection failed');
    });
    assert.equal(result.calls, 3);
    assert.equal(result.review, 'transport');
    assert.equal(result.repair, 'transport');
    assert.equal(result.clean, 'transport');
    assert.equal(result.endToEnd, false);
});

test('both mutations are independent with the same clean controls', () => {
    for (const t of cases.slice(0, 6)) {
        const alt = cases.find((other) => other.id === t.id + 'b');
        assert.deepEqual(alt.clean, t.clean);
        assert.equal(alt.file, t.file);
        assert.ok(alt.broken[t.file].includes(t.original));
        assert.ok(t.broken[t.file].includes(alt.original));
    }
});
test('paired SDK reports reject missing, duplicate, inconsistent and stale results', () => {
    const { report } = require('./report.cjs');
    const { sdk } = require('./catalog.cjs');
    const { routes } = require('../../tests/longitudinal/adaptive/protocol.json').live;
    const inputs = [routes['codex-cli'], routes.openrouter].flatMap((route) =>
        ['02', '03b'].map((id) => ({
            route,
            sdk,
            sdkDigest,
            fingerprint,
            result: {
                id,
                calls: 3,
                clean: 'invalid',
                review: 'missed',
                repair: 'pass',
                linkedRepair: 'no finding',
                endToEnd: false,
            },
            dispatches: [
                { outcome: 'length', elapsedMs: 40 },
                { outcome: 'parsed', elapsedMs: 15 },
                { outcome: 'parsed', elapsedMs: 10, raw: 'PRIVATE' },
            ],
        })),
    );
    const view = report(inputs);
    assert.equal(view.results[0].repaired, 2);
    assert.equal(view.results[0].cleanClear, 0);
    assert.equal(view.results[0].endToEnd, 0);
    assert.ok(!JSON.stringify(view).includes('PRIVATE'));
    assert.throws(() => report(inputs.slice(1)));
    assert.throws(() => report([inputs[1], ...inputs.slice(1)]));
    for (const change of [
        { fingerprint: 'stale' },
        { dispatches: [] },
        { result: { ...inputs[0].result, endToEnd: true } },
    ])
        assert.throws(() => report([{ ...inputs[0], ...change }, ...inputs.slice(1)]));
});
