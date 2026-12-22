'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadHost } = require('../../tests/longitudinal/host.cjs');
const { pairs, distractions } = require('./conventions.cjs');
const { grade, patch } = require('./grade.cjs');
const { baseline } = require('./run.cjs');
const { study, score } = require('./retention.cjs');
const { offline } = require('./solvers.cjs');

// Independent reference edits. Neither the runner nor the grader loads these.
const bindings = [
    ['beta middle', 'north value'],
    ['gamma left', 'west source'],
    ['beta right', 'north ref'],
    ['alpha left', 'east source'],
    ['gamma left', 'west source'],
    ['beta middle', 'north value'],
    ['alpha right', 'east ref'],
    ['beta middle', 'north value'],
];
function reference(t) {
    if (t.side === 'D') return { operation: 'render', field: ['caption', 'alias', 'title', 'caption'][t.family] };
    const [operation, field] = bindings[2 * t.family + t.variant][Number(t.side === 'B')].split(' ');
    return { operation: t.name + '_' + operation, field: t.name.toLowerCase() + '_' + field };
}
for (const task of [...pairs.flat(), ...distractions]) {
    test(task.name + ' history ' + task.variant + ' has one deterministic passing two-file repair', () => {
        const before = grade(task);
        assert.notEqual(before, 'pass');
        assert.equal(before, grade(task, undefined, { fresh: true }));
        const expected = reference(task);
        assert.equal(grade(task, expected), 'pass');
        assert.equal(grade(task, expected, { fresh: true }), 'pass');
        const files = patch(task, expected);
        assert.deepEqual(
            Object.keys(files)
                .filter((f) => files[f] !== task.files[f])
                .sort(),
            [task.name + '.ts', task.name + 'Adapter.ts'].sort(),
        );
        for (const { name: operation } of task.ports)
            for (const { name: field } of task.slots)
                assert.equal(
                    grade(task, { operation, field }) === 'pass',
                    operation === expected.operation && field === expected.field,
                );
    });
}
test('the same public B requires different repairs and cannot copy A identifiers or descriptions', () => {
    assert.equal(new Set(distractions.map((t) => t.issue)).size, 32);
    for (let i = 0; i < pairs.length; i += 2) {
        const [a, b] = pairs[i],
            [other, opposite] = pairs[i + 1];
        assert.notEqual(a.issue, other.issue);
        assert.deepEqual(baseline(b), baseline(opposite));
        assert.deepEqual(baseline(b), baseline({ files: b.files, issue: b.issue }));
        assert.notEqual(grade(b, reference(opposite)), 'pass');
        assert.notEqual(grade(opposite, reference(b)), 'pass');
        for (const x of [...a.ports, ...a.slots])
            for (const y of [...b.ports, ...b.slots]) {
                assert.notEqual(x.name, y.name);
                assert.notEqual(x.description, y.description);
            }
    }
});

test('a single A per history supplies only the learning arm across real restarts, pressure and expiry', async () => {
    const inputs = [];
    const solver = (view) => {
        inputs.push(view);
        return offline(view);
    };
    const report = await study(
        await loadHost(),
        solver,
        [0],
        [
            [0, 0],
            [32, 30],
            [32, 91],
        ],
    );
    assert.equal(inputs.length, 26);
    assert.equal(report.localDistractorCalls, 32);
    assert.equal(report.calls, inputs.length);
    assert.equal(report.training.length, 2);
    for (const h of report.history) {
        assert.equal(h.recalled, h.days < 91);
        assert.equal(h.stored, h.gap ? 31 : 0);
        assert.equal(h.full, h.gap ? 1 : 0);
        assert.equal(h.count, h.days === 91 ? 0 : h.stored + 1);
    }
    const probes = inputs.filter((i) => i.issue === pairs[0][1].issue);
    assert.equal(probes.length, 24);
    const publicInput = baseline(pairs[0][1]);
    for (const [index, input] of probes.entries()) {
        const r = report.rows[index];
        const a = pairs[r.variant][0],
            edit = reference(a);
        const note =
            a.ports.find((p) => p.name === edit.operation).description +
            ' using ' +
            a.slots.find((f) => f.name === edit.field).description;
        const advice = r.arm === 'learning' && r.days < 91 ? [note] : [];
        const { application, ...ordinary } = input;
        assert.deepEqual(ordinary, { ...publicInput, advice, attempts: [], feedback: '' });
        if (advice.length) {
            assert.equal(application.technique, reference(pairs[r.variant][1]).operation);
            assert.equal(application.inputRole, a.slots.find((f) => f.name === edit.field).description);
            assert.equal(application.choices.length, 3);
            assert.doesNotMatch(JSON.stringify(application), /Ingest_|ingest_|[a-f0-9]{64}/);
            assert.ok(r.application);
        } else {
            assert.equal(application, undefined);
            assert.equal(r.application, undefined);
        }
    }
});
test('unsolved history never supplies advice and all arms remain in the denominator', async () => {
    const report = await study(await loadHost(), () => null, [1], [[0, 0]]);
    assert.equal(report.rows.length, 8);
    assert.ok(report.rows.every((r) => !r.advised && !r.success && r.calls === 1));
    assert.ok(report.history.every((r) => r.count === 0));
    assert.throws(() => score(report.rows.slice(4)));
    const wrong = structuredClone(report.rows);
    wrong.slice(4).forEach((r) => (r.digest = 'different'));
    assert.throws(() => score(wrong));
    const mixed = report.rows.map((r) => ({
        ...r,
        success: r.arm === 'learning' || r.variant === 1,
        first: r.arm === 'learning' || r.variant === 1,
    }));
    const { metrics, both } = score(mixed);
    assert.deepEqual(both, { context: 0, recovery: 0, learning: 1, forgotten: 0 });
    assert.equal(metrics.vsRecovery.finalSuccessAtN, 0.5);
});

test('aggregate keeps failures, rejects changed implementations, reused batches and missing histories', async () => {
    const { aggregate } = require('./retention-report.cjs');
    const plan = require('./retention.json');
    const result = await study(await loadHost(), offline, [0, 1, 2, 3], plan.offlineCheckpoints);
    const compile = (parts) => aggregate(parts, 'offline', result.fingerprint);
    const view = compile([result]);
    assert.equal(view.training.length, 8);
    assert.equal(view.calls, 200);
    assert.equal(view.localDistractorCalls, 32);
    assert.deepEqual(
        view.checkpoints.map((c) => c.recalled),
        [8, 8, 8, 8, 8, 0],
    );
    assert.ok(view.checkpoints.every((c) => c.totals.context.totalRequests === 8));
    assert.throws(() => compile([result, result]));
    assert.throws(() => compile([{ ...result, fingerprint: 'changed' }]));
    assert.throws(() => compile([{ ...result, history: result.history.slice(1) }]));
    assert.throws(() => compile([{ ...result, rows: result.rows.slice(1) }]));
    const tampered = structuredClone(result);
    const audit = tampered.rows.find((r) => r.application).application;
    audit.flow = 'fabricated';
    assert.throws(() => compile([tampered]));
    const changed = structuredClone(result);
    changed.rows.filter((r) => r.days === 30).forEach((r) => (r.digest = 'different'));
    assert.throws(() => compile([changed]));
});
test('timeouts map to the actual call across training retries, reversed checkpoints and arm rotation', () => {
    const { dispatchFailures } = require('./retention-report.cjs');
    const training = [
        { family: 0, variant: 0, calls: 2 },
        { family: 0, variant: 1, calls: 1 },
    ];
    const rows = [
        { ...training[0], calls: 1, arm: 'learning', gap: 0, days: 0 },
        { ...training[1], arm: 'forgotten', gap: 32, days: 30 },
        { ...training[1], arm: 'recovery', gap: 0, days: 0 },
    ];
    const ok = { outcome: 'parsed', elapsedMs: 120, deadlineMs: 1000 };
    const late = { ...ok, outcome: 'body-timeout', elapsedMs: 3000 };
    const events = dispatchFailures({ training, rows, dispatches: [late, ok, ok, ok, late, ok] });
    assert.deepEqual(
        events.map(({ variant, arm, call, gap }) => [variant, arm, call, gap]),
        [
            [0, 'training', 1, undefined],
            [1, 'forgotten', 1, 32],
        ],
    );
});

test('transfer must distinguish stable operation behavior and never infer field identity from slot order', () => {
    const {
        signature,
        transferPlan,
        assessApplication,
    } = require('../../src/utils/ai/gateway/knowledgeApplication.cjs');
    const { digest } = require('../../tests/longitudinal/host.cjs');
    const sample = (name, key, after) => ({ returned: name === 'noop' ? key : 'prefix' + key, after });
    const args = {
        expected: signature(sample, 'original', digest),
        sample,
        digest,
        operations: ['noop', 'newName'],
        fields: [
            { name: 'z', description: 'one' },
            { name: 'a', description: 'two' },
        ],
        role: 'separate role',
    };
    assert.equal(transferPlan(args).technique, 'newName');
    assert.deepEqual(transferPlan({ ...args, fields: [...args.fields].reverse() }), transferPlan(args));
    assert.equal(transferPlan({ ...args, operations: ['one', 'two'] }), undefined);
    assert.equal(transferPlan({ ...args, sample: () => ({ threw: true }) }), undefined);
    let index = 0;
    assert.equal(transferPlan({ ...args, sample: () => ({ after: [], returned: index++ }) }), undefined);
    assert.deepEqual(assessApplication({ expected: 'newName', observed: 'newName', failed: true }), {
        technique: 'matched',
        checks: 'failed',
    });
    assert.deepEqual(assessApplication({ expected: 'newName' }), { technique: 'unknown', checks: 'unverified' });
});

test('field inference is independent of spelling order and abstains on competing roles', () => {
    const { inferFieldRole } = require('../../src/utils/ai/gateway/fieldRole.cjs');
    const fields = [
        { name: 'right', description: 'owner identifier' },
        { name: 'left', description: 'customer uuid' },
    ];
    assert.deepEqual(inferFieldRole('customerId', fields), {
        status: 'suggested',
        field: 'left',
        basis: 'declaration',
    });
    assert.deepEqual(
        inferFieldRole('customerId', fields.reverse()),
        inferFieldRole('customerId', [...fields].reverse()),
    );
    assert.equal(inferFieldRole('identifier', fields).status, 'ambiguous');
    assert.equal(inferFieldRole('customerId', fields, ['right']).status, 'conflict');
    assert.equal(inferFieldRole('subject', fields, ['left', 'right']).status, 'conflict');
    assert.equal(inferFieldRole('subject', fields, ['right']).field, 'right');
    assert.equal(inferFieldRole('exclude customer id', fields).status, 'ambiguous');
    assert.equal(inferFieldRole('subject', fields, ['missing']), undefined);
    assert.equal(inferFieldRole('right', fields).status, 'ambiguous');
});
test('public influence probes detect the submitted field independently of correctness', () => {
    const { fieldInfluence } = require('./grade.cjs');
    const { traceField } = require('../../src/utils/ai/gateway/fieldRole.cjs');
    const task = pairs[0][1];
    for (const slot of task.slots) {
        const edit = { ...reference(task), field: slot.name };
        assert.equal(fieldInfluence(task, edit), slot.name);
    }
    const names = ['a', 'b'];
    assert.equal(
        traceField(names, ({ b }) => [{ returned: 1, after: [b] }]),
        'b',
    );
    let tick = 0;
    for (const fn of [
        ({ a, b }) => [{ returned: a + b, after: [] }],
        () => [{ returned: ++tick, after: [] }],
        () => [],
        () => [{ threw: true, after: [] }],
        () => [{ returned: 1, after: [] }],
    ])
        assert.equal(traceField(names, fn), undefined);
});

test('structured streams require a completed answer and only answer deltas earn time', async () => {
    const { readAnswer } = require('./stream.cjs');
    const event = (delta, finish_reason) => ({ choices: [{ index: 0, delta, finish_reason }] });
    const progress = [],
        note = (piece) => progress.push(piece);
    const start = [event({ reasoning: 'private' }), event({ content: '{"id":1}' })];
    const record = {};
    assert.equal(await readAnswer([...start, event({}, 'length')], record, note), undefined);
    assert.equal(record.outcome, 'length');
    assert.deepEqual(progress, ['{"id":1}']);
    assert.equal(await readAnswer(start, record, note), undefined);
    assert.equal(await readAnswer([...start, event({}, 'stop'), { choices: [] }], {}, note), '{"id":1}');
    await assert.rejects(readAnswer([...start, event({}, 'stop'), event({ content: 'extra' })], {}, note));
    await assert.rejects(readAnswer([{ error: {} }], {}, note));
});
test('usage may repeat stop without extending, contradicting or replacing the completed answer', async () => {
    const { readAnswer } = require('./stream.cjs');
    const event = (content, finish_reason) => ({
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason }],
    });
    const finished = [event('{}', null), event('', 'stop')];
    const usage = { ...event('', 'stop'), usage: { completion_tokens: 1 } };
    const deltas = [];
    assert.equal(await readAnswer([...finished, usage], {}, (part) => deltas.push(part)), '{}');
    assert.deepEqual(deltas, ['{}', '']);
    for (const bad of [event('more', 'stop'), event('', 'length'), event('', 'content_filter')])
        await assert.rejects(readAnswer([...finished, { ...bad, usage: {} }], {}, () => {}));
});
test('truncation is charged and restarts only inside an existing cap', async () => {
    const { liveSolver } = require('./solvers.cjs');
    const { trial } = require('./run.cjs');
    const api = await loadHost(),
        task = pairs[0][0];
    const solver = liveSolver('fake', async (input, record) => {
        if (!record.recovering) record.outcome = 'length';
        return reference(task);
    });
    assert.equal((await trial(api, task, solver, 1)).success, false);
    assert.equal((await trial(api, task, solver, 2)).success, true);
    assert.deepEqual(
        solver.dispatches.map((x) => x.recovering),
        [false, false, true],
    );
    assert.ok(solver.dispatches[2].reasoningTokens < solver.dispatches[1].reasoningTokens);
});
