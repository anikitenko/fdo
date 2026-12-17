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
