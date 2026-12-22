/** @jest-environment node */
import { transportDeadline } from '../../src/utils/ai/gateway/transportDeadline.cjs';
import { createRecoveryBudget } from '../../src/utils/ai/gateway/recoveryBudget';
import { analyzeBindings } from '../../src/utils/ai/gateway/bindingEvidence.cjs';
import { workspaceRepairContext } from '../../src/utils/plugins/validation/workspaceRepairContext';

test('a lexical tie retains both public explanations without repeating declaration prose', () => {
    const model = 'export interface Row { /** primary channel */ a: string; /** secondary channel */ b:string }';
    const service = '/** deliver notice */ export function send(id:string){}';
    const goal = 'deliver via channel';
    const tied = analyzeBindings([model, service], goal);
    expect(tied).toEqual({ links: [], hypotheses: { field: { reason: 'tied', choices: ['a', 'b'] } } });
    expect(analyzeBindings([model, service], 'deliver via primary channel')).toEqual({ links: [] });
    expect(analyzeBindings([model, service, model], goal)).toEqual({ links: [] });
    expect(analyzeBindings([model, service], 'unknown')).toEqual({ links: [] });
    const target = {
        path: '/main.ts',
        content: "import {Row} from './row'; import {send} from './port'; export function run(r:Row){send(r.b)}",
    };
    const files = [target, { path: '/row.ts', content: model }, { path: '/port.ts', content: service }];
    expect(workspaceRepairContext(target.path, files, [], { goal })).toContain('Competing choices');
    expect(workspaceRepairContext(target.path, files, [], { goal, compact: true })).not.toContain(
        'Competing choices',
    );
});

test('transport time reflects output, previous latency, pending calls and protected verification', () => {
    const task = { remainingMs: 600000, outputTokens: 8192, pending: 2 };
    const cold = transportDeadline(task);
    expect(cold).toBeGreaterThan(90000);
    expect(transportDeadline({ ...task, pending: 1 })).toBeGreaterThan(cold);
    expect(transportDeadline({ ...task, observedMs: 130000 })).toBeGreaterThan(cold);
    expect(transportDeadline({ ...task, outputTokens: 128 })).toBeLessThan(cold);
    expect(transportDeadline({ ...task, remainingMs: 4000, observedMs: 1200, verificationMs: 1000 })).toBe(1800);
    expect(transportDeadline({ ...task, remainingMs: 1000, verificationMs: 1000 })).toBe(0);
    expect(transportDeadline({ ...task, observedMs: NaN })).toBe(0);
});

test('a slow send is charged, cancelled once and cannot accept a late answer or replenish on resume', async () => {
    jest.useFakeTimers();
    try {
        let saved, finish;
        const options = {
            provider: 'test',
            adaptive: true,
            checkpoint: (x) => {
                saved = x;
            },
        };
        const pool = createRecoveryBudget(options);
        const cancel = jest.fn();
        const sent = pool.run(
            'edit',
            8192,
            async (admit) => {
                admit(50);
                return new Promise((resolve) => {
                    finish = resolve;
                });
            },
            cancel,
        );
        const deadline = transportDeadline({ remainingMs: 600000, verificationMs: 1, outputTokens: 8192 });
        const failure = expect(sent).rejects.toMatchObject({ code: 'ETIMEDOUT' });
        jest.advanceTimersByTime(deadline - 1);
        expect(cancel).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        await failure;
        finish({ content: 'late' });
        expect(cancel).toHaveBeenCalledTimes(1);
        const next = createRecoveryBudget({ ...options, saved });
        expect(next.balance()).toMatchObject({ requests: 1, remainingMs: 600000 - deadline });
        await next.run(
            'edit',
            8192,
            async (admit) => {
                admit(50);
                return { content: 'ok' };
            },
            cancel,
        );
        jest.runAllTimers();
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(next.usage().requests).toBe(2);
    } finally {
        jest.useRealTimers();
    }
});
