'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fingerprint, sdkDigest, sdk, cases } = require('./catalog.cjs');
const { routes } = require('../../tests/longitudinal/adaptive/protocol.json').live;
const { reviewOrder, categories } = require('./run.cjs');
const pilot = ['02', '03b'];
const pair = [routes['codex-cli'], routes.openrouter];
const edits = ['transport', 'invalid', 'unsupported', 'unchanged', 'types', 'behavior', 'pass'];

const cleanBehaviors = ['oracle-exercised-clean', 'oracle-extracted-not-invoked', 'outside-oracle'];
const verifications = ['exact', 'isolated-behavior'];
const patchReasons = ['syntax', 'structure', 'unsafe', 'runtime-error', 'timeout', 'size', 'unavailable'];
const retryKinds = ['incomplete', 'rejection'];
const rejections = [
    'not-object',
    'bad-shape',
    'extra-findings',
    'bad-finding-shape',
    'unknown-category',
    'unknown-path',
    'quote-too-long',
    'quote-empty',
    'quote-not-found',
    'quote-not-unique',
    'before-empty',
    'before-too-long',
    'before-not-found',
    'before-not-unique',
    'after-empty',
    'after-too-long',
];
const matchModes = ['exact', 'whitespace'];
const symbolName = (value) => typeof value === 'string' && /^[\w$]{1,80}$/.test(value);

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
            const stages = [...reviewOrder(id), 'repair', ...(linked ? ['linkedRepair'] : [])];
            const { retry, retryKind, retryReason } = d.audit || {};
            if (retryKind !== undefined) assert.ok(retryKinds.includes(retryKind));
            if (retryReason !== undefined) assert.ok(rejections.includes(retryReason));
            const sites = {};
            for (const stage of ['review', 'clean']) {
                const site = d.audit?.[stage];
                assert.equal(!!site, ['localized', 'unmatched', 'flagged'].includes(d.result[stage]));
                if (!site) continue;
                const task = cases.find((t) => t.id === id);
                const files = stage === 'clean' ? task.clean : task.broken;
                const { path, category, line, end } = site;
                assert.ok(typeof path === 'string' && Object.hasOwn(files, path) && categories.includes(category));
                assert.ok(
                    Number.isSafeInteger(line) &&
                        Number.isSafeInteger(end) &&
                        line > 0 &&
                        line <= end &&
                        end <= files[path].split('\n').length,
                );
                const entry = { path, category, line, end };
                if (site.symbol !== undefined) {
                    assert.ok(symbolName(site.symbol));
                    entry.symbol = site.symbol;
                }
                if (site.matchMode !== undefined) {
                    assert.ok(matchModes.includes(site.matchMode));
                    entry.matchMode = site.matchMode;
                }
                if (stage === 'clean' && site.behavioral !== undefined) {
                    assert.ok(cleanBehaviors.includes(site.behavioral));
                    entry.behavioral = site.behavioral;
                }
                if (stage === 'review') {
                    for (const key of ['siteMatch', 'categoryMatch', 'reproduced', 'behavioralVerified']) {
                        if (site[key] !== undefined) {
                            assert.equal(typeof site[key], 'boolean');
                            entry[key] = site[key];
                        }
                    }
                }
                sites[stage] = entry;
            }
            const verification = {};
            for (const [k, out] of [
                ['repair', d.audit?.repairVerification],
                ['linkedRepair', d.audit?.linkedVerification],
            ]) {
                if (out !== undefined) {
                    assert.ok(verifications.includes(out));
                    verification[k] = out;
                }
            }
            const reasons = {};
            for (const [k, reason] of [
                ['repair', d.audit?.repairReason],
                ['linkedRepair', d.audit?.linkedReason],
            ]) {
                if (reason !== undefined) {
                    assert.ok(patchReasons.includes(reason));
                    reasons[k] = reason;
                }
            }
            const rejectionMap = {};
            for (const [k, code] of [
                ['clean', d.audit?.cleanRejection],
                ['review', d.audit?.reviewRejection],
                ['repair', d.audit?.repairRejection],
                ['linkedRepair', d.audit?.linkedRejection],
            ]) {
                if (code !== undefined) {
                    assert.ok(rejections.includes(code));
                    rejectionMap[k] = code;
                }
            }
            if (retry !== undefined) {
                assert.ok(stages.includes(retry));
                const pos = stages.indexOf(retry);
                if (retryKind === 'rejection') {
                    assert.equal(d.dispatches[pos]?.outcome, 'parsed');
                    stages.splice(pos, 0, 'rejected');
                } else {
                    assert.ok(
                        [
                            'length',
                            'empty-completion',
                            'body-timeout',
                            'transport-timeout',
                            'completion-timeout',
                            'interrupted-body',
                        ].includes(d.dispatches[pos]?.outcome),
                    );
                    assert.ok(d.dispatches[pos + 1]?.recovering || d.dispatches[pos].outcome === 'transport-timeout');
                    stages.splice(pos, 0, 'incomplete');
                }
            }
            assert.equal(calls, stages.length);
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
                        'interrupted-body',
                    ].includes(r.outcome),
                );
                assert.ok(Number.isSafeInteger(r.elapsedMs) && r.elapsedMs >= 0);
                const status = d.result[stages[i]];
                if (!['incomplete', 'rejected'].includes(stages[i]) && !['invalid', 'transport'].includes(status))
                    assert.equal(r.outcome, 'parsed');
                elapsedMs += r.elapsedMs;
                return r.outcome;
            });
            return {
                id,
                calls,
                clean,
                review,
                repair,
                linkedRepair,
                endToEnd,
                behavioralLocalized: !!sites.review?.behavioralVerified,
                behavioralEndToEnd: !!sites.review?.behavioralVerified && linkedRepair === 'pass',
                ...(Object.keys(verification).length ? { verification } : {}),
                ...(Object.keys(reasons).length ? { reasons } : {}),
                ...(Object.keys(rejectionMap).length ? { rejections: rejectionMap } : {}),
                sites,
                retry,
                ...(retryKind ? { retryKind } : {}),
                ...(retryReason ? { retryReason } : {}),
                stages,
                outcomes,
                elapsedMs,
            };
        });
        const count = (where) => rows.filter(where).length;
        return {
            route,
            cases: rows.length,
            calls: rows.reduce((sum, r) => sum + r.calls, 0),
            retries: count((r) => !!r.retry),
            incompleteRetries: count((r) => !!r.retry && r.retryKind !== 'rejection'),
            rejectionRetries: count((r) => r.retryKind === 'rejection'),
            whitespaceMatches: count(
                (r) => r.sites.clean?.matchMode === 'whitespace' || r.sites.review?.matchMode === 'whitespace',
            ),
            cleanFlags: count((r) => r.clean === 'flagged'),
            cleanClear: count((r) => r.clean === 'clear'),
            cleanExercisedFlags: count((r) => r.sites.clean?.behavioral === 'oracle-exercised-clean'),
            cleanOutsideOracleFlags: count((r) => r.sites.clean?.behavioral === 'outside-oracle'),
            localized: count((r) => r.review === 'localized'),
            behavioralLocalized: count((r) => r.behavioralLocalized),
            repaired: count((r) => r.repair === 'pass'),
            equivalentPasses: count(
                (r) => r.repair === 'pass' && r.verification?.repair === 'isolated-behavior',
            ),
            endToEnd: count((r) => r.endToEnd),
            behavioralEndToEnd: count((r) => r.behavioralEndToEnd),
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
