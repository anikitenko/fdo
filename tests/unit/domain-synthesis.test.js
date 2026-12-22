/** @jest-environment node */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCoreTaskStore } from '../../src/utils/ai/gateway/coreTasks';
import { openRepair } from '../../src/utils/ai/gateway/repairTasks';
import { runRepairFlow } from '../../src/utils/ai/gateway/repairFlow';
import { createRecoveryBudget } from '../../src/utils/ai/gateway/recoveryBudget';
import { identifyDomain } from '../../src/utils/ai/gateway/domainRepair';
import { catalog, modules } from '../../src/utils/ai/gateway/synthesis/programs.cjs';
import { collectRepairObservations } from '../../src/utils/ai/gateway/repairObservations';
import { runPluginWorkspaceTests } from '../../src/utils/plugins/runtime/pluginTestRunner';
import { typecheckPluginWorkspace } from '../../src/utils/sdk/pluginWorkspaceTypecheck';

jest.mock('electron', () => ({ app: { getPath: () => require('node:os').tmpdir() } }));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
    ensureExecutableEsbuildBinary: () => {},
    loadHostEsbuild: () => require('esbuild'),
}));

const checks = {
    wire: `test('ordered',()=>assert.equal(encodeEntries({z:'1',a:'2'}),'[["a","2"],["z","1"]]'));
    test('unique',()=>assert.throws(()=>decodeEntries('[["k","1"],["k","2"]]')));`,
    sdk: `test('registered',async()=>{
      bindPluginHandler(' greeting ',async x=>x);
      assert.equal(await invokePluginHandler('greeting',42),42);
    });
    test('called',async()=>{
      bindPluginHandler('lookup',async x=>x);
      assert.equal(await invokePluginHandler(' lookup ',77),77);
    });`,
    history: `test('branch',()=>assert.deepEqual(undoTimeline([
        {kind:'set',value:4},{kind:'undo',value:0},{kind:'set',value:3},{kind:'redo',value:0}
    ]),[4,0,3,3]));`,
};
function fixture(id) {
    const imports = [];
    const files = Object.entries(modules(id, id === 'sdk' ? [0, 1] : [1, 0])).map(([name, source], i) => {
        imports.push('import {' + name.slice(1, -3) + "} from './piece" + i + "';");
        return { path: '/piece' + i + '.ts', content: source + '\nexport const unrelated = 42;' };
    });
    const suite = {
        path: '/contract.test.ts',
        content: `import {test} from 'node:test';
        import assert from 'node:assert/strict';
        ${imports.join('\n')}
        test('control',()=>assert.equal(2+2,4));
        ${checks[id] || ''}`,
    };
    return {
        workspace: [...files, suite],
        paths: files.map((f) => f.path),
        results: [
            { file: suite.path, passed: true, name: 'control' },
            { file: suite.path, passed: false, name: 'behavior' },
        ],
    };
}

test.each(Object.keys(catalog))('matches the complete public %s declaration in renamed files', (id) => {
    const args = fixture(id);
    expect(identifyDomain(args)?.id).toBe(id);
    expect(identifyDomain({ ...args, selection: [] })).toBeUndefined();
    expect(identifyDomain({ ...args, selection: [{ path: '/contract.test.ts', lines: [0] }] })).toBeUndefined();
    expect(identifyDomain({ ...args, results: args.results.slice(1) })).toBeUndefined();
});
test('refuses partial scope, unsupported SDK bindings, signature drift and unrelated tests', () => {
    const args = fixture('sdk');
    expect(identifyDomain({ ...args, paths: args.paths.slice(0, 1) })).toBeUndefined();
    for (const [a, b] of [
        ['@anikitenko/fdo-sdk', 'elsewhere'],
        ['name: string', 'name: any'],
        ['./piece1', './unknown'],
    ]) {
        const workspace = args.workspace.map((f) => ({ ...f, content: f.content.replace(a, b) }));
        expect(identifyDomain({ ...args, workspace })).toBeUndefined();
    }
});
const execute = (files) => runPluginWorkspaceTests(files, { restricted: true, timeoutMs: 10000 });
test.each(Object.keys(checks))(
    'real %s public failure to combined, independently gated Review in one dispatch',
    async (id) => {
        const { workspace, paths } = fixture(id);
        const dir = mkdtempSync(path.join(tmpdir(), 'fdo-domain-'));
        const before = JSON.stringify(workspace);
        try {
            const task = openRepair(
                createCoreTaskStore(dir),
                { workspace: 'domain', files: workspace, snapshot: 'snapshot', sdk: 'sdk', policy: 'policy' },
                { request: 'Repair the failing checks', paths },
            );
            const propose = jest.fn(async () =>
                workspace.slice(0, -1).map((file) => ({ ...file, content: file.content + '\n// failed draft' })),
            );
            const independent = jest.fn(async () => undefined);
            const review = jest.fn();
            const probeDomain = jest.fn(execute);
            const measure = (files) => execute(Object.fromEntries(files.map((f) => [f.path, f.content])));
            const validate = jest.fn(async (files) => {
                expect(
                    typecheckPluginWorkspace(Object.fromEntries(files.map((f) => [f.path, f.content])))
                        .diagnostics,
                ).toEqual([]);
                const tests = await measure([...files, workspace.at(-1)]);
                const checks = ['source', 'contracts', 'publishing', 'types', 'build', 'tests'].map((id) => ({
                    id,
                    status: id === 'tests' && !tests.success ? 'failed' : 'passed',
                }));
                return {
                    checks,
                    results: tests.results,
                    errors: tests.success ? [] : ['tests'],
                    observations: collectRepairObservations(
                        { workspaceFiles: workspace, files },
                        { checks, tests },
                    ),
                };
            });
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
                reproduce: measure,
                propose,
                probeDomain,
                independent,
                review,
                validate,
            });
            expect(run.report).toMatchObject({
                phase: 'ready',
                round: 1,
                search: { lastAlgorithm: id, evaluated: 1, selected: 1, algorithmSelections: 1 },
            });
            expect(run.report.search.probes).toBeGreaterThan(1);
            expect(run.report.search.counterexamples).toBe(run.report.search.probes - 1);
            expect(probeDomain).toHaveBeenCalledTimes(run.report.search.probes);
            for (const [files] of probeDomain.mock.calls)
                expect(JSON.stringify(files)).not.toMatch(/failed draft|unrelated|contract.test/);
            expect(propose).toHaveBeenCalledTimes(1);
            expect(validate).toHaveBeenCalledTimes(2);
            expect(run.files.map((f) => f.path).sort()).toEqual([...paths].sort());
            for (const file of run.files) {
                expect(file.content).toContain('export const unrelated = 42;');
                expect(file.content).not.toContain('failed draft');
            }
            expect(JSON.stringify(workspace)).toBe(before);
            expect(task.record.repair.history.attempts[0].localEdit).toBe(true);
            expect(independent).toHaveBeenCalledTimes(1);
            expect(independent.mock.calls[0][0]).toMatchObject({ proposal: run.files, suitePassed: true });
            expect(review.mock.calls[0][0]).toEqual(run.files);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    },
    30000,
);
