/** @jest-environment node */
import {codingAdmission, prepareCodingInput} from '../../src/utils/ai/gateway/codingAdmission';
import {buildSdkEvidence, selectSdkEvidenceForDispatch} from '../../src/utils/ai/generation/codingEvidence';
import {getCachedFdoSdkKnowledgeIndex} from '../../src/utils/sdk/installedSdkKnowledge';
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';

const assistant = {provider: 'ollama', model: 'test-model', contextLength: 32768};
const format = text => 'workspace\n' + text;
const index = getCachedFdoSdkKnowledgeIndex();
const source = 'import type {RenderOnLoadModule as R, PluginMetadata} from "@anikitenko/fdo-sdk"; export let x: R; export let y: PluginMetadata;';
const render = 'sym:.:RenderOnLoadModule';

test('empty requirements are distinct from lost required evidence even with a subsequent heading', () => {
    const evidence = buildSdkEvidence(index, {source, diagnostics: 'Repair this file.'});
    expect(evidence.requiredIds).toEqual([]);
    expect(evidence.blocks).toHaveLength(2);
    for (const representation of [evidence, evidence.text]) {
        expect(selectSdkEvidenceForDispatch({prompt: evidence.text, evidence: representation, maxPromptBytes: 50000}).ok).toBe(true);
    }
});

test('canonical IDs retain both aliased contracts at the exact byte boundary', () => {
    const evidence = buildSdkEvidence(index, {source, diagnostics: 'Type R is incompatible with PluginMetadata'});
    const prompt = '💡' + evidence.text;
    const select = maxPromptBytes => selectSdkEvidenceForDispatch({prompt, evidence, maxPromptBytes});
    const exact = Buffer.byteLength(prompt);
    expect(select(exact).selectedContracts).toEqual(['sym:.:PluginMetadata', render]);
    expect(select(exact - 1).reason).toBe('required-evidence-exceeds-context');
    expect(select(exact)).toEqual(select(exact));
    expect(selectSdkEvidenceForDispatch({prompt, evidence: {...evidence, blocks: evidence.blocks.slice(0, 1)},
        maxPromptBytes: exact}).missingContracts).toEqual([render]);
});

test('a type-only UI alias cannot be satisfied by a same-named root export', () => {
    const sdk = index.slice();
    sdk.authoringApi = structuredClone(index.authoringApi);
    const root = sdk.authoringApi.symbols.find(symbol => symbol.id === render);
    sdk.authoringApi.symbols.push({...root, id: 'sym:./ui:RenderOnLoadModule',
        entrypoint: '@anikitenko/fdo-sdk/ui', declarationPath: 'missing-ui.d.ts'});
    const evidence = buildSdkEvidence(sdk, {source: 'import {type RenderOnLoadModule as X} from "@anikitenko/fdo-sdk/ui";',
        diagnostics: 'Invalid type X'});
    expect(evidence.requiredIds).toEqual(['sym:./ui:RenderOnLoadModule']);
    expect(evidence.missing).toEqual(evidence.requiredIds);
});

test('lowercase helpers retain their nested declarations and cycles terminate', () => {
    const sdk = index.slice();
    sdk.authoringApi = structuredClone(index.authoringApi);
    const root = sdk.authoringApi.symbols.find(symbol => symbol.name === 'defineRenderOnLoadActions');
    const node = sdk.authoringApi.typeGraph[root.dependencies[0]];
    node.dependencies.push(node.id);
    const evidence = buildSdkEvidence(sdk, {prompt: 'Call defineRenderOnLoadActions.'});
    expect(evidence.requiredIds).toEqual([root.id]);
    expect(evidence.missing).toEqual([]);
    expect(evidence.text.split('type ' + node.id + ':')).toHaveLength(2);
});

test('selection measures escaped text, system, schema and image reserve before admitting optional evidence', () => {
    const evidence = buildSdkEvidence(index, {source, prompt: 'Repair R'});
    const outputTokens = 6144;
    const gate = codingAdmission({assistant, outputTokens, image: 'data:image/png;base64,YQ==', format,
        messages: [{role: 'system', content: 'instructions'}], stream: true, responseSchema: {type: 'object'}});
    const bare = gate.select(evidence.text, evidence);
    const room = (32768 - outputTokens - 1500) * 3 - gate.measure(bare.requiredPrompt);
    const padding = '"'.repeat(Math.floor(room / 2)) + 'x'.repeat(room % 2);
    const prompt = padding + evidence.text;
    const accepted = gate.select(prompt, evidence);
    expect(accepted.selectedContracts).toEqual([render]);
    expect(accepted.afterEstimatedTotalTokens).toBe(32768);
    expect(gate.prepared(format(accepted.prompt))).toBe((32768 - outputTokens - 1500) * 3);
    expect(gate.select(prompt + 'x', evidence).reason).toBe('required-evidence-exceeds-context');
    expect(() => gate.prepared(format(accepted.prompt + 'x'))).toThrow(/context limit/);
    expect(() => gate.wire(JSON.stringify({content: 'lost declaration'}))).toThrow(/missing/);
});

test('CLI verifies actual skill disclosure, MCP guidance, tool names and recovery schema before each spawn', () => {
    const gate = codingAdmission({assistant: {...assistant, provider: 'codex-cli'}, outputTokens: 6144, format});
    const tools = [{name: 'docs', enabledTools: ['read']}];
    const schema = {type: 'object'};
    const text = 'MCP guidance\n' + format('task');
    const remaining = (32768 - 6144) * 3 - gate.cli(text, schema, tools);
    expect(gate.cli(text + 'a'.repeat(remaining), schema, tools)).toBe(79872);
    expect(() => gate.cli(text + 'a'.repeat(remaining + 1), schema, tools)).toThrow(/context limit/);
    expect(() => gate.cli(text, schema, tools, ['a'.repeat(remaining + 1)])).toThrow(/context limit/);
});

test('native schema fallback rechecks the expanded provider body before a second HTTP dispatch', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(Response.json({error: {
        message: 'No endpoints found that can handle the requested parameters.', code: 404}}, {status: 404}));
    const client = new AiProviderClient({service: 'openrouter', model: 'openrouter/free', apiKey: 'test-only', fetchImpl,
        modelMetadata: {supportedParameters: ['structured_outputs']}});
    const gate = codingAdmission({assistant: {provider: 'openrouter', model: 'openrouter/free', contextLength: 4096},
        outputTokens: 2048, format});
    const verifyBody = jest.fn(gate.wire);
    const responseSchema = {type: 'object', description: '"'.repeat(2000)};
    await expect(client.chat('Build', {responseSchema, max_tokens: 2048, verifyBody})).rejects.toMatchObject({code: 'CONTEXT_LIMIT'});
    expect(verifyBody).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('Bedrock checks the complete tool specification before client.send', async () => {
    const bedrockRuntimeClient = {send: jest.fn()};
    const model = 'anthropic.claude-3-haiku-20240307-v1:0';
    const client = new AiProviderClient({service: 'bedrock', model, bedrockRuntimeClient});
    const gate = codingAdmission({assistant: {provider: 'bedrock', model, contextLength: 4096}, outputTokens: 2048, format});
    const prompt = prepareCodingInput(gate, 'task');
    await expect(client.chat(prompt, {max_tokens: 2048, verifyBody: gate.wire,
        tools: [{name: 'lookup', description: 'x'.repeat(6200), input_schema: {type: 'object'}}]}))
        .rejects.toMatchObject({code: 'CONTEXT_LIMIT'});
    expect(bedrockRuntimeClient.send).not.toHaveBeenCalled();
});

test('unqualified equivalent re-exports resolve once by public import identity in either manifest order', () => {
    const sdk = index.slice();
    sdk.authoringApi = structuredClone(index.authoringApi);
    for (const order of [sdk.authoringApi.symbols, [...sdk.authoringApi.symbols].reverse()]) {
        sdk.authoringApi.symbols = order;
        const evidence = buildSdkEvidence(sdk, {prompt: 'Repair DOM and DOMOptions.'});
        expect(evidence.missing).toEqual([]);
        expect([...evidence.requiredIds].sort()).toEqual(['sym:.:DOM', 'sym:.:DOMOptions']);
        expect(evidence.blocks).toHaveLength(2);
        const dom = evidence.blocks.find(block => block.name === 'DOM');
        expect(dom.complete).toBe(true);
        expect(dom.text).toContain('createClassFromStyle(styleObj: DOMStyleMap): string;');
        expect(dom.text).toContain('export interface DOMStyleMap {');
        expect(dom.text).toContain('export interface DOMOptions {');
    }
});

test.each([
    ['import { DOM as Builder } from "@anikitenko/fdo-sdk/ui";', 'Builder'],
    ['import * as ui from "@anikitenko/fdo-sdk/ui";', 'ui.DOM'],
])('an explicit UI import keeps its own identity: %s', (source, name) => {
    const evidence = buildSdkEvidence(index, {source, diagnostics: 'Cannot construct ' + name});
    expect(evidence.requiredIds).toEqual(['sym:./ui:DOM']);
    expect(evidence.missing).toEqual([]);
});
