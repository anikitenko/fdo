import LZString from 'lz-string';
import {validateNewPluginName} from '../../../utils/plugins/authoring/pluginNameValidation';
import {parseAiWorkspacePlanResponse} from './aiCodingAgentPlanResponse';
import {packageJsonContent} from './packageJsonContent';
import {validateAiWorkspaceCandidate} from './validateAiWorkspaceCandidate';

export const plannedPaths = ['/SKILL.md', '/package.json', '/index.ts', '/render.tsx', '/render.test.ts'];

export function pluginRequest({name, brief, criteria}, id) {
    return [
        'Create a new FDO plugin named ' + name.trim() + '. Plugin ID: ' + id + '.',
        brief.trim(),
        criteria.trim() && 'Acceptance criteria:\n' + criteria.trim(),
        'Use the installed FDO SDK. Include a development guide, implementation and executable tests.',
        'Planned files: ' + plannedPaths.join(', ') + '. Include this compatible package manifest:',
        packageJsonContent(id),
    ].filter(Boolean).join('\n\n');
}

export async function destinationFor(name, plugin, storage, current) {
    const inventory = await plugin.getAll();
    if (inventory?.success === false || !Array.isArray(inventory?.plugins)) throw new Error('Could not check installed plugin names.');
    const result = validateNewPluginName(name, {plugins: inventory.plugins, hasSavedWorkspace: id =>
        current === 'sandbox_' + id || storage.getItem('sandbox_' + id) !== null});
    if (!result.valid) throw new Error(result.message);
    return {...result, workspaceId: 'sandbox_' + result.id};
}

export function candidateFiles(content, id) {
    const {files, invalidPaths} = parseAiWorkspacePlanResponse(content);
    if (invalidPaths.length || !files.length) throw new Error('The scaffold contains invalid or missing files.');
    // Reserve the manifest path before checking file/folder and case collisions.
    if (!files.some(file => file.path === '/package.json')) files.push({path: '/package.json', content: packageJsonContent(id)});
    const paths = new Set();
    for (const {path} of files) {
        const key = path.toLowerCase();
        if (paths.has(key) || /[\\:\x00-\x1f]/.test(path) || path.slice(1).split('/').some(part =>
            !part || ['.', '..', 'node_modules', 'dist', '.git', '__proto__', 'constructor', 'prototype'].includes(part.toLowerCase()))) {
            throw new Error('Invalid or duplicate plugin path: ' + path);
        }
        paths.add(key);
    }
    for (const file of files) {
        const parts = file.path.toLowerCase().split('/');
        while (parts.length > 2) {
            parts.pop();
            if (paths.has(parts.join('/'))) throw new Error('A plugin file conflicts with a folder.');
        }
    }
    for (const path of ['/index.ts', '/SKILL.md']) {
        if (!files.some(file => file.path === path && file.content.trim())) throw new Error('Missing required file ' + path);
    }
    const manifest = JSON.parse(files.find(file => file.path === '/package.json').content);
    if (manifest.name !== id) throw new Error('The proposed package name does not match ' + id + '. Request a revision.');
    return files;
}

export async function checkPlugin(files, plugin, assertActive, onVerification) {
    let final;
    const errors = await validateAiWorkspaceCandidate({
        files, workspaceFiles: [], readWorkspace: () => [], newPlugin: true, assertActive,
        typecheck: plugin.typecheck, build: plugin.build, checkPublishing: plugin.checkPublishing,
        runTests: async input => {
            const result = await plugin.runTests(input);
            assertActive();
            if (result?.success && !result.results?.some(test =>
                test.passed === true && !test.skipped && !test.todo && files.some(file => file.path === test.file))) {
                throw new Error('Creation requires at least one passing test from the proposed files.');
            }
            return result;
        },
        onVerification: report => {final = report; onVerification(report);},
    });
    assertActive();
    if (errors.length) throw Object.assign(new Error(errors.join('\n')), {diagnostics: errors});
    if (!['types', 'build', 'publishing', 'tests'].every(id => final?.checks.some(check => check.id === id && check.status === 'passed'))) {
        throw new Error('Creation requires successful registry, build, type and candidate test results. Review Checks and revise the brief.');
    }
}

// Same initial snapshot shape that VirtualFS.restoreSandbox consumes. There
// are no intermediate files in the open editor and no implicit deployment.
export async function savePluginDraft(candidate, plugin, storage, current, assertActive) {
    const {target, files} = candidate;
    const save = async () => {
        const verified = await destinationFor(target.name, plugin, storage, current);
        assertActive();
        if (target.workspaceId !== verified.workspaceId || storage.getItem(verified.workspaceId) !== null)
            throw new Error('The destination changed. Choose another plugin name.');
        const version = 'initial';
        const snapshot = {version, prev: null, date: new Date().toISOString(), ts: 1, tabs: [], directories: [],
            content: files.map(({path, content}) => ({id: path, content, state: null}))};
        storage.setItem(verified.workspaceId, LZString.compress(JSON.stringify({
            versions: {[version]: snapshot}, version_current: version, version_latest: version,
        })));
    };
    if (navigator.locks?.request) await navigator.locks.request('fdo-create:' + target.workspaceId, save);
    else await save();
}
