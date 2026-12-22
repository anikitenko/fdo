// A method is a change in how we approach the same approved work. A change
// of provider, phrasing or actual value alone never earns another attempt.
export function chooseRepairStep(input) {
    return repairOptions(input).baseline;
}

// Keep the original order as a reproducible control. Only the host can
// offer alternatives. Restoring a checkpoint and all stops are compulsory.
export function repairOptions(input) {
    const alternatives=[];
    const baseline=policy(input,alternatives);
    return {baseline,alternatives:baseline.reason || baseline.action==='restore' ? [] :
        alternatives.filter(option=>option.action!==baseline.action)};
}

function policy({history, focus, missing, restricted, restored, denied, forecast},alternatives) {
    const attempts = [...(history.compacted || []), ...history.attempts];
    const current = attempts.at(-1);
    const previous = attempts.slice(0,-1);
    const stop = (action, cause, reason) => ({action,cause,reason});
    if (missing) return stop('pause','unavailable','unavailable');
    if (restricted) return stop('pause','scope','scope');
    if (restored || denied) return stop('pause',denied || 'checks',denied || 'checks');
    if (forecast?.limit) return stop('stop','budget',forecast.limit==='context' ? 'context' : 'budget');

    const improved = current.verdict==='improved';
    const samePatch = previous.some(row=>row.candidate===current.candidate ||
        (current.shape && row.shape===current.shape));
    const repeated = current.behavior?.repeated;
    const sameFailure = repeated || current.recurrence>1 || previous.some(row=>row.family && row.family===current.family);
    const epoch = attempts.filter(row=>row.parent===current.parent);
    const tried = method=>epoch.some(row=>row.method===method);
    const testEvidence = current.executed && focus?.symbol && focus.examples?.some(item=>
        item.input || item.literal || item.original || item.expected!==undefined);
    const reachedTests = current.executed && previous.length && previous.every(row=>!row.executed);
    const multiple = testEvidence && focus.examples.length>1 && current.executed.filter(([,ok])=>!ok).length>1;
    // Consume each independent alternative once per best checkpoint, even
    // when a router returns different failing answers or rotates models.
    if ((testEvidence || current.independent?.status==='failed') && !tried('change')) {
        alternatives.push({action:'change',cause:samePatch ? 'patch' : sameFailure ? 'cycle' : 'stalled'});
    }
    // A partial repair can solve every original failure while breaking a
    // passing control. Separate these two obligations even if only one
    // public assertion remains red. It never becomes the edit base.
    const mixed = current.verdict==='regressed' && current.behavior?.gained>0 &&
        current.behavior.lost>0 && testEvidence && focus.examples.some(e=>e.change==='lost') &&
        !epoch.slice(0,-1).some(row=>row.behavior?.gained>=current.behavior.gained &&
            row.behavior.lost<=current.behavior.lost);
    if ((multiple || mixed) && !samePatch && !repeated && !tried('decompose'))
        alternatives.push({action:'decompose',cause:'separable'});
    // Spend the first correction on reconciling both obligations when
    // measured public checks traded places. The normal epoch and stop rules
    // still apply, including restoration when a stronger draft exists.
    if (mixed && !previous.length && focus.semantic?.primary.lost && focus.semantic.preserved.length &&
        alternatives.some(option=>option.action==='decompose')) return {action:'decompose',cause:'separable'};
    if (improved) return {action:'correct',cause:'progress'};
    if (!previous.length || reachedTests) return {action:'correct',cause:reachedTests ? 'new-stage' : 'first'};
    if (testEvidence && !samePatch && !repeated && history.best && current.verdict==='regressed' && !tried('restore')) {
        return {action:'restore',cause:'regression'};
    }
    if (alternatives.length) return alternatives[0];
    if (!testEvidence && !samePatch && !sameFailure && !current.executed && !tried('correct') &&
        current.failures.some(key=>!previous.some(row=>row.failures?.includes(key)))) {
        return {action:'correct',cause:'new-stage'};
    }
    if (samePatch || sameFailure || history.best || tried('decompose')) {
        return stop('stop',samePatch ? 'patch' : sameFailure ? 'cycle' : 'stalled','repeat');
    }
    if (tried('change')) return stop('stop','stalled','repeat');
    // A diagnosis is a developer handoff, never an implicit peer grant.
    return stop('diagnose','uncertain','diagnosis');
}

export function strategyInstruction(action) {
    switch (action) {
        case 'restore': return 'Start from the stronger saved implementation. Keep its working behavior. Isolate the regression before editing.';
        case 'change': return 'The prior implementation strategy stalled. Use a materially different algorithm or representation. Check intermediate values against the independent expectations and preserve boundary behavior. Do not repeat the failed approach with cosmetic changes.';
        case 'decompose': return 'Separate the checks internally. Solve the first failing example in isolation, then reconcile the other cases and preserve every passing invariant in the same permitted function. Return one complete repair.';
        default: return 'Focus on the failing checks and preserve every previously passing case. Use the supplied expectations as constraints, never as a lookup table.';
    }
}

export function budgetDelta(previous, current) {
    if (!current) return;
    return Object.fromEntries(['requests','tokens','elapsed','cost','unpriced','transports','collaborators','diagnostics']
        .map(key=>[key,Math.max(0,current[key]-(previous?.[key] || 0))]));
}
