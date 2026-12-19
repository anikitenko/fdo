import ts from 'registry-typescript';
import assert from 'node:assert/strict';
import {readExamples, readTest} from '../../src/utils/persistence/readExamples';

// Compile only the authored fixtures. A provider response can select a
// matching fixture, never supply executable code to this test harness.
function compile(source, imports = {}) {
    const {outputText} = ts.transpileModule(source, {compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    }});
    const exports = {};
    new Function('exports', 'require', outputText)(exports, name => {
        assert.ok(Object.hasOwn(imports, name));
        return imports[name];
    });
    return exports;
}

export function solution(kind, repaired) {
    const example = readExamples[kind];
    return compile(repaired ? example.after : example.before)[example.name];
}

export async function acceptance(kind, repaired) {
    const example = readExamples[kind];
    const subject = solution(kind, repaired);
    let run;
    compile(readTest(example, 'operation', example.name), {
        'node:test': {test(name, callback) { assert.equal(name, example.testName); run = callback; }},
        'node:assert/strict': assert, './operation': {[example.name]: subject},
    });
    await run();
}

export const query = {tenant: 'aa', account: 'bb', region: 'us', start: '0', end: '10', filters: 'all'};
export const retryable = read => ({api: 'v1', method: 'GET', idempotent: true, retryable: true, sdkRetries: 0, read});
export const shareable = read => ({api: 'v1', method: 'GET', freshness: 'in-flight', read});
export const requests = {
    retry: 'Fix throttling retries for the billing read',
    coalescing: 'Coalesce duplicate reads for this billing report',
};

// Held-out cases use different inputs from the required source acceptance tests.
export async function heldOut(kind, repaired) {
    const fn = solution(kind, repaired);
    const signal = new AbortController().signal;
    if (kind === 'retry') {
        const waits = [];
        let calls = 0;
        const op = retryable(async () => {
            if (++calls < 3) throw {code: 'Unavailable', retryAfterMs: calls === 1 ? 750 : 0};
            return 'ready';
        });
        const value = await fn(op, async ms => waits.push(ms), signal).catch(() => 'failed');
        return value === 'ready' && calls === 3 && waits.join() === '750,200';
    }
    let calls = 0;
    const read = fn(shareable(async input => { calls++; return input.filters; }));
    const other = {...query, filters: 'group/2'};
    const results = await Promise.all([read(query, signal), read(other, signal), read({...query}, signal)]);
    return calls === 2 && results.join() === 'all,group/2,all';
}
