import {diagnoseValidationRepair} from '../../src/components/editor/utils/aiValidationDiagnosis';
import {retainValidationRecovery} from '../../src/components/editor/utils/aiValidationRecovery';
import {generatedWorkspaceTestDiagnostics} from '../../src/utils/plugins/validation/generatedWorkspaceTestDiagnostics';

const recovery = retainValidationRecovery({
    files: [{path: '/view.ts', content: 'export {title} from "./model";'},
        {path: '/entry.ts', content: 'export {title} from "./view";'}],
    workspaceFiles: [{path: '/model.ts', content: 'export const title = "old";'},
        {path: '/view.ts', content: 'export const oldView = true;'},
        {path: '/jest.config.cjs', content: 'module.exports = {};'},
        {path: '/view.test.ts', content: 'import {title} from "./view";'}],
    diagnostics: ['/view.test.ts: Generated tests failed (1). Expected title "new".'],
    originalPrompt: 'Use the new title.', workspace: 'plugin', revision: 1, protectTests: true,
});

const finding = {file: '/model.ts', severity: 'error', issue: 'Wrong title', evidence: 'The title is old.', repair: 'Use new.'};
const turn = (status, findings = [], actions = []) => ({success: true, content: JSON.stringify({
    status, summary: 'Checked the title against the saved test.', limitations: [], findings, actions,
})});

test('diagnosis follows imports into an existing file and exposes candidate provenance', async () => {
    expect(recovery.fileOrigins).toMatchObject({'/model.ts': 'Existing workspace file', '/view.ts': 'Modified in proposal', '/entry.ts': 'New in proposal'});
    const ask = jest.fn()
        .mockResolvedValueOnce(turn('completed', [finding]))
        .mockResolvedValueOnce(turn('continue', [], [{tool: 'readFiles', paths: ['/model.ts']}]))
        .mockResolvedValueOnce(turn('completed', [finding]));
    const result = await diagnoseValidationRepair(recovery, {ask});
    expect(ask.mock.calls[0][0].prompt).toContain('Expected title');
    expect(ask.mock.calls[0][0].prompt).toContain('Modified in proposal');
    expect(ask.mock.calls[0][0].prompt).not.toContain('oldView');
    expect(ask.mock.calls[1][0].prompt).toContain('Read /model.ts before attributing');
    expect(ask.mock.calls[2][0].prompt).toContain('title =');
    expect(result).toEqual({paths: ['/model.ts'], findings: [finding]});
});

test.each(['/view.test.ts', '/jest.config.cjs', '/not-in-workspace.ts'])('rejects an ineligible repair target %s', async file => {
    const ask = jest.fn().mockResolvedValueOnce(turn('completed', [{...finding, file}]))
        .mockResolvedValueOnce(turn('blocked'));
    await expect(diagnoseValidationRepair(recovery, {ask})).rejects.toThrow('could not identify an implementation fix');
    expect(ask).toHaveBeenCalledTimes(2);
});

test('cancellation stops diagnosis before generation', async () => {
    const controller = new AbortController();
    controller.abort();
    const ask = jest.fn();
    await expect(diagnoseValidationRepair(recovery, {ask, signal: controller.signal})).rejects.toMatchObject({name: 'AbortError'});
    expect(ask).not.toHaveBeenCalled();
});

test('nine mount failures expose the shared predicate at line 318, SDK reference and actual markup behind a repeated search', async () => {
    const fixture = {path: '/fixtures/mount.ts', content: Array(317).fill('// fixture setup').concat('assert.ok(view.querySelector("button[aria-label=Status]"));').join('\n')};
    const ui = {path: '/render.ts', content: Array(210).fill('// component setup').concat(
        'export function statusControl() {', '  return "<span>Status</span>";', '}').join('\n')};
    const test = {path: '/render.test.ts', content: 'import {mount} from "./fixtures/mount";\nmount();'};
    const candidate = [fixture, ui, test];
    const output = Array.from({length: 9}, (_, index) => '\ntest at ../workspace/render.test.ts:2:1\n✖ control ' + index
        + '\nAssertionError: ' + 'Missing status control. '.repeat(50) + '\n    at mount (/tmp/runner/workspace/fixtures/mount.ts:318:5)').join('\n');
    const diagnostics = generatedWorkspaceTestDiagnostics({output}, candidate);
    const saved = retainValidationRecovery({files: [ui], workspaceFiles: [fixture, test], diagnostics, originalPrompt: 'Show connection status.', protectTests: true});
    expect(saved.needsDiagnosis).toBe(true);
    const lookupSdk = jest.fn(async () => 'Installed SDK reference for UI actions');
    const search = {tool: 'search', query: 'function statusControl'};
    const ask = jest.fn().mockImplementationOnce(async ({prompt}) => {
        expect(prompt).toContain('318: assert.ok(view.querySelector');
        return turn('continue', [], [{tool: 'sdk', query: 'UI action bindings'}, search]);
    }).mockImplementationOnce(async ({prompt}) => {
        expect(prompt).toContain('Installed SDK reference for UI actions');
        return turn('continue', [], [search]);
    }).mockImplementationOnce(async ({prompt}) => {
        expect(prompt).toContain('212:   return');
        return turn('completed', [{...finding, file: ui.path, issue: 'Missing status button', evidence: 'The view emits a span.'}]);
    });
    const diagnosis = await diagnoseValidationRepair(saved, {ask, lookupSdk});
    expect(diagnosis.paths).toEqual(['/render.ts']);
    expect(lookupSdk).toHaveBeenCalledWith('UI action bindings');
});

test('continuation that adds no new observations requests new evidence; the new observation reaches the next analysis', async () => {
    const ask = jest.fn().mockResolvedValue(turn('partial'));
    const initial = await diagnoseValidationRepair(recovery, {ask}).catch(error => error.diagnosisCheckpoint);
    expect(initial.observations.length).toBeGreaterThan(0);
    const stalled = await diagnoseValidationRepair({...recovery, diagnosisCheckpoint: initial}, {ask}).catch(error => error.diagnosisCheckpoint);
    expect(stalled.needsEvidence).toBe(true);
    await diagnoseValidationRepair({...recovery, diagnosisCheckpoint: stalled}, {ask, newEvidence: 'The click fired after mounting.'}).catch(() => {});
    expect(ask.mock.lastCall[0].prompt).toContain('The click fired after mounting.');
});
