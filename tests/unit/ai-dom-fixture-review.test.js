import {runInNewContext} from 'node:vm';
import {retainValidationRecovery} from '../../src/components/editor/utils/aiValidationRecovery';
import {diagnoseValidationRepair} from '../../src/components/editor/utils/aiValidationDiagnosis';
import {parseAiWorkspacePlanResponse} from '../../src/components/editor/utils/aiCodingAgentPlanResponse';

const plugin = {path: '/index.ts', content: `export const plugin = {renderOnLoad() {
    return ({element}) => { if (element.hasAttribute("disabled")) return; window.save(); };
}};`};
const control = `class Control extends EventTarget {
    attrs = new Map();
    getAttribute(name) { return this.attrs.get(name) ?? null; }
}`;
const body = `const {plugin} = require('./index');
const {runInNewContext} = require('node:vm');
${control}
const win = Object.assign(new EventTarget(), {Element: Control});
const button = new Control();
const saves = [];
const handler = runInNewContext('(' + plugin.renderOnLoad().toString() + ')', {window: {save: () => saves.push(1)}, ...win});
handler({element: button});
button.attrs.set('disabled', '');
handler({element: button});
button.attrs.delete('disabled');
handler({element: button});
saves.length;`;
const file = {path: '/render.test.js', content: body};
const diagnostics = [file.path + ': Generated tests failed (7).\n at save (' + file.path + ':15:8)'];
const save = (test = file, implementation = plugin, opts = {}) => retainValidationRecovery({
    files: [implementation], workspaceFiles: [test], diagnostics, originalPrompt: 'Save on click',
    protectTests: true, workspace: 'example', revision: 1, ...opts,
});
const execute = content => {
    const impl = runInNewContext(plugin.content.replace('export const plugin = ', '(').replace(/;$/, ')'));
    return runInNewContext(content, {EventTarget, require: name => name === './index' ? {plugin: impl} : {runInNewContext}});
};

test('the local diff fixes attribute presence, preserves assertions and the real handler, and needs no provider', async () => {
    const recovery = save();
    expect(recovery.needsDiagnosis).toBe(false);
    expect(recovery.fileOrigins[file.path]).toBe('Existing workspace file');
    const {before, after, merged} = recovery.testPreview;
    expect(before).toBe(body);
    expect(after.replace('hasAttribute(name) { return this.getAttribute(name) !== null; }\n    ', '')).toBe(before);
    expect(() => execute(before)).toThrow(/hasAttribute/);
    expect(execute(after)).toBe(2);
    expect(parseAiWorkspacePlanResponse(merged).files.map(({path, content}) => ({path, content}))).toEqual([plugin, {...file, content: after}]);
    const ask = jest.fn();
    const continued = await diagnoseValidationRepair({...recovery, diagnosisCheckpoint: {summary: 'No implementation fix'}}, {ask});
    expect(continued.testPreview).toEqual(recovery.testPreview);
    expect(ask).not.toHaveBeenCalled();
});

test('a proposed TypeScript fixture receives a typed method and keeps CRLF', () => {
    const test = {path: '/render.test.ts', content: body.replace('getAttribute(name)', 'getAttribute(name: string): string | null').replaceAll('\n', '\r\n')};
    const recovery = save(test, plugin, {files: [plugin, test], workspaceFiles: [], diagnostics: [test.path + ': Generated tests failed (7).']});
    expect(recovery.testPreview.after).toContain('hasAttribute(name: string): boolean { return this.getAttribute(name) !== null; }\r\n');
    expect(recovery.fileOrigins[test.path]).toBe('New in proposal');
});

test.each([
    ['method exists', body.replace('attrs =', 'hasAttribute(name) { return true; } attrs ='), plugin, {}],
    ['different superclass', body.replace('extends EventTarget', 'extends DomBase'), plugin, {}],
    ['shadowed superclass', 'class EventTarget {}\n' + body, plugin, {}],
    ['different Element', body.replace('Element: Control', 'Element: Other'), plugin, {}],
    ['no direct dependency', body.replace("require('./index')", "require('./unrelated')"), plugin, {}],
    ['incompatible getter', body.replace('?? null', '|| null'), plugin, {}],
    ['ordinary unrelated call', body, {...plugin, content: 'const ok = another.hasAttribute("disabled")'}, {}],
    ['different test failed', body, plugin, {diagnostics: ['/other.test.ts: Generated tests failed (1).']}],
    ['runner unavailable', body, plugin, {runnerUnavailable: true}],
])('keeps normal recovery for %s', (_, content, impl, opts) => {
    expect(save({...file, content}, impl, opts)?.testPreview).toBeUndefined();
});
