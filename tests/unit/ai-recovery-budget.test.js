/** @jest-environment node */
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';

import {withCodingTransientRecovery} from '../../src/utils/ai/assistant/aiCodingTransientRecovery';

const make = limits => createRecoveryBudget({provider: 'openai', model: 'test', rate: {input: 1, output: 2}, limits});
const send = (budget, step = 'fix', usage) => budget.run(step, 100, async admit => {
    admit(50);
    return {content: 'ok', usage};
}, jest.fn());

test.each([
    [{maxRequests: 1}, 'request'], [{maxTokens: 299}, 'token'], [{maxCostUsd: 0.00049}, 'estimated cost'],
])('all steps share a finite retry pool for %s', async (limits, reason) => {
    const budget = make(limits);
    await send(budget);
    await send(budget, 'plan');
    await send(budget);
    await expect(send(budget, 'plan')).rejects.toMatchObject({code: 'AI_RECOVERY_LIMIT', limit: reason});
});

test('routing retries and failed dispatches cannot renew the request allowance', async () => {
    const budget = make({maxRequests: 1});
    await expect(budget.run('edit', 10, async admit => {
        const rejectFirst = admit(20);
        rejectFirst();
        admit(20);
        throw new Error('connection lost');
    })).rejects.toThrow('connection lost');
    expect(budget.balance()).toMatchObject({requests: 1, remainingRequests: 0});
    await expect(send(budget, 'edit')).rejects.toThrow(/may have been charged/);
});

test('explicit USD cap blocks unpriced retries, and actual overages cannot deliver changes', async () => {
    const budget = createRecoveryBudget({provider: 'codex-cli', model: 'fixture', limits: {maxCostUsd: 1}});
    await send(budget);
    await expect(send(budget)).rejects.toThrow('estimated cost');
    const metered = make({maxTokens: 200});
    await send(metered);
    await expect(send(metered, 'fix', {input_tokens: 180, output_tokens: 80})).rejects.toThrow('token limit');
});

test('the deadline aborts a stalled retry and excludes waiting for developer input', async () => {
    jest.useFakeTimers();
    try {
        const budget = make({maxDurationMs: 100});
        await send(budget);
        jest.advanceTimersByTime(50000);
        const cancel = jest.fn();
        const stalled = budget.run('fix', 100, admit => {admit(50); return new Promise(() => {});}, cancel);
        jest.advanceTimersByTime(100);
        await expect(stalled).rejects.toThrow('time limit');
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(budget.balance().remainingMs).toBe(0);
        await expect(send(budget)).rejects.toThrow(/may have been charged/);
    } finally { jest.useRealTimers(); }
});

test('priced APIs have a finite default USD ceiling even when no override is set', async () => {
    const budget = createRecoveryBudget({provider: 'openai', model: 'test', rate: {input: 100000, output: 200000}});
    await send(budget);
    await expect(send(budget)).rejects.toThrow('estimated cost');
});

test.each([
    [{maxRequests: 0}, 1, []],
    [{maxRequests: 12}, 1, [2000, 4000, 8000, 16000]],
    [{maxRequests: 12}, 11, [2000]],
    [{maxDurationMs: 1900}, 1, []],
    [{maxTokens: 149}, 1, []],
    [{maxCostUsd: 0.0001}, 1, []],
])('adaptive retries honor %o and %i pending steps', async (limits, pending, expected) => {
    const pool = make(limits);
    const failure = Object.assign(new Error('Provider returned error'), {status: 503});
    const waits = [];
    const run = () => pool.run('file', 100, async admit => {const reject = admit(50); reject(); throw failure;});
    await expect(withCodingTransientRecovery({run, budget: pool.retryWindow(pending), random: () => 0,
        onRetry: jest.fn(), wait: async ms => waits.push(ms)})).rejects.toBe(failure);
    expect(waits).toEqual(expected);
    expect(pool.usage().requests).toBe(expected.length);
});

test('provider waits survive checkpoint restore and a long Retry-After never gets shortened', async () => {
    jest.useFakeTimers();
    try {
        let saved;
        const pool = createRecoveryBudget({provider: 'test', limits: {maxDurationMs: 60000}, checkpoint: usage => {saved = usage;}});
        const run = () => pool.run('file', 100, async admit => {
            const reject = admit(50);
            reject();
            throw Object.assign(new Error('slow down'), {status: 429, retryAfterMs: 45000});
        });
        const wait = jest.fn(async delay => {jest.advanceTimersByTime(delay);});
        await expect(withCodingTransientRecovery({run, budget: pool.retryWindow(), wait, onRetry: jest.fn()})).rejects.toThrow('slow down');
        expect(wait).toHaveBeenCalledTimes(1);
        expect(saved.elapsed).toBe(45000);
        expect(saved.inFlight).toBeUndefined();
        const restored = createRecoveryBudget({provider: 'test', limits: {maxDurationMs: 60000}, saved});
        await send(restored);
        expect(restored.retryWindow().canWait(15000)).toBe(false);
    } finally {jest.useRealTimers();}
});

test('legacy in-flight accounting stays blocked across restarts unless a staged candidate resolves it', async () => {
    const original = {requests: 1, cost: 0.001, tokens: 120, elapsed: 2, started: ['fix'], inFlight: Date.now()};
    const confirm = jest.fn(async () => false);
    let saved = original;
    const restore = () => createRecoveryBudget({provider: 'ollama', saved, checkpoint: usage => {saved = usage;}});
    await expect(restore().reconcile({confirm})).rejects.toThrow(/may have been charged/);
    expect(saved).toMatchObject({requests: 1, tokens: 120, cost: 0.001, legacyUncertain: true});
    const dispatch = jest.fn();
    await expect(restore().run('fix', 100, dispatch)).rejects.toThrow(/may have been charged/);
    expect(dispatch).not.toHaveBeenCalled();
    saved = original;
    await restore().reconcile({staged: true, confirm});
    expect(saved.legacyUncertain).toBeUndefined();
    expect(confirm).toHaveBeenCalledTimes(1);
});

test('a crash with the last reservation retained cannot be retried even with confirmation', async () => {
    let saved;
    const pool = createRecoveryBudget({provider: 'ollama', adaptive: true, limits: {maxRequests: 1},
        checkpoint: usage => { if (usage.activity === 'transport') saved = structuredClone(usage); }});
    await pool.run('fix', 100, async admit => {
        admit(20, false, {route: 'a'.repeat(64), fingerprint: 'b'.repeat(64)});
        return {content: 'answer'};
    });
    const confirm = jest.fn(async () => true);
    const restored = createRecoveryBudget({provider: 'ollama', adaptive: true, saved, limits: {maxRequests: 12}});
    await expect(restored.reconcile({confirm})).rejects.toThrow(/No authorized retry budget/);
    expect(restored.balance()).toMatchObject({requests: 1, tokens: 120, remainingRequests: 0});
    expect(confirm).not.toHaveBeenCalled();
});

const identity = {route: 'a'.repeat(64), fingerprint: 'b'.repeat(64)};
function ledger() {
    let saved;
    const restore = capturedDispatch => createRecoveryBudget({provider: 'openai', model: 'fixture', adaptive: true, capturedDispatch,
        rate: {input: 1, output: 2}, saved, checkpoint: usage => { saved = structuredClone(usage); }});
    return {pool: restore(), restore, state: () => saved};
}

test('unsettled native retry cannot replace an outstanding physical reservation', async () => {
    const {pool, state} = ledger();
    let original;
    const sends = [];
    const attempt = pool.run('file', 100, async admit => {
        admit(20, false, identity);
        original = state();
        sends.push(original.dispatch.id);
        admit(30, true, identity);
        sends.push(state().dispatch.id);
    });
    await expect(attempt).rejects.toMatchObject({pause: true, retryable: false});
    expect(sends).toEqual([original.dispatch.id]);
    expect(state()).toMatchObject({requests: 1, tokens: 120, cost: original.cost,
        dispatch: {...original.dispatch, status: 'uncertain'}});
});

test.each(['disconnect', 'wrapped failure'])('unsettled %s locks the same pool and a restored pool', async mode => {
    const {pool, restore, state} = ledger();
    const send = jest.fn(admit => {
        admit(20, false, identity);
        if (mode === 'disconnect') throw Object.assign(new Error('disconnected'), {code: 'ECONNRESET'});
        return {success: false, error: 'provider disconnected'};
    });
    const fail = async () => {
        const attempt = pool.run('file', 100, send);
        if (mode === 'disconnect') await expect(attempt).rejects.toThrow('disconnected');
        else await expect(attempt).resolves.toMatchObject({success: false});
    };
    await fail();
    const original = state();
    expect(original.dispatch.status).toBe('uncertain');
    for (const budget of [pool, restore()]) {
        await expect(budget.run('handoff', 100, send)).rejects.toMatchObject({pause: true, retryable: false});
        expect(send).toHaveBeenCalledTimes(1);
        expect(budget.retryWindow().canWait(0)).toBe(false);
        expect(state()).toEqual(original);
    }
    await pool.reconcile({confirm: async () => true});
    await fail();
    expect(send).toHaveBeenCalledTimes(2);
    expect(state()).toMatchObject({requests: 2, tokens: 240, dispatch: {status: 'uncertain'}});
    expect(state().dispatch.id).not.toBe(original.dispatch.id);
});

test('a confirmed rejection unlocks only its own reservation without confirmation', async () => {
    const {pool, restore, state} = ledger();
    await pool.run('file', 100, async admit => {
        const rejected = admit(20, false, identity);
        rejected();
        const second = admit(30, true, identity);
        rejected();
        expect(state().dispatch.status).toBe('pending');
        second();
        return {success: false};
    });
    const confirm = jest.fn();
    await restore().reconcile({confirm});
    expect(confirm).not.toHaveBeenCalled();
    expect(state()).toMatchObject({requests: 2, tokens: 250, dispatch: {status: 'completed', outcome: 'rejected'}});
});

test('in-process reconciliation cannot authorize a second send while the first is live', async () => {
    const pool = createRecoveryBudget({provider: 'ollama', adaptive: true});
    const confirm = jest.fn(async () => true);
    const send = jest.fn();
    await pool.run('file', 100, async admit => {
        admit(20);
        await expect(pool.reconcile({confirm})).rejects.toThrow(/in progress/);
        await expect(pool.run('other', 100, send)).rejects.toMatchObject({pause: true});
        return {success: true, content: 'answer'};
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(pool.balance()).toMatchObject({requests: 1, tokens: 120});
});

test('a staged checkpoint acknowledges only the response it actually captured', async () => {
    const {pool, restore, state} = ledger();
    await pool.run('file', 100, async admit => {
        admit(20, false, identity);
        return {success: true, content: 'answer'};
    });
    const {dispatch} = state();
    expect(dispatch).toMatchObject({status: 'completed', outcome: 'response'});
    const confirm = jest.fn(async () => false);
    await restore(dispatch.id).reconcile({staged: true, confirm});
    expect(confirm).not.toHaveBeenCalled();
    await expect(restore('stale').reconcile({staged: true, confirm})).rejects.toThrow(/not saved/);
    expect(confirm).toHaveBeenCalledWith({missingResult: true});
    expect(state()).toMatchObject({requests: 1, tokens: 120, dispatch});
});

test('an intentional resume restores a forecast only for the captured dispatch and still admits actual bytes',async()=>{
    const {pool,state}=ledger();
    const generation={skills:'a'.repeat(64),owner:'b'.repeat(64)};
    await pool.run('file',100,async admit=>{
        admit(20,false,{...identity,generation});
        expect(state().dispatch).toMatchObject({generation,status:'pending'});
        return {success:true,content:'saved'};
    });
    const saved=state();
    const resume=(capturedDispatch,resumeDraft=true)=>createRecoveryBudget({provider:'openai',model:'fixture',
        rate:{input:1,output:2},adaptive:true,limits:{maxTokens:240},saved,capturedDispatch,resumeDraft});
    expect(resume('other').forecast().limit).toBe('request');
    expect(resume(saved.dispatch.id,false).forecast().limit).toBe('request');
    const next=resume(saved.dispatch.id);
    expect(next.forecast().limit).toBeUndefined();
    await expect(next.run('file',100,async admit=>admit(21,false,identity))).rejects.toMatchObject({limit:'token'});
    expect(next.usage()).toMatchObject({requests:1,tokens:120});
    expect(state().dispatch).toMatchObject({generation,status:'completed',outcome:'response'});
});
