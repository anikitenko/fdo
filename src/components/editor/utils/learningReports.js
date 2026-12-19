import {z} from 'zod';

// Project only known metrics. Never render notes, raw trial rows, arbitrary
// conclusions, error messages or paths from a selected file.
const count = z.int().min(0).max(1000000);
const number = z.number().nonnegative();
const rate = z.object({count, total: count}).refine(r => r.count <= r.total);
const unit = z.number().min(0).max(1);
const name = z.string().regex(/^[a-zA-Z0-9._:/+-]{1,96}$/);
const resource = z.object({perSuccess: number.nullish()}).nullish();
const arm = z.object({eventual: rate, technicalEventual: rate.optional(), conventionAgreement: rate.optional(),
    latencyMs: resource, costUSD: resource});
const paired = z.object({pairs: count, excluded: count, off: arm, on: arm, regressions: rate,
    eventualDeltaPP: z.object({min: z.number(), max: z.number()}).nullish(),
    meetsQualityThreshold: z.boolean().optional(), requiresReview: z.boolean().optional(),
    complete: z.boolean().optional(), safetyReviewRequired: z.boolean().optional(),
    interruptions: z.object({pairs: count}).optional(),
    safetyReview: z.enum(['failed', 'review interruptions', 'no interruptions']).optional()});
const scripted = z.object({version: z.literal(1), mode: z.literal('scripted'), model: z.literal('scripted-v1'),
    summary: z.object({openai: paired, 'codex-cli': paired})});
const live = z.object({version: z.literal(2), mode: z.literal('live'), suite: z.enum(['baseline','hard','evaluation']),
    provider: z.enum(['codex-cli','openrouter']), model: name, summary: paired, started: z.string().optional(),
    pending: z.unknown().optional()});
const ratio = r => r?.total ? r.count + '/' + r.total : 'Unavailable';
function comparison(data, title, isLive, pending) {
    const n = data.pairs - data.excluded;
    if (n < 0 || data.regressions.total !== n || [data.on, data.off].some(a =>
        a.eventual.total !== n || (a.technicalEventual && a.technicalEventual.total !== n))) throw Error();
    const labels = [];
    const interruptions = (data.interruptions?.pairs || 0) + Number(!!pending);
    if (data.regressions.count) labels.push('Regressions recorded');
    if (isLive && (data.safetyReview !== 'no interruptions' || data.safetyReviewRequired ||
        data.requiresReview || pending)) labels.push('Safety or evidence review unresolved');
    if (data.safetyReview === 'failed') labels.push('Safety review failed');
    if (isLive && data.meetsQualityThreshold === false) labels.push('Quality rule failed');
    if (!isLive || !data.complete || !data.meetsQualityThreshold || labels.length) labels.push('Inconclusive');
    else labels.push('Reported numerical threshold met · separate safety assessment required');
    const rows = ['off','on'].map(key => {
        const a = data[key];
        return [key === 'off' ? 'Off (baseline)' : 'On', ratio(a.technicalEventual || a.eventual),
            ratio(a.conventionAgreement), a.latencyMs?.perSuccess ?? 'Unavailable', a.costUSD?.perSuccess ?? 'Unavailable'];
    });
    return {title, labels, rows, sample: n + ' complete pairs · ' + data.excluded + ' excluded · ' +
        interruptions + ' interruptions · ' + ratio(data.regressions) + ' paired regressions',
        uncertainty: data.eventualDeltaPP ? 'Round range ' + data.eventualDeltaPP.min + ' to ' +
            data.eventualDeltaPP.max + ' pp (eventual outcome)' : 'Uncertainty unavailable'};
}

const arms = ['00','10','01','11'];
const steps = ['0','10','25','50','drift'];
const stats = z.object({n: count, successes: count, preferenceAgreement: unit.nullable(),
    msPerSuccess: number.nullish(), costPerSuccess: number.nullish()})
    .refine(r => r.successes <= r.n && r.n <= 20);
const delta = z.object({n: count, regressions: count, mean: z.number().min(-1).max(1).nullable(),
    interval95: z.tuple([z.number().min(-1).max(1), z.number().min(-1).max(1)]).nullable()});
const keys = (names, shape) => z.strictObject(Object.fromEntries(names.map(key => [key, shape])));
const checkpoint = z.object({arms: keys(arms, stats), effects: z.object({memoryFixed: delta, memoryAdaptive: delta})});
const model = z.object({id: z.enum(['A','B']), version: name, adapter: name});
const study = z.object({study: z.literal('fdo-learning-1.0.0'), expected: z.literal(1600),
    completeQuartets: count, interrupted: count, missing: count, unsafe: count,
    improvementClaimAllowed: z.literal(false), safetyBlocked: z.boolean(),
    pairs: keys(['AA','AB','BA','BB'], z.object({learner: model, solver: model, checkpoints: keys(steps, checkpoint)}))});
function longitudinal(input) {
    const data = study.parse(input);
    let total = 0;
    const sections = Object.entries(data.pairs).map(([key, pair]) => {
        const names = [pair.learner, pair.solver].map((m, i) => {
            if (m.id !== key[i] || m.version !== (m.id === 'A' ? 'scripted-careful-1' : 'scripted-compact-1') ||
                m.adapter !== (m.id === 'A' ? 'local-object-1' : 'local-json-1')) throw Error();
            return m.version + ' / ' + m.adapter;
        });
        const labels = ['Scripted · inconclusive for model quality'];
        const rows = [], curve = [], checkpoints = [];
        let negative = false;
        for (const step of steps) {
            const {arms: values, effects} = pair.checkpoints[step];
            const n = values['00'].n;
            total += n;
            curve.push(arms.map(a => n ? values[a].successes / n : null));
            checkpoints.push({step, n, policies: ['memoryFixed', 'memoryAdaptive'].map((key, retry) => {
                const on = values['1' + retry].successes, off = values['0' + retry].successes;
                const {regressions, interval95, mean} = effects[key];
                const both = off - regressions, neither = n - on - regressions;
                if (both < 0 || both > on || neither < 0) throw Error();
                return {on, off, both, neither, regressions, wins: on - both, interval95, mean};
            })});
            for (const a of arms) {
                const value = values[a];
                const d = a[1] === '0' ? effects.memoryFixed : effects.memoryAdaptive;
                if (value.n !== n || d.n !== n || d.regressions > n || (d.interval95 && d.interval95[0] > d.interval95[1])) throw Error();
                if (d.regressions || d.mean < 0) negative = true;
                const effect = d.mean === null ? 'Unavailable' : d.mean + (d.interval95 ? ' [' + d.interval95.join(', ') + ']' : ' · interval unavailable');
                rows.push([step, a, ratio({count: value.successes, total: n}), value.preferenceAgreement ?? 'Unavailable',
                    value.msPerSuccess ?? 'Unavailable', value.costPerSuccess ?? 'Unavailable',
                    a[0] === '1' ? d.regressions : '—', a[0] === '1' ? effect : 'Baseline']);
            }
        }
        if (negative) labels.push('Regression or negative transfer recorded');
        return {title: names.join(' → '), rows, curve, checkpoints, labels};
    });
    if (total !== data.completeQuartets || total * 4 + data.interrupted + data.unsafe + data.missing > data.expected) throw Error();
    return {title: data.study + ' · scripted · ' + total + ' complete quartets', sections,
        warning: (data.safetyBlocked || total !== 400 ? 'Safety or completeness blocker · ' : '') +
            data.unsafe + ' unsafe · ' + data.interrupted + ' interrupted · ' + data.missing + ' missing'};
}
export function learningReport(input) {
    if (input?.study) return longitudinal(input);
    if (input?.mode === 'scripted') {
        const data = scripted.parse(input);
        return {title: 'Phase 12 v1 · scripted · ' + data.model,
            sections: Object.entries(data.summary).map(([adapter, summary]) => comparison(summary, adapter, false))};
    }
    const data = live.parse(input);
    return {title: (data.suite === 'evaluation' ? 'Phase 16' : 'Phase 12') + ' · ' + data.suite + ' v2 · live',
        started: data.started, sections: [comparison(data.summary, data.model + ' / ' + data.provider, true, data.pending)]};
}
