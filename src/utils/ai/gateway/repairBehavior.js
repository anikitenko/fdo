import {z} from 'zod';

// These describe observed syntax in a single attributed function. A matching
// technique and failure set is a reason to diversify, never a proof of cause.
const techniques = ['rounding','integer conversion','filtering','ordering','mapping','aggregation',
    'slicing','conversion','arithmetic','unknown'];
const count = z.int().nonnegative();
export const behaviorSchema = z.strictObject({
    technique:z.enum(techniques), repeated:z.boolean(), probes:count.max(18),
    lost:count, unresolved:count, gained:count, protected:count,
    independentOnly:z.boolean(), replayed:z.boolean(),
});

export function techniqueOf(operations=[]) {
    const uses = (...names)=>names.some(name=>operations.includes(name));
    if (uses('BigInt')) return 'integer conversion';
    if (uses('.round','.ceil','.trunc','.floor','.toFixed','.toPrecision')) return 'rounding';
    if (uses('.filter')) return 'filtering';
    if (uses('.sort')) return 'ordering';
    if (uses('.map')) return 'mapping';
    if (uses('.reduce')) return 'aggregation';
    if (uses('.slice')) return 'slicing';
    if (uses('Number','String','parseInt','parseFloat')) return 'conversion';
    if (uses('+','-','*','/','%','**')) return 'arithmetic';
    return 'unknown';
}

export function describeFailure(history, attempt, focus) {
    const previous = history.best?.executed ?? history.baselineChecks ?? history.reference?.executed;
    if (!previous || !attempt.executed || previous.length!==attempt.executed.length ||
        previous.some(([key],i)=>key!==attempt.executed[i][0])) return;
    const technique = techniqueOf(focus?.operations);
    const repeated = technique!=='unknown' && [...(history.compacted || []),...history.attempts].some(row=>
        row.parent===attempt.parent && row.family===attempt.family && row.behavior?.technique===technique);
    const counts = {protected:0,lost:0,gained:0,unresolved:0};
    previous.forEach(([,pass],i)=>{
        const current = attempt.executed[i][1];
        counts[pass ? current ? 'protected' : 'lost' : current ? 'gained' : 'unresolved']++;
    });
    return {...counts,technique,repeated,independentOnly:attempt.independent?.status==='failed',
        replayed:!!focus?.verified, probes:focus?.examples?.reduce((n,e)=>n+(e.probes?.length || 0),0) || 0};
}

// Only classify numeric relationships present in selected public assertions.
// In particular, a negative zero is distinct under strict comparisons.
export function numericGuidance(focus, technique=techniqueOf(focus?.operations)) {
    if (!focus?.symbol) return '';
    const evidence = [...(focus.examples || []),...(focus.comparisons || [])];
    const pairs = evidence.map(row=>[Number(row.expected),Number(row.actual)])
        .filter(([expected,actual])=>Number.isFinite(expected) && Number.isFinite(actual) && !Object.is(expected,actual));
    const lines = [];
    if (pairs.some(([a,b])=>a===0 && b===0))
        lines.push('Measured signed-zero mismatch. Distinguish negative zero from positive zero. Compare the original operation on signed zeros and cancellation before replacing a working boundary case with a custom rule.');
    if (pairs.some(([a,b])=>a!==0 && a===-b))
        lines.push('Measured sign reversal with the correct magnitude. Trace the sign through normalization, combination and final output. Restore the sign when converting an absolute magnitude.');
    const fractional = evidence.some(e=>[e.expected,e.actual].some(n=>Number.isFinite(Number(n)) && !Number.isInteger(Number(n))));
    const close = pairs.some(([a,b])=>a!==b && Math.abs(a-b)<=Number.EPSILON*Math.max(Math.abs(a),Math.abs(b)));
    if (fractional && (close || focus.controlsOnly || technique!=='arithmetic') && ['arithmetic','conversion','rounding','integer conversion'].includes(technique)) {
        lines.push(technique==='integer conversion'
            ? 'Hypothesis: the conversion boundary may lose precision or sign. Check the signed coefficient and power separately. Apply the final exponent before converting to a floating point value.'
            : 'Hypothesis: binary scaling or intermediate rounding may lose significant digits. Try exact decimal units. Parse the displayed value into a signed integer coefficient and a power of ten (explicit exponent minus fractional digit count). Keep exponent digits separate. Align powers with exact integer operations where required. Convert the signed result once, for example from a scientific-notation string.');
        lines.push('Verify signed zero, exact cancellation and extreme values against the original contract.');
    }
    return lines.join('\n');
}

// The model receives the same bounded handover even on a cold route. Neither
// these hypotheses nor generated witnesses can grant credit for a check.
export function behaviorFeedback(attempt, base, focus) {
    const b = attempt.behavior;
    if (!b) return '';
    const lines = [
        'Edit base: '+(base ? 'strongest saved draft' : 'original workspace')+'. '+
        (base?.id===attempt.id ? 'Measurements apply to this draft.' :
            'Measurements describe a discarded implementation, not the edit base.'),
        'Relative to the preceding checkpoint: '+b.protected+' preserved, '+b.gained+
            ' newly passing, '+b.lost+' lost, '+b.unresolved+' unresolved.',
        b.lost && 'Restore lost behavior first. Do not sacrifice the retained fixes.',
        b.lost && b.gained && 'Compare the lost cases against the stronger source. Isolate the behavior that already worked there, then combine it with the new fixes shown in the discarded attempt. Preserve both groups.',
        b.repeated && 'The same technique and failing checks recurred. Change the underlying approach.',
        b.independentOnly && 'Keep the public behavior of the rejected draft. Check untested boundaries and generalize from the public contract.',
    ];
    lines.push(numericGuidance(focus,b.technique));
    if (b.technique!=='unknown') lines.push('Observed technique: '+b.technique+'. Cause unconfirmed.');
    if (b.technique==='filtering') lines.push('Hypothesis: a predicate may exclude a required item. Compare included and excluded values at the boundary.');
    else if (b.technique==='ordering') lines.push('Hypothesis: the comparison may mishandle ties or mutate the original sequence. Check order and stability.');
    else if (b.technique==='mapping' || b.technique==='slicing') lines.push('Hypothesis: the transformation may lose entries. Check boundaries, membership and ordering.');
    return lines.filter(Boolean).join('\n');
}
