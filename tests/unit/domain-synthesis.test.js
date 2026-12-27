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
import { verificationRoles, verificationPaths } from '../../src/utils/ai/gateway/protectedVerification';
import { preservesVerification, testRevision } from '../../src/utils/ai/gateway/repairHistory';
import { collectRepairObservations, verificationFingerprint } from '../../src/utils/ai/gateway/repairObservations';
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
// Exercise both defects independently against the unchanged public suite.
// The one-dispatch test below still starts from the doubly broken pair.
test('SDK registration and invocation are separate measured subjects under one fixed oracle', async () => {
    const { workspace, paths } = fixture('sdk');
    const roles = verificationRoles(workspace);
    expect(verificationPaths(workspace)).toEqual(new Set(['/contract.test.ts']));
    expect(roles.get(paths[0]).evidence).toEqual(Array(2).fill(
        '/contract.test.ts → PluginRegistry.registerHandler → /piece1.ts PluginRegistry.callHandler → equal (bindPluginHandler)',
    ));
    expect(roles.get(paths[1]).evidence).toEqual(Array(2).fill(
        '/contract.test.ts → call result → equal (invokePluginHandler)',
    ));
    const revision = testRevision(workspace);
    const fingerprint = verificationFingerprint(workspace);
    expect(fingerprint).toBeTruthy();
    for (const [binding, invocation] of [[0, 1], [1, 1], [0, 0], [1, 0]]) {
        const parts = Object.values(modules('sdk', [binding, invocation]));
        const files = workspace.map((file, i) => i === 2 ? file :
            { ...file, content: parts[i] + '\nexport const unrelated = 42;' });
        expect(testRevision(files)).toBe(revision);
        expect(verificationFingerprint(files)).toBe(fingerprint);
        const result = await execute(Object.fromEntries(files.map(({ path, content }) => [path, content])));
        expect(Object.fromEntries(result.results.map(row => [row.name, row.passed]))).toEqual({
            control: true, registered: Boolean(binding), called: !invocation,
        });
    }
}, 30000);

test.each([
    ['unobserved setup', 2, "assert.equal(await invokePluginHandler('greeting',42),42)", 'assert.equal(42,42)'],
    ['different channels', 2, "' greeting '", "' other '"],
    ['replacement handler', 2, 'async x=>x', 'async x=>42'],
    ['different expectation', 2, ',42),42', ',42),43'],
    ['intervening effect', 2, "assert.equal(await invokePluginHandler", "reset(); assert.equal(await invokePluginHandler"],
    ['untrusted assertion', 2, 'node:assert/strict', 'another-assert'],
    ['mixed registration role', 2, '2+2,4', 'bindPluginHandler,4'],
    ['mixed invocation role', 2, '2+2,4', 'invokePluginHandler,4'],
    ['foreign registry', 0, '@anikitenko/fdo-sdk', 'other-sdk'],
    ['unrelated setup', 0, 'PluginRegistry.registerHandler', 'saveExpectedResult'],
    ['fake invocation', 1, "PluginRegistry.callHandler('plugin.' + name,payload)", 'payload'],
    ['changed signature', 0, 'name: string', 'name: any'],
    ['executable sibling', 0, 'unrelated = 42', 'unrelated = loadFixture()'],
])('SDK setup remains protected without a complete effect proof · %s', (_, index, before, after) => {
    const { workspace, paths } = fixture('sdk');
    const changed = workspace.map((file, i) => i === index ?
        { ...file, content: file.content.replace(before, after) } : file);
    expect(changed[index]).not.toEqual(workspace[index]);
    expect(verificationPaths(changed)).toContain(paths[0]);
    expect(preservesVerification(workspace, changed, testRevision(workspace))).toBe(false);
    const store = { inspect: jest.fn(), save: jest.fn() };
    expect(() => openRepair(store, { workspace: 'domain', files: changed, guarded: true },
        { request: 'Repair both', paths })).toThrow(/Protected verification inputs.*piece0/);
    expect(store.save).not.toHaveBeenCalled();
});

test('registry evidence pins sibling data and a later oracle use revokes the paired subject', () => {
    const { workspace, paths } = fixture('sdk');
    for (const file of workspace.slice(0, 2)) {
        const edit = { ...file, content: file.content.replace('unrelated = 42', 'unrelated = 77') };
        expect(preservesVerification(workspace, [edit], testRevision(workspace))).toBe(false);
    }
    const extra = { path: '/other.test.ts', content:
        "import {unrelated} from './piece1'; import assert from 'node:assert'; assert.equal(unrelated,42);" };
    for (const order of [[extra, ...workspace], [...workspace, extra]]) {
        expect(verificationPaths(order)).toEqual(new Set(['/contract.test.ts', extra.path, ...paths]));
    }
});

test.each(Object.keys(checks))(
    'real %s public failure to combined, independently gated Review in one dispatch',
    async (id) => {
        const { workspace, paths } = fixture(id);
        const dir = mkdtempSync(path.join(tmpdir(), 'fdo-domain-'));
        const before = JSON.stringify(workspace);
        try {
            const task = openRepair(
                createCoreTaskStore(dir),
                { workspace: 'domain', files: workspace, snapshot: 'snapshot', sdk: 'sdk', policy: 'policy',
                    guarded: id === 'sdk' },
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
            expect(review).toHaveBeenCalledTimes(1);
            expect(review.mock.calls[0][0]).toEqual(run.files);
            if (id === 'sdk') {
                const { verification, history, flow } = task.record.repair;
                expect(verification).toBe(testRevision(workspace));
                expect(history.tests).toBe(verification);
                expect(flow.presented.tests).toBe(verification);
                expect(preservesVerification(workspace, run.files, verification)).toBe(true);
                expect(run.files.map(file => file.content)).toEqual(
                    Object.values(modules('sdk', [1, 0])).map(source => source + '\nexport const unrelated = 42;'),
                );
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    },
    30000,
);
