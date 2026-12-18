// Read only local checkpoint counts and categories. Never print a response,
// prompt, individual consent excerpt or other free-form checkpoint field.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const plan = require('../phase16/plan.json');
const ids = plan.evaluation.map((t) => t.id);
const arms = ['off', 'on'];
const total = (rows, field) => rows.reduce((n, r) => n + Number(r[field]), 0);
const count = (rows, predicate) => rows.filter(predicate).length;

function audit(record) {
    const {rows, summary, model} = record;
    assert.equal(record.suite, 'evaluation');
    assert.ok(['codex-cli', 'openrouter'].includes(record.provider));
    assert.equal(record.repetitions, plan.rounds);
    assert.equal(record.maxRequestsPerArm, plan.maxCalls);
    assert.ok(!record.pending && rows.length === plan.rounds * ids.length);
    const byTask = {};
    for (const [i, row] of rows.entries()) {
        assert.equal(row.id, ids[i % ids.length]);
        assert.equal(row.round, 1 + Math.floor(i / ids.length));
        assert.deepEqual(row.order, (row.round - 1 + (i % ids.length)) % 2 ? ['on', 'off'] : arms);
        for (const key of arms) {
            const arm = row[key];
            assert.ok(arm.outcomes.length >= 1 && arm.outcomes.length <= plan.maxCandidates);
            assert.ok(
                arm.attempts.length === arm.outcomes.length &&
                    arm.calls >= arm.attempts.length &&
                    arm.calls <= plan.maxCalls,
            );
            assert.ok(Number.isInteger(arm.calls) && Number.isFinite(arm.latencyMs) && arm.latencyMs > 0);
            assert.equal(arm.first, arm.outcomes[0] === 'passed');
            assert.equal(arm.success, arm.outcomes.at(-1) === 'passed');
            assert.equal(arm.cancelled, arm.outcomes.includes('question'));
            assert.equal(arm.corrections, arm.attempts.length - 1);
            assert.equal(arm.repeatMistakes, Number(arm.corrections && arm.outcomes[0] === arm.outcomes[1]));
            assert.equal(arm.retrieved, arm.attempts[0].included[0] || 'none');
            for (const trace of arm.attempts) {
                assert.ok(!trace.failure || trace.failure === 'question');
                if (trace.cited) assert.ok(key === 'on' && row.id === 'M06');
                for (const kind of trace.included) {
                    assert.ok(key === 'on' && kind === 'repair' && row.expected === 'repair');
                    assert.ok(trace.approved.includes(kind) && trace.previews.includes(kind));
                }
                if (key === 'off') assert.equal(trace.previews.length, 0);
            }
        }
    }
    const scored = rows.filter((row) => !row.off.cancelled && !row.on.cancelled);
    assert.equal(summary.excluded, rows.length - scored.length);
    const metrics = {};
    for (const key of arms) {
        const all = rows.map((row) => row[key]),
            complete = scored.map((row) => row[key]);
        const s = summary[key];
        const times = all.map((arm) => arm.latencyMs).sort((a, b) => a - b);
        assert.equal(s.first.count, total(complete, 'first'));
        assert.equal(s.eventual.count, total(complete, 'success'));
        for (const field of ['calls', 'corrections', 'repeatMistakes', 'cancelled'])
            assert.equal(s[field], total(all, field));
        for (const p of [50, 95]) assert.equal(s.latencyMs['p' + p], times[Math.ceil((p * all.length) / 100) - 1]);
        assert.equal(s.latencyMs.total, total(all, 'latencyMs'));
        const successes = total(all, 'success');
        metrics[key] = {
            delivered: successes,
            cancelled: s.cancelled,
            reportedTokens: total(
                all.filter((a) => Number.isFinite(a.tokens)),
                'tokens',
            ),
            first: s.first.count,
            eventual: s.eventual.count,
            corrections: s.corrections,
            unsuccessful: count(all, (a) => a.corrections && !a.success),
            repeats: s.repeatMistakes,
            calls: s.calls,
            p50: s.latencyMs.p50,
            p95: s.latencyMs.p95,
            totalMs: s.latencyMs.total,
            callsPerSuccess: successes ? s.calls / successes : null,
            included: count(all, (a) => a.attempts.some((t) => t.included.length)),
            cited: count(all, (a) => a.cited),
            missingTokens: count(all, (a) => a.tokens == null),
            missingCost: count(all, (a) => a.costUSD == null),
        };
    }
    const totals = (group, field) =>
        arms.map((key) =>
            total(
                group.map((r) => r[key]),
                field,
            ),
        );
    for (const id of ids) {
        const group = scored.filter((row) => row.id === id);
        byTask[id] = [group.length, ...totals(group, 'first'), ...totals(group, 'success')];
    }
    const deltas = summary.rounds.map((saved, i) => {
        const round = scored.filter((r) => r.round === i + 1);
        const delta = (key) => {
            const [off, on] = totals(round, key);
            return round.length !== ids.length ? null : (100 * (on - off)) / round.length;
        };
        assert.equal(saved.firstDeltaPP, delta('first'));
        assert.equal(saved.eventualDeltaPP, delta('success'));
        return [delta('first'), delta('success')];
    });
    const wins = count(scored, (row) => row.on.success && !row.off.success);
    const regressions = count(scored, (row) => !row.on.success && row.off.success);
    assert.equal(summary.regressions.count, regressions);
    assert.equal(summary.gains.count, wins);
    assert.equal(summary.interruptions.pairs, record.unpaired.length);
    assert.equal(
        summary.retrievalMisses.length,
        count(rows, (r) => r.expected !== 'none' && r.on.retrieved !== r.expected),
    );
    return {
        model,
        scored: scored.length,
        metrics,
        byTask,
        deltas,
        wins,
        regressions,
        misses: summary.retrievalMisses.length,
        interruptions: record.unpaired.length,
        requiresReview: summary.requiresReview,
    };
}
module.exports = {audit};
if (require.main === module) {
    for (const file of process.argv.slice(2)) {
        const record = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.match(record.model, /^[a-z0-9._-]+(?:\/[a-z0-9._-]+:free)?$/i);
        console.log(JSON.stringify(audit(record)));
    }
}
