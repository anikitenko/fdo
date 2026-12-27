'use strict';
// Aggregate immutable batches. Do not pool repeated checkpoints as independent
// samples, silently drop failed training, or mix families from different builds.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const plan = require('./retention.json');
const { pairs } = require('./conventions.cjs');
const { score, identity } = require('./retention.cjs');
const { fieldInfluence, grade, publicBehavior } = require('./grade.cjs');
const { inferFieldRole } = require('../../src/utils/ai/gateway/fieldRole.cjs');
const { signature } = require('../../src/utils/ai/gateway/knowledgeApplication.cjs');
const { digest, loadHost } = require('../../tests/longitudinal/host.cjs');
const { routes } = require('../../tests/longitudinal/adaptive/protocol.json').live;

// Dispatch order follows each training turn and its probes in actual run
// order. The second history reverses checkpoints and every arm rotates.
function dispatchFailures({ training, rows, dispatches }) {
    const events = [];
    let cursor = 0;
    for (const a of training) {
        const { family, variant } = a;
        const probes = rows.filter((r) => r.family === family && r.variant === variant);
        for (const task of [a, ...probes]) {
            for (let call = 1; call <= task.calls; call++) {
                const { outcome, elapsedMs, deadlineMs } = dispatches[cursor++];
                if (outcome !== 'parsed' || elapsedMs >= deadlineMs) {
                    events.push({
                        family,
                        variant,
                        arm: task.arm ?? 'training',
                        gap: task.gap,
                        days: task.days,
                        call,
                        outcome,
                        elapsedMs,
                        deadlineMs,
                    });
                }
            }
        }
    }
    assert.equal(cursor, dispatches.length);
    return events;
}

// Reconstruct role evidence from the successful training submission and
// replay ONLY the recorded proposal after the study. Never trust extra
// application fields or pass regraded evidence to a provider.
function auditRole(training, row) {
    const [source, target] = pairs[training.family * 2 + training.variant];
    const saved = training.submissions.at(-1);
    const binding = ({ field, operation }) => ({ field, operation });
    assert.equal(grade(source, binding(saved)), 'pass');
    const label = source.slots.find((s) => s.name === saved.field).description;
    const suggested = inferFieldRole(label, target.slots);
    const last = row.submissions.at(-1);
    if (last) assert.equal(grade(target, binding(last)), last.status);
    const driven = last && fieldInfluence(target, binding(last));
    let technique = 'unknown';
    if (last) {
        const stamp = (task, edit) => {
            let hash;
            publicBehavior(task, (sample) => {
                hash = signature(sample, edit.operation, digest);
            });
            assert.ok(hash);
            return hash;
        };
        technique = stamp(source, saved) === stamp(target, last) ? 'matched' : 'different';
    }
    assert.deepEqual(row.application, {
        technique,
        checks: last ? (row.success ? 'passed' : 'failed') : 'unverified',
        role: suggested?.status ?? 'unknown',
        flow: !driven ? 'unknown' : driven === last.field ? 'confirmed' : 'different',
        alignment: !driven || !suggested?.field ? 'unknown' : driven === suggested.field ? 'matched' : 'different',
    });
}
function aggregate(reports, route, fingerprint) {
    const live = route !== 'offline';
    const points = live ? plan.liveCheckpoints : plan.offlineCheckpoints;
    const families = live ? plan.liveFamilies : [...new Set(pairs.map(([a]) => a.family))];
    const parts = reports.filter((r) => r.route === route);
    assert.deepEqual(parts.flatMap((r) => r.families).sort(), [...families].sort());
    const rows = [],
        history = [],
        training = [],
        transport = [];
    let calls = 0,
        localDistractorCalls = 0;
    for (const part of parts) {
        assert.equal(part.fingerprint, fingerprint);
        assert.equal(part.version, plan.version);
        const n = 2 * part.families.length;
        assert.equal(part.training.length, n);
        assert.equal(part.history.length, n * points.length);
        assert.equal(part.rows.length, n * points.length * 4);
        assert.equal(
            part.calls,
            [...part.training, ...part.rows].reduce((s, r) => s + r.calls, 0),
        );
        if (live) assert.equal(part.calls, part.dispatches.length);
        localDistractorCalls += part.localDistractorCalls;
        calls += part.calls;
        for (const family of part.families)
            for (const variant of [0, 1]) {
                const member = (r) => r.family === family && r.variant === variant;
                const a = part.training.find(member);
                assert.ok(a && a.calls >= 1 && a.calls <= plan.trainingCap);
                assert.equal(a.success, a.status === 'pass');
                assert.equal(a.success, a.submissions.at(-1)?.status === 'pass');
                training.push({ family, variant, calls: a.calls, status: a.status });
                for (const [gap, days] of points) {
                    const at = (r) => member(r) && r.gap === gap && r.days === days;
                    const h = part.history.find(at);
                    assert.ok(h && h.full + h.stored === gap && (a.success || !h.recalled));
                    const matched = part.rows.filter(at);
                    assert.equal(matched.length, 4);
                    for (const r of matched) {
                        assert.equal(r.group, [family, variant, gap, days].join('/'));
                        assert.equal(r.budget, plan.probeCap);
                        assert.equal(r.advised, r.arm === 'learning' && h.recalled);
                        if (r.application) {
                            assert.ok(r.advised && r.arm === 'learning');
                            auditRole(a, r);
                        }
                        assert.equal(r.success, r.status === 'pass');
                        assert.equal(r.success, r.submissions.at(-1)?.status === 'pass');
                    }
                    history.push(h);
                    rows.push(...matched);
                }
            }
        if (live) transport.push(...dispatchFailures(part));
    }
    for (const family of families) {
        assert.equal(new Set(rows.filter((r) => r.family === family).map((r) => r.digest)).size, 1);
    }
    const checkpoints = points.map(([gap, days]) => {
        const at = (r) => r.gap === gap && r.days === days;
        const group = rows.filter(at);
        const {
            both,
            metrics: { totals, vsRecovery, vsForgotten },
        } = score(group);
        const evidence = history.filter(at);
        const trials = evidence.map(({ family, variant, recalled, full, count }) => ({
            family,
            variant,
            recalled,
            full,
            count,
            application: group.find((r) => r.family === family && r.variant === variant && r.arm === 'learning')
                .application,
            outcomes: Object.fromEntries(
                group.filter((r) => r.family === family && r.variant === variant).map((r) => [r.arm, r.status]),
            ),
        }));
        return {
            gap,
            days,
            recalled: evidence.filter((h) => h.recalled).length,
            totals,
            vsRecovery,
            vsForgotten,
            both,
            trials,
        };
    });
    return { route, families, calls, localDistractorCalls, training, transport, checkpoints };
}

async function report(files) {
    const reports = files.map((file) => JSON.parse(readFileSync(file, 'utf8')));
    const fingerprint = identity(await loadHost());
    const expected = ['offline', routes['codex-cli'], routes.openrouter];
    assert.ok(reports.every((r) => expected.includes(r.route)));
    return {
        version: plan.version,
        fingerprint,
        results: expected.map((route) => aggregate(reports, route, fingerprint)),
    };
}
module.exports = { aggregate, dispatchFailures };
if (require.main === module)
    report(process.argv.slice(2)).then((result) => console.log(JSON.stringify(result, null, 2)));
