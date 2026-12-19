// Closed TypeScript examples for structural comparison. The desktop host
// parses these and the candidate as data. Only the offline tests run examples.
const retry = `export async function retryRead<T>(
    operation: {api: 'v1', method: 'GET', idempotent: true, retryable: true, sdkRetries: 0,
        read: (signal: AbortSignal) => Promise<T>},
    sleep: (ms: number, signal: AbortSignal) => Promise<void>, signal: AbortSignal
): Promise<T> {`;

const coalescing = `type Query = Readonly<{
    tenant: string, account: string, region: string, start: string, end: string, filters: string
}>;
export function shareReads<T extends string | number | boolean | null>(
    operation: {api: 'v1', method: 'GET', freshness: 'in-flight', read: (query: Query) => Promise<T>}
) {
    const pending = new Map<string, Promise<T>>();
    return async (query: Query, signal: AbortSignal): Promise<T> => {`;

export const readExamples = {
    retry: {
        name: 'retryRead',
        testName: 'bounded read retries v1',
        before: retry + `
    return operation.read(signal);
}`,
        after: retry + `
    if (operation.api !== 'v1' || operation.method !== 'GET' || operation.idempotent !== true ||
        operation.retryable !== true || operation.sdkRetries !== 0) throw new Error('Unsupported read');
    for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted();
        try {
            const value = await operation.read(signal);
            signal.throwIfAborted();
            return value;
        } catch (error) {
            signal.throwIfAborted();
            if (attempt >= 2 || !error || typeof error !== 'object' || !('code' in error) ||
                (error.code !== 'Throttled' && error.code !== 'Unavailable')) throw error;
            const delay = 'retryAfterMs' in error ? error.retryAfterMs : 0;
            if (typeof delay !== 'number' || !Number.isSafeInteger(delay) || delay < 0 || delay > 10000) throw error;
            await sleep(Math.max(100 * 2 ** attempt, delay), signal);
        }
    }
}`,
        test: `test('bounded read retries v1', async () => {
    const waits: number[] = [];
    const signal = new AbortController().signal;
    const failure = {code: 'Throttled', retryAfterMs: 150};
    let calls = 0;
    const operation = {api: 'v1', method: 'GET', idempotent: true, retryable: true, sdkRetries: 0,
        read: async () => { calls++; throw failure; }} as const;
    await assert.rejects(subject(operation, async ms => { waits.push(ms); }, signal),
        (error: unknown) => error === failure);
    assert.equal(calls, 3);
    assert.deepEqual(waits, [150, 200]);
    const controller = new AbortController();
    await assert.rejects(subject(operation, async () => controller.abort(), controller.signal),
        {name: 'AbortError'});
    assert.equal(calls, 4);
});`,
    },
    coalescing: {
        name: 'shareReads',
        testName: 'independent in-flight reads v1',
        before: coalescing + `
        const key = query.account;
        if (!pending.has(key)) pending.set(key, operation.read(query));
        return pending.get(key)!;
    };
}`,
        after: coalescing + `
        signal.throwIfAborted();
        if (operation.api !== 'v1' || operation.method !== 'GET' || operation.freshness !== 'in-flight')
            throw new Error('Unsupported read');
        const {tenant, account, region, start, end, filters} = query;
        const fields = [tenant, account, region, start, end, filters];
        if (Object.keys(query).length !== fields.length || fields.some(value => typeof value !== 'string' || !value))
            throw new Error('Ambiguous identity');
        const key = JSON.stringify(fields);
        let work = pending.get(key);
        if (!work) {
            const snapshot = Object.freeze({tenant, account, region, start, end, filters});
            work = Promise.resolve().then(() => operation.read(snapshot));
            pending.set(key, work);
            const release = () => { pending.delete(key); };
            work.then(release, release);
        }
        const shared = work;
        return new Promise<T>((resolve, reject) => {
            const cancel = () => reject(signal.reason);
            signal.addEventListener('abort', cancel, {once: true});
            if (signal.aborted) cancel();
            shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
        });
    };
}`,
        test: `test('independent in-flight reads v1', async () => {
    let calls = 0;
    const read = subject({api: 'v1', method: 'GET', freshness: 'in-flight', read: async query => {
        calls++;
        if (calls === 1) throw new Error('Transient');
        return query.end;
    }});
    const query = {tenant: 't', account: 'a', region: 'r', start: '1', end: '2', filters: 'all'};
    const signal = new AbortController().signal;
    await assert.rejects(read(query, signal), /Transient/);
    const controller = new AbortController();
    const first = read(query, controller.signal);
    const second = read({...query}, signal);
    const other = read({...query, end: '3'}, signal);
    controller.abort();
    const [, a, b] = await Promise.all([assert.rejects(first, {name: 'AbortError'}), second, other]);
    assert.deepEqual([a, b], ['2', '3']);
    assert.equal(calls, 3);
    await read(query, signal);
    assert.equal(calls, 4);
});`,
    },
};

export function readTest(example, moduleName, exportName) {
    return `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {${exportName} as subject} from './${moduleName}';
${example.test}`;
}
