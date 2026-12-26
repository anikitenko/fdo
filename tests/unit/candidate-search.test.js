/** @jest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { searchCandidates } from '../../src/utils/ai/gateway/candidateSearch.cjs';
import { exploreRepair, numericAlternatives } from '../../src/utils/ai/gateway/repairCandidates';
import { createCoreTaskStore } from '../../src/utils/ai/gateway/coreTasks';
import { measuredTests, comparablePublicChecks } from '../../src/utils/ai/gateway/repairHistory';
import { openRepair } from '../../src/utils/ai/gateway/repairTasks';
import { runRepairFlow } from '../../src/utils/ai/gateway/repairFlow';
import { createRecoveryBudget } from '../../src/utils/ai/gateway/recoveryBudget';
import { validateAiWorkspaceCandidate } from '../../src/components/editor/utils/validateAiWorkspaceCandidate';
import { runPluginWorkspaceTests } from '../../src/utils/plugins/runtime/pluginTestRunner';

jest.mock('electron', () => ({ app: { getPath: () => require('node:os').tmpdir() } }));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
    ensureExecutableEsbuildBinary: () => {},
    loadHostEsbuild: () => require('esbuild'),
}));

const vector = (bits) => [...bits].map((v, i) => [String(i), v === '1']);
const alternatives = ['0110', '1100', '1100', '1110', '1101', '1111'].map((id) => ({ id }));
const search = {
    alternatives,
    draft: vector('1000'),
    retained: vector('0100'),
    limit: 4,
    evaluate: ({ id }) => ({ checks: vector(id), id }),
};

test('keep both pass sets, deduplicate, retain the first tie and stop at the limit', async () => {
    expect(await searchCandidates(search)).toMatchObject({ best: { id: '1110' }, evaluated: 4, gained: 2 });
    expect(await searchCandidates({ ...search, limit: 6 })).toMatchObject({ best: { id: '1111' }, evaluated: 5 });
    expect((await searchCandidates({ ...search, retained: vector('1111') })).best).toBeUndefined();
});
test('mismatched identities, stale permission, and exhausted time cannot produce a winner', async () => {
    const evaluate = jest.fn(() => ({ checks: vector('1111').reverse() }));
    expect((await searchCandidates({ ...search, evaluate })).best).toBeUndefined();
    expect(await searchCandidates({ ...search, admit: () => false })).toMatchObject({ evaluated: 0 });
    expect(await searchCandidates({ ...search, retained: vector('111') })).toMatchObject({ evaluated: 0 });
    await expect(
        searchCandidates({
            ...search,
            admit: () => {
                throw Error('stale');
            },
        }),
    ).rejects.toThrow('stale');
});
const source = (expr) => ({
    path: '/logic.ts',
    content: 'export function combine(x:number,y:number){return ' + expr + ';}\nexport const other=8+9;',
});
test('edit only the focused declaration and leave loops and nested functions alone', () => {
    const file = source('Math.floor(x)+Number(y.toFixed(2))');
    const focus = { path: file.path, symbol: 'combine' };
    const edits = [...numericAlternatives(file, focus, 10)].map((x) => x.content);
    expect(edits).toContain(source('Math.round(x)+Number(y.toFixed(2))').content);
    expect(edits).toContain(source('Math.floor(x)+Number(y.toFixed(3))').content);
    expect(edits.every((x) => x.endsWith('export const other=8+9;'))).toBe(true);
    expect([...numericAlternatives(source('(()=>x+y)()'), focus, 4)]).toHaveLength(0);
    expect([
        ...numericAlternatives(
            { ...file, content: file.content.replace(/return .*?;/, 'while(x<y) x++; return y;') },
            focus,
            4,
        ),
    ]).toHaveLength(0);
    expect([...numericAlternatives(file, { ...focus, symbol: 'missing' }, 4)]).toHaveLength(0);
});

test.each(['normal', 'revoked', 'resume'])(
    'real tests and guarded selection before independent review · %s',
    async (mode) => {
        const dir = mkdtempSync(path.join(tmpdir(), 'fdo-search-'));
        const suite = {
            path: '/logic.test.ts',
            content:
                "import {test} from 'node:test'; import assert from 'node:assert/strict'; import {combine} from './logic';\n" +
                "test('one',()=>assert.equal(combine(2,0),2));\ntest('two',()=>assert.equal(combine(3,0),3));\ntest('three',()=>assert.equal(combine(3,2),5));",
        };
        const workspace = [source('x-y'), suite];
        const execute = ([file]) =>
            runPluginWorkspaceTests({ [file.path]: file.content, [suite.path]: suite.content });
        try {
            const task = openRepair(
                createCoreTaskStore(dir),
                { workspace: 'rates', files: workspace, snapshot: 'snap', sdk: 'sdk', policy: 'grant' },
                { request: 'Combine the signed changes', paths: ['/logic.ts'] },
            );
            const propose = jest.fn(async () => [source('x*y')]);
            const independent = jest.fn(async () => undefined);
            const review = jest.fn();
            const validate = jest.fn(async (files, guard, attemptId) => {
                await guard('checks');
                let tests, report;
                const sourceCheck = { id: 'source', status: 'passed' };
                const errors = await validateAiWorkspaceCandidate({
                    files,
                    workspaceFiles: workspace,
                    readWorkspace: () => workspace,
                    assertActive: () => {},
                    observation: {
                        scope: ['/logic.ts'],
                        taskId: task.record.id,
                        attemptId,
                        sourceChecks: [sourceCheck],
                    },
                    publishingReport: { valid: true },
                    typecheck: async () => ({ success: true }),
                    build: async () => ({ success: true }),
                    requireTestEvidence: true,
                    runTests: ({ latestContent }) => runPluginWorkspaceTests(latestContent),
                    onTestResults: (row) => {
                        tests = row;
                    },
                    onVerification: (row) => {
                        report = row;
                    },
                });
                expect(report.checks).toContainEqual(
                    expect.objectContaining({ id: 'security', status: 'not-run' }),
                );
                return {
                    results: tests?.results,
                    checks: [sourceCheck, ...report.checks],
                    errors,
                    observations: report.observations,
                };
            });
            const options = {
                receipt: () => ({ requests: 1, cost: null, elapsed: 1, route: null, unstable: false }),
                workspace,
                task,
                destination: 'test',
                assertActive: () => {},
                authorize: async (action) => mode !== 'revoked' || action !== 'retry',
                budget: createRecoveryBudget({ provider: 'ollama', model: 'test' }),
                focusBaseline: true,
                canRecover: () => null,
                reproduce: execute,
                propose,
                validate,
                independent,
                review,
            };
            if (mode === 'normal') {
                const draft = [source('x*y')];
                const result = await validate(draft, async () => {}, 'probe');
                const local = jest.fn();
                const args = {
                    workspace,
                    files: draft,
                    state: {},
                    result,
                    seen: new Set(),
                    validate: local,
                    focus: {
                        path: '/logic.ts',
                        symbol: 'combine',
                        invariants: [
                            ['[2,0]', '2'],
                            ['[3,0]', '3'],
                        ],
                    },
                    budget: {
                        balance: () => ({ remainingMs: 100, verificationMs: 20 }),
                        forecast: () => ({ ms: 61 }),
                    },
                };
                args.state.baselineChecks = measuredTests(workspace, result.results);
                expect(await exploreRepair(args)).toMatchObject({ evaluated: 0 });
                expect(local).not.toHaveBeenCalled();
                expect(comparablePublicChecks(workspace, draft, result)).toEqual(args.state.baselineChecks);
                expect(comparablePublicChecks(workspace, [source('x+y')], result)).toBeUndefined();
                expect(
                    comparablePublicChecks(workspace, draft, {
                        ...result,
                        observations: result.observations.filter((row) => row.stage !== 'types'),
                    }),
                ).toBeUndefined();
                validate.mockClear();
            }
            if (mode === 'revoked') {
                await expect(runRepairFlow(options)).rejects.toMatchObject({ pause: true });
                expect(validate).toHaveBeenCalledTimes(1);
                expect(task.record.repair.flow.staged).toEqual([source('x*y')]);
                expect(independent).not.toHaveBeenCalled();
                expect(review).not.toHaveBeenCalled();
                return;
            }
            if (mode === 'resume') {
                independent.mockRejectedValueOnce(Object.assign(Error('pause'), { pause: true }));
                await expect(runRepairFlow(options)).rejects.toMatchObject({ pause: true });
                expect(task.record.repair.flow.staged).toEqual([source('(x + y)')]);
                independent.mockClear();
                validate.mockClear();
            }
            const result = await runRepairFlow(options);
            expect(result.report).toMatchObject({
                phase: 'ready',
                round: 1,
                search: { evaluated: 2, selected: 1, gained: 3 },
            });
            expect(result.files).toEqual([source('(x + y)')]);
            expect(propose).toHaveBeenCalledTimes(1);
            expect(validate).toHaveBeenCalledTimes(mode === 'resume' ? 1 : 3);
            expect(task.record.repair.history.attempts[0]).toMatchObject({ localEdit: true, unstable: false });
            expect(independent).toHaveBeenCalledTimes(1);
            expect(independent.mock.calls[0][0]).toMatchObject({ proposal: result.files, suitePassed: true });
            expect(review.mock.calls[0][0]).toEqual(result.files);
            expect(task.record.repair.history.total).toBe(1);
            expect(workspace[0]).toEqual(source('x-y'));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    },
    30000,
);
