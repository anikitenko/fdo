/** @jest-environment node */
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';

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
