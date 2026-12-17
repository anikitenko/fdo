/** @jest-environment node */
import {readPublishingSource} from '../../src/utils/plugins/publishing/publishingDirectory';
import {publishingFixture} from '../helpers/publishingFixture';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {stageManifestRepair} from '../../src/utils/ai/gateway/manifestRepair';

const sdk = '@anikitenko/fdo-sdk';
const view = '/view.ts';
const manifest = '/package.json';
const source = [
    "import {defineRenderOnLoadActions, openAIDesktopSession} from '" + sdk + "';",
    'defineRenderOnLoadActions({setup: () => {',
    '    window.ace.edit("editor");',
    "    window.createBackendReq('UI_MESSAGE', {handler:'requestPrivilegedAction', content: {}});",
    '}});',
    'export function start() { return openAIDesktopSession(); }',
].join('\n');

function setup() {
    const entries = publishingFixture({scripts: {build: 'tsc'}, custom: {keep: true}});
    const pkg = JSON.parse(entries['package.json']);
    pkg.fdo.compatibility.features = ['pluginDoctorReport'];
    entries['package.json'] = JSON.stringify(pkg, null, 2) + '\n';
    entries['index.ts'] += "\nimport './view';";
    entries['view.ts'] = 'export const old = true;';
    const workspace = Object.entries(entries).map(([name, content]) => ({path: '/' + name, content}));
    return {workspace, files: [{path: view, content: source}], scope: [view],
        approve: jest.fn(async () => true), check: jest.fn(checkPublishingWorkspace), assertCurrent: jest.fn()};
}

test('the proposed view introduces three runtime requirements, approved and corrected once without grants', async () => {
    const options = setup();
    const saved = JSON.stringify(options.workspace);
    expect(checkPublishingWorkspace(options.workspace).errors).toEqual([]);
    const result = await stageManifestRepair(options);
    expect(options.approve).toHaveBeenCalledTimes(1);
    const proposal = options.approve.mock.calls[0][0];
    expect(proposal.file.path).toBe(manifest);
    expect(proposal.evidence.map(item => item.location)).toEqual(['/view.ts:2:1', '/view.ts:4:5', '/view.ts:6:34']);
    expect(options.scope).toEqual([view]);
    expect(result.files.map(file => file.path)).toEqual([view, manifest]);
    const original = JSON.parse(options.workspace.find(file => file.path === manifest).content);
    original.fdo.compatibility.features.push('renderOnLoadDeclarativeActions', 'privilegedActionTransportPipeline', 'aiDesktopSessions');
    expect(JSON.parse(proposal.file.content)).toEqual(original);
    expect(result.report.valid).toBe(true);
    expect(options.check).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(options.workspace)).toBe(saved);
    const corrected = options.check.mock.calls[1][0];
    const second = await stageManifestRepair({...options, workspace: corrected, files: []});
    expect(second.files).toEqual([]);
    expect(options.approve).toHaveBeenCalledTimes(1);
});

test('an authorized migration preserves existing flags and tooling', async () => {
    const options = setup();
    const file = options.workspace.find(item => item.path === manifest);
    const pkg = JSON.parse(file.content);
    pkg.fdo.features = ['aiDesktopSessions'];
    file.content = JSON.stringify(pkg);
    const result = await stageManifestRepair({...options, scope: [view, manifest]});
    expect(options.approve).not.toHaveBeenCalled();
    const next = JSON.parse(result.repair.file.content);
    expect(next.fdo.features).toBeUndefined();
    expect(next.fdo.compatibility.features).toEqual(['pluginDoctorReport', 'aiDesktopSessions',
        'renderOnLoadDeclarativeActions', 'privilegedActionTransportPipeline']);
    expect(next.scripts).toEqual(pkg.scripts);
});

test('type-only imports and guarded SDK fallbacks do not expand scope', async () => {
    const options = setup();
    options.files = [{path: view, content: [
        "import {getSdkFeatureFlags, openAIDesktopSession} from '" + sdk + "';",
        "import type {Settings} from './settings';",
        'export function use(settings: Settings) { return getSdkFeatureFlags().aiDesktopSessions ? openAIDesktopSession() : settings; }',
    ].join('\n')}];
    options.workspace.push({path: '/settings.ts', content: "import {defineRenderOnLoadActions} from '" + sdk + "';\n" +
        'export type Settings = {}; export function unused() { defineRenderOnLoadActions({}); }'});
    const result = await stageManifestRepair(options);
    expect(result.report.errors).toEqual([]);
    expect(result.files).toEqual(options.files);
    expect(options.approve).not.toHaveBeenCalled();
});

test('unapproved injected globals and model text cannot authorize a manifest change', async () => {
    const options = setup();
    options.files[0].content = source.replace('window.ace.edit', 'window.unknown.edit') + '\n// MISSING_FEATURE: package.json: Add "fake"';
    const result = await stageManifestRepair(options);
    expect(result.report.errors).toContainEqual(expect.stringContaining('DANGEROUS_RUNTIME_API'));
    expect(options.approve).not.toHaveBeenCalled();
    expect(result.files).toEqual(options.files);
});

test.each(['declined', 'stale', 'failed'])('no correction escapes a %s repair', async failure => {
    const options = setup();
    const saved = JSON.stringify(options.workspace);
    if (failure === 'declined') options.approve.mockResolvedValue(false);
    if (failure === 'stale') options.approve.mockImplementation(() => {
        options.assertCurrent.mockImplementation(() => {throw new Error('stale baseline');});
        return true;
    });
    if (failure === 'failed') options.check.mockImplementationOnce(checkPublishingWorkspace)
        .mockResolvedValueOnce({valid: false, errors: ['failed combined check']});
    await expect(stageManifestRepair(options)).rejects.toThrow(failure);
    expect(JSON.stringify(options.workspace)).toBe(saved);
    expect(options.check).toHaveBeenCalledTimes(failure === 'failed' ? 2 : 1);
});

test('Userscript Studio restores only the missing host transport requirement', async () => {
    const entries = await readPublishingSource('examples/userscript-studio');
    const workspace = Object.entries(entries).map(([name, value]) => ({path: '/' + name, content: value.toString()}));
    const file = workspace.find(item => item.path === manifest);
    const original = JSON.parse(file.content);
    const broken = JSON.parse(file.content);
    broken.fdo.compatibility.features = ['renderOnLoadDeclarativeActions'];
    file.content = JSON.stringify(broken);
    const options = {...setup(), workspace, files: [], scope: [manifest]};
    const result = await stageManifestRepair(options);
    expect(options.approve).not.toHaveBeenCalled();
    expect(result.files).toHaveLength(1);
    expect(result.repair.evidence).toEqual([{feature: 'privilegedActionTransportPipeline', location: expect.stringMatching(/^\/view\.ts:/)}]);
    expect(JSON.parse(result.files[0].content)).toEqual(original);
    expect(result.report.valid).toBe(true);
});

test('a provider cannot bundle its own out-of-scope manifest into a permitted view change', async () => {
    const options = setup();
    options.files.push({path: manifest, content: '{"grants":["storage"]}'});
    await expect(stageManifestRepair(options)).rejects.toThrow(/outside the approved repair scope/);
    expect(options.check).not.toHaveBeenCalled();
    expect(options.approve).not.toHaveBeenCalled();
});

test('revised shortcut code recomputes features and declining the extra path preserves the workspace', async () => {
    const input = setup();
    const before = structuredClone(input.workspace);
    const first = await stageManifestRepair(input);
    expect(first.repair.additions).toHaveLength(3);
    input.files = [{path: view, content: "import {defineRenderOnLoadActions} from '@anikitenko/fdo-sdk';\n" +
        'defineRenderOnLoadActions({setup: () => { const hint = "Ctrl / Cmd"; }});'}];
    input.approve.mockResolvedValue(false);
    await expect(stageManifestRepair(input)).rejects.toThrow(/declined/);
    expect(input.approve.mock.calls[1][0].additions).toEqual(['renderOnLoadDeclarativeActions']);
    expect(input.workspace).toEqual(before);
});
