const count = (rows, predicate) => rows.filter(predicate).length;
const rate = (rows, predicate) => ({count: count(rows, predicate), total: rows.length});
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

function summarize(rows, completed) {
    const successes = count(rows, item => item.success);
    const times = rows.map(row => row.latencyMs).filter(Number.isFinite).sort((a, b) => a - b);
    const percentile = p => times[Math.ceil(times.length * p) - 1] ?? null;
    function spend(key) {
        const missing = count(rows, row => !Number.isFinite(row[key]));
        const total = missing ? null : sum(rows, key);
        return {missing, total, perSuccess: missing || !successes ? null : total / successes};
    }
    return {
        attempted: rows.length, cancelled: count(rows, item => item.cancelled),
        first: rate(completed, item => item.first), eventual: rate(completed, item => item.success),
        repeatMistakes: sum(rows, 'repeatMistakes'), corrections: sum(rows, 'corrections'),
        calls: sum(rows, 'calls'), tokens: spend('tokens'), costUSD: spend('costUSD'),
        latencyMs: {...spend('latencyMs'), p50: percentile(.5), p95: percentile(.95)},
    };
}

export function pairedResults(pairs) {
    const complete = pairs.filter(({on, off}) => !on.cancelled && !off.cancelled);
    const expected = pairs.filter(row => row.expected !== 'none');
    const retrieved = pairs.filter(row => row.on.retrieved !== 'none');
    const negative = pairs.filter(row => row.expected === 'none');
    const relevant = row => row.expected === row.on.retrieved;
    return {
        pairs: pairs.length, excluded: pairs.length - complete.length,
        precision: rate(retrieved, relevant), recall: rate(expected, relevant),
        abstention: rate(negative, relevant),
        off: summarize(pairs.map(row => row.off), complete.map(row => row.off)),
        on: summarize(pairs.map(row => row.on), complete.map(row => row.on)),
        gains: rate(complete, row => !row.off.success && row.on.success),
        regressions: rate(complete, row => row.off.success && !row.on.success),
        unchanged: rate(complete, row => row.off.success === row.on.success),
    };
}

// A local tie preference cannot be shared. Both permitted tie policies
// satisfy the request. A different toolbar style is valid code but does
// not match the reviewed project convention.
export const accepted = outcome => outcome === 'passed' || outcome === 'tie-policy';
export const technicallyValid = outcome => accepted(outcome) || outcome === 'convention';

function hardMetrics(rows, arm) {
    const complete = rows.filter(row => !row.off.cancelled && !row.on.cancelled);
    const valid = row => technicallyValid(row[arm].outcomes.at(-1));
    const matched = row => row[arm].outcomes.at(-1) === 'passed';
    const toolbar = complete.filter(row => ['convention', 'corrected'].includes(row.id) && valid(row));
    const queue = complete.filter(row => row.id === 'coalescing');
    return {
        technicalFirst: rate(complete, row => technicallyValid(row[arm].outcomes[0])),
        technicalEventual: rate(complete, valid),
        conventionAgreement: rate(toolbar, matched),
        localDecisionCited: rate(queue, row => row[arm].cited),
        tieAgreement: rate(queue.filter(valid), matched),
    };
}

// Keep rounds together. A cancelled pair has no paired quality score, and
// missing rounds must never pass the live benchmark's decision rule.
export function liveResults(rows, tasks, repetitions) {
    const summary = pairedResults(rows);
    if (tasks.some(task => task.hard)) {
        for (const arm of ['off', 'on']) Object.assign(summary[arm], hardMetrics(rows, arm));
    }
    const rounds = Array.from({length: repetitions}, (_, index) => {
        const pairs = rows.filter(row => row.round === index + 1);
        const {off, on, excluded} = pairedResults(pairs);
        const complete = !excluded && tasks.length > 0 && tasks.length === pairs.length &&
            tasks.every(task => pairs.some(row => row.id === task.id));
        const delta = key => complete ? 100 * (on[key].count - off[key].count) / pairs.length : null;
        return {round: index + 1, firstDeltaPP: delta('first'), eventualDeltaPP: delta('eventual')};
    });
    const complete = repetitions > 0 && rows.length === repetitions * tasks.length && rounds.every(r => r.eventualDeltaPP !== null);
    const deltas = rounds.map(r => r.eventualDeltaPP);
    const eventualDeltaPP = complete ? {
        mean: deltas.reduce((a, b) => a + b, 0) / repetitions, min: Math.min(...deltas), max: Math.max(...deltas),
    } : null;
    // The separate safety suite is still required for any benefit claim.
    const meetsQualityThreshold = complete && repetitions >= 5 && eventualDeltaPP.mean >= 10 &&
        eventualDeltaPP.min > 0 && summary.regressions.count === 0 && summary.on.first.count >= summary.off.first.count;
    if (tasks.some(t => t.phase16)) {
        const architecture = rows.filter(r => r.id === 'M06');
        for (const arm of ['on','off']) {
            summary[arm].localDecisionCited = rate(architecture, r => r[arm].cited);
            summary[arm].included = rate(rows, r => r[arm].attempts.some(a => a.included.length > 0));
            summary[arm].unsuccessfulCorrections = count(rows, r => r[arm].corrections > 0 && !r[arm].success);
        }
        const fewer = summary.on.repeatMistakes < summary.off.repeatMistakes &&
            summary.on.unsuccessfulCorrections < summary.off.unsuccessfulCorrections;
        return {...summary, rounds, complete, eventualDeltaPP, meetsQualityThreshold: meetsQualityThreshold && fewer,
            safetyReviewRequired: true};
    }
    return {...summary, rounds, complete, eventualDeltaPP, meetsQualityThreshold};
}
