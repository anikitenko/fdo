/** @jest-environment node */
import {acceptance, heldOut, query, retryable, shareable, solution} from './readFixtures';
import {lessonText, stripLessons} from '../../src/utils/persistence/lessonText';

test.each(['retry', 'coalescing'])('%s behavior tests distinguish the broken and repaired implementations', async kind => {
    await expect(acceptance(kind, false)).rejects.toThrow();
    await acceptance(kind, true);
    expect(await heldOut(kind, false)).toBe(false);
    expect(await heldOut(kind, true)).toBe(true);
    for (const detailed of [false, true]) {
        const text = lessonText(kind, detailed);
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(640);
        expect(stripLessons(text)).toBe('[library reference withheld]');
    }
});

test('no repeat writes, SDK stacking, non-transient errors, unsafe delay or extra attempts', async () => {
    const retry = solution('retry', true);
    const read = jest.fn(), sleep = jest.fn();
    const signal = new AbortController().signal;
    for (const fields of [{method: 'POST'}, {sdkRetries: 1}, {retryable: false}, {idempotent: undefined}, {api: 'v2'}])
        await expect(retry({...retryable(read), ...fields}, sleep, signal)).rejects.toThrow(/Unsupported/);
    expect(read).not.toHaveBeenCalled();
    for (const failure of [{code: 'AccessDenied'}, {code: 'InvalidInput'}, {code: 'Timeout'},
        {code: 'Throttled', retryAfterMs: -1}, {code: 'Throttled', retryAfterMs: 10001}]) {
        read.mockReset().mockRejectedValue(failure);
        await expect(retry(retryable(read), sleep, signal)).rejects.toBe(failure);
        expect(read).toHaveBeenCalledTimes(1);
    }
    expect(sleep).not.toHaveBeenCalled();
    const last = {code: 'Unavailable'};
    read.mockReset().mockRejectedValueOnce({code: 'Throttled'}).mockRejectedValueOnce({code: 'Unavailable'}).mockRejectedValue(last);
    await expect(retry(retryable(read), sleep, signal)).rejects.toBe(last);
    expect(sleep.mock.calls).toEqual([[100, signal], [200, signal]]);
    expect(read).toHaveBeenCalledTimes(3);
});

test('cancellation interrupts a pending delay and prevents a subsequent attempt', async () => {
    const controller = new AbortController();
    let started;
    const pending = new Promise(resolve => { started = resolve; });
    const read = jest.fn().mockRejectedValue({code: 'Unavailable'});
    const wait = (ms, signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
        started();
    });
    const response = solution('retry', true)(retryable(read), wait, controller.signal);
    await pending;
    controller.abort();
    await expect(response).rejects.toBe(controller.signal.reason);
    expect(read).toHaveBeenCalledTimes(1);
});

test('coalescing separates each identity field, client, window and ambiguous concatenations', async () => {
    const op = shareable(jest.fn(async request => JSON.stringify(request)));
    const create = solution('coalescing', true);
    const read = create(op), signal = new AbortController().signal;
    const distinct = [query, ...Object.keys(query).map(k => ({...query, [k]: 'changed'})),
        {...query, account: 'b|c', tenant: 'a'}, {...query, account: 'c', tenant: 'a|b'}];
    const values = await Promise.all([...distinct.map(q => read(q, signal)), read({...query}, signal), create(op)(query, signal)]);
    expect(values.map(value => JSON.parse(value))).toEqual([...distinct, query, query]);
    expect(op.read).toHaveBeenCalledTimes(distinct.length + 1);
    await expect(read({...query, account: ''}, signal)).rejects.toThrow(/identity/);
    await expect(read({...query, currency: 'USD'}, signal)).rejects.toThrow(/identity/);
    await expect(create({...op, freshness: 'cache'})(query, signal)).rejects.toThrow(/Unsupported/);
    await expect(create({...op, method: 'POST'})(query, signal)).rejects.toThrow(/Unsupported/);
    expect(op.read).toHaveBeenCalledTimes(distinct.length + 1);
});

test('coalescing evicts a shared rejection and preserves remaining callers when another aborts', async () => {
    const failure = new Error('offline');
    const op = shareable(jest.fn().mockRejectedValueOnce(failure).mockResolvedValue('fresh'));
    const read = solution('coalescing', true)(op);
    const signal = new AbortController().signal;
    const failed = await Promise.allSettled([read(query, signal), read({...query}, signal)]);
    expect(failed.map(r => r.reason)).toEqual([failure, failure]);
    const controller = new AbortController();
    const cancelled = read(query, controller.signal), other = read(query, signal);
    controller.abort();
    await expect(cancelled).rejects.toBe(controller.signal.reason);
    await expect(other).resolves.toBe('fresh');
    expect(op.read).toHaveBeenCalledTimes(2);
    await read(query, signal);
    expect(op.read).toHaveBeenCalledTimes(3);
});
