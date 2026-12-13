import {workspaceTestContracts, formatWorkspaceTestContracts} from '../../src/utils/plugins/validation/workspaceTestContracts';
import {normalizeSerializedActionMethods} from '../../src/utils/plugins/validation/serializedActionMethods';
import {generateStagedWorkspace} from '../../src/utils/ai/generation/codingWorkspaceGeneration';
import {runInNewContext} from 'node:vm';

test('the first production request sees the assertions of existing consumers, including dynamically imported modules', async () => {
    const consumer = {path: '/vpn/process.test.ts', content: 'test("status", async () => { const {run} = await import("./process"); assert.equal(run(), "waiting"); });'};
    const unrelated = {path: '/other.test.ts', content: 'test("unrelated", () => {});'};
    const paths = ['/vpn/process.ts'];
    const contract = formatWorkspaceTestContracts(workspaceTestContracts([consumer, unrelated], paths).get(paths[0]));
    expect(contract).toContain(consumer.content);
    expect(contract).not.toContain(unrelated.content);
    const request = jest.fn().mockResolvedValueOnce(JSON.stringify({files:[{path:paths[0],contract:'Export run() to report status.'}]}))
        .mockResolvedValueOnce(JSON.stringify({path:paths[0],content:'export function run() { return "waiting"; }'}));
    await generateStagedWorkspace({prompt:'Implement the missing status module.', request, workspaceFiles:[consumer]});
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].prompt).toContain('Existing acceptance tests for this module');
    expect(request.mock.calls[1][0].prompt).toContain(consumer.content);
});

test('generated SDK method shorthands serialize as runnable standalone expressions without another model call', () => {
    const source = `import {defineRenderOnLoadActions as define} from "@anikitenko/fdo-sdk";
export const action = define({setup() { return 1; }, handlers: {async command() { return 2; }}});`;
    const result = normalizeSerializedActionMethods('/view.tsx', source);
    const options = runInNewContext(result.slice(result.indexOf('define({')), {define: opts => opts});
    expect(runInNewContext('(' + options.setup.toString() + ')()')).toBe(1);
    return expect(runInNewContext('(' + options.handlers.command.toString() + ')()')).resolves.toBe(2);
});

test('other factories, shadowed imports and methods with home-object semantics stay intact', () => {
    const source = `import {defineRenderOnLoadActions as define} from "@anikitenko/fdo-sdk";
function local(define) { return define({setup() { return 1; }}); }
define({handlers: {command() { return super.toString(); }, __proto__() { return 1; }}});`;
    expect(normalizeSerializedActionMethods('/view.ts', source)).toBe(source);
});
