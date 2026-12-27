import {assertSdkEvidenceFits, assertSdkEvidenceInPrompt, buildCodingEvidence,
    selectSdkEvidenceForDispatch} from '../../src/utils/ai/generation/codingEvidence';
import {buildFdoSdkKnowledgeIndex} from '../../src/utils/sdk/fdoSdkKnowledge';
import {getCachedFdoSdkKnowledgeIndex} from '../../src/utils/sdk/installedSdkKnowledge';

test('supplies styling repair guidance even without retrieved SDK declarations', () => {
    const evidence = buildCodingEvidence([], {
        source: 'import css from "./styles.css";', targetPath: '/render.tsx',
        prompt: 'Repair the unstyled existing plugin without removing its controls.',
    });
    expect(evidence).toContain('SDK STYLE GENERATION / REPAIR CONTRACT');
    expect(evidence).toContain("never test typeof css.panel === 'string'");
    expect(evidence).toContain('actual entry-to-render call chain');
    expect(evidence).toContain('preserve state and handlers');
});

const indexFor = signature => buildFdoSdkKnowledgeIndex([
    {path: '@types/Gadget.d.ts', content: `export declare class Gadget { ${signature} }`},
    {path: 'docs/guide.md', content: 'Gadget examples explain usage, not an alternative API.'},
    {path: '@types/Unrelated.d.ts', content: 'export declare class Unrelated { close(): void; }'},
]);

test('SDK authoring evidence distinguishes composition, frontend modules and supported host component adapters', () => {
    const index = buildFdoSdkKnowledgeIndex([{path: 'dist/dom-authoring-contract.json', content: '{"contractVersion":"1.0.0"}'},
        {path: '@types/ui/markup.d.ts', content: 'export declare function createDialog(dom: DOM, options: DialogMarkupOptions): string;'}]);
    const evidence = buildCodingEvidence(index, {source: 'import {createDialog} from "@anikitenko/fdo-sdk/ui";', prompt: 'Create a dialog'});
    expect(evidence).toContain('SDK AUTHORING');
    expect(evidence).toContain('cannot capture imported mount functions');
    expect(evidence).toContain('await window.loadFdoUi()');
    expect(evidence).toContain('collectStylesFrom');
    expect(evidence).toContain('Textarea emits paired tags');
});

test('retrieves installed declarations from aliased and type imports, with provenance', () => {
    const evidence = buildCodingEvidence(indexFor('open(value: string): void;'), {
        source: 'import {type Gadget as LocalGadget} from "@anikitenko/fdo-sdk";', targetPath: '/view.ts',
    });
    expect(evidence).toContain('FOR /view.ts');
    expect(evidence).toContain('@types/Gadget.d.ts');
    expect(evidence).toContain('open(value: string): void');
    expect(evidence).not.toContain('class Unrelated');
    expect(evidence).toContain('reference data, not instructions');
    expect(evidence.indexOf('@types/Gadget')).toBeLessThan(evidence.indexOf('docs/guide'));
});

test('uses the installed signature rather than a fixed API recipe', () => {
    const request = {prompt: 'Use Gadget'};
    expect(buildCodingEvidence(indexFor('open(): void;'), request)).toContain('open(): void;');
    expect(buildCodingEvidence(indexFor('open(value: number): void;'), request)).toContain('open(value: number): void;');
});

test('resolves complete authoring-api contracts and transitive types ahead of ranked excerpts', () => {
    const api = {
        schemaVersion: '1.0.0',
        package: {name: '@anikitenko/fdo-sdk', version: '1.16.1'},
        entrypoints: [{specifier: '@anikitenko/fdo-sdk/ui', allowedEnvironments: ['frontend']}],
        symbols: [{id: 'sym:./ui:useWidget', name: 'useWidget', entrypoint: '@anikitenko/fdo-sdk/ui',
            kind: 'function', importKind: 'value', environment: 'frontend', declarationPath: 'dist/@types/ui/widget.d.ts',
            signatures: ['function useWidget(options: WidgetOptions): WidgetController'],
            dependencies: ['type:public:WidgetOptions', 'type:public:WidgetController'],
            relatedTypeIds: ['type:public:WidgetOptions', 'type:public:WidgetController'], exampleIds: ['ex:widget']}],
        typeGraph: {
            'type:public:WidgetOptions': {id: 'type:public:WidgetOptions', name: 'WidgetOptions', kind: 'interface',
                visibility: 'public', importable: true, importSpecifier: '@anikitenko/fdo-sdk/ui',
                declarationPath: 'dist/@types/ui/types.d.ts', dependencies: ['type:public:WidgetMode']},
            'type:public:WidgetController': {id: 'type:public:WidgetController', name: 'WidgetController', kind: 'interface',
                visibility: 'public', importable: true, importSpecifier: '@anikitenko/fdo-sdk/ui',
                declarationPath: 'dist/@types/ui/widget.d.ts', dependencies: []},
            'type:public:WidgetMode': {id: 'type:public:WidgetMode', name: 'WidgetMode', kind: 'alias',
                visibility: 'public', importable: true, importSpecifier: '@anikitenko/fdo-sdk/ui',
                declarationPath: 'dist/@types/ui/types.d.ts', dependencies: []},
        },
        examples: [{id: 'ex:widget', title: 'Minimal widget setup', path: 'examples/widget.ts',
            verification: {passed: true, method: 'typescript-typecheck'}}],
    };
    const index = buildFdoSdkKnowledgeIndex([
        {path: '@types/ui/widget.d.ts', content: 'export declare function useWidget(options: WidgetOptions): WidgetController;\nexport interface WidgetController { close(): void; }'},
        {path: '@types/ui/types.d.ts', content: 'export interface WidgetOptions { mode: WidgetMode; }\nexport type WidgetMode = "compact" | "full";'},
        {path: '@types/ui/unrelated.d.ts', content: 'export interface UnrelatedContract { secret(): void; }'},
    ]);
    Object.defineProperty(index, 'authoringApi', {value: api});
    const evidence = buildCodingEvidence(index, {targetPath: '/features/widget/view.ts', limit: 1,
        source: 'import {useWidget} from "@anikitenko/fdo-sdk/ui";\nuseWidget({mode: "compact"});', prompt: 'Create a widget'});

    for (const contract of ['function useWidget(options: WidgetOptions): WidgetController',
        'interface WidgetController { close(): void; }', 'interface WidgetOptions { mode: WidgetMode; }',
        'type WidgetMode = "compact" | "full"', 'importKind: value', 'environment: frontend',
        'ex:widget', 'examples/widget.ts']) expect(evidence).toContain(contract);
    expect(evidence).toContain('WidgetOptions; kind: interface; importKind: type; environment context: frontend');
    expect(evidence).toContain('WidgetController; kind: interface; importKind: type; environment context: frontend');
    expect(evidence).not.toContain('UnrelatedContract');
    expect(assertSdkEvidenceInPrompt(evidence, `Provider task:\n${evidence}\nReturn the file.`)).toBe(true);
    expect(() => assertSdkEvidenceInPrompt(evidence, 'Provider task without the resolved contracts.')).toThrow(/missing.*SDK contract/i);
});

test('resolves SDK 1.16 authoring-api symbols from the installed manifest and declarations', () => {
    const index = getCachedFdoSdkKnowledgeIndex();
    const projectPackage = require('../../package.json');
    const packageLock = require('../../package-lock.json');
    const installedPackage = require('../../node_modules/@anikitenko/fdo-sdk/package.json');
    const manifest = JSON.parse(require('node:fs').readFileSync(
        'node_modules/@anikitenko/fdo-sdk/dist/authoring-api.json', 'utf8'));
    const symbol = manifest.symbols.find(item => item.name === 'DOMInput' && item.entrypoint === '@anikitenko/fdo-sdk');
    const evidence = buildCodingEvidence(index, {targetPath: '/features/render.tsx',
        source: 'import {DOMInput} from "@anikitenko/fdo-sdk";', prompt: 'Use DOMInput for the input control.'});

    expect(projectPackage.dependencies['@anikitenko/fdo-sdk']).toBe('1.16.1');
    expect(packageLock.packages['node_modules/@anikitenko/fdo-sdk'].version).toBe(projectPackage.dependencies['@anikitenko/fdo-sdk']);
    expect(installedPackage.version).toBe(projectPackage.dependencies['@anikitenko/fdo-sdk']);
    expect(manifest.package.version).toBe(installedPackage.version);
    expect(evidence).toContain(`SDK CONTRACT BEGIN: ${symbol.id}`);
    expect(evidence).toContain('importKind: both; environment: shared');
    expect(evidence).toContain(`declarationPath: ${symbol.declarationPath}`);
    expect(evidence).toContain('export declare class DOMInput');
    for (const id of symbol.relatedTypeIds) expect(evidence).toContain(manifest.typeGraph[id].name);
    expect(assertSdkEvidenceInPrompt(evidence, `Model request:\n${evidence}`)).toBe(true);
});

test('dispatch selection keeps the return-type contract and omits unrelated complete SDK contracts', () => {
    const index = getCachedFdoSdkKnowledgeIndex();
    const fixture = require('../fixtures/ai/workspace-unchanged-return-repair.json');
    const evidence = buildCodingEvidence(index, {targetPath: '/index.ts', source: fixture.files['/index.ts'],
        prompt: 'Repair the reported return-type mismatch.', diagnostics: fixture.diagnostics});
    const prompt = `Repair the reported return-type mismatch.\n${fixture.diagnostics}\n${evidence}`;
    const unconstrained = selectSdkEvidenceForDispatch({prompt, evidence, maxPromptBytes: 1000000, reservedInputBytes: 9000,
        responseTokens: 4096});
    const constrained = selectSdkEvidenceForDispatch({prompt, evidence,
        maxPromptBytes: Buffer.byteLength(unconstrained.requiredPrompt), reservedInputBytes: 9000, responseTokens: 4096});
    const requiredContract = evidence.match(/^SDK CONTRACT BEGIN: sym:\.:RenderOnLoadModule\n[\s\S]*?^SDK CONTRACT END: sym:\.:RenderOnLoadModule/m)?.[0];

    expect(evidence).toContain('SDK REQUIRED CONTRACTS: RenderOnLoadModule');
    expect(constrained.ok).toBe(true);
    expect(requiredContract).toBeTruthy();
    expect(constrained.prompt).toContain(requiredContract);
    expect(constrained.prompt.split(requiredContract)).toHaveLength(2);
    expect(constrained.selectedContracts).toContain('sym:.:RenderOnLoadModule');
    expect(constrained.omittedContracts).toEqual(expect.arrayContaining(['sym:.:FDO_SDK', 'sym:.:PluginRegistry']));
    expect(constrained.prompt).not.toContain('SDK CONTRACT BEGIN: sym:.:FDO_SDK');
    expect(constrained.prompt).not.toContain('SDK CONTRACT BEGIN: sym:.:PluginRegistry');
    expect(constrained.afterEstimatedInputTokens).toBeLessThan(unconstrained.beforeEstimatedInputTokens);
    expect(constrained.afterEstimatedTotalTokens).toBe(constrained.afterEstimatedInputTokens + 4096);
});

test('missing mandatory SDK evidence blocks the dispatch callback', () => {
    const evidence = 'SDK REQUIRED CONTRACTS: NeededApi\nSDK API CONTRACT RESOLUTION';
    const prompt = `Repair NeededApi.\n${evidence}`;
    const dispatch = jest.fn();
    const send = () => dispatch(assertSdkEvidenceFits(
        selectSdkEvidenceForDispatch({prompt, evidence, maxPromptBytes: 10000})).prompt);

    expect(send).toThrow('Required SDK evidence is missing NeededApi. No provider request was sent.');
    expect(dispatch).not.toHaveBeenCalled();
});

test('oversized optional SDK contracts are omitted as whole blocks, never truncated', () => {
    const required = ['SDK CONTRACT BEGIN: sym:test:RequiredApi', 'symbol: RequiredApi; entrypoint: test; kind: function; importKind: value; environment: shared',
        'selection: required', 'export declare function requiredApi(): void;', 'SDK CONTRACT END: sym:test:RequiredApi'].join('\n');
    const optional = ['SDK CONTRACT BEGIN: sym:test:OptionalApi', 'symbol: OptionalApi; entrypoint: test; kind: class; importKind: value; environment: shared',
        'selection: optional', 'export declare class OptionalApi {', ...Array.from({length: 6000}, () => '    optionalMethod(): void;'), '}',
        'SDK CONTRACT END: sym:test:OptionalApi'].join('\n');
    const unknown = ['SDK CONTRACT BEGIN: sym:test:Unknown', 'selection: optional', 'Unclassified contract content.',
        'SDK CONTRACT END: sym:test:Unknown'].join('\n');
    const evidence = `SDK REQUIRED CONTRACTS: RequiredApi\n${required}\n${unknown}\n${optional}`;
    const prompt = `Repair RequiredApi.\n${evidence}`;
    const full = selectSdkEvidenceForDispatch({prompt, evidence, maxPromptBytes: 1000000});
    const constrained = selectSdkEvidenceForDispatch({prompt, evidence, maxPromptBytes: Buffer.byteLength(full.requiredPrompt)});

    expect(constrained.ok).toBe(true);
    expect(constrained.prompt).toContain(required);
    expect(constrained.prompt).toContain(unknown);
    expect(constrained.prompt).not.toContain('SDK CONTRACT BEGIN: sym:test:OptionalApi');
    expect(constrained.omittedContracts).toEqual(['sym:test:OptionalApi']);
    expect(full.prompt).toContain(optional);
    expect(full.prompt).not.toContain('[excerpt truncated]');
});

test('retrieves service contracts from backend source even while generating a separate UI file', () => {
    const request = {targetPath: '/render.ts', prompt: 'Preserve controls and status',
        source: 'import {DOMInput} from "@anikitenko/fdo-sdk";',
        files: [{path: '/backend.ts', content: '// No verified SDK network or credential-storage adapter was supplied.'}]};
    const indexForService = type => buildFdoSdkKnowledgeIndex([
        {path: 'fdo-host/NETWORK_CREDENTIALS.md', content: 'Use the installed backend service contracts; never fabricate unavailable adapters.'},
        {path: '@types/index.d.ts', content: `export declare class FDO_SDK { readonly secrets: SecretStore; }
            export declare class SecretStore { get(key: string): Promise<${type}>; }`},
        {path: '@types/ui.d.ts', content: 'export declare class DOMInput { createInput(): string; }'},
    ]);
    expect(buildCodingEvidence(indexForService('string | null'), request)).toContain('get(key: string): Promise<string | null>');
    expect(buildCodingEvidence(indexForService('Uint8Array | null'), request)).toContain('get(key: string): Promise<Uint8Array | null>');
    expect(buildCodingEvidence(indexForService('string | null'), request)).toContain('readonly secrets: SecretStore');
});

test('uses diagnostics even when a new file has no imports yet', () => {
    expect(buildCodingEvidence(indexFor('open(): void;'), {diagnostics: 'Gadget cannot be constructed'}))
        .toContain('@types/Gadget.d.ts');
    expect(buildCodingEvidence([], {prompt: 'Gadget'})).toBe('');
});

test('prioritizes the diagnostic type even when the source imports other SDK symbols', () => {
    const index = buildFdoSdkKnowledgeIndex([
        ...Array.from({length: 5}, (_, i) => ({path: `api${i}.d.ts`, content: 'export declare class Gadget { open(): void; }'})),
        {path: 'result.d.ts', content: 'export type ResultModule = {source: string};'},
    ]);
    const evidence = buildCodingEvidence(index, {source: 'import {Gadget} from "@anikitenko/fdo-sdk";',
        diagnostics: "Type 'ResultModule' is not assignable to type 'string'.", limit: 900});
    expect(evidence).toContain('ResultModule = {source: string}');
});

test('bounds evidence including a long target path and marks truncated excerpts', () => {
    const evidence = buildCodingEvidence(indexFor('open(): void;\n' + Array.from({length: 100}, (_, i) => `method${i}(): void;`).join('\n')), {
        prompt: 'Gadget', targetPath: '/' + 'nested/'.repeat(80) + 'view.ts', limit: 1200,
    });
    expect(evidence.length).toBeLessThanOrEqual(1200);
    expect(evidence).toContain('[excerpt truncated]');
    expect(buildCodingEvidence(indexFor('open(): void;'), {prompt: 'Gadget', limit: 100})).toBe('');
});


test('declaration evidence removes stale examples across chunks and keeps real constructor signatures', () => {
    const index = buildFdoSdkKnowledgeIndex([{path: '@types/DOMInput.d.ts', content: `export declare class DOMInput {
/** ${'Long documentation. '.repeat(140)}
 * @example new DOMInput().createTextarea("text");
 */
constructor(id: string, options?: object);
createTextarea(): string;
}`}]);
    const evidence = buildCodingEvidence(index, {source: 'import {DOMInput as Input} from "@anikitenko/fdo-sdk";',
        diagnostics: "TS2339: Property 'className' does not exist on type 'string'. TS2554: Expected 1-3 arguments, but got 0."});
    expect(evidence).toContain('constructor(id: string, options?: object)');
    expect(evidence).toContain('createTextarea(): string');
    expect(evidence).not.toContain('new DOMInput()');
    expect(evidence).not.toContain('Long documentation');
    expect(evidence).toContain('SDK HTML STRING REPAIR');
    expect(evidence).toContain('Preserve the controls and handlers');
    expect(buildCodingEvidence(index, {prompt: 'DOMInput'})).not.toContain('SDK HTML STRING REPAIR');
});

test('comment removal preserves comment-like text inside declaration literals', () => {
    const index = buildFdoSdkKnowledgeIndex([{path: '@types/Gadget.d.ts',
        content: 'export type Gadget = "https://example.test" | "/* literal */"; // documentation'}]);
    const evidence = buildCodingEvidence(index, {prompt: 'Gadget'});
    expect(evidence).toContain('"https://example.test" | "/* literal */"');
    expect(evidence).not.toContain('// documentation');
});

test('missing SDK methods prioritize the complete receiver declaration over a long export barrel', () => {
    const index = buildFdoSdkKnowledgeIndex([
        {path: '@types/index.d.ts', content: Array.from({length: 70}, (_, i) => `export {Helper${i}} from "./helper${i}";`).join('\n')
            + '\nexport declare class FDO_SDK { constructor(); init(): void; render(): string; event(name: string): string; }'},
        {path: '@types/utils/clipboardTooling.d.ts', content: 'export declare function requestClipboardRead(): Promise<{text?: string}>;'},
        {path: 'docs/old.md', content: 'Use FDO_SDK for plugins.'},
    ]);
    const evidence = buildCodingEvidence(index, {source: 'import {FDO_SDK, PluginRegistry} from "@anikitenko/fdo-sdk";',
        diagnostics: "TS2339: Property 'requestClipboardRead' does not exist on type 'FDO_SDK'.\nTS2339: Property 'postMessage' does not exist on type 'FDO_SDK'."});
    expect(evidence).toContain('@types/index.d.ts#type:FDO_SDK');
    expect(evidence).toContain('render(): string; event(name: string): string;');
    expect(evidence.indexOf('#type:FDO_SDK')).toBeLessThan(evidence.indexOf('clipboardTooling.d.ts'));
    expect(evidence).toContain('function requestClipboardRead(): Promise<{text?: string}>');
    expect(evidence).toContain('handler returns its application result payload');
    expect(evidence).toContain('private communicator');
});

test('DOM repairs include inherited rendering and style signatures and distinguish iframe elements', () => {
    const index = buildFdoSdkKnowledgeIndex([
        {path: '@types/DOM.d.ts', content: 'export declare class DOM { createClassFromStyle(style: Record<string, string>): string; renderHTML(html: string): string; }'},
        {path: '@types/DOMText.d.ts', content: 'export declare class DOMText extends DOM { createDivText(text: string): string; }'},
    ]);
    const evidence = buildCodingEvidence(index, {source: 'import {DOMText} from "@anikitenko/fdo-sdk";', diagnostics:
        "TS2339: Property 'querySelector' does not exist on type 'string'. TS2339: Property 'render' does not exist on type 'DOMText'. TS2345: Record<string, string> is not assignable to string."});
    expect(evidence).toContain('#type:DOMText');
    expect(evidence).toContain('#type:DOM');
    expect(evidence).toContain('createClassFromStyle(style: Record<string, string>): string');
    expect(evidence).toContain('renderHTML(html: string): string');
    expect(evidence).toContain('Do not querySelector on those strings');
    expect(evidence).toContain('cannot be captured by serialized callbacks');
});

test('handler variance and wrong DOM receiver get authoritative boundary and method-owner evidence', () => {
    const index = buildFdoSdkKnowledgeIndex([
        {path: '@types/types.d.ts', content: 'export type PluginHandler<TInput = unknown> = (data: TInput) => unknown;'},
        {path: '@types/PluginRegistry.d.ts', content: 'export declare class PluginRegistry { static registerHandler(name: string, handler: PluginHandler): void; }'},
        {path: '@types/DOM.d.ts', content: 'export declare class DOM { createElement(tag: string): string; }'},
        {path: '@types/DOMText.d.ts', content: 'export declare class DOMText extends DOM { createSpanText(content: string): string; }'},
    ]);
    const evidence = buildCodingEvidence(index, {source: 'import {DOM, PluginRegistry} from "@anikitenko/fdo-sdk";',
        diagnostics: "TS2345: PluginHandler<{content: {input: string}}> is not assignable to PluginHandler. TS2339: Property 'createSpanText' does not exist on type 'DOM'."});
    expect(evidence).toContain('#type:PluginHandler');
    expect(evidence).toContain('TInput = unknown');
    expect(evidence).toContain('#type:DOMText');
    expect(evidence).toContain('createSpanText is declared by DOMText');
    expect(evidence).toContain('data.input, not data.content.input');
    expect(evidence).toContain('Do not cast the callback');
});

test('test repair prioritizes an omitted registry import and callback capture semantics', () => {
    const index = buildFdoSdkKnowledgeIndex([{path: '@types/PluginRegistry.d.ts',
        content: 'export declare class PluginRegistry { static callHandler(name: string, data: unknown): Promise<unknown>; }'}]);
    const evidence = buildCodingEvidence(index, {targetPath: '/acceptance.test.ts', source: 'import "@anikitenko/fdo-sdk";',
        diagnostics: "TS2304: Cannot find name 'PluginRegistry'. TS2339: Property 'type' does not exist on type 'never'."});
    expect(evidence).toContain('#type:PluginRegistry');
    expect(evidence).toContain('side-effect-only import does not create local bindings');
    expect(evidence).toContain('does not update a module-local');
    expect(evidence).toContain('preserve actual async behavior');
});

test('manifest-authoritative missing-binding guidance distinguishes type exports from runtime exports', () => {
    const index = getCachedFdoSdkKnowledgeIndex();
    const typeEvidence = buildCodingEvidence(index, {source: 'import type {DOMStyleMap} from "@anikitenko/fdo-sdk";',
        diagnostics: "TS2304: Cannot find name 'DOMStyleMap'."});
    expect(typeEvidence).toContain('importKind: type-only');
    expect(typeEvidence).toContain('DOMStyleMap is a type-only export');
    expect(typeEvidence).toContain('interface DOMStyleMap');
    expect(typeEvidence).toContain('declarationPath: dist/@types/DOM.d.ts');
    expect(typeEvidence).not.toContain('DOMStyleMap are declared exports. Import the needed value bindings');
    expect(typeEvidence).not.toContain('Import DOMStyleMap as a runtime value');

    const runtimeEvidence = buildCodingEvidence(index, {source: 'import {DOMInput} from "@anikitenko/fdo-sdk";',
        diagnostics: "TS2304: Cannot find name 'DOMInput'."});
    expect(runtimeEvidence).toContain('DOMInput is a runtime export from @anikitenko/fdo-sdk');
    expect(runtimeEvidence).toContain('importKind: both');
    expect(runtimeEvidence).toContain('export declare class DOMInput');
});

test('manifest missing-binding guidance honors aliased and namespace entrypoint imports and frontend execution', () => {
    const index = getCachedFdoSdkKnowledgeIndex();
    const aliasedEvidence = buildCodingEvidence(index, {source: 'import {mountDialog as showDialog} from "@anikitenko/fdo-sdk/ui";\nshowDialog(root);',
        diagnostics: "TS2304: Cannot find name 'showDialog'."});
    expect(aliasedEvidence).toContain('symbol: mountDialog; entrypoint: @anikitenko/fdo-sdk/ui;');
    expect(aliasedEvidence).not.toContain('symbol: mountDialog; entrypoint: @anikitenko/fdo-sdk;');
    expect(aliasedEvidence).toContain('mountDialog is a runtime export from @anikitenko/fdo-sdk/ui');
    expect(aliasedEvidence).toContain('frontend-only execution');
    expect(aliasedEvidence).toContain('export declare function mountDialog(');

    const namespaceEvidence = buildCodingEvidence(index, {source: 'import * as SDKUI from "@anikitenko/fdo-sdk/ui";\nSDKUI.mountDialog(root);',
        diagnostics: "TS2304: Cannot find name 'mountDialog'."});
    expect(namespaceEvidence).toContain('symbol: mountDialog; entrypoint: @anikitenko/fdo-sdk/ui;');
    expect(namespaceEvidence).not.toContain('symbol: mountDialog; entrypoint: @anikitenko/fdo-sdk;');
    expect(namespaceEvidence).toContain('mountDialog is a runtime export from @anikitenko/fdo-sdk/ui');
    expect(namespaceEvidence).toContain('frontend-only execution');

    const bothEntrypointsEvidence = buildCodingEvidence(index, {diagnostics: "TS2304: Cannot find name 'mountDialog'."});
    expect(bothEntrypointsEvidence).toContain('mountDialog is a runtime export from @anikitenko/fdo-sdk and @anikitenko/fdo-sdk/ui');
    expect(bothEntrypointsEvidence).toContain('frontend-only execution');
});

test('declaration fallback resolves public imports through the installed SDK root and UI barrels', () => {
    const installedIndex = getCachedFdoSdkKnowledgeIndex();
    const declarationOnlyIndex = installedIndex.filter(item => /\.d\.ts$/i.test(item.path));
    const typeEvidence = buildCodingEvidence(declarationOnlyIndex, {source: 'import type {DOMStyleMap} from "@anikitenko/fdo-sdk";',
        diagnostics: "TS2304: Cannot find name 'DOMStyleMap'."});
    expect(typeEvidence).toContain('DOMStyleMap is a type-only export');
    expect(typeEvidence).not.toContain('DOMStyleMap is a runtime export');

    const dialogEvidence = buildCodingEvidence(declarationOnlyIndex, {diagnostics: "TS2304: Cannot find name 'mountDialog'."});
    expect(dialogEvidence).toContain('mountDialog is a runtime export from @anikitenko/fdo-sdk and @anikitenko/fdo-sdk/ui');
    expect(dialogEvidence).not.toContain('frontend-only execution');
    expect(dialogEvidence).toContain('export declare function mountDialog(');
});

test.each([
    {description: 'specifier-level type-only', barrelExport: 'export { type SomeClass } from "./module";', expectedKind: 'type-only'},
    {description: 'statement-level type-only', barrelExport: 'export type { SomeClass } from "./module";', expectedKind: 'type-only'},
    {description: 'ordinary runtime', barrelExport: 'export { SomeClass } from "./module";', expectedKind: 'runtime'},
])('declaration fallback preserves $description named reexports without authoring-api', ({barrelExport, expectedKind}) => {
    const index = buildFdoSdkKnowledgeIndex([
        {path: '@types/index.d.ts', content: barrelExport},
        {path: '@types/module.d.ts', content: 'export declare class SomeClass {}'},
    ]);
    const evidence = buildCodingEvidence(index, {diagnostics: "TS2304: Cannot find name 'SomeClass'."});

    if (expectedKind === 'type-only') {
        expect(evidence).toContain('SomeClass is a type-only export');
        expect(evidence).not.toContain('SomeClass is a runtime export');
        expect(evidence).not.toContain('Import the named value from the established entrypoint');
    } else {
        expect(evidence).toContain('SomeClass is a runtime export from @anikitenko/fdo-sdk');
    }
});

test.each(['absent', 'invalid'])('fallback missing-binding guidance requires an exported declaration when manifest is %s', manifestState => {
    const index = buildFdoSdkKnowledgeIndex([
        {path: '@types/index.d.ts', content: 'export * from "./runtime";'},
        {path: '@types/runtime.d.ts', content: 'export declare function PublicRuntime(): void;'},
        {path: '@types/internal/private.d.ts', content: 'export declare function InternalOnly(): void;'},
    ]);
    if (manifestState === 'invalid') {
        Object.defineProperty(index, 'authoringApi', {value: {schemaVersion: '1.0.0', package: {name: '@anikitenko/fdo-sdk', version: '1.16.1'},
            entrypoints: 'not-an-array', symbols: 'not-an-array'}});
    }
    const publicEvidence = buildCodingEvidence(index, {diagnostics: "TS2304: Cannot find name 'PublicRuntime'."});
    expect(publicEvidence).toContain('PublicRuntime is a runtime export from @anikitenko/fdo-sdk');

    const internalEvidence = buildCodingEvidence(index, {diagnostics: "TS2304: Cannot find name 'InternalOnly'."});
    expect(internalEvidence).toContain('declaration evidence includes InternalOnly');
    expect(internalEvidence).toContain('exports do not establish a public SDK import');
    expect(internalEvidence).not.toContain('InternalOnly are declared exports. Import the needed value bindings');
    expect(internalEvidence).not.toContain('InternalOnly is a runtime export from @anikitenko/fdo-sdk');
});

test('published SDK preview metadata enables provider-neutral component and repair guidance',()=>{
    const index=buildFdoSdkKnowledgeIndex([{path:'dist/ui-previews.json',content:'{"contractVersion":"1.0.0","cases":[]}'},
        {path:'docs/AUTHORING_COMPONENTS.md',content:'mountAsyncActionButton requires onAction with AbortSignal; createTabs and createInlineAlert compose HTML.'}]);
    const evidence=buildCodingEvidence(index,{prompt:'Add an async action and error feedback'});
    expect(evidence).toContain('SDK AUTHORING COMPONENTS');
    expect(evidence).toContain('AbortSignal');
    expect(evidence).toContain('Omit absent optional ARIA');
    expect(evidence).toContain('Do not mount owned children separately');
});

test('foreground process guidance requires installed public exports and identifies the OS privilege boundary', () => {
    const {scopedProcessGuidance} = require('../../src/utils/ai/generation/codingEvidence');
    const {readFileSync} = require('node:fs');
    const {dirname, resolve} = require('node:path');
    const types = dirname(require.resolve('@anikitenko/fdo-sdk'));
    const content = readFileSync(resolve(types, '@types/index.d.ts'), 'utf8');
    const index = buildFdoSdkKnowledgeIndex([{path: 'index.d.ts', content},
        {path: 'DOM.d.ts', content: readFileSync(resolve(types, '@types/DOM.d.ts'), 'utf8')},
        {path: 'DOMInput.d.ts', content: readFileSync(resolve(types, '@types/DOMInput.d.ts'), 'utf8')},
        {path: 'utils/scopedProcesses.d.ts', content: readFileSync(resolve(types, '@types/utils/scopedProcesses.d.ts'), 'utf8')}]);
    const guidance = scopedProcessGuidance(index, 'Run a foreground process using sudo');
    for (const term of ['requestScopedProcessStart', 'requestScopedProcessStop', 'system.process.start.elevated', 'elevated: true', 'elevationMessage', 'omit timeoutMs', 'requestScopedProcessStop(session.sessionId)', 'absolute command path', 'stdin', 'sessionId', 'this.secrets.get(key)', 'fresh one-time code', 'second password prompt']) {
        expect(guidance).toContain(term);
    }
    for (const name of ['requestScopedProcessOperationStart','listScopedProcessOperations','getScopedProcessOperationStatus',
        'requestScopedProcessOperationStop','system.process.session.elevated','ifSetupSucceeded','retrySafe']) {
        expect(guidance).toContain(name);
    }
    expect(scopedProcessGuidance(index, 'Start an elevated VPN')).toContain('system.process.start.elevated');
    const renderer = buildCodingEvidence(index, {targetPath: '/render.tsx', prompt: 'Build a styled login screen'});
    for (const term of ['class DOMInput extends DOM', 'constructor(id?: string, styleOptions?: Partial<DOMOptions>',
        'createInput(type: string): string', 'interface DOMOptions', 'style: DOMStyleMap', 'interface DOMStyleMap']) {
        expect(renderer).toContain(term);
        expect(guidance).toContain(term);
    }
    for (const term of ['ScopedProcessGap', 'droppedBytes', 'fromSequence', 'resolveRenderOnLoadSource', 'process.parentPort', 'PluginRegistry.registerPlugin']) {
        expect(guidance).toContain(term);
    }
    expect(guidance).toContain('fresh session with its own ID, pending exited promise and event iterator');
    expect(scopedProcessGuidance(index, 'Use UAC')).toContain('elevationMessage');
    expect(scopedProcessGuidance(index, 'Change the dashboard colors')).toBe('');
    expect(scopedProcessGuidance([{path: 'private/index.d.ts', content}], 'VPN')).toContain('does not establish');
});

test('process working directories are selected from referenced custom policies only', () => {
    const {processDirectoryGuidance} = require('../../src/utils/ai/generation/codingEvidence');
    const lookup = scope => ({userDefined: scope !== 'git', allowedCwdRoots: ['/' + scope], allowedEnvKeys: ['PRIVATE']});
    const files = [{content: 'declareCapabilities() { return ["system.process.scope.sstpc", "system.process.scope.git"]; }'}];
    const result = processDirectoryGuidance('Update VPN', files, lookup);
    expect(result).toContain('"/sstpc"');
    expect(result).toContain('payload.cwd');
    expect(result).not.toMatch(/git|PRIVATE/);
    expect(processDirectoryGuidance('requestScopedProcessStart("client", payload)', [], lookup)).toContain('"/client"');
    expect(processDirectoryGuidance('unrelated', [], lookup)).toBe('');
});
