/** @jest-environment node */
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import {join} from 'node:path';
import {copyMemorySdk, escapeSdkFile, nestedWildcard} from '../helpers/installedMemorySdk';
import {runtimeNames} from '../../src/utils/sdk/sdkRuntimeExports';
import {installedSdkCapabilities} from '../../src/utils/sdk/installedSdkCapabilities';
import {installedSdkKnowledgeIdentity} from '../../src/utils/sdk/installedAuthoringContracts';
import {captureDependencies, dependencyIndex} from '../../src/utils/persistence/memoryDependencies';

const root = '@anikitenko/fdo-sdk';
const ui = root + '/ui';
const files = [{path:'/view.ts', content:'export {}'}];
const targets = ['/view.ts'];
const capture = content => captureDependencies(files, targets, [], [{path:targets[0], content}]);
const available = (capabilities, specifier = ui) => !dependencyIndex({files, targets, capabilities})
    .check(capture("import {DOM as View} from '" + specifier + "';"));

test.each([
    ['import', 'export function other(DOM) {}', false],
    ['import', 'export function other({x:DOM}) {}', false],
    ['import', 'export const other = function DOM() {};', false],
    ['import', 'function DOM() {} export {DOM as Other}', false],
    ['import', 'export function DOM(arg) {}', true],
    ['import', 'export const {x: DOM} = data;', true],
    ['import', 'class Local {} export {Local as DOM}', true],
    ['require', 'exports.DOM=1; const ok=Reflect.deleteProperty(this,"DOM")', false],
    ['require', 'exports.DOM=1; const alias=this; delete alias.DOM', false],
    ['require', 'exports.DOM=1; const alias=arguments[0]; delete alias.DOM', false],
    ['require', 'exports.DOM=1; const a=Object.assign(exports, data)', false],
    ['require', 'module.exports={get DOM(){return 1}};module.exports.DOM=1', false],
    ['require', 'module.exports={}; exports=module.exports; exports.DOM=1', true],
    ['require', 'module.exports={DOM:1}; module.exports={Other:2}', false],
    ['require', 'module.exports={}; module.exports.DOM=1', true],
    ['require', 'module.exports={}; exports.DOM=1', false],
    ['require', 'exports.DOM=1; delete module.exports.DOM', false],
    ['require', 'module.exports={DOM:1}; delete module.exports["DOM"]', false],
    ['require', 'exports.DOM=1; if (flag) delete exports.DOM', false],
    ['require', 'exports.DOM=1; mutate(exports)', false],
    ['require', 'exports.DOM=1; module.exports[key]=2', false],
    ['require', 'exports.DOM=1; const alias=exports; delete alias.DOM', false],
    ['require', 'module.exports={DOM:1}; module.exports={DOM:2}', true],
    ['require', 'exports.DOM=1; delete exports.Other', true],
    ['require', 'exports.DOM=1; delete exports.DOM; module.exports.DOM=2', true],
])('B.1 syntax-only %s · %s', (format, source, expected) => {
    const bytes = Buffer.from(source);
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(runtimeNames(format, bytes, digest).has('DOM')).toBe(expected);
});

test.each([
    ["import {Module} from 'node:module'; Module.createRequire(import.meta.url)('x')", false],
    ["import {Module as M} from 'module'; M['createRequire'](url)(name)", false],
    ["import {'createRequire' as make} from 'node:module'; make(url)(name)", false],
    ["import {'Module' as M} from 'node:module'; const {createRequire} = M", false],
    ["import {default as M} from 'node:module'; M.createRequire(url)(name)", false],
    ["import {Module as M} from 'node:module'; const loader=M; loader.createRequire(url)", false],
    ["import {Module} from 'node:module'; Module[key](url)", false],
    ["import {Module} from 'node:module'; function f(Module){return Module.createRequire(url)}", true],
    ["import Module from 'node:module'; function f(Module){return Module.createRequire(url)}", true],
    ["import {Module} from 'node:module'; export const names = Module.builtinModules", true],
    ["import {builtinModules} from 'node:module'; export {builtinModules}", true],
    ["import {Module, createRequire} from 'other'; Module.createRequire('local')", true],
    ["import type {Module, createRequire} from 'node:module';", true],
    ["import {type createRequire as Loader} from 'module';", true],
    ["export type {Module} from 'node:module';", true],
    ["export {type Module} from 'node:module';", true],
    ["export {builtinModules} from 'module';", true],
    ["import * as N from 'module'; N?.Module?.createRequire(url)", false],
    ["import {createRequire as local} from 'module'; function f(local){return local('test')}", true],
    ["import {Module as M} from 'module'; type Factory = typeof M.createRequire", true],
    ["import {Module as M} from 'module'; const factory = (M as any).createRequire", false],
    ["function f(require, module){ require(name); return module.require(name); }", true],
])('B.1 loader provenance · %s', (content, expected) => {
    expect(capture(content)).toMatchObject({complete:expected, sdkImports:[], sdkTypes:[]});
});

describe('B.1 installed provenance', () => {
    let dir, dist, installed, identity;
    beforeEach(() => {
        dir = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'fdo-sdk-origin-')));
        ({dist} = copyMemorySdk(dir));
        const resolve = Module.createRequire(join(dir, 'host.cjs'));
        installed = () => installedSdkCapabilities(resolve, require(root));
        identity = () => installedSdkKnowledgeIdentity(join(dist,'..'), dist);
    });
    afterEach(() => fs.rmSync(dir, {recursive:true, force:true}));

    test.each(['B.2 conflict', 'B.2 reverse', 'B.2 override'])('%s · nested wildcard inventory', mode => {
        nestedWildcard(dist, mode);
        const result = installed();
        // Root also exports both ./DOM and ./ui through wildcards.
        expect([available(result), available(result, root)]).toEqual(
            mode === 'B.2 override' ? [true, true] : [false, false]);
    });

    test('every published binding in the installed package still has a proof', () => {
        const {entrypoints} = require(root + '/authoring-api.json');
        expect(installed().entrypoints).toEqual(entrypoints.map(({specifier, runtimeExportNames, typeOnlyExportNames}) =>
            ({specifier, runtimeExportNames, typeOnlyExportNames})));
    });

    test.each([
        ["import type * as Local from './bridge'; export {Local as DOM}", "export * from '../DOM'", false, false],
        ["import type Local from './bridge'; export {Local as DOM}", 'export default class DOM {}', false, false],
        ["import type Local from './bridge'; export {Local as DOM}", "export {DOM as default} from '../DOM'", false],
        ["import Local from './bridge'; export {Local as DOM}", "export {DOM as default} from '../DOM'", true],
        ["import {Widget as Local} from './bridge'; export {Local as DOM}", "export type {DOM as Widget} from '../DOM'", false],
        ["import {Widget as Local} from './bridge'; export {Local as DOM}", "export {DOM as Widget} from '../DOM'", true],
        ["export * from './bridge'", "export type * from '../DOM'", false],
        ["export {DOM} from './bridge'", "export type * from '../DOM'", false],
        ["export {Widget as DOM} from './bridge'", "export {DOM as Widget} from './erased'", false],
        ["export * from './bridge'", "export * from './erased'", false],
        ["export type * from '../DOM'; export {DOM} from '../DOM'", '', true],
        ["export {DOM} from '../DOM'; export type * from '../DOM'", '', true],
        ["export * from './bridge'; export * from '../DOM'", 'export declare class DOM {}', false, false],
        ["export * from './bridge'; export * from '../DOM'", "export {DOM} from '../DOM'", true],
        ["export * from './bridge'", "export * from './index'", false],
        ["export {Widget as DOM} from './bridge'", "export {DOM as Widget} from '../DOM'", true],
    ])('declaration chain · %s via %s', (entry, bridge, allowed, rootAllowed = true) => {
        const write = (file, content) => fs.writeFileSync(join(dist, '@types/ui', file + '.d.ts'), content);
        write('index', entry);
        write('bridge', bridge);
        write('erased', "export type * from '../DOM'");
        const result = installed();
        expect(available(result, root)).toBe(rootAllowed);
        expect(available(result)).toBe(allowed);
    });

    test.each(['default', 'node', 'require', 'late', 'nested'])('ordered condition · %s', condition => {
        const file = join(dist, '..', 'package.json');
        const manifest = JSON.parse(fs.readFileSync(file));
        const {types, import:esm, require:cjs} = manifest.exports['./ui'];
        const other = './dist/alternative.cjs';
        fs.writeFileSync(join(dist, 'alternative.cjs'), 'exports.Other=1;');
        const both = {import:esm, require:cjs};
        const entries = {default:{default:other, ...both}, node:{node:other, ...both},
            require:{import:esm, default:other, require:cjs}, late:{...both, default:other},
            nested:{node:{...both}, default:other}};
        manifest.exports['./ui'] = {types, ...entries[condition]};
        fs.writeFileSync(file, JSON.stringify(manifest));
        const result = installed();
        expect(available(result, root)).toBe(true);
        expect(available(result)).toBe(['late', 'nested'].includes(condition));
    });

    test.each(['ui.cjs', 'ui.mjs', '@types/ui/index.d.ts', '@types/DOM.d.ts', '@types/ui', '@types'])(
        'identical bytes outside the selected root · %s', relative => {
            const before = installed(), cache = identity();
            expect(available(before)).toBe(true);
            escapeSdkFile(dist, relative);
            const result = installed();
            expect({credited:available(result), sameCache:cache === identity(),
                sameFingerprint:before.fingerprint === result.fingerprint})
                .toEqual({credited:false, sameCache:false, sameFingerprint:false});
        });
});
