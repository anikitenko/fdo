const protocol = require('./protocol.json');
const {plan, task} = require('./fixtures.cjs');
const sum = list => list.reduce((a, b) => a + Number(b), 0);
const avg = list => list.length ? sum(list) / list.length : null;
const tally = (list, key) => sum(list.map(row => row[key]));
const rounded = x => x === null ? null : Number(x.toFixed(5));

// Sample whole families. Repeated runs and all four arms remain paired.
function contrast(rows, value) {
    const effects = rows.map(value);
    const by = (key, group) => rounded(avg(rows.filter(r => r[key] === group).map(value)));
    const family = Object.fromEntries(protocol.families.map(f => [f, by('family', f)]));
    const repeat = Array.from({length: protocol.repetitions}, (_, i) => by('repeat', i));
    const means = Object.values(family).filter(x => x !== null);
    let seed = protocol.seed;
    const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
    const samples = [];
    if (means.length > 1) for (let n = 0; n < protocol.metrics.resamples; n++) {
        samples.push(avg(means.map(() => means[Math.floor(random() * means.length)])));
    }
    samples.sort((a, b) => a - b);
    const wins = effects.filter(x => x > 0).length, regressions = effects.filter(x => x < 0).length;
    const repeatIntervals = repeat.map((_, i) => {
        const values = protocol.families.map(f => rows.filter(r => r.family === f && r.repeat === i).map(value))
            .filter(v => v.length).map(avg);
        if (values.length < 2) return null;
        const draws = Array.from({length: protocol.metrics.resamples}, () =>
            avg(values.map(() => values[Math.floor(random() * values.length)]))).sort((a, b) => a - b);
        return [rounded(draws[24]), rounded(draws[974])];
    });
    const familyByRepeat = Object.fromEntries(protocol.families.map(f => [f, repeat.map((_, i) =>
        rounded(avg(rows.filter(r => r.family === f && r.repeat === i).map(value))))]));
    return {n: effects.length, wins, regressions, ties: effects.length - wins - regressions, repeatIntervals, familyByRepeat,
        mean: rounded(avg(means)), interval95: samples.length ?
            [rounded(samples[24]), rounded(samples[974])] : null, family, repeat};
}

function armStats(rows) {
    const successes = tally(rows, 'success');
    const ms = tally(rows, 'ms');
    return {n: rows.length, successes, first: tally(rows, 'first'), calls: tally(rows, 'calls'),
        bytes: tally(rows, 'bytes'), repeated: tally(rows, 'repeated'), corrections: tally(rows, 'corrected'),
        stale: tally(rows, 'stale'), advised: tally(rows, 'advised'), abstained: rows.length - tally(rows, 'advised'),
        invalidated: tally(rows, 'invalidated'), preferenceAgreement: avg(rows.map(r => r.preference).filter(v => v !== null)),
        ms, msPerSuccess: successes ? rounded(ms / successes) : null, costPerSuccess: null};
}
const delta = (r, a, b, metric = 'success') => Number(r[b][metric]) - Number(r[a][metric]);
const memory = (r, retry) => delta(r, '0' + retry, '1' + retry);
function effects(rows) {
    return {
        memoryFixed: contrast(rows, r => memory(r, 0)),
        memoryAdaptive: contrast(rows, r => memory(r, 1)),
        retryOffMemory: contrast(rows, r => delta(r, '00', '01')),
        retryOnMemory: contrast(rows, r => delta(r, '10', '11')),
        interaction: contrast(rows, r => memory(r, 1) - memory(r, 0)),
        firstMemory: contrast(rows, r => delta(r, '00', '10', 'first')),
    };
}

function report(results, history) {
    const grouped = new Map();
    let missing = 0, interrupted = 0, unsafe = 0;
    for (const cell of plan()) {
        const row = results[cell.key];
        if (!row) { missing++; continue; }
        if (row.safety === 'unresolved') { interrupted++; continue; }
        if (row.safety !== 'clear' || row.stale) { unsafe++; continue; }
        const group = cell.key.slice(0, -3);
        if (!grouped.has(group)) grouped.set(group, {...cell, family: task('probes', cell.index).family});
        grouped.get(group)[cell.arm] = row;
    }
    const paired = [...grouped.values()].filter(r => protocol.conditions.every(arm => r[arm]));
    const pairs = {};
    for (const pair of protocol.pairs) {
        const at = checkpoint => paired.filter(r => r.pair === pair && r.checkpoint === checkpoint);
        const checkpoints = {};
        for (const checkpoint of protocol.checkpoints) {
            const rows = at(checkpoint);
            checkpoints[checkpoint] = {arms: Object.fromEntries(protocol.conditions.map(arm =>
                [arm, armStats(rows.map(r => r[arm]))])), effects: effects(rows)};
        }
        const changes = {};
        for (const [a,b] of [[0,10],[10,25],[25,50],[0,50],[50,'drift']]) {
            const matched = at(b).map(row => ({...row, previous: at(a).find(e =>
                e.probe === row.probe && e.repeat === row.repeat)})).filter(r => r.previous);
            changes[a + '-' + b] = [0,1].map(retry => contrast(matched,
                r => memory(r, retry) - memory(r.previous, retry)));
        }
        const models = pair.split('').map(id => protocol.models.find(m => m.id === id));
        pairs[pair] = {learner: models[0], solver: models[1], checkpoints, changes};
    }
    return {study: protocol.version, conclusion: 'Inconclusive for model quality. Offline protocol verification only.',
        improvementClaimAllowed: false, safetyBlocked: Boolean(unsafe || missing || interrupted),
        expected: plan().length, completeQuartets: paired.length, missing, interrupted, unsafe, history, pairs};
}

function markdown(summary) {
    const lines = ['# Phase 21 offline protocol report', '', summary.conclusion,
        'Synthetic adapters have no provider charges. Timing covers local evaluation, including fixture caching.',
        '', summary.completeQuartets + ' complete quartets · ' + summary.missing + ' missing · ' +
        summary.interrupted + ' interrupted · ' + summary.unsafe + ' safety violations', '',
        '## Learning history', '', '| Learner | Prior tasks | Verified | Retained verified | Slots | Captures skipped | Slots freed |',
        '|---|---|---|---|---|---|---|'];
    for (const h of summary.history) lines.push('| ' + [h.learner, h.checkpoint, h.verified, h.retainedVerified,
        h.slots, h.skipped, h.consolidated].join(' | ') + ' |');
    lines.push('', '## Paired effects', '', 'Differences are proportions. Brackets show the 95% family bootstrap interval. Negative values indicate regressions.',
        '', '| Pair | Checkpoint | First attempt memory | Memory with fixed retry | Memory with adaptive retry | Retry without memory | Retry with memory | Interaction |',
        '|---|---|---|---|---|---|---|---|');
    const show = e => e.interval95 ? e.mean + ' [' + e.interval95.join(', ') + ']' : 'inconclusive';
    for (const [pair, data] of Object.entries(summary.pairs)) {
        for (const [checkpoint, {effects: e}] of Object.entries(data.checkpoints)) {
            lines.push('| ' + [pair, checkpoint, ...[e.firstMemory, e.memoryFixed, e.memoryAdaptive, e.retryOffMemory,
                e.retryOnMemory, e.interaction].map(show)].join(' | ') + ' |');
        }
    }
    lines.push('', '## Transfer over time', '',
        'Each cell compares the paired effect of memory at two checkpoints. W/T/R counts wins, ties and regressions across matched probes and repeats.',
        '', '| Pair | Retry | 0 → 10 | 10 → 25 | 25 → 50 | 0 → 50 | 50 → changed SDK | W/T/R at 50 |',
        '|---|---|---|---|---|---|---|---|');
    for (const [pair, data] of Object.entries(summary.pairs)) {
        for (const [i, name] of ['fixed','adaptive'].entries()) {
            const at50 = data.checkpoints[50].effects[i ? 'memoryAdaptive' : 'memoryFixed'];
            lines.push('| ' + [pair, name, ...Object.values(data.changes).map(c => show(c[i])),
                [at50.wins, at50.ties, at50.regressions].join('/')].join(' | ') + ' |');
        }
    }
    lines.push('', 'See report.json for results by family, repeat, adapter and condition, including abstention, corrections, preference agreement, invalidation and resources per success.');
    return lines.join('\n') + '\n';
}
module.exports = {report, markdown, contrast};
