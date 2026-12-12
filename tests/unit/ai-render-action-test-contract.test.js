import fs from 'node:fs';
import path from 'node:path';
import {renderActionTestReads, lookupRenderActionContract} from '../../src/components/editor/utils/aiRenderActionTestContract';
import {buildFdoSdkKnowledgeIndex, formatSdkKnowledgeContext, searchFdoSdkKnowledge} from '../../src/utils/sdk/fdoSdkKnowledge';
import {diagnoseValidationRepair} from '../../src/components/editor/utils/aiValidationDiagnosis';
import {retainValidationRecovery} from '../../src/components/editor/utils/aiValidationRecovery';

const root = path.resolve('node_modules/@anikitenko/fdo-sdk/dist');
const index = buildFdoSdkKnowledgeIndex(['@types/types.d.ts', '@types/utils/renderOnLoad.d.ts'].map(file => ({
    path: file, content: fs.readFileSync(path.join(root, file), 'utf8'),
})));
const lookupSdk = async name => formatSdkKnowledgeContext(searchFdoSdkKnowledge(index, name));
const file = {path: '/render.test.ts', content: 'const actual = plugin.renderOnLoad() as unknown as TestOptions;\nconst actions = actual;\nassert.ok(actions.handlers);'};
const source = {path: '/ui.ts', content: 'export const view = () => defineRenderOnLoadActions(options);'};
const diagnostics = ['/render.test.ts: Generated tests failed (10).\n at mount (/render.test.ts:3:8)'];
const retained = (workspaceFiles = []) => retainValidationRecovery({files: [source, file], workspaceFiles,
    diagnostics, originalPrompt: 'Status button', protectTests: true});

test('returns the full installed return declaration and routes a failing property read to review without model retries', async () => {
    const contract = await lookupRenderActionContract(lookupSdk);
    expect(contract).toContain('source: RenderOnLoadSource;');
    expect(contract).toContain('description?: string;');
    expect(renderActionTestReads(file)).toEqual([{line: 3, field: 'handlers'}]);
    const ask = jest.fn();
    await expect(diagnoseValidationRepair(retained(), {ask, lookupSdk})).resolves.toMatchObject({paths: [file.path], reviewTestSetup: true});
    expect(ask).not.toHaveBeenCalled();
});
test('unchanged tests, unrelated option objects and unsupported SDK declarations do not unlock fixture editing', async () => {
    expect(renderActionTestReads({...file, content: 'plugin.renderOnLoad(); assert.ok(options.handlers);'})).toEqual([]);
    const ask = async () => ({success: true, content: JSON.stringify({status: 'blocked', summary: 'Insufficient evidence', findings: [], actions: [], limitations: []})});
    await expect(diagnoseValidationRepair(retained([file]), {ask, lookupSdk})).rejects.toThrow('could not identify');
    await expect(diagnoseValidationRepair(retained(), {ask, lookupSdk: async () => ''})).rejects.toThrow('could not identify');
});

test('a budget-limited diagnosis identifying the SDK discrepancy can offer review even through an opaque fixture guard', async () => {
    const checked = {...file, content: 'const actions = plugin.renderOnLoad();\nassert.ok(isActionMap(actions)); // guard checks handlers and bindings'};
    const pending = retainValidationRecovery({files: [source, checked], workspaceFiles: [], diagnostics, originalPrompt: 'Status button', protectTests: true});
    const ask = jest.fn(async ({prompt}) => {
        expect(prompt).toContain('source: RenderOnLoadSource;');
        return {success: true, content: JSON.stringify({status: 'partial',
            summary: 'At /render.test.ts the fixture assumes the renderOnLoad() result exposes handlers and bindings.',
            actions: [], findings: [], limitations: ['The status click was never reached.']})};
    });
    const result = await diagnoseValidationRepair(pending, {ask, lookupSdk});
    expect(result).toMatchObject({paths: ['/render.test.ts'], reviewTestSetup: true});
    expect(ask).toHaveBeenCalledTimes(1);
});

test('example text or a future SDK exposing the fields does not establish this mismatch', async () => {
    const lookupExample = async term => (await lookupSdk(term)).replaceAll('.d.ts\n', '.md\n');
    const lookupChanged = async term => (await lookupSdk(term)).replace('source: RenderOnLoadSource;', 'handlers: Record<string, string>; source: RenderOnLoadSource;');
    await expect(lookupRenderActionContract(lookupExample)).resolves.toBe('');
    await expect(lookupRenderActionContract(lookupChanged)).resolves.toBe('');
});

test.each([false, true])('serialized transport is diagnosed at the failing fixture, including existing workspace tests (%s)', existing => {
    const mount = {path: '/render.test.ts', content: `import {runInNewContext as evaluate} from 'node:vm';
      const source = plugin.serializeRenderOnLoad().trim(); const script = source;
      evaluate(script, context);`};
    const recovery = retainValidationRecovery({files: existing ? [source] : [source, mount], workspaceFiles: existing ? [mount] : [],
        diagnostics: ['/render.test.ts: Generated tests failed (10).\n at save (/render.test.ts:336:8)',
            '/ui.ts: Implementation referenced by a failing test.'], protectTests: true});
    expect(recovery.paths).toEqual(['/render.test.ts']);
    expect(recovery.needsDiagnosis).toBe(false);
    expect(recovery.reviewTestSetup).toBe(true);
    expect(recovery.fixtureExplanation).toMatch(/render.test.ts:3.*attaches no listeners/);
});

test.each([
    "import {runInNewContext} from 'node:vm'; const text = plugin.serializeRenderOnLoad(); runInNewContext(JSON.parse(text), ctx);",
    "import {runInNewContext} from './helper'; runInNewContext(plugin.serializeRenderOnLoad(), ctx);",
    "import {runInNewContext} from 'node:vm'; let text = plugin.serializeRenderOnLoad(); text = 'other'; runInNewContext(text, ctx);",
])('does not misidentify decoded transport, unrelated imports or reassigned aliases', content => {
    const saved = retainValidationRecovery({files: [source, {path: file.path, content}], workspaceFiles: [], diagnostics, protectTests: true});
    expect(saved.reviewTestSetup).toBeUndefined();
});
