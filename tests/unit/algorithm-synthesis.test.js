/** @jest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCoreTaskStore } from '../../src/utils/ai/gateway/coreTasks';
import { openRepair } from '../../src/utils/ai/gateway/repairTasks';
import { runRepairFlow } from '../../src/utils/ai/gateway/repairFlow';
import { createRecoveryBudget } from '../../src/utils/ai/gateway/recoveryBudget';
import { synthesizeAlgorithms } from '../../src/utils/ai/gateway/algorithmSynthesis';
import { exploreRepair } from '../../src/utils/ai/gateway/repairCandidates';
import { focusedFailure } from '../../src/utils/ai/gateway/repairExamples';
import { measuredTests } from '../../src/utils/ai/gateway/repairHistory';
import { collectRepairObservations } from '../../src/utils/ai/gateway/repairObservations';
import { runPluginWorkspaceTests } from '../../src/utils/plugins/runtime/pluginTestRunner';
import { typecheckPluginWorkspace } from '../../src/utils/sdk/pluginWorkspaceTypecheck';

jest.mock('electron', () => ({ app: { getPath: () => require('node:os').tmpdir() } }));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
    ensureExecutableEsbuildBinary: () => {},
    loadHostEsbuild: () => require('esbuild'),
}));

const make = (expr, params = 'left:number,right:number') => ({
    path: '/rates.ts',
    content:
        'export function settle(' + params + '): number { return ' + expr + '; }\nexport const unrelated = 42;',
});
const testSource = (checks) => ({
    path: '/rates.test.ts',
    content:
        "import {test} from 'node:test'; import assert from 'node:assert/strict'; import {settle} from './rates';\n" +
        checks
            .map(
                ([args, expected], i) =>
                    "test('case " + i + "',()=>assert.equal(settle(" + args + '),' + expected + '));',
            )
            .join('\n'),
});
const focus = {
    symbol: 'settle',
    path: '/rates.ts',
    verified: true,
    examples: [{ verified: true, input: '[0.3,0.1]', expected: '0.2', actual: '0.19999999999999998' }],
};
const file = make('left-right');
const rejected = make('Math.floor(left-right)');
const alternatives = (before = file, after = rejected, evidence = focus) => [
    ...synthesizeAlgorithms(before, after, evidence),
];
const execute = async (source, suite) => {
    const files = { [source.path]: source.content, [suite.path]: suite.content };
    expect(typecheckPluginWorkspace(files).diagnostics).toEqual([]);
    return runPluginWorkspaceTests(files);
};

test.each([false, true])(
    'a public replay can replace an entire lossy implementation without copying operands · timeout %s',
    async (timeout) => {
        const suite = testSource([
            ['0.3,0.1', '0.2'],
            ['4,1', '3'],
            ['10,0', '10'],
            ['-0,0', '-0'],
            ['Infinity,Infinity', 'NaN'],
            ['3e-8,1e-8', '2e-8'],
        ]);
        const workspace = [file, suite];
        const baseline = await execute(file, suite);
        const measured = focusedFailure({ workspace, files: [file], results: baseline.results });
        expect(measured.verified).toBe(true);
        const validate = jest.fn(async (files) => {
            const tests = await execute(files[0], suite);
            const checks = ['source', 'contracts', 'publishing', 'types', 'build', 'tests'].map((id) => ({
                id,
                status: id === 'tests' && !tests.success ? 'failed' : 'passed',
            }));
            return {
                checks,
                results: tests.results,
                errors: tests.success ? [] : ['tests'],
                observations: collectRepairObservations({ workspaceFiles: workspace, files }, { checks, tests }),
            };
        });
        const result = await validate([rejected]);
        const args = {
            workspace,
            files: [rejected],
            state: { baselineChecks: measuredTests(workspace, baseline.results) },
            focus: measured,
            result,
            budget: { balance: () => ({ remainingMs: 500, verificationMs: 50 }), forecast: () => ({ ms: 100 }) },
            validate,
            seen: new Set(),
        };
        const report = await exploreRepair(args);
        expect(report).toMatchObject({
            evaluated: 1,
            synthesized: 1,
            best: { algorithm: 'decimal coefficients' },
        });
        const content = report.best.files[0].content;
        expect(content).toContain('export const unrelated = 42;');
        expect(content).not.toMatch(/0\.3|0\.1|0\.2|floor|case |assert/);
        expect(validate).toHaveBeenCalledTimes(2);
        expect(
            (
                await exploreRepair({
                    ...args,
                    budget: { ...args.budget, balance: () => ({ remainingMs: 200, verificationMs: 50 }) },
                })
            ).evaluated,
        ).toBe(0);
        const dir = mkdtempSync(path.join(tmpdir(), 'fdo-synthesis-'));
        try {
            const task = openRepair(
                createCoreTaskStore(dir),
                { workspace: 'rates', files: workspace, snapshot: 'snapshot', sdk: 'sdk', policy: 'policy' },
                { request: 'Repair settlement precision', paths: [file.path] },
            );
            const stalled = { ...rejected, content: rejected.content + '\nexport const fromStalledDraft = true;' };
            const propose = jest.fn(async () => [timeout ? stalled : rejected]);
            if (timeout)
                validate.mockResolvedValueOnce({
                    checks: [{ id: 'tests', status: 'failed' }],
                    testTimedOut: true,
                    observations: [],
                    results: [],
                    errors: ['Execution limit'],
                });
            const independent = jest.fn(async () => undefined);
            const review = jest.fn();
            const run = await runRepairFlow({
                task,
                workspace,
                destination: 'test',
                authorize: async () => true,
                assertActive: () => {},
                focusBaseline: true,
                canRecover: () => null,
                budget: createRecoveryBudget({ provider: 'ollama', model: 'test' }),
                receipt: () => ({ requests: 1, cost: null, elapsed: 1, route: null }),
                reproduce: async () => baseline,
                propose,
                independent,
                review,
                validate,
            });
            expect(run.report).toMatchObject({
                phase: 'ready',
                round: 1,
                search: {
                    synthesized: 1,
                    algorithmSelections: 1,
                    timedOutDrafts: Number(timeout),
                    evaluated: 1,
                    selected: 1,
                    lastAlgorithm: 'decimal coefficients',
                },
            });
            expect(propose).toHaveBeenCalledTimes(1);
            expect(independent).toHaveBeenCalledTimes(1);
            expect(independent.mock.calls[0][0]).toMatchObject({ proposal: run.files, suitePassed: true });
            expect(review.mock.calls[0][0]).toEqual(run.files);
            expect(run.files[0].content).toBe(content);
            expect(task.record.repair.history.attempts[0].localEdit).toBe(true);
            expect(workspace[0]).toEqual(file);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    },
    30000,
);

test('compile composed arithmetic with signed coefficients and a single conversion', async () => {
    const source = make('(left-right)*rate', 'left:number,right:number,rate:number');
    const witness = {
        ...focus,
        examples: [{ verified: true, input: '[0.3,0.1,3]', actual: '0.5999999999999999', expected: '0.6' }],
    };
    const [candidate] = alternatives(source, source, witness);
    const result = await execute(
        { ...source, content: candidate.content },
        testSource([
            ['0.3,0.1,3', '0.6'],
            ['1,3,-0.25', '0.5'],
            ['-0,0,4', '-0'],
        ]),
    );
    expect(result.success).toBe(true);
}, 15000);

test('recover a lost low-order term using compensation with subtraction and cancellation', async () => {
    const source = make('left+small-right', 'left:number,small:number,right:number');
    const witness = {
        ...focus,
        examples: [{ verified: true, input: '[1e16,1,1e16]', expected: '1', actual: '0' }],
    };
    const [candidate] = alternatives(source, source, witness);
    expect(candidate.kind).toBe('compensated summation');
    const result = await execute(
        { ...source, content: candidate.content },
        testSource([
            ['1e16,1,1e16', '1'],
            ['8,2,3', '7'],
            ['Infinity,1,Infinity', 'NaN'],
        ]),
    );
    expect(result.success).toBe(true);
}, 15000);

test('abstain for unsupported syntax, collisions, ambiguous signatures and unverified or private evidence', () => {
    for (const source of [
        make('left/right'),
        make('left++ + right'),
        make('left + Math.round(right)'),
        make('result-right', 'result:number,right:number'),
        { ...file, content: 'const BigInt=()=>1n;\n' + file.content },
        make('left-right', 'left:any,right:number'),
    ])
        expect(alternatives(source, source)).toEqual([]);
    expect(alternatives(file, make('x-y', 'x:number,y:number'))).toEqual([]);
    for (const evidence of [
        { verified: false },
        { controlsOnly: true },
        { examples: [] },
        { examples: [{ ...focus.examples[0], verified: false }] },
    ])
        expect(alternatives(file, rejected, { ...focus, ...evidence })).toEqual([]);
});

test('the host interrupts a synchronous test and discards all partial results', async () => {
    const files = {
        '/timeout.test.ts':
            "import {test} from 'node:test'; test('fast',()=>{}); test('stall',()=>{ const end=Date.now()+4000; while(Date.now()<end){} });",
    };
    const actual = await runPluginWorkspaceTests(files, { restricted: true, timeoutMs: 600 });
    expect(actual).toMatchObject({ success: false, timedOut: true, results: [], output: '' });
    expect(actual.error).toContain('600 ms');
    const next = await runPluginWorkspaceTests(
        { '/fresh.test.ts': "import {test} from 'node:test'; test('fresh',()=>{});" },
        { restricted: true, timeoutMs: 10000 },
    );
    expect(next.success).toBe(true);
    expect(next.results.map((r) => r.name)).toEqual(['fresh']);
}, 20000);
