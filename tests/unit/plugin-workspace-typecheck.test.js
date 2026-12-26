/** @jest-environment node */
import path from 'node:path';
import {typecheckPluginWorkspace} from '../../src/utils/sdk/pluginWorkspaceTypecheck';
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules')}));
test('uses published UI subpath declarations and recursive CSS map values', () => {
    const result = typecheckPluginWorkspace({'/render.ts': `import {DOM, createDialog} from '@anikitenko/fdo-sdk/ui';
import css from './styles.css';
export const nested = css.panel['@media (max-width: 600px)'];
export const html = createDialog(new DOM().collectStylesFrom(), {id: 'details', title: 'Details', options: {style: css.panel}});`,
        '/styles.css': '.panel {color:red}'});
    expect(result.diagnostics).toEqual([]);
});
test('typechecks detached sources against installed SDK and returns virtual diagnostic owners', () => {
    const files = {'/logic.ts': 'export const count: number = "wrong";'};
    const before = JSON.stringify(files);
    const result = typecheckPluginWorkspace(files, path.resolve('node_modules'));
    expect(result.success).toBe(false);
    expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({path: '/logic.ts', code: 2322})]));
    expect(JSON.stringify(files)).toBe(before);
});
test('checks SDK method arguments and allows correct plugin source', () => {
    const good = 'import {DOMText} from "@anikitenko/fdo-sdk"; export const html = new DOMText().createSpanText("hello", {});';
    expect(typecheckPluginWorkspace({'/render.ts': good}).diagnostics).toEqual([]);
    expect(typecheckPluginWorkspace({'/render.ts': good.replace('"hello", {}', '{}, "hello"')}).success).toBe(false);
});

test('accepts bundler-style imports and import.meta used by plugin test fixtures', () => {
    expect(typecheckPluginWorkspace({'/asset.test.ts': 'import {test} from "node:test"; import assert from "node:assert/strict"; test("asset URL", () => assert.ok(new URL("./fixture.txt", import.meta.url)));'}).diagnostics).toEqual([]);
});

test('scoped repair checks SDK contracts and union access while unused declarations remain advisory', () => {
    const {validatePluginTypeScriptRepair} = require('../../src/utils/sdk/pluginWorkspaceTypecheck');
    const broken = {path: '/repair.ts', content: /* language=TEXT */ `import type {FDOInterface} from "@anikitenko/fdo-sdk";
const FAV_KEY = "unused";
export const capabilities: Pick<FDOInterface, "declareCapabilities"> = {declareCapabilities: (): string[] => ["storage"]};
export function favorite(response: {favorites: string[]} | {isFavorite: boolean}) { return response.isFavorite; }
declare global { interface Window { createBackendReq?: (type: string, data?: unknown) => Promise<unknown>; } }`};
    const unrelated = {path: '/later.ts', content: 'export const count: number = "wrong";'};
    const errors = validatePluginTypeScriptRepair(broken, [broken, unrelated]);
    expect(errors.some(error => error.includes('TS6133'))).toBe(false);
    expect(errors.some(error => error.includes('PluginCapability'))).toBe(true);
    expect(errors.some(error => error.includes('isFavorite'))).toBe(true);
    expect(errors.some(error => error.includes('createBackendReq'))).toBe(true);
    expect(errors.every(error => error.startsWith('/repair.ts:'))).toBe(true);
    const fixed = {...broken, content: /* language=TEXT */ `import type {FDOInterface, PluginCapability} from "@anikitenko/fdo-sdk";
export const capabilities: Pick<FDOInterface, "declareCapabilities"> = {declareCapabilities: (): PluginCapability[] => ["storage"]};
export function favorite(response: {favorites: string[]} | {isFavorite: boolean}) { return "isFavorite" in response ? response.isFavorite : false; }
export const request = (type: string) => window.createBackendReq(type);`};
    expect(validatePluginTypeScriptRepair(fixed, [fixed, unrelated])).toEqual([]);
});

test('contextually typed nested render fixtures retain literal IDs and enforce required metadata', () => {
    const contract = {'/types.ts': 'export interface ToolMeta {id: "json-format"; icon: string; keywords: readonly string[];} export interface Categories {tools: readonly ToolMeta[];}',
        '/render.ts': 'import type {Categories} from "./types"; export interface RenderProps {categories: readonly Categories[];} export function Render(props: RenderProps) {return props.categories.length;}'};
    const prefix = 'import {Render, type RenderProps} from "./render";';
    const fixture = '{categories: [{tools: [{id: "json-format", icon: "code", keywords: ["json"]}]}]}';
    expect(typecheckPluginWorkspace({...contract, '/render.test.ts': prefix + `const baseProps = ${fixture}; export const result = Render(baseProps);`}).success).toBe(false);
    expect(typecheckPluginWorkspace({...contract, '/render.test.ts': prefix + `const baseProps: RenderProps = ${fixture}; export const result = Render(baseProps);`}).diagnostics).toEqual([]);
    expect(typecheckPluginWorkspace({...contract, '/render.test.ts': prefix + `const baseProps: RenderProps = ${fixture.replace(', icon: "code", keywords: ["json"]', '')}; export const result = Render(baseProps);`}).success).toBe(false);
});

test('unused optional parameters preserve the interface without hiding real type errors', () => {
    const content = 'export function validateJson(source: string, context?: {origin: string}) { return JSON.parse(source); }';
    expect(typecheckPluginWorkspace({'/validators.ts': content}).diagnostics).toEqual([]);
    const invalid = content + '\nexport const wrong: number = "text";';
    expect(typecheckPluginWorkspace({'/validators.ts': invalid}).diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({code: 2322})]));
    const {buildWorkspaceMonacoCompilerOptions} = require('../../src/components/editor/utils/workspaceMonacoCompilerOptions');
    expect(buildWorkspaceMonacoCompilerOptions({}).noUnusedParameters).toBe(false);
});

test('host-owned handler example obeys unknown input and direct-payload SDK contracts', () => {
    const {GUIDE_PATTERNS} = require('../../src/utils/plugins/authoring/pluginGuideProposal');
    expect(typecheckPluginWorkspace({'/handler.ts': GUIDE_PATTERNS['validated-handler']}, path.join(process.cwd(), 'node_modules')).diagnostics).toEqual([]);
});

test('backend typecheck accepts explicit TS extension imports and re-exports like the editor', () => {
    const files = {
        '/index.ts': 'import {value} from "./logic.ts"; export {Metadata} from "./types.ts"; export const answer = value;',
        '/logic.ts': 'export const value = 42;',
        '/types.ts': 'export interface Metadata {name: string;}',
    };
    expect(typecheckPluginWorkspace(files, path.join(process.cwd(), 'node_modules')).diagnostics).toEqual([]);
});


test('an unused empty private method is advisory while invalid method calls still fail', () => {
    const files = {'/actions.ts': 'export class Actions { private attachHandlers(_element: HTMLElement): void {} public render(): string {return "<button>Inspect</button>";} }'};
    const result = typecheckPluginWorkspace(files, path.join(process.cwd(), 'node_modules'));
    expect(result.success).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.warnings).toEqual(expect.arrayContaining([expect.objectContaining({code: 6133, path: '/actions.ts'})]));
    const invalid = {'/actions.ts': files['/actions.ts'] + '\nnew Actions().missingMethod();'};
    expect(typecheckPluginWorkspace(invalid, path.join(process.cwd(), 'node_modules')).diagnostics)
        .toEqual(expect.arrayContaining([expect.objectContaining({code: 2339})]));
    const {buildWorkspaceMonacoCompilerOptions} = require('../../src/components/editor/utils/workspaceMonacoCompilerOptions');
    expect(buildWorkspaceMonacoCompilerOptions({}).noUnusedLocals).toBe(false);
});

test('frontend loader declarations typecheck self-contained SDK component setup and cleanup', () => {
    const result = typecheckPluginWorkspace({'/frontend.ts': `import {defineRenderOnLoad} from '@anikitenko/fdo-sdk';
export const onLoad = defineRenderOnLoad(async () => {
    const ui = await window.loadFdoUi();
    const root = document.querySelector<HTMLDialogElement>('#settings');
    const button = document.querySelector<HTMLButtonElement>('#open-settings');
    if (!root || !button) throw new Error('Missing controls');
    const controller = ui.mountDialog(root);
    const open = () => controller.open(button);
    button.addEventListener('click', open);
    return () => {button.removeEventListener('click', open); controller.destroy();};
}, {language:'typescript'});`});
    expect(result.diagnostics).toEqual([]);
});

test('ignores candidate compiler configuration and blocks reads outside the candidate and installed packages', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-typecheck-isolation-'));
    try {
        const external = path.join(temporary, 'secret.ts').replace(/\\/g, '/');
        fs.writeFileSync(external, 'export const secret = 42;');
        const result = typecheckPluginWorkspace({
            '/render.ts': `import {secret} from ${JSON.stringify(external)}; export const value = secret;`,
            '/tsconfig.json': JSON.stringify({compilerOptions: {plugins: [{name: external}]}}),
        }, path.resolve('node_modules'));
        expect(result.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({path: '/render.ts', code: 2307})]));
        expect(fs.readFileSync(external, 'utf8')).toBe('export const secret = 42;');
    } finally {fs.rmSync(temporary, {recursive: true, force: true});}
});

test('frontend chart bridge declarations support typed chart lifecycle', () => {
    const result = typecheckPluginWorkspace({'/chart.ts': `import {defineRenderOnLoad} from '@anikitenko/fdo-sdk';
export const setup = defineRenderOnLoad(async () => {
    const element = document.querySelector<HTMLElement>('#cost-chart');
    if (!element) throw new Error('Missing chart');
    const config: FDOChartConfig = {type: 'area', xKey: 'day', data: [{day: 'Mon', cost: 12}], series: [{key: 'cost'}]};
    const chart = await window.FDOCharts.create(element, config);
    chart.update({...config, type: 'bar'});
    return () => chart.dispose();
}, {language: 'typescript'});`});
    expect(result.diagnostics).toEqual([]);
});

test('injected library entry points typecheck in the SDK iframe', () => {
    const result = typecheckPluginWorkspace({'/view.ts': `import {defineRenderOnLoad} from '@anikitenko/fdo-sdk';
export const setup = defineRenderOnLoad(() => {
    const element = document.getElementById('editor')!;
    window.ace.edit(element);
    window.hljs.highlightElement(element);
    window.Split({columnGutters: []});
    new window.Notyf().success('Copied');
    window.goober.css({color: 'green'});
    window.FontAwesome.dom.i2svg({node: element});
    window.FDOTerminal?.create(element);
    void window.loadFdoUi();
});`});
    expect(result.diagnostics).toEqual([]);
});

test('a real boxed arithmetic rejection guides only the retry and the compiler accepts the correction', async () => {
    const {generateStagedWorkspace} = require('../../src/utils/ai/generation/codingWorkspaceGeneration');
    const {validatePluginTypeScriptRepair} = require('../../src/utils/sdk/pluginWorkspaceTypecheck');
    const workspaceFiles = [{path:'/amount.ts', content:'export const amount = 0n;'}];
    const rejected = 'const left: BigInt = 1n; const right: BigInt = 2n; export const amount = left + right;';
    const fixed = 'const left = 1n; const right = 2n; export const amount = left + right;';
    const request = jest.fn().mockResolvedValueOnce(JSON.stringify({path:'/amount.ts', content:rejected}))
        .mockResolvedValueOnce(JSON.stringify({path:'/amount.ts', content:fixed}));
    const validateRepairFile = jest.fn(validatePluginTypeScriptRepair);
    const result = await generateStagedWorkspace({prompt:'Repair the total.', workspaceFiles,
        repairPaths:['/amount.ts'], request, validateRepairFile});
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].prompt).not.toContain('boxed types');
    const retry = request.mock.calls[1][0];
    expect(retry.workspaceStep).toBe('/amount.ts');
    expect(retry.prompt).toContain('TS2365');
    expect(retry.prompt).toContain('bigint for values');
    expect(retry.prompt).toContain(rejected);
    expect(retry.prompt).not.toContain('Single- and double-quoted');
    expect(validateRepairFile).toHaveBeenCalledTimes(2);
    expect(result).toContain(fixed);
    expect(workspaceFiles[0].content).toBe('export const amount = 0n;');
});

test('the native snapshot isolates sibling host files and ignores the candidate compiler config', () => {
    const result = typecheckPluginWorkspace({
        '/tsconfig.json': '{"compilerOptions":{"noCheck":true}}',
        '/view.ts': 'import host from "../package.json"; export const value: number = "wrong"; export {host};',
    });
    expect(result.compilerVersion).toBe(require('../../package.json').dependencies.typescript);
    expect(result.diagnostics.map(item => item.code)).toEqual(expect.arrayContaining([2307, 2322]));
    expect(typecheckPluginWorkspace({'/view.ts': 'export const value: number = 1;'}).success).toBe(true);
});

test('each proposed repair checks unchanged consumers against its own in-memory files', async () => {
    const {validateAiWorkspaceCandidate} = require('../../src/components/editor/utils/validateAiWorkspaceCandidate');
    const workspaceFiles = [
        {path:'/logic.ts', content:'export const price = 1;'},
        {path:'/render.ts', content:'import {price} from "./logic"; export const label = price.toFixed(2);'},
    ];
    const before = JSON.stringify(workspaceFiles);
    const validate = content => validateAiWorkspaceCandidate({
        files:[{path:'/logic.ts',content}], workspaceFiles, readWorkspace:()=>workspaceFiles,
        assertActive:jest.fn(), checkPublishing:async()=>({valid:true, errors:[]}),
        typecheck:({latestContent})=>typecheckPluginWorkspace(latestContent),
        build:async()=>({success:true}),
    });
    expect((await validate('export const price = "3";')).join(' ')).toMatch(/\/render\.ts:.*TS(2339|2551):.*toFixed/);
    expect(await validate('export const price = 3;')).toEqual([]);
    expect(JSON.stringify(workspaceFiles)).toBe(before);
});
