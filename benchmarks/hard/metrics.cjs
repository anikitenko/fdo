const { arms } = require('../../tests/longitudinal/adaptive/protocol.json').offline;
function cap(value) {
    if (value === 'unlimited') return Infinity;
    if (!Number.isSafeInteger(value) || value < 1) throw Error('Expected a positive integer or unlimited');
    return value;
}
function summary(rows) {
    if (!rows.length) throw Error('No matched probes');
    const grouped = new Map();
    for (const r of rows) {
        if (
            !arms.includes(r.arm) ||
            !Number.isInteger(r.calls) ||
            r.calls < 1 ||
            r.calls > cap(r.budget) ||
            (r.arm === 'context' && r.calls !== 1) ||
            typeof r.first !== 'boolean' ||
            typeof r.success !== 'boolean' ||
            !r.digest ||
            r.first !== (r.success && r.calls === 1) ||
            (r.advised && r.arm !== 'learning')
        )
            throw Error('Invalid observation');
        const group = grouped.get(r.group) || {};
        if (
            group[r.arm] ||
            Object.values(group).some(
                (x) =>
                    x.digest !== r.digest || x.gap !== r.gap || x.category !== r.category || x.budget !== r.budget,
            )
        )
            throw Error('Unmatched probe');
        group[r.arm] = r;
        grouped.set(r.group, group);
    }
    const groups = [...grouped.values()];
    if (groups.some((g) => !arms.every((arm) => g[arm]))) throw Error('Incomplete pair');
    const round = (n) => Number(n.toFixed(5));
    const measure = (list) => {
        const n = list.length;
        const mean = (values) => round(values.reduce((a, b) => a + Number(b), 0) / n);
        const totals = Object.fromEntries(
            arms.map((arm) => {
                const data = list.map((g) => g[arm]);
                return [
                    arm,
                    {
                        passAt1: mean(data.map((x) => x.first)),
                        finalSuccessAtN: mean(data.map((x) => x.success)),
                        totalRequests: data.reduce((s, x) => s + x.calls, 0),
                        meanRequests: mean(data.map((x) => x.calls)),
                    },
                ];
            }),
        );
        const delta = (arm) => {
            const outcomes = list.map((g) => Number(g.learning.success) - Number(g[arm].success));
            return {
                passAt1: mean(list.map((g) => Number(g.learning.first) - Number(g[arm].first))),
                finalSuccessAtN: mean(outcomes),
                meanRequests: mean(list.map((g) => g.learning.calls - g[arm].calls)),
                wins: outcomes.filter((x) => x > 0).length,
                losses: outcomes.filter((x) => x < 0).length,
            };
        };
        return { n, totals, vsRecovery: delta('recovery'), vsForgotten: delta('forgotten') };
    };
    const by = (list, field, fn) =>
        Object.fromEntries(
            [...new Set(list.map((x) => x.context[field]))].map((value) => [
                value,
                fn(list.filter((x) => x.context[field] === value)),
            ]),
        );
    return by(groups, 'budget', (list) => ({
        ...measure(list),
        byCategory: by(list, 'category', measure),
        byGap: by(list, 'gap', measure),
    }));
}
module.exports = { cap, summary, arms };
