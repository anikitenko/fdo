'use strict';
const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path');
const assert = require('node:assert/strict'),
    { test } = require('node:test');
const { audit } = require('./audit.cjs'),
    { record } = require('./collect.cjs');
const { sealed } = require('./authority.cjs'),
    { digest } = require('./verify.cjs');
const evidence = require('./evidence/native.json');
const pairs = evidence.filter((x) => x.runs);
const seen = new Set();
function replay({ records, report, profile, result }, t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-r4-review-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const [name, data] of Object.entries(records)) {
        assert(record.test(name));
        fs.writeFileSync(dir + '/' + name, data, { flag: 'wx' });
    }
    fs.writeFileSync(dir + '/report.json', JSON.stringify(report, null, 2) + '\n');
    const slot = JSON.parse(records['claim.json']);
    assert.equal(slot.approval, sealed());
    assert(!seen.has(profile));
    seen.add(profile);
    assert.equal(JSON.parse(records['entered.json']).attempt, slot.attempt);
    assert(JSON.parse(records['cleanup.json']).clean);
    assert.deepEqual(audit(dir, path.resolve(__dirname, '../..')), result);
    if (result.status === 'metadata') assert(report.metadata && !result.calls && !result.denied);
    if (result.status === 'verified') {
        assert.equal(report.publicPassed, 17);
        assert.deepEqual(
            report.review.observations.map((o) => o.passed),
            report.mode === 'mock' ? [15, 17] : [17],
        );
        assert(report.exactScriptedCorrection && report.appliedMatchesApproval && report.restored);
    }
    if (report.mode === 'badguide') {
        assert.equal(result.denied, 'guide');
        assert.equal(result.calls, 0);
        assert(!Object.keys(records).some((k) => /^(debit|admit|exec|started|launch|dispatch)/.test(k)));
    }
    if (report.mode === 'stalled') assert(report.budgetStop && result.calls === 1 && !report.canApply);
    if (report.mode === 'cancelled') assert(records.cancel && !result.calls);
    if (['late', 'interrupt'].includes(report.mode)) {
        assert.equal(report.attribution.reason, 'interrupted');
        assert.equal(report.reconciliation.observedResponses.length, report.mode === 'late' ? 1 : 0);
        assert.equal(report.reconciliation.totals.output, null);
    }
    if (!report.metadata && !report.mockVerified)
        assert(report.versionsUnchanged && !report.stages.includes('Apply approved'));
    return slot;
}
for (const row of evidence) {
    if (row.metadata) test('metadata only ' + row.metadata, (t) => replay(row.bundle, t));
    else
        test(row.runs.map((x) => x.report.model + ' ' + x.report.mode).join(' then '), (t) => {
            assert.equal(row.complete.approval, sealed());
            const slots = row.runs.map((r, i) => {
                const { arm, at, ...sum } = row.complete.slots[i];
                assert.deepEqual(r.result, sum);
                const slot = replay(r, t);
                assert.equal(slot.arm, arm);
                return slot;
            });
            assert.equal(slots.length, 2);
            assert.deepEqual(
                slots.map((s) => s.arm),
                row.complete.order,
            );
            assert(slots[1].start >= row.complete.slots[0].at);
            assert.notEqual(slots[0].attempt, slots[1].attempt);
        });
}
test('both orders, asymmetric failure, byte-identical shared evidence and correction', () => {
    assert.deepEqual(new Set(pairs.map((x) => x.complete.order[0])), new Set(['luna', 'astra']));
    assert(
        pairs.some(({ runs: [a, b] }) => a.result.status === 'interrupted' && b.result.status === 'verified'),
    );
    const [a, b] = pairs.find((p) => p.runs.every((x) => x.report.mode === 'mock')).runs;
    for (const n of [1, 2]) {
        const k = 'admit-' + n + '.json';
        const first = JSON.parse(a.records[k]),
            second = JSON.parse(b.records[k]);
        assert.equal(first.shared, second.shared);
        assert(first.shared);
        if (n === 2)
            assert.equal(first.shared, 'd51e445ea1ae9d30ff2ae682c46991e7f6772de7b63c14025febedd1ea792925');
    }
    assert.equal(b.stdin[1].fromSdkThroughEnd, JSON.parse(a.records['admit-2.json']).shared);
    assert.equal(b.stdin[1].focusedChecks, 2);
    assert.equal(b.stdin[1].passingControls, 10);
    assert.equal(b.stdin[1].sdk.length, 3);
    assert.deepEqual(a.report.scriptedHashes, b.report.scriptedHashes);
    assert.equal(a.report.review.receipt.staged, b.report.review.receipt.staged);
});
test('preserve the development guide interruption and next arm under their own registration', () => {
    const row = require('./evidence/development/concurrent-stop.json');
    assert.equal(
        row.complete.approval,
        digest(fs.readFileSync(__dirname + '/evidence/development/registration.json')),
    );
    assert.notEqual(row.complete.approval, sealed());
    assert.deepEqual(
        row.complete.slots.map((s) => s.calls),
        [0, 1],
    );
    for (const [i, b] of row.runs.entries()) {
        const { arm, at, ...result } = row.complete.slots[i];
        assert.equal(result.status, 'interrupted');
        assert.deepEqual(b.result, result);
        assert.equal(JSON.parse(b.records['claim.json']).arm, arm);
        assert.equal(digest(JSON.stringify(b.report, null, 2) + '\n'), result.report);
        assert(b.report.restored && b.report.versionsUnchanged);
    }
});
for (const [description, i, key, field, value] of [
    ['prepaid amount', 0, 'debit-1.json', 'reserve', 1],
    ['response identity', 0, 'terminal-2.json', 'resolved', 'other'],
    ['guide order', 1, 'admit-1.json', 'approvedAtEvent', 10000],
    ['CLI wire evidence', 1, 'dispatch2', 'decimal', 0],
    ['CLI ordinal', 1, 'exec-1.json', 'dispatch', 2],
    ['CLI process chronology', 1, 'started-1.json', 'at', 1],
    ['journal sequence', 1, 'event-001.json', 'sequence', 6],
]) {
    test('independent audit rejects altered ' + description, (t) => {
        const { records, report } = pairs[0].runs[i];
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rose-tamper-'));
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
        assert(records[key]);
        for (const [name, data] of Object.entries(records))
            fs.writeFileSync(
                dir + '/' + name,
                name === key ? JSON.stringify({ ...JSON.parse(data), [field]: value }) : data,
            );
        fs.writeFileSync(dir + '/report.json', JSON.stringify(report, null, 2) + '\n');
        assert.throws(() => audit(dir, path.resolve(__dirname, '../..')));
    });
}
