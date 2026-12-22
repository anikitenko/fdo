'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fingerprint, sdkDigest, sdk, cases } = require('./catalog.cjs');
const { routes } = require('../../tests/longitudinal/adaptive/protocol.json').live;
const pilot = ['02', '03b'];
const pair = [routes['codex-cli'], routes.openrouter];
const edits = ['transport', 'invalid', 'unsupported', 'unchanged', 'types', 'behavior', 'pass'];

function report(inputs, ids = pilot) {
    assert.ok(ids.length && ids.every((id) => cases.some((t) => t.id === id)) && new Set(ids).size === ids.length);
    assert.equal(inputs.length, ids.length * pair.length);
    const results = pair.map((route) => {
        const rows = ids.map((id) => {
            const records = inputs.filter((d) => d.route === route && d.result?.id === id);
            assert.equal(records.length, 1);
            const d = records[0];
            assert.ok(d.sdk === sdk && d.sdkDigest === sdkDigest && d.fingerprint === fingerprint);
            const { calls, clean, review, repair, linkedRepair, endToEnd } = d.result;
            assert.ok(['transport', 'invalid', 'flagged', 'clear'].includes(clean));
            assert.ok(['transport', 'invalid', 'localized', 'unmatched', 'missed'].includes(review));
            const linked = ['localized', 'unmatched'].includes(review);
            assert.ok(
                edits.includes(repair) && (linked ? edits.includes(linkedRepair) : linkedRepair === 'no finding'),
            );
            assert.equal(endToEnd, review === 'localized' && linkedRepair === 'pass');
            assert.equal(calls, linked ? 4 : 3);
            assert.equal(d.dispatches.length, calls);
            let elapsedMs = 0;
            const outcomes = d.dispatches.map((r, i) => {
                assert.ok(
                    [
                        'parsed',
                        'transport',
                        'invalid',
                        'length',
                        'completion-timeout',
                        'body-timeout',
                        'transport-timeout',
                        'empty-completion',
                    ].includes(r.outcome),
                );
                assert.ok(Number.isSafeInteger(r.elapsedMs) && r.elapsedMs >= 0);
                const status = [clean, review, repair, linkedRepair][i];
                if (!['invalid', 'transport'].includes(status)) assert.equal(r.outcome, 'parsed');
                elapsedMs += r.elapsedMs;
                return r.outcome;
            });
            return { id, calls, clean, review, repair, linkedRepair, endToEnd, outcomes, elapsedMs };
        });
        const count = (where) => rows.filter(where).length;
        return {
            route,
            cases: rows.length,
            calls: rows.reduce((sum, r) => sum + r.calls, 0),
            cleanFlags: count((r) => r.clean === 'flagged'),
            cleanClear: count((r) => r.clean === 'clear'),
            localized: count((r) => r.review === 'localized'),
            repaired: count((r) => r.repair === 'pass'),
            endToEnd: count((r) => r.endToEnd),
            rows,
        };
    });
    return { sdk, sdkDigest, fingerprint, ids, results };
}
module.exports = { report };
if (require.main === module) {
    const args = process.argv.slice(2);
    const ids = args[0] === '--all' ? (args.shift(), cases.map((t) => t.id)) : pilot;
    console.log(
        JSON.stringify(
            report(
                args.map((file) => JSON.parse(readFileSync(file, 'utf8'))),
                ids,
            ),
            null,
            2,
        ),
    );
}
