'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { digest, readCohort } = require('./cohort.cjs');
const historical = require('../../docs/assets/adaptive-repair/sdk-completion-offline.json');
const previous = require('../../docs/assets/adaptive-repair/sdk-1.16.1-offline.json');
const current = require('../../docs/assets/adaptive-repair/sdk-1.17.0-offline.json');
const { cases, plugins, entries, fingerprint, sdkDigest } = require('./catalog.cjs');
const { evaluate, gradeEdit, gradeReview, integrity } = require('./run.cjs');

const report = (t) => ({ findings: [{ path: t.file, quote: t.mutation, category: t.category }] });
const edit = (t, after = t.original) => ({ path: t.file, before: t.mutation, after });

test('identical example and declaration trees do not transfer the 1.16.1 qualification', () => {
    const archive = require.resolve('../../docs/assets/adaptive-repair/sdk-1.16.1-offline.json');
    assert.equal(digest(fs.readFileSync(archive)), '647f4872aa49d84615450eb7f88835529891bb22b76b9557dd8ec8662a72411e');
    assert.equal(current.sdk, '1.17.0');
    assert.equal(current.sdkDigest, previous.sdkDigest);
    assert.equal(current.declarationDigest, previous.declarationDigest);
    assert.notEqual(current.integrity, previous.integrity);
    assert.notEqual(current.fingerprint, previous.fingerprint);
});

test('matching examples cannot authorize another SDK, changed declarations or a changed tree', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-cohort-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.cpSync(path.dirname(require.resolve('@anikitenko/fdo-sdk/package.json')), root, { recursive: true });
    assert.equal(readCohort(root).provenance.sdkDigest, historical.sdkDigest);
    const manifest = path.join(root, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    for (const version of [historical.sdk, previous.sdk, '1.16.2']) {
        fs.writeFileSync(manifest, JSON.stringify({ ...pkg, version }));
        assert.throws(() => readCohort(root), /Unsupported SDK benchmark cohort/);
    }
    fs.writeFileSync(manifest, JSON.stringify(pkg));
    for (const file of ['dist/@types/version.d.ts', 'examples/02-interactive-plugin.ts', pkg.main]) {
        const target = path.join(root, file);
        const original = fs.readFileSync(target);
        fs.appendFileSync(target, '\n');
        assert.throws(() => readCohort(root), /SDK inputs changed/);
        fs.writeFileSync(target, original);
    }
});

test('pinned SDK type-checks and both passing and failing implementations execute on a fake host', async () => {
    assert.equal(entries.length, 21);
    assert.match(fingerprint, /^[a-f0-9]{64}$/);
    assert.notEqual(fingerprint, sdkDigest);
    assert.equal(plugins.length, 16);
    const record = await integrity();
    assert.deepEqual(record, current);
    assert.notEqual(record.fingerprint, historical.fingerprint);
    assert.deepEqual(record.verified, [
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
        const reviews = [{ findings: [] }, report(t)];
        if (t.id.endsWith('b')) reviews.reverse();
        const replies = [...reviews, edit(t), edit(t, t.alternative)];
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
        const [control, review, fix, linked] = t.id.endsWith('b')
            ? [calls[1], calls[0], ...calls.slice(2)]
            : calls;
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
    assert.equal(await gradeEdit(t, edit(t, 'throw new Error("must never execute")')), 'types');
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
    const ids = cases.map((t) => t.id);
    const complete = [routes['codex-cli'], routes.openrouter].flatMap((route) =>
        ids.map((id) => ({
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
                { outcome: id.endsWith('b') ? 'parsed' : 'length', elapsedMs: 40 },
                { outcome: id.endsWith('b') ? 'length' : 'parsed', elapsedMs: 15 },
                { outcome: 'parsed', elapsedMs: 10, raw: 'PRIVATE' },
            ],
        })),
    );
    assert.equal(report(complete, ids).results[1].repaired, 12);
    assert.throws(() => report(complete.slice(0, -1), ids));
    assert.throws(() => report(complete.with(-1, complete[0]), ids));
    const inputs = complete.filter((row) => ['02', '03b'].includes(row.result.id));
    const view = report(inputs);
    assert.equal(view.results[0].repaired, 2);
    assert.equal(view.results[0].cleanClear, 0);
    assert.equal(view.results[0].endToEnd, 0);
    assert.ok(!JSON.stringify(view).includes('PRIVATE'));
    assert.throws(() => report(inputs.slice(1)));
    assert.throws(() => report([inputs[1], ...inputs.slice(1)]));
    assert.throws(() => report(inputs.map((row) => ({ ...row, sdk: historical.sdk }))));
    assert.throws(() => report(inputs.map((row) => ({ ...row, fingerprint: historical.fingerprint }))));
    assert.throws(() => report(inputs.map((row) => ({ ...row, sdk: previous.sdk, fingerprint: previous.fingerprint }))));
    for (const change of [
        { sdk: historical.sdk },
        { sdk: previous.sdk },
        { fingerprint: previous.fingerprint },
        { sdk: '1.16.2' },
        { sdkDigest: '0'.repeat(64) },
        { fingerprint: historical.fingerprint },
        { fingerprint: 'stale' },
        { dispatches: [] },
        { result: { ...inputs[0].result, endToEnd: true } },
    ])
        assert.throws(() => report([{ ...inputs[0], ...change }, ...inputs.slice(1)]));
});

test('one shared restart is charged, never supplies partial content or oracle state and records only local coordinates', async () => {
    const t = cases[0],
        audit = {},
        turns = [];
    const cut = () => {
        throw Object.assign(Error('PRIVATE'), { code: 'INCOMPLETE_COMPLETION' });
    };
    const replies = [cut, () => ({ findings: [] }), () => report(t), cut, () => edit(t)];
    const result = await evaluate(
        t,
        (payload) => {
            turns.push(payload);
            return replies.shift()();
        },
        audit,
    );
    assert.equal(result.calls, 5);
    assert.equal(result.repair, 'transport');
    assert.equal(result.endToEnd, true);
    assert.equal(audit.retry, 'clean');
    assert.equal(audit.review.path, t.file);
    assert.equal(audit.review.category, t.category);
    assert.ok(audit.review.line > 0);
    assert.deepEqual(turns[0], turns[1]);
    assert.ok(!JSON.stringify(audit).includes(t.mutation));
    assert.ok(!JSON.stringify(turns).includes('PRIVATE'));
});
test('ordinary provider errors never trigger nested SDK retries', async () => {
    const t = cases[0],
        audit = {};
    const r = await evaluate(
        t,
        () => {
            throw Error('denied');
        },
        audit,
    );
    assert.equal(r.calls, 3);
    assert.equal(audit.retry, undefined);
});

test('semantically equivalent repairs pass in isolated worker while unsafe and looping edits are stopped', async () => {
    const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
    const equivalents = [
        ['02', 'this.counter = this.counter + 1;'],
        ['11', '.filter((e) => Boolean(e.active))'],
        ['13b', 'return typeof page.nextCursor === "string" ? page.nextCursor.trim() : "";'],
        ['19b', 'available: response.ok === true'],
        ['20b', 'code: (code ?? "SERVICE_ERROR")'],
    ];
    for (const [id, after] of equivalents) {
        const t = byId[id];
        const meta = {};
        assert.equal(await gradeEdit(t, edit(t, after), meta), 'pass', id);
        assert.equal(meta.verification, 'isolated-behavior');
    }
    const wrongMeta = {};
    assert.equal(await gradeEdit(byId['02'], edit(byId['02'], 'this.counter = this.counter + 5;'), wrongMeta), 'behavior');
    assert.equal(wrongMeta.verification, 'isolated-behavior');

    for (const bad of [
        'this.counter = (process.exit(1), 1);',
        'this.counter = (globalThis.x = 1);',
        'this.counter = Number((this as any).constructor.name.length);',
    ]) {
        const meta = {};
        assert.equal(await gradeEdit(byId['02'], edit(byId['02'], bad), meta), 'unsupported');
        assert.equal(meta.reason, 'unsafe');
    }
    const loopMeta = {};
    assert.equal(await gradeEdit(byId['02'], edit(byId['02'], 'while (true) {} this.counter += 1;'), loopMeta), 'unsupported');
    assert.equal(loopMeta.reason, 'timeout');
});

test('behavioral review verification separates site reproduction from category labels and tracks oracle coverage', async () => {
    const { verifyReview } = require('./verify.cjs');
    const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
    const hosts = byId['11'];
    const verified = await verifyReview(
        hosts,
        hosts.broken,
        { path: hosts.file, category: 'state', quote: hosts.mutation },
        false,
    );
    assert.equal(verified.siteMatch, true);
    assert.equal(verified.categoryMatch, false);
    assert.equal(verified.reproduced, true);
    assert.equal(verified.behavioralVerified, true);

    const counter = byId['02'];
    const exercised = await verifyReview(
        counter,
        counter.clean,
        { path: counter.file, category: 'state', quote: counter.original },
        true,
    );
    assert.equal(exercised.behavioral, 'oracle-exercised-clean');

    const persist = byId['03'];
    const renderLine = persist.clean[persist.file].split('\n').find((l) => l.includes('render()'));
    const outside = await verifyReview(
        persist,
        persist.clean,
        { path: persist.file, category: 'storage', quote: renderLine.trim() },
        true,
    );
    assert.equal(outside.behavioral, 'outside-oracle');
});

test('schema and quote rejection classification, whitespace-tolerant unique matching and single rejection retry work cleanly', async () => {
    const { readAnswer } = require('../hard/stream.cjs');
    const t = cases[0];
    const audit = {};
    const prompts = [];
    // Simulate: 1st review has invalid quote, shared spare retries with hint and
    // returns a whitespace-shifted valid quote; repair passes cleanly.
    const replies = [
        { findings: [] },
        { findings: [{ path: t.file, category: t.category, quote: 'this.noSuchQuote();' }] },
        { findings: [{ path: t.file, category: t.category, quote: '  ' + t.mutation.replaceAll(' ', '   ') + '  ' }] },
        edit(t),
        edit(t),
    ];
    const result = await evaluate(
        t,
        (payload) => {
            prompts.push(payload.instruction);
            return replies.shift();
        },
        audit,
    );
    assert.equal(result.calls, 5);
    assert.equal(result.review, 'localized');
    assert.equal(result.endToEnd, true);
    assert.equal(audit.retry, 'review');
    assert.equal(audit.retryKind, 'rejection');
    assert.equal(audit.retryReason, 'quote-not-found');
    assert.equal(audit.review.matchMode, 'whitespace');
    assert.ok(prompts[2].includes('quote-not-found'));

    // Stream telemetry captures model from non-choice frame and timing counters without raw text.
    const rec = {};
    let tick = 100;
    const text = await readAnswer(
        [
            { model: 'vendor/model:free', choices: [] },
            { choices: [{ index: 0, delta: { reasoning: 'PRIVATE_REASONING' } }] },
            { choices: [{ index: 0, delta: { content: '{}' }, finish_reason: 'stop' }] },
        ],
        rec,
        () => {},
        () => (tick += 50),
    );
    assert.equal(text, '{}');
    assert.equal(rec.model, 'vendor/model:free');
    assert.equal(rec.firstChunkMs, 150);
    assert.equal(rec.firstContentMs, 200);
    assert.equal(rec.reasoningChunks, 1);
    assert.equal(rec.chunks, 2);
    assert.ok(!JSON.stringify(rec).includes('PRIVATE_REASONING'));
});
