import {z} from 'zod';
import {distinctMeasurements} from '../../persistence/evidenceIdentity';

// Versioned, provider-neutral comparison. Inputs are current host observations
// of checked steps in verified repairs, never provider suggestions or ratings.
const action=z.enum(['correct','change','decompose']);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const count=z.int().nonnegative();
const money=z.number().nonnegative().nullable();
const unit=z.number().min(0).max(1);
const band=z.enum(['public','regression','independent']);
const fact=z.strictObject({
    action, band, family:digest, replayed:z.boolean(), respondent:digest.nullable(),
    result:z.enum(['verified','partial','regression','unresolved']),
    requests:z.int().positive(),elapsed:count,cost:money,
});
export const strategyRecord=z.strictObject({version:z.literal(1),steps:z.array(fact).max(32)});
const estimate=z.strictObject({
    action, tasks:count, families:count, successes:count, regressions:count,
    score:z.number(), lower:unit, upper:unit, requests:z.number().positive(), elapsed:z.number().nonnegative(),
    cost:money, matched:count, refs:z.array(z.string().regex(/^[a-f0-9]{12}$/)).max(3),
});
export const rankDecision=z.strictObject({
    version:z.literal(1), baseline:action, selected:action, alternative:action.optional(),
    reason:z.enum(['disabled','unavailable','cold','sparse','uncertain','baseline','verified','limited','unstable','incompatible']),
    attribution:z.enum(['observed','unknown','unstable']), estimate:money, comparisons:z.array(estimate).max(3),
});

const situation=attempt=>attempt.behavior.independentOnly ? 'independent' :
    attempt.behavior.lost ? 'regression' : 'public';

// A decision at round r describes the next edit. Its spend appears in
// round r+1. Never pair across a compacted checkpoint or a diagnosis.
export function strategyHistory(history,flow) {
    const steps=[];
    const rows=history.attempts;
    const decisions=flow.decisions || [];
    for (let i=1;i<rows.length;i++) {
        const prior=rows[i-1],row=rows[i];
        if (row.localEdit || prior.localEdit) continue;
        if (!prior.behavior || !prior.family || !action.options.includes(row.method)) continue;
        const round=history.total-rows.length+i+1;
        const selected=decisions.find(d=>d.round===round-1 && d.action===row.method);
        const delta=decisions.find(d=>d.round===round)?.delta;
        if (!selected || !delta?.requests || delta.transports || delta.diagnostics || delta.collaborators ||
            decisions.some(d=>d.round===round-1 && d.action==='diagnose') ||
            unstable(prior,row) || prior.unstable || !row.executed) continue;
        const final=row.id===history.best?.id && row.id===rows.at(-1).id;
        if (!final && !row.behavior) continue;
        const result=final ? 'verified' : row.behavior.lost ? 'regression' :
            row.verdict==='improved' ? 'partial' : 'unresolved';
        steps.push({action:row.method,band:situation(prior),family:prior.family,replayed:prior.behavior.replayed,
            respondent:row.respondent ?? null,result,requests:delta.requests,elapsed:delta.elapsed,
            cost:delta.unpriced ? null : row.cost ?? null});
    }
    return {version:1,steps:steps.slice(-32)};
}

function unstable(prior,row) {
    return !!row?.unstable || !!(prior?.respondent && row?.respondent && prior.respondent!==row.respondent);
}
const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
const round=value=>Math.round(value*1e6)/1e6;
const day=86400000;

// One observation per issue and method, then one vote per failure family.
// A Wilson interval on family-balanced completion is a conservative policy
// heuristic. It is not a calibrated prediction for an individual repair.
function summarize(method,rows,priced) {
    const groups=new Map();
    for (const row of rows) {
        if (!groups.has(row.family)) groups.set(row.family,[]);
        groups.get(row.family).push(row);
    }
    const families=[...groups.values()];
    const average=read=>mean(families.map(group=>mean(group.map(read))));
    const n=families.length, p=average(row=>Number(row.result==='verified'));
    const z=1.96, denominator=1+z*z/n;
    const center=(p+z*z/(2*n))/denominator;
    const margin=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/denominator;
    const score=average(row=>{
        const effect={verified:1,partial:0.2,unresolved:0,regression:-0.6}[row.result];
        const penalty=0.05*(1-1/row.requests)+0.04*row.elapsed/(row.elapsed+30000)+
            (priced ? 0.04*row.cost/(row.cost+0.1) : 0);
        return effect*row.quality-penalty;
    });
    return {action:method,tasks:rows.length,families:n,
        successes:rows.filter(r=>r.result==='verified').length,
        regressions:rows.filter(r=>r.result==='regression').length,
        lower:round(Math.max(0,center-margin)),upper:round(Math.min(1,center+margin)),
        score:round(score*n/(n+2)),requests:round(average(r=>r.requests)),elapsed:round(average(r=>r.elapsed)),
        cost:rows.some(r=>r.cost===null) ? null : average(r=>r.cost),
        matched:rows.filter(r=>r.matched).length,
        refs:[...new Set(families.map(group=>group[0].ref))].slice(0,3)};
}

// Expiry ends voting, not identity. Connect all structurally trustworthy
// rows before taking the most recent measurement per component. Since
// future timestamps are excluded, an expired winner has no fresher peer.
export function rankingMeasurements(sources, now) {
    const trusted = sources.filter(source => Number.isFinite(source.at) && source.at >= 0 && source.at <= now &&
        typeof source.task === 'string' && source.task && typeof source.lineage === 'string' && source.lineage &&
        strategyRecord.safeParse(source.record).success);
    trusted.sort((a,b) => b.at-a.at || a.lineage.localeCompare(b.lineage) || a.task.localeCompare(b.task));
    return distinctMeasurements(trusted).filter(source => now-source.at < 7*day);
}

// Callers supply only alternatives already admitted by the deterministic
// policy. Evidence cannot add a method, dispatch a call or set a budget.
export function rankStrategies({baseline,alternatives,history,forecast,now,sources=[],reason,excluded}) {
    const current=history.attempts.at(-1);
    const attribution=unstable(history.attempts.at(-2),current) ? 'unstable' :
        current.respondent ? 'observed' : 'unknown';
    const methods=[baseline,...alternatives];
    const comparisons=[];
    function decide(reason,winner=baseline) {
        const other=winner===baseline ? comparisons.find(row=>row.action!==baseline.action)?.action ||
            alternatives[0]?.action || excluded : baseline.action;
        return rankDecision.parse({version:1,baseline:baseline.action,selected:winner.action,alternative:other,
            reason,attribution,estimate:(winner.forecast || forecast)?.cost ?? null,comparisons});
    }
    if (reason) return decide(reason);
    if (!forecast || forecast.limit) return decide('limited');
    if (!alternatives.length || !current.behavior || current.localEdit) return decide('incompatible');
    if (attribution==='unstable') return decide('unstable');
    const buckets=new Map(methods.map(m=>[m.action,new Map()]));
    // A refreshed grant must not refresh the underlying measurement.
    for (const source of rankingMeasurements(sources, now)) {
        const age=now-source.at;
        for (const step of source.record.steps) {
            const bucket=buckets.get(step.action);
            if (!bucket || bucket.has(source.task) || step.band!==situation(current)) continue;
            const matched=!!current.respondent && current.respondent===step.respondent;
            const quality=(step.replayed ? 1 : 0.9)*(step.family===current.family ? 1 : 0.95)*
                (matched ? 1 : 0.97)*2**(-age/(14*day));
            bucket.set(source.task,{...step,quality,matched,ref:source.lineage.slice(0,12)});
        }
    }
    const groups=[...buckets.entries()].map(([method,rows])=>[method,[...rows.values()]]);
    const priced=groups.every(([,rows])=>rows.every(row=>row.cost!==null));
    for (const [method,rows] of groups) if (rows.length) comparisons.push(summarize(method,rows,priced));
    if (!comparisons.length) return decide('cold');
    comparisons.sort((a,b)=>b.score-a.score);
    const base=comparisons.find(row=>row.action===baseline.action);
    const supported=row=>row && row.families>=3 && row.tasks>=3;
    const contender=comparisons.find(row=>row!==base && supported(row));
    if (!supported(base) || !contender) return decide('sparse');
    if (base.score>=contender.score) return decide(base.lower>contender.upper ? 'baseline' : 'uncertain');
    if (contender.lower<=base.upper || contender.score-base.score<0.1 ||
        comparisons.some(row=>row!==contender && row!==base && supported(row) && row.upper>=contender.lower))
        return decide('uncertain');
    return decide('verified',alternatives.find(option=>option.action===contender.action));
}
