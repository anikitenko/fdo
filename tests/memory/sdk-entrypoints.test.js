/** @jest-environment node */
import Module from 'node:module';
import {copyMemorySdk} from '../helpers/installedMemorySdk';
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {captureDependencies, dependencyIndex, dependencySchema} from '../../src/utils/persistence/memoryDependencies';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {createInstalledSdkValidator} from '../../src/utils/sdk/installedSdkValidation';
import {installedSdkKnowledgeIdentity} from '../../src/utils/sdk/installedAuthoringContracts';
import {installedSdkCapabilities} from '../../src/utils/sdk/installedSdkCapabilities';
import {repairContextFixture} from '../unit/fixtures/repairContext';

jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('dist/main/node_modules'),
}));

const root = '@anikitenko/fdo-sdk';
const ui = root + '/ui';
const path = '/src/view.ts';
const files = [{path, content: 'window.clearTimeout(1)'}];
const targets = [path];
const capture = content => captureDependencies(files, targets, [], [{path, content}]);
const check = (refs, capabilities) => dependencyIndex({files, targets, capabilities}).check(refs);
const entry = (specifier, runtimeExportNames = ['DOM'], typeOnlyExportNames = ['DOMOptions']) =>
    ({specifier, runtimeExportNames, typeOnlyExportNames});
const inventory = (...entrypoints) => ({api: [{name: 'DOM'}], typeExports: ['DOMOptions'], entrypoints});
const statement = `import {DOM as Local} from '${ui}';`;

test('a surviving root export cannot recertify a repaired /ui alias before ranking', () => {
    const ctx = repairContextFixture();
    const repair = ctx.state.entries.at(-1).history.at(-1).outcome;
    repair.dependencies = captureDependencies(ctx.files, ctx.targets, [], [{path, content: statement}]);
    expect(retrieveRepairs({...ctx, capabilities: inventory(entry(root), entry(ui))})).toHaveLength(1);
    const publish = jest.fn(ctx.publish);
    expect(retrieveRepairs({...ctx, capabilities: inventory(entry(root), entry(ui, [])), publish})).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
});

test('distinct bindings with the same public name must both exist at the original entrypoints', () => {
    const refs = capture(statement + `import {DOM as Other} from '${root}';`);
    expect(refs.sdkImports).toHaveLength(2);
    expect(capture(statement).sdkImports).toEqual(capture(statement.replace('Local', 'Renamed')).sdkImports);
    expect(JSON.stringify(refs)).not.toMatch(/DOM|Local|Other|fdo-sdk|view\.ts/);
    expect(check(refs, inventory(entry(root, []), entry(ui)))).toBe('SDK export removed');
    expect(check(refs, inventory(entry(root), entry(ui), entry(ui)))).toBe('SDK unavailable');
    expect(check(refs, inventory({specifier: root}, entry(ui)))).toBe('SDK unavailable');
    expect(check(refs, {api: [{name: 'DOM'}]})).toBe('SDK unavailable');
});

test('type-only and runtime bindings are distinct even across aliases and re-exports', () => {
    const refs = capture(`import {type DOMOptions as Options} from '${ui}'; export {DOM as Renderer} from '${ui}';`);
    expect(refs.sdkTypes).toHaveLength(1);
    expect(refs.sdkImports).toHaveLength(1);
    expect(check(refs, inventory(entry(root), entry(ui, ['DOM'], [])))).toBe('SDK export removed');
    expect(check(refs, inventory(entry(root), entry(ui, [], ['DOMOptions', 'DOM'])))).toBe('SDK export removed');
    expect(check(refs, inventory(entry(root), entry(ui)))).toBeNull();
});

test.each([
    `import * as widgets from '${ui}'`, `import widgets from '${ui}'`, `export * from '${ui}'`,
    `import {DOM} from '${root}/unknown'`, `const widgets = require('${ui}')`, `import('${ui}')`,
    `const widgets = require('${root}' + '/ui')`, 'import(moduleName)',
])('unsupported SDK access stays unverified · %s', content => {
    expect(check(capture(content), inventory(entry(root), entry(ui)))).toBe('dependencies unverified');
});

test('v1 repairs could silently omit /ui, whereas targetless decision dependencies remain readable', () => {
    const old = {...capture('clearTimeout(1)'), version: 1};
    const persisted = dependencySchema.parse(JSON.parse(JSON.stringify(old)));
    expect(check(persisted, inventory(entry(root), entry(ui)))).toBe('dependencies unverified');
    const decision = dependencySchema.parse({...captureDependencies(files, []), version: 1});
    expect(dependencyIndex({files, targets}).check(decision, true)).toBeNull();
});

test('installed host inventory resolves a real root and /ui overlap without expanding serialized capabilities', () => {
    const {capabilities} = createInstalledSdkValidator();
    const refs = dependencySchema.parse(capture(statement + `import {DOM as Other} from '${root}';`));
    expect(refs.version).toBe(2);
    expect(check(refs, capabilities)).toBeNull();
    expect(check(capture(`import {FDO_SDK} from '${ui}';`), capabilities)).toBe('SDK export removed');
    expect(JSON.parse(JSON.stringify(capabilities))).not.toHaveProperty('entrypoints');
});

test('stale SDK authoring metadata cannot certify a removed /ui declaration', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'fdo-ui-dependencies-')));
    try {
        fs.mkdirSync(join(dir, 'dist/@types/ui'), {recursive: true});
        const write = (name, value) => fs.writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
        const pkg = {name: root, version: '1.0.0'};
        const entrypoints = [root, ui].map((specifier, i) => ({...entry(specifier), exportKey: i ? './ui' : '.',
            dtsPath: i ? 'dist/@types/ui/index.d.ts' : 'dist/@types/index.d.ts',
            jsPaths: {import: i ? 'dist/ui.mjs' : 'dist/sdk.mjs', require: i ? 'dist/ui.cjs' : 'dist/sdk.cjs'}}));
        const exports = {'./authoring-api.json': './authoring-api.json', './authoring-api.schema.json': './authoring-api.schema.json'};
        for (const item of entrypoints) {
            exports[item.exportKey] = {types: './' + item.dtsPath, import: './' + item.jsPaths.import, require: './' + item.jsPaths.require};
            write(item.dtsPath, 'export declare class DOM {}');
            write(item.jsPaths.import, 'export class DOM {}');
            write(item.jsPaths.require, 'exports.DOM = class DOM {};');
        }
        write('package.json', {...pkg, exports});
        write('authoring-api.json', {package: pkg, schemaVersion: '1.0.0', entrypoints});
        write('authoring-api.schema.json', {type: 'object', required: ['entrypoints']});
        const requireSdk = Object.assign(name => require(name), {resolve: name => name === root ? join(dir, 'dist/sdk.cjs') :
            name.startsWith(root + '/') ? join(dir, name.slice(root.length + 1)) : require.resolve(name)});
        const installed = () => installedSdkCapabilities(requireSdk, {DOM: class DOM {}});
        expect(check(capture(statement), installed())).toBeNull();
        fs.unlinkSync(join(dir, entrypoints[1].jsPaths.import));
        expect(check(capture(statement), installed())).toBe('SDK unavailable');
        write(entrypoints[1].jsPaths.import, 'export class DOM {}');
        write(entrypoints[1].dtsPath, 'export type DOM = string;');
        expect(check(capture(statement), installed())).toBe('SDK export removed');
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

describe('Patch B installed SDK bytes and provenance', () => {
    let dir, dist, installed;
    beforeAll(() => {
        dir = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'fdo-memory-sdk-')));
        ({dist} = copyMemorySdk(dir));
        const resolve = Module.createRequire(join(dir, 'host.cjs'));
        installed = () => installedSdkCapabilities(resolve, require(root));
    });
    afterAll(() => fs.rmSync(dir, {recursive: true, force: true}));

    test.each(['ui.mjs', 'ui.cjs', 'fdo-sdk.mjs', 'authoring-api.json', 'authoring-api.schema.json',
        '@types/ui/index.d.ts'])('%s bytes participate in the fingerprint', relative => {
        const file = join(dist, relative);
        const original = fs.readFileSync(file);
        const before = installed();
        expect(before.sdkVersion).toBe('1.17.0');
        expect(check(capture(statement), before)).toBeNull();
        try {
            fs.appendFileSync(file, '\n');
            const after = installed();
            expect(after.fingerprint).not.toBe(before.fingerprint);
            expect(JSON.stringify(after)).not.toMatch(/entrypoints|runtimeExportNames|typeOnlyExportNames/);
        } finally { fs.writeFileSync(file, original); }
    });

    test('serialized prompt capabilities cannot replace authoritative host inventory', () => {
        const summary = JSON.parse(JSON.stringify(installed()));
        expect(check(capture(statement.replace(ui, root)), summary)).toBe('SDK unavailable');
    });

    test.each(['ui.mjs', '@types/ui/index.d.ts'])('searchable knowledge tracks published %s', relative => {
        const file = join(dist, relative);
        const identity = () => installedSdkKnowledgeIdentity(join(dist, '..'), dist);
        const original = fs.readFileSync(file);
        const before = identity();
        try {
            fs.appendFileSync(file, '\n');
            expect(identity()).not.toBe(before);
        } finally { fs.writeFileSync(file, original); }
    });

    test.each(['ui.mjs', 'ui.cjs'])('a missing or empty %s cannot supply a runtime export', relative => {
        const file = join(dist, relative);
        const original = fs.readFileSync(file);
        const before = installed();
        try {
            fs.unlinkSync(file);
            const missing = installed();
            expect(check(capture(statement), missing)).toBe('SDK unavailable');
            expect(check(capture(statement.replace(ui, root)), missing)).toBeNull();
            fs.writeFileSync(file, relative.endsWith('.mjs') ? 'export const Other = 1;' : 'exports.Other = 1;');
            const empty = installed();
            expect([missing.fingerprint !== before.fingerprint, check(capture(statement), empty) !== null])
                .toEqual([true, true]);
        } finally { fs.writeFileSync(file, original); }
    });

    test.each(["export type { DOM } from '../DOM';", "export { type DOM } from '../DOM';",
        "export type * from '../DOM';", "import type { DOM as Alias } from '../DOM'; export { Alias as DOM };",
        "export type { DOM as Widget } from '../DOM'; export { Widget as DOM } from './bridge';"])(
        'a class behind a type-only re-export never proves a runtime value · %s', declaration => {
            const file = join(dist, '@types/ui/index.d.ts');
            const bridge = join(dist, '@types/ui/bridge.d.ts');
            const original = fs.readFileSync(file, 'utf8');
            try {
                fs.writeFileSync(bridge, "export type { DOM as Widget } from '../DOM';");
                fs.writeFileSync(file, original.replace("export { DOM } from '../DOM';", declaration));
                const current = installed();
                expect(check(capture(statement.replace(ui, root)), current)).toBeNull();
                expect(check(capture(statement), current)).toBe('SDK export removed');
            } finally { fs.writeFileSync(file, original); fs.unlinkSync(bridge); }
        });
});

test.each(["module.require('@anikitenko/fdo-sdk/ui')", "const load = require; load('@anikitenko/fdo-sdk/ui')",
    "require?.('@anikitenko/fdo-sdk')", "module?.require?.(name)", "const {require: load} = module; load(name)",
    "import {createRequire as make} from 'node:module'; make(import.meta.url)('@anikitenko/fdo-sdk')"])(
    'Patch B unresolved indirect access · %s', content => expect(capture(content).complete).toBe(false));

test('Patch B unrelated same-name bindings stay independent and explicit type exports stay typed', () => {
    const other = capture("import {DOM as Local} from 'other/ui'; export {Local as DOM};");
    expect(other).toMatchObject({complete: true, sdkTypes: [], sdkImports: []});
    const refs = capture("export {type DOM as Widget} from '@anikitenko/fdo-sdk/ui';");
    expect(refs.sdkImports).toEqual([]);
    expect(refs.sdkTypes).toEqual(capture(statement).sdkImports);
});
