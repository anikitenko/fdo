'use strict';
const fs = require('node:fs'),
    assert = require('node:assert/strict'),
    { test } = require('node:test');
const { seal, id } = require('./authority.cjs');
const approval = seal();
const original = require('../rose-qualification-r4/registration.json');
const next = require('./registration.json');
const consumed = require('./evidence/consumed.json');
const expected = {
    astra: {
        pass: null,
        owner: 'auth-owner:error',
        parse: 'auth-json:error',
        signal: 'status-process:signal',
        mode: 'auth-schema:schema',
        missing: 'auth-schema:schema',
        mixed: 'auth-schema:conflict',
        version: 'resolver:error',
        pin: 'binary:pin',
        exit: 'status-process:exit',
        format: 'status-format:rejected',
        catalog: 'addAssistant:error',
        effort: 'addAssistant:error',
    },
    luna: {
        pass: null,
        config: 'addAssistant:error',
        exit: 'keychain:exit',
        timeout: 'keychain:timeout',
        spawn: 'keychain:spawn',
        overflow: 'keychain:overflow',
        signal: 'keychain:signal',
        invalid: 'key-format:invalid',
        malformed: 'retrieve:interrupted',
        network: 'retrieve:error',
        http: 'retrieve:http',
        list: 'list:catalog',
        retrieve: 'retrieve:catalog',
        redirect: 'retrieve:redirect',
    },
};
const rows = ['astra', 'luna-1', 'luna-2'].flatMap((name) =>
    fs
        .readFileSync(__dirname + '/evidence/' + name + '.jsonl', 'utf8')
        .trim()
        .split('\n')
        .map(JSON.parse),
);
test('distinct registration and complete matrix', () => {
    assert.equal(next.id, id);
    assert.notEqual(id, original.id);
    assert.notEqual(approval, next.prior);
    assert.equal(next.production, original.sha);
    for (const key of ['build', 'sdk', 'suite', 'task']) assert.deepEqual(next[key], original[key]);
    assert(!next.approved);
    for (const arm of ['luna', 'astra']) {
        assert(consumed[arm].bound && consumed[arm].clean && consumed[arm].status === 'interrupted');
        assert.deepEqual(
            rows
                .filter((x) => x.arm === arm)
                .map((x) => x.fault)
                .sort(),
            Object.keys(expected[arm]).sort(),
        );
    }
    assert.equal(new Set(rows.map((r) => r.attempt)).size, rows.length);
});
for (const row of rows) {
    const { arm, fault, records, failure, meter } = row;
    test(arm + ' / ' + fault, () => {
        assert.equal(row.approval, approval);
        assert(row.synthetic && row.clean);
        assert.equal(row.status, fault === 'pass' ? 'metadata' : 'interrupted');
        assert.equal(failure ? failure.stage + ':' + failure.code : null, expected[arm][fault]);
        const counters = { parent: 0, node: 0, electron: 0 };
        for (const record of records) {
            assert.deepEqual(Object.keys(record).sort(), [
                'at',
                'attempt',
                'code',
                'role',
                'seq',
                'stage',
                'status',
            ]);
            assert.equal(record.attempt, row.attempt);
            assert.equal(record.seq, ++counters[record.role]);
            assert(record.at <= row.at);
        }
        const failures = records.filter((r) => !['ok', 'begin'].includes(r.code));
        if (failure) {
            assert.deepEqual(
                failure,
                failures.find((r) => r.role === failure.role),
            );
            assert(failures.every((r) => r.at >= failure.at));
            assert(!records.some((r) => r.stage === 'verify' && r.code === 'ok'));
        } else {
            assert(!failures.length);
            assert(records.some((r) => r.stage === 'verify' && r.code === 'ok'));
        }
        assert(
            !/fixture-only|authorization|bearer |access.token|stderr|stdout|\/Users\/|\/private\/tmp/i.test(
                JSON.stringify(row),
            ),
        );
        if (meter) assert(meter.posts === 0 && meter.dispatches === 0);
        if (arm === 'astra') {
            assert.equal(!!meter, ['pass', 'catalog', 'effort'].includes(fault));
            if (meter) assert(!meter.host && !meter.gets);
            else assert(!records.some((r) => r.stage === 'editor-start'));
            if (fault === 'exit') assert.equal(failure.status, 9);
            if (fault === 'pass') assert(records.some((r) => r.stage === 'picker'));
        } else {
            assert.equal(meter.host, fault === 'config' ? 0 : 1);
            assert.equal(
                meter.gets,
                ['pass', 'list'].includes(fault)
                    ? 2
                    : ['http', 'network', 'malformed', 'retrieve', 'redirect'].includes(fault)
                      ? 1
                      : 0,
            );
            if (failure?.stage === 'keychain') {
                assert(meter.denied && row.refusal === consumed.luna.refused);
                assert.equal(meter.gets, consumed.luna.gets);
                assert.equal(meter.host, consumed.luna.host);
            }
            if (fault === 'http') assert.equal(failure.status, 401);
            if (fault === 'exit') assert.equal(failure.status, 44);
            if (fault === 'invalid') assert.equal(row.refusal, 'credential');
            if (fault === 'pass') assert(meter.retrieved && meter.listed);
        }
    });
}
