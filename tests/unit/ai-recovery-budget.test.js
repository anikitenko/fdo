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
        admit(20);
        admit(20);
        throw new Error('connection lost');
    })).rejects.toThrow('connection lost');
    await expect(send(budget, 'edit')).rejects.toThrow('request limit');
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
        await expect(send(budget)).rejects.toThrow('time limit');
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
    const run = () => pool.run('file', 100, async admit => {admit(50); throw failure;});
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
            admit(50);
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
