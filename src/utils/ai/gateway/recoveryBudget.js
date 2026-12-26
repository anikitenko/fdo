import {progressWindow} from './completionPolicy.cjs';
import {transportDeadline} from './transportDeadline.cjs';
import {estimateCost} from '../billing/pricing';
import {randomUUID} from 'node:crypto';

export class RecoveryLimitError extends Error {
    constructor(limit) {
        super(limit === 'permission'
            ? 'Automatic recovery stopped at the permission limit. No further request was sent. Review retry permissions in Agent settings.'
            : 'Automatic recovery stopped at the ' + limit + ' limit. No changes were applied. Retry with a smaller task.');
        this.code = 'AI_RECOVERY_LIMIT';
        this.limit = limit;
    }
}

// One pool per task, shared across paths, schema retries and transports.
// Guarded repairs charge every call, including initial work, peer review
// and failed sends. Legacy generation charges only additional dispatches.
export function createRecoveryBudget({provider, model, rate, limits = {}, currentLimits, saved, capturedDispatch, resumeDraft = false, authority, checkpoint, chargeInitial = false, adaptive = false, retryAllowed = true}) {
    if (saved?.authority && saved.authority !== authority)
        throw new Error('The approved destination or permissions changed. Review a fresh request.');
    const {maxCostUsd} = limits;
    let admissions = [...(saved?.admissions || [])];
    // Resuming or selecting another authorized route cannot replenish a pool.
    const stricter = (value, prior) => {
        if (!Number.isSafeInteger(value) || (prior!==undefined && !Number.isSafeInteger(prior))) return NaN;
        return Math.min(value, prior ?? Infinity);
    };
    let maxRequests = stricter(limits.maxRequests === undefined ? 12 : limits.maxRequests, saved?.maxRequests);
    let maxTokens = stricter(limits.maxTokens === undefined ? 1000000 : limits.maxTokens, saved?.maxTokens);
    let maxDurationMs = stricter(limits.maxDurationMs === undefined ? 600000 : limits.maxDurationMs, saved?.maxDurationMs);
    let requirePrice = saved?.requirePrice || limits.requirePrice === true || maxCostUsd !== undefined;
    let {answerCount=0, unpriced=0, verificationMs=0, dispatchMs=0, transports=0, collaborators=0, diagnostics=0} = saved || {};
    if (![maxRequests, maxTokens, maxDurationMs].every(n => Number.isSafeInteger(n) && n >= 0)
        || (maxCostUsd !== undefined && (!Number.isFinite(maxCostUsd) || maxCostUsd < 0))) {
        throw new Error('Invalid AI recovery limits. Check the configured limits before retrying.');
    }
    const started = new Set(saved?.started);
    let {requests = 0, tokens = 0, cost = 0, elapsed = 0} = saved || {};
    if (saved?.inFlight != null) elapsed += Math.max(0, Date.now() - saved.inFlight);
    const initial = {provider, model, rate};
    const price = (usage, destination = initial) => estimateCost({...destination, usage}).totalCost;
    // Only priced APIs have a default dollar ceiling. An explicit cap
    // requires a usable estimate even for subscription-based transports.
    const configured = maxCostUsd ?? (Number.isFinite(price({input_tokens: 0, output_tokens: 0})) ? 5 : undefined);

    let ceiling = saved?.ceiling === undefined ? configured : Math.min(saved.ceiling, configured ?? Infinity);
    // Time spent waiting or validating is not an outstanding provider call.
    // Older stores used the same timestamp for all three. Fail closed when ambiguous.
    let latest = saved?.dispatch;
    let legacyUncertain = saved?.legacyUncertain || (saved?.inFlight != null && saved.activity !== 'local' && !latest);
    // A returned answer is available to its live caller. On restart the host
    // must have checkpointed that exact response before it can resume freely.
    const missingResult = () => latest?.status === 'completed' && latest.outcome !== 'rejected' &&
        latest.id !== capturedDispatch;
    let needsConsent = legacyUncertain || missingResult() || latest?.status === 'pending' || latest?.status === 'uncertain';
    // The active id also protects pools without a checkpoint writer.
    let outstanding;
    const locked = () => !!outstanding || needsConsent;
    const persist = (inFlight, activity, changes) => checkpoint?.({authority, started: [...started], requests, tokens, cost, elapsed, ceiling, inFlight,
        activity, dispatch: latest, legacyUncertain: legacyUncertain || undefined,
        maxRequests, maxTokens, maxDurationMs, requirePrice, unpriced, verificationMs, dispatchMs,
        transports, collaborators, diagnostics, admissions, answerCount, ...changes});

    // Approval is deliberately process-local. A second crash before the next
    // reservation cannot turn an unanswered request into a reusable grant.
    async function reconcile({staged, reviewOnly, confirm}) {
        if (outstanding) throw uncertain(' The request is still in progress.');
        if (!needsConsent) return;
        if (latest?.status === 'pending') latest = {...latest, status:'uncertain'};
        // Pre-upgrade staged candidates predate dispatch-to-result binding.
        if (staged && (legacyUncertain || (missingResult() && !latest.outcome))) legacyUncertain = needsConsent = false;
        persist();
        if (!needsConsent) return;
        // An interrupted reviewer can only reopen the retained draft. Keep
        // run() locked, and let the caller show the uncertain outcome.
        if (reviewOnly) return uncertain(' No request was repeated.').message;
        if (requests >= maxRequests || tokens >= maxTokens || elapsed >= maxDurationMs || !retryAllowed)
            throw uncertain(' No authorized retry budget remains.');
        const interrupted = latest;
        if (await confirm?.({missingResult: missingResult()}) !== true || interrupted !== latest || !needsConsent || outstanding)
            throw uncertain();
        needsConsent = false;
    }
    const uncertain = (next = ' Resume and confirm before sending another request.') => {
        const message = missingResult()
            ? 'The previous provider response was not saved. The request may have been charged.'
            : 'The interrupted provider request may have been charged.';
        return Object.assign(new Error(message + next), {pause: true, retryable: false, reconciliation:true});
    };

    function refreshLimits() {
        if (!currentLimits) return;
        const live = currentLimits();
        if (!live || [live.maxRequests, live.maxTokens, live.maxDurationMs].includes(null))
            throw new RecoveryLimitError('policy');
        const next = [stricter(live.maxRequests ?? 12, maxRequests), stricter(live.maxTokens ?? 1000000, maxTokens),
            stricter(live.maxDurationMs ?? 600000, maxDurationMs)];
        if (!next.every(n => Number.isSafeInteger(n) && n >= 0) ||
            (live.maxCostUsd !== undefined && (!Number.isFinite(live.maxCostUsd) || live.maxCostUsd < 0))) {
            throw new RecoveryLimitError('policy');
        }
        [maxRequests, maxTokens, maxDurationMs] = next;
        requirePrice ||= live.requirePrice === true || live.maxCostUsd !== undefined;
        if (live.maxCostUsd !== undefined) ceiling = Math.min(ceiling ?? Infinity, live.maxCostUsd);
    }
    const audit = () => admissions.slice();
    const balance = () => ({requests, tokens, elapsed, cost, unpriced, verificationMs, transports, collaborators, diagnostics,
        remainingRequests:Math.max(0,maxRequests-requests), remainingTokens:Math.max(0,maxTokens-tokens),
        remainingMs:Math.max(0,maxDurationMs-elapsed), remainingUsd:ceiling===undefined ? null : Math.max(0,ceiling-cost)});

    // One conservative reservation per dispatched byte, plus the complete
    // output allowance. Context capacity uses the gateway's separate estimate.
    function forecast({input, output, target=initial, pending=1, peers=[], delay=0} = previous || {}) {
        if (input===undefined) return {limit:'request'};
        const calls = Math.max(1,pending);
        const verifyMs = Math.max(1,verificationMs);
        const ms = (calls+peers.length)*Math.max(1,dispatchMs) + verifyMs + delay;
        let units = 0, usd = 0, unknown = false, limit;
        for (const item of [{...target,input,output,count:calls}, ...peers]) {
            const count = item.count ?? 1;
            const size = item.input ?? input;
            const reply = item.output ?? output;
            const windowInput = Math.ceil(Math.max(0,size-(item.imageBytes || 0))/3)+(item.imageTokens || 0);
            if (windowInput+reply > item.context || reply>item.maxOutput) limit='context';
            units += (size+reply)*count;
            const value = price({input_tokens:size, output_tokens:reply},item);
            if (!Number.isFinite(value)) unknown=true;
            else usd += value*count;
        }
        const cap = ceiling ?? (unknown && !usd ? undefined : 5);
        if (!limit && requests+calls+peers.length>maxRequests) limit='request';
        if (!limit && tokens+units>maxTokens) limit='token';
        if (!limit && elapsed+ms>=maxDurationMs) limit='time';
        if (!limit && ((unknown && (cap!==undefined || requirePrice)) ||
            (unpriced && requirePrice) || (cap!==undefined && cost+usd>cap))) limit='estimated cost';
        return {input,output,requests:calls+peers.length,tokens:units,ms,verifyMs,cost:unknown ? null : usd,limit};
    }

    async function verify(run) {
        const start = Date.now();
        if (elapsed>=maxDurationMs) throw new RecoveryLimitError('time');
        persist(start, 'local');
        try { return await run(); }
        finally {
            const duration = Math.max(0,Date.now()-start);
            elapsed += duration;
            verificationMs = Math.max(verificationMs,duration);
            persist();
        }
    }

    function check(inputTokens, outputTokens, destination) {
        if (requests >= maxRequests) throw new RecoveryLimitError('request');
        if (elapsed >= maxDurationMs) throw new RecoveryLimitError('time');
        if (tokens + inputTokens + outputTokens > maxTokens) throw new RecoveryLimitError('token');
        const estimate = price({input_tokens: inputTokens, output_tokens: outputTokens}, destination);
        // A switch from an unpriced CLI to a metered API must still install
        // the default ceiling. A switch must never raise an existing ceiling.
        const cap = ceiling ?? (Number.isFinite(estimate) ? 5 : undefined);
        if ((requirePrice && (!Number.isFinite(estimate) || unpriced)) ||
            (cap !== undefined && (!Number.isFinite(estimate) || cost + estimate > cap))) {
            throw new RecoveryLimitError('estimated cost');
        }
        return estimate;
    }

    // Use the last admitted payload to forecast the cost of replay. Reserve
    // headroom for other pending files. Each consecutive failure doubles
    // the headroom required to justify another attempt. Dispatch still checks
    // the actual bytes and destination, even if the forecast was optimistic.
    // Restore only the forecast. Admission still checks the full new
    // payload, current route, grant and limits at the transport boundary.
    let previous = resumeDraft && !locked() && latest?.id === capturedDispatch && latest?.outcome === 'response'
        ? {input:latest.input, output:latest.output, target:initial} : undefined;
    // Leave room for the next complete repair and any mandatory review.
    // Diagnostics must not displace the last repair as the cost baseline.
    function diagnosisPlan(targets) {
        if (!previous || !retryAllowed || previous.target.handoff || !targets.length) return;
        const {target,input,output,pending=1,peers=[]}=previous;
        const required=[...Array.from({length:Math.max(1,pending)},()=>({...target,input,output})),...peers];
        const [first,...others]=targets;
        return {...forecast({target:first,input:first.input,output:first.output,peers:[...others,...required]}),required};
    }

    function retryWindow(pending = 1) {
        let failures = 0;
        return {
            canWait(delay) {
                if (locked() || !previous || !retryAllowed) return false;
                const {input, output, target} = previous;
                const share = 1 + Math.max(1, pending) * (2 ** failures - 1);
                if (adaptive) return !forecast({...previous, pending:Math.max(pending,share), delay}).limit;
                const estimate = price({input_tokens: input, output_tokens: output}, target);
                return requests + share <= maxRequests && elapsed + delay < maxDurationMs &&
                    tokens + (input + output) * share <= maxTokens &&
                    (ceiling === undefined || (Number.isFinite(estimate) && cost + estimate * share <= ceiling));
            },
            async wait(pause) {
                failures++;
                const start = Date.now();
                persist(start, 'local');
                try { await pause(); }
                finally {
                    elapsed += Math.max(0, Date.now() - start);
                    persist();
                }
                return elapsed < maxDurationMs;
            },
        };
    }

    async function run(step, outputTokens, dispatch, cancel, destination = initial) {
        if (locked()) throw uncertain();
        // Do not even probe a fallback endpoint when no retry is left.
        // Recheck and reserve the complete request at the transport boundary.
        if (destination.handoff) check(destination.minimumBytes ?? 0, outputTokens, destination);
        let timer, since, last, expired, allowance, window;
        const progress = delta => {
            if (!expired && window) {
                window.note(Date.now()-since,delta);
                allowance=window.deadline;
            }
        };
        let timeout;
        const deadlineError = () => adaptive && allowance < maxDurationMs-elapsed-1
            ? Object.assign(new Error('The provider exceeded its transport deadline. No response was accepted.'), {code:'ETIMEDOUT'})
            : new RecoveryLimitError('time');
        const deadline = new Promise((_, reject) => { timeout = reject; });
        let physical, admitted, completed = false, closed = false;
        const admit = (promptBytes, transport=false, identity) => {
            if (closed) throw new RecoveryLimitError('time');
            if (expired) throw expired;
            // An SDK retry may enter this same run before its first send
            // resolves. Never reserve or replace a live dispatch in that gap.
            if (locked()) throw uncertain();
            refreshLimits();
            if (checkpoint && authority && !identity) throw new Error('Missing provider dispatch identity.');
            if (since !== undefined && Date.now()-since >= Math.min(allowance,maxDurationMs-elapsed)) throw deadlineError();
            if (!Number.isSafeInteger(promptBytes) || promptBytes<0 || !Number.isSafeInteger(outputTokens) || outputTokens<0)
                throw new RecoveryLimitError('token');
            const proposed = {input:promptBytes, output:outputTokens, target:destination,
                pending:destination.pending, peers:destination.peers};
            // An answer accepted by the host continues the interrupted step.
            // It is consumed on admission and never authorizes a replay or handoff.
            const answered = destination.answerCount > answerCount && started.has(step) && !transport && !destination.handoff;
            let projection;
            if (adaptive) {
                if (!retryAllowed && !answered && (transport || started.has(step) || destination.handoff && !destination.collaborator))
                    throw new RecoveryLimitError('permission');
                projection = forecast(proposed);
                if (projection.limit) throw new RecoveryLimitError(projection.limit);
            }
            // A late callback can settle only its own reservation.
            const reservation = randomUUID();
            const settle = (outcome = 'rejected') => {
                if (closed || outstanding !== reservation) return;
                if (physical) {
                    physical = latest = {...physical, status: 'completed', outcome};
                    persist(since, since === undefined ? undefined : 'local');
                }
                outstanding = undefined;
            };
            // Construct a complete pending ledger without consuming the previous
            // receipt or allowance. Only a successful synchronous save admits I/O.
            const charge = adaptive || chargeInitial || started.has(step) || destination.handoff;
            const estimate = charge ? check(promptBytes, outputTokens, destination) : undefined;
            const number = requests + Number(!!charge);
            const pending = identity && {id:reservation, step, number, route:identity.route,
                ...(identity.generation && {generation:identity.generation}),
                fingerprint:identity.fingerprint, input:promptBytes, output:outputTokens,
                cost:estimate ?? null, status:'pending'};
            const next = {started:[...new Set([...started,step])], dispatch:pending, legacyUncertain:undefined};
            if (charge) {
                const priced = Number.isFinite(estimate);
                Object.assign(next, {requests:number, tokens:tokens+promptBytes+outputTokens,
                    cost:cost+(priced ? estimate : 0), unpriced:unpriced+Number(!priced),
                    ceiling:ceiling ?? (priced ? 5 : undefined),
                    transports:transports+Number(!!(transport || destination.handoff && !destination.collaborator)),
                    collaborators:collaborators+Number(!!destination.collaborator),
                    diagnostics:diagnostics+Number(!!destination.diagnostic)});
            }
            if (adaptive) {
                const kind = transport || destination.handoff && !destination.collaborator ? 'transport'
                    : destination.diagnostic ? 'diagnosis' : destination.collaborator ? 'collaborator'
                    : answered ? 'continuation' : started.has(step) ? 'correction' : 'initial';
                next.answerCount = Math.max(answerCount,destination.answerCount || 0);
                next.admissions = [...admissions,{kind,number,input:promptBytes,output:outputTokens,
                    cost:estimate ?? null,verifyMs:projection.verifyMs,ms:projection.ms,needed:projection.requests}].slice(-64);
            }
            const start = since ?? Date.now();
            persist(start, 'transport', next);
            started.add(step);
            admitted = outstanding = reservation;
            legacyUncertain = false;
            physical = latest = pending;
            if (!destination.diagnostic) previous = proposed;
            if (!charge) return settle;
            ({requests,tokens,cost,unpriced,ceiling,transports,collaborators,diagnostics} = next);
            if (adaptive) ({answerCount,admissions} = next);
            last = {inputTokens:promptBytes,outputTokens,estimate};
            if (since === undefined) {
                allowance = adaptive ? transportDeadline({
                    remainingMs:maxDurationMs-elapsed, verificationMs:projection.verifyMs,
                    pending:projection.requests, observedMs:dispatchMs, outputTokens,
                    baseMs:destination.firstResponseTimeoutMs,
                }) : maxDurationMs-elapsed;
                since = start;
                if (adaptive) window=progressWindow({initialMs:allowance,remainingMs:maxDurationMs-elapsed,
                    verificationMs:projection.verifyMs,pending:projection.requests,observedMs:dispatchMs});
                const check=()=>{
                    const remaining = allowance-(Date.now()-since);
                    if(remaining>0) {
                        timer=setTimeout(check,Math.min(remaining,2147483647));
                        return;
                    }
                    expired = deadlineError();
                    timeout(expired);
                    cancel?.();
                };
                timer=setTimeout(check,Math.min(allowance,2147483647));
            }
            return settle;
        };
        try {
            const result = await Promise.race([dispatch(admit,progress), deadline]);
            const content = typeof result === 'string' ? result : result?.content;
            completed = !result?.cancelled && result?.success !== false && typeof content === 'string' && !!content.trim();
            if (!last) return result;
            if (Date.now() - since >= allowance) throw deadlineError();
            const usage = result?.usage;
            const actual = (usage?.input_tokens ?? last.inputTokens) + (usage?.output_tokens ?? Buffer.byteLength(result?.content || ''))
                + (destination.provider === 'gemini' ? usage?.reasoning_tokens || 0 : 0);
            tokens += Math.max(0, actual - last.inputTokens - last.outputTokens);
            if (tokens > maxTokens) throw new RecoveryLimitError('token');
            if (ceiling !== undefined && usage?.input_tokens != null && usage?.output_tokens != null) {
                const reported = price(usage, destination);
                if (!Number.isFinite(reported)) throw new RecoveryLimitError('estimated cost');
                cost += Math.max(0, reported - last.estimate);
                if (cost > ceiling) throw new RecoveryLimitError('estimated cost');
            }
            return result;
        } finally {
            closed = true;
            // A thrown error (including a stale SDK status), cancellation or
            // wrapped failure cannot stand in for transport settlement.
            if (admitted && outstanding === admitted) {
                outstanding = undefined;
                needsConsent = !completed;
                if (physical) latest = completed
                    ? {...physical, status: 'completed', outcome: 'response'}
                    : {...physical, status: 'uncertain'};
                else legacyUncertain = !completed;
            }
            window=undefined;
            clearTimeout(timer);
            if (since !== undefined) {
                const duration = Math.max(0, Date.now() - since);
                elapsed += duration;
                dispatchMs = Math.max(dispatchMs,duration);
                persist();
            } else if (admitted) persist();
        }
    }
    // Check the additional instruction bytes against the same limits and
    // destination as the replay forecast. Dispatch still checks actual bytes.
    const forecastExtra=bytes=>previous ? forecast({...previous,input:previous.input+bytes}) : forecast();
    const isRetry = (step, answers = 0) => started.has(step) && answers <= answerCount;
    return {run, reconcile, isRetry, retryWindow, forecast, forecastExtra, diagnosisPlan, balance, verify, audit, usage: () => ({requests, tokens, cost})};
}
