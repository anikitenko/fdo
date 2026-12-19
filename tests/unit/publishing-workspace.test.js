/** @jest-environment node */
import fs from 'node:fs/promises';
import {PLUGIN_TEMPLATES} from '../../src/utils/plugins/authoring/pluginTemplateCatalog';
import {createPluginTemplateFiles} from '../../src/components/editor/utils/virtualTemplates';
import path from 'node:path';
import os from 'node:os';
import {publishingFixture} from '../helpers/publishingFixture';
import {checkPublishingDirectory, readPublishingSource} from '../../src/utils/plugins/publishing/publishingDirectory';
import {preparePublishingFiles, requirePublishingFiles} from '../../src/utils/plugins/publishing/publishingCheck';
import {buildPublishingAgentContext} from '../../src/utils/plugins/publishing/publishingAgentContext';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {validatePublishingChange} from '../../src/components/editor/utils/publishingValidation';
import {publishingIntent, publishingTarget, wantsPublishingRepair} from '../../src/components/editor/utils/publishingIntent';
import {providerPublishingFindings} from '../../src/utils/ai/gateway/manifestRepair';
import {getValidationRepairPaths} from '../../src/components/editor/utils/aiCodingAgentPlanRepair';

const locations = '170:17 426:17 429:32 479:53 484:46 587:17 618:36 675:35 715:41 798:41 930:56 1013:46 1169:52 1229:56 1290:27 1313:17 1314:17'.split(' ');
function workspace(count) {
    const lines = Array(1314).fill('');
    for (const location of locations.slice(17 - count)) {
        const [line, column] = location.split(':').map(Number);
        lines[line - 1] = ' '.repeat(column - 1) + ([479, 484, 715, 1013].includes(line) ? 'navigator.platform;' : 'window.clearTimeout(1);');
    }
    return Object.entries({...publishingFixture({scripts: {build: 'tsc'}}), 'view.ts': lines.join('\n'),
        '.fdoignore': 'scratch.ts\n!.env', 'scratch.ts': 'window;', '.env': 'private', 'view.test.ts': 'window;'})
        .map(([name, content]) => ({path: '/' + name, content}));
}
test('ZIP, CLI, imported buffers and unsaved editor changes agree on all 17 locations', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-preflight-'));
    try {
        for (const count of [0, 17, 5, 0]) {
            const files = workspace(count);
            const imported = files.map(file => ({path: file.path.slice(1), content: Buffer.from(file.content)}));
            for (const file of imported) await fs.writeFile(path.join(directory, file.path), file.content);
            const report = checkPublishingWorkspace(files);
            expect(report.errors).toHaveLength(count);
            expect(checkPublishingWorkspace(imported)).toEqual(report);
            expect(await checkPublishingDirectory(directory)).toMatchObject(report);
            const prepared = preparePublishingFiles(await readPublishingSource(directory));
            if (count) {
                expect(() => requirePublishingFiles(prepared.files, prepared.notes)).toThrow(
                    expect.objectContaining({code: 'PUBLISHING_CHECK_FAILED', report: expect.objectContaining(report)}));
                expect(publishingTarget(files, report.errors).path).toBe('/view.ts');
                expect(buildPublishingAgentContext(files)).toContain('view.ts:1314:17');
            } else expect(requirePublishingFiles(prepared.files, prepared.notes).valid).toBe(true);
        }
    } finally { await fs.rm(directory, {recursive: true, force: true}); }
});

test('block new violations, preserve owners for repair and distinguish partial progress', async () => {
    const clean = workspace(0), broken = workspace(17), partial = workspace(5);
    const check = (before, after, fresh) => validatePublishingChange(before, after, checkPublishingWorkspace, fresh);
    const rejected = await check(clean, broken);
    expect(rejected.errors).toHaveLength(17);
    expect(getValidationRepairPaths(rejected.errors, broken)).toEqual(['/view.ts']);
    expect((await check(clean, partial)).errors).toHaveLength(5);
    expect((await check(broken, partial, true)).errors).toHaveLength(5);
    expect(await check(broken, partial)).toMatchObject({errors: [], status: 'failed'});
    expect((await check(partial, clean)).status).toBe('passed');
    const changed = partial.map(file => ({...file, content: file.content.replaceAll('window.clearTimeout(1)', 'navigator.platform')}));
    expect((await check(partial, changed)).errors).toHaveLength(5);
    await expect(validatePublishingChange(clean, broken, undefined)).rejects.toThrow('unavailable');
    await expect(validatePublishingChange(clean, broken, () => ({valid:true, errors:['error']}))).rejects.toThrow('unavailable');
});

test('publishing questions stay scoped to the current conversation and respect explicit log lookups', () => {
    const history = [{role: 'user', content: 'Why did ZIP export fail?'}, {role: 'assistant', content: 'Check the manifest.'}];
    expect(publishingIntent('Fix those errors', history)).toBe(true);
    expect(wantsPublishingRepair('smart', 'Please fix these errors\nRegistry publishing check failed:\n  How to fix:')).toBe(true);
    expect(wantsPublishingRepair('smart', 'How can I fix this registry error?')).toBe(false);
    expect(publishingIntent('Fix those errors', [])).toBe(false);
    expect(publishingIntent('Registry rejected my release version')).toBe(true);
    for (const serverError of ['Fix the registry ownership error', 'Fix ZIP signing certificate errors', 'Fix the registry release version conflict']) {
        expect(publishingIntent(serverError)).toBe(true);
        expect(wantsPublishingRepair('smart', serverError)).toBe(false);
    }
    expect(publishingIntent('Explain fdo.compatibility')).toBe(true);
    expect(publishingIntent('Check the plugin logs for DANGEROUS_RUNTIME_API')).toBe(false);
    expect(publishingIntent('Fix the module export in index.ts')).toBe(false);
});

test.each(PLUGIN_TEMPLATES)('starter $value matches the displayed registry warning', template => {
    const files = createPluginTemplateFiles({name: 'starter-plugin', template: template.value});
    const result = checkPublishingWorkspace(Object.entries(files).map(([path, content]) => ({path, content})));
    expect(result.valid).toBe(!template.registryWarning);
    expect(JSON.parse(files['/package.json']).fdo.compatibility.features)
        .toEqual(template.value === 'view' ? [] : ['renderOnLoadDeclarativeActions']);
    expect(result.errors.join(' ')).not.toContain('MISSING_FEATURE');
    expect(files['/AGENTS.md']).toContain('fdo validate . --publishing --json');
    if (template.registryWarning) expect(files['/SKILL.md']).toContain(template.registryWarning);
});

test.each(['userscript-studio', 'desktop-studio'])('ships a publishable %s example', async name => {
    const directory = path.resolve('examples', name);
    const report = await checkPublishingDirectory(directory);
    expect(report.errors).toEqual([]);
    const source = await fs.readFile(path.join(directory, 'view.ts'), 'utf8');
    if (name === 'userscript-studio') {
        expect(source).toContain('window.ace.edit(');
        expect(source).toContain("handler: 'requestPrivilegedAction'");
    } else {
        expect(source).toContain('window.hljs.highlightElement(');
    }
});

test('feature errors belong to the package and are actionable in Smart, ZIP and imported workspace checks', async () => {
    const files = publishingFixture();
    const pkg = JSON.parse(files['package.json']);
    files['index.ts'] += "\nimport './views/editor';";
    files['views/editor.tsx'] = "import {defineRenderOnLoadActions as actions} from '@anikitenko/fdo-sdk';\n" +
        "actions({setup: () => window.createBackendReq('UI_MESSAGE', {handler:'requestPrivilegedAction', content})});";
    const entries = () => Object.entries(files).map(([name, content]) => ({path: '/' + name, content}));
    const broken = entries();
    const report = checkPublishingWorkspace(broken);
    expect(report.errors).toEqual([
        expect.stringMatching(/MISSING_FEATURE: package.json: .*renderOnLoadDeclarativeActions.*views\/editor.tsx:2:1/),
        expect.stringContaining('privilegedActionTransportPipeline'),
    ]);
    expect(publishingTarget(broken, report.errors).path).toBe('/package.json');
    expect(wantsPublishingRepair('smart', 'fix ' + report.errors.join('\n'))).toBe(true);
    expect(buildPublishingAgentContext(broken)).toContain(report.errors[0]);
    expect(() => requirePublishingFiles(files)).toThrow(/MISSING_FEATURE/);
    pkg.fdo.compatibility.features = ['renderOnLoadDeclarativeActions', 'privilegedActionTransportPipeline'];
    files['package.json'] = JSON.stringify(pkg);
    expect(requirePublishingFiles(files).valid).toBe(true);
    const validation = await validatePublishingChange(entries(), broken, checkPublishingWorkspace);
    expect(validation.errors).toEqual(report.errors.map(message => '/package.json: ' + message));
    expect(getValidationRepairPaths(validation.errors, broken)).toEqual(['/package.json']);
    pkg.fdo.features = ['aiDesktopSessions'];
    pkg.fdo.compatibility.features.push('inventedFlag');
    files['package.json'] = JSON.stringify(pkg);
    expect(checkPublishingWorkspace(entries()).errors).toEqual([
        expect.stringContaining('MISPLACED_FEATURES'), expect.stringContaining('UNKNOWN_FEATURE'),
    ]);
});

test('missing host features do not mask unsafe runtime references', () => {
    const files = publishingFixture();
    files['index.ts'] += "\nimport {defineRenderOnLoad} from '@anikitenko/fdo-sdk'; defineRenderOnLoad(() => navigator.platform);";
    const report = checkPublishingWorkspace(Object.entries(files).map(([path, content]) => ({path, content})));
    expect(report.errors).toEqual([expect.stringContaining('MISSING_FEATURE'), expect.stringContaining('DANGEROUS_RUNTIME_API')]);
    const entries = Object.entries(files).map(([path, content]) => ({path: '/' + path, content}));
    expect(publishingTarget(entries, providerPublishingFindings(entries, report)).path).toBe('/index.ts');
    const manifestOnly = {errors: report.errors.slice(0, 1)};
    expect(providerPublishingFindings(entries, manifestOnly)).toEqual(manifestOnly.errors);
    const unknown = {errors: ['UNKNOWN_FEATURE: package.json: Unknown host feature.', report.errors[1]]};
    expect(publishingTarget(entries, providerPublishingFindings(entries, unknown))).toBeNull();
    expect(report.errors).toHaveLength(2);
});

test('a type-only dependency does not require its SDK features and still gets a source security scan', () => {
    const files = publishingFixture();
    files['index.ts'] += "\nimport type {Settings} from './settings'; export type Config = Settings;";
    files['settings.ts'] = "import {openAIDesktopSession} from '@anikitenko/fdo-sdk';\n" +
        "export type Settings = {enabled: boolean}; export function open() { return openAIDesktopSession(); }";
    const check = () => checkPublishingWorkspace(Object.entries(files).map(([path, content]) => ({path, content})));
    expect(check().errors).toEqual([]);
    expect(requirePublishingFiles(files).valid).toBe(true);
    files['settings.ts'] += '\nnavigator.platform;';
    expect(check().errors).toEqual([expect.stringContaining('DANGEROUS_RUNTIME_API: settings.ts')]);
    files['index.ts'] += "\nimport {open} from './settings'; open();";
    expect(check().errors).toContainEqual(expect.stringMatching(/MISSING_FEATURE.*aiDesktopSessions.*settings\.ts:2:/));
});
