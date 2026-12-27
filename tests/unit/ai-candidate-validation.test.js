/** @jest-environment node */
import {candidateValidator} from '../../src/utils/ai/gateway/candidateValidation';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('../../src/utils/sdk/pluginWorkspaceTypecheck', () => ({
    typecheckPluginWorkspace: () => ({success: true}),
}));
jest.mock('../../src/utils/plugins/runtime/pluginTestRunner', () => ({runPluginWorkspaceTests: jest.fn()}));

const files = publishingFixture({fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: ['inventedFlag']}}});
const workspace = Object.entries(files).map(([name, content]) => ({path: '/' + name, content}));
const edit = {path: '/view.ts', content: 'export const title = "Updated";'};
const validate = options => candidateValidator({
    workspace: [...workspace, {...edit, content: 'export const title = "Before";'}],
    task: 'Change the view title', assertActive: jest.fn(), build: jest.fn(), ...options,
});

test('an unrelated scoped edit retains the existing manifest diagnostic without blocking application', async () => {
    const build = jest.fn();
    const result = await validate({newPlugin: false, build})([edit]);
    expect(result.errors).toEqual([]);
    expect(result.baselinePublishingFailure).toBe(true);
    expect(result.checks).toContainEqual({id: 'publishing', label: 'Registry source check', status: 'failed'});
    expect(build).toHaveBeenCalledTimes(1);
});

test('a creation request remains strict even when its current repair step looks like an edit', async () => {
    const result = await validate({newPlugin: true})([edit]);
    expect(result.errors).toEqual([expect.stringContaining('UNKNOWN_FEATURE')]);
});

test('existing plugin edits still block newly introduced publishing violations', async () => {
    const result = await validate({newPlugin: false})([{...edit, content: 'navigator.platform;'}]);
    // Once the edit introduces a violation, the editor reports the full set.
    expect(result.errors).toEqual(expect.arrayContaining([
        expect.stringContaining('UNKNOWN_FEATURE'),
        expect.stringContaining('DANGEROUS_RUNTIME_API'),
    ]));
});

test('callers without editor intent use the original task to recognize a new scaffold', async () => {
    const result = await validate({task: 'Create a new plugin for reports'})([edit]);
    expect(result.errors).toEqual([expect.stringContaining('UNKNOWN_FEATURE')]);
});

test('shared host validation captures unsupported SDK usage before a build without logging source', async () => {
    const build = jest.fn(), record = jest.fn();
    const observation = {taskId:'t', attemptId:'attempt', scope:[edit.path], record};
    const result = await validate({observation, build})([{...edit, content:'export const el = DOM.createElement("p");'}]);
    expect(result.errors.join(' ')).toContain('not an SDK static method');
    expect(result.observations).toContainEqual(expect.objectContaining({category:'sdk-contract', stage:'sdk', outcome:'failed'}));
    expect(JSON.stringify(result.observations)).not.toMatch(/DOM\.createElement|view\.ts/);
    expect(build).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(1);
});

test('a host build failure is separate from compiler, provider and runner failures', async () => {
    const result = await validate({observation:{taskId:'t', attemptId:'a'}, build:async()=>{throw Error('build failed');}})([edit]);
    expect(result.observations).toContainEqual(expect.objectContaining({stage:'build',category:'build',outcome:'failed'}));
    expect(result.observations).toContainEqual(expect.objectContaining({stage:'tests',outcome:'never-run'}));
});

test('different SDK contracts in the same file have distinct check identities', async () => {
    const validateBoth = validate({observation:{taskId:'t',attemptId:'a',scope:[edit.path]}});
    const {observations} = await validateBoth([{...edit,content:'DOM.createElement("p"); new DOMText("hello");'}]);
    const sdk = observations.filter(item=>item.category==='sdk-contract');
    expect(new Set(sdk.map(item=>item.check)).size).toBe(2);
    expect(new Set(sdk.map(item=>item.signature)).size).toBe(2);
});
