/** @jest-environment node */
import {EventEmitter} from 'node:events';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {app, ipcMain} from 'electron';
import {settings} from '../../src/utils/persistence/store';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import * as knowledge from '../../src/utils/sdk/installedSdkKnowledge';
import fixture from '../fixtures/ai/workspace-unchanged-return-repair.json';

jest.mock('electron', () => ({ipcMain: {handle: jest.fn()}, app: {isPackaged: false, getAppPath: () => process.cwd()}}));
// CI runs unit tests before packaging the desktop app.
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:fs').realpathSync('node_modules'),
}));
jest.mock('electron-log/main', () => ({warn: jest.fn(), error: jest.fn(), info: jest.fn()}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn()}}));

const source = fixture.files['/index.ts'];
const corrected = source.replace('renderOnLoad(): string', 'renderOnLoad()');
const originalFetch = globalThis.fetch;
const readTypes = file => readFileSync('node_modules/@anikitenko/fdo-sdk/dist/@types/' + file + '.d.ts', 'utf8');
const declaration = readTypes('types').match(/export type RenderOnLoadModule = \{[^}]+};/)[0];
// SDK evidence removes documentation comments before exposing declarations.
const registry = readTypes('PluginRegistry').replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n').match(/export declare class PluginRegistry \{[\s\S]*?\n}/)[0];
const workspaceFiles = Object.entries(fixture.files).map(([path, content]) => ({path, content}));
const requests = [];
let plan, temp, firstReply, secondReply;
const originalMode = process.env.FDO_E2E;
const originalRecords = globalThis.__FDO_E2E_CODING_LIFECYCLE__;
let sequence = 0;
const assistant = {id: 'mock', model: 'test-model', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', contextLength: 32768};

beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), 'sdk-admission-'));
    app.getPath = () => temp;
    registerAiCodingAgentHandlers();
    plan = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.PLAN_CODE)[1];
});
beforeEach(() => {
    process.env.FDO_E2E = '1';
    globalThis.__FDO_E2E_CODING_LIFECYCLE__ = [];
    firstReply = undefined;
    secondReply = undefined;
    requests.length = 0;
    assistant.contextLength = 32768;
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] : fallback);
    globalThis.fetch = jest.fn(async (url, init) => {
        if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion', 'vision']});
        if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'test-model'}]});
        if (String(url) !== assistant.baseUrl + '/api/chat') throw new Error('Unexpected request in offline test');
        const body = JSON.parse(init.body);
        requests.push(body);
        const content = (requests.length === 1 ? firstReply : secondReply) || JSON.stringify({path: '/index.ts', lines: (requests.length === 1 ? source : corrected).split('\n')});
        const reply = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 1000, eval_count: 100};
        return body.stream ? new Response(JSON.stringify(reply) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
            : Response.json(reply);
    });
});
afterEach(() => {
    if (originalMode === undefined) delete process.env.FDO_E2E;
    else process.env.FDO_E2E = originalMode;
    globalThis.__FDO_E2E_CODING_LIFECYCLE__ = originalRecords;
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
});

afterAll(() => rmSync(temp, {recursive: true, force: true}));

const selections = () => globalThis.__FDO_E2E_CODING_LIFECYCLE__.filter(item => item.event === 'sdk-evidence-selection');

function run(overrides = {}) {
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    return plan({sender, senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}},
        {assistantId: assistant.id, requestId: 'offline-' + ++sequence, workspaceFiles, repairPaths: ['/index.ts'],
            prompt: 'Repair reported compiler diagnostics:\n' + fixture.diagnostics, ...overrides});
}

test('32k repair sends exactly two complete return contracts and accepts only the corrected source', async () => {
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(result).toMatchObject({success: true});
    expect(selections()).toHaveLength(2);
    for (const entry of selections()) {
        expect(entry.responseTokens).toBe(6144);
        expect(entry.beforeEstimatedTotalTokens).toBeGreaterThan(32768);
        expect(entry.afterEstimatedTotalTokens).toBeLessThanOrEqual(32768);
    }
    console.log('Offline repair estimates', selections().map(entry =>
        [entry.beforeEstimatedInputTokens, entry.afterEstimatedInputTokens, entry.responseTokens]));
    expect(result.content).toContain(corrected.trim());
    expect(requests).toHaveLength(2);
    for (const body of requests) {
        expect(body.options).toMatchObject({num_ctx: 32768, num_predict: 6144});
        expect(body.messages.at(-1).content).toContain(declaration);
        expect(body.messages.at(-1).content).toContain(readTypes('types').match(/export type RenderOnLoadHint = \{[^}]+};/)[0]);
        expect(body.messages.at(-1).content).not.toContain(registry);
        expect(body.messages.at(-1).content).not.toContain('SDK CONTRACT BEGIN: sym:.:FDO_SDK');
        expect(body.messages.at(-1).content).not.toContain('SDK CONTRACT BEGIN: sym:.:PluginRegistry');
        expect(Math.ceil(Buffer.byteLength(JSON.stringify(body)) / 3) + 6144).toBeLessThanOrEqual(32768);
    }
    expect(requests[1].messages.at(-1).content).toContain(fixture.diagnostics);
}, 30000);

function withIndex(change) {
    const installed = knowledge.getCachedFdoSdkKnowledgeIndex();
    const copy = installed.slice();
    copy.authoringApi = structuredClone(installed.authoringApi);
    change(copy);
    jest.spyOn(knowledge, 'getCachedFdoSdkKnowledgeIndex').mockReturnValue(copy);
}

test.each([
    ['missing declaration', index => {
        index.authoringApi.symbols.find(item => item.name === 'RenderOnLoadModule').declarationPath = 'missing.d.ts';
    }],
    ['missing dependency edge', index => { index.authoringApi.typeGraph['type:public:RenderOnLoadHint'].dependencies = []; }],
    ['dangling nested type', index => { delete index.authoringApi.typeGraph['type:public:RenderOnLoadHintKind']; }],
    ['missing nested declaration', index => { index.authoringApi.typeGraph['type:public:RenderOnLoadHintKind'].declarationPath = 'missing.d.ts'; }],
    ['absent manifest', index => { delete index.authoringApi; }],
    ['invalid manifest', index => { index.authoringApi.schemaVersion = 'unsupported'; }],
])('%s blocks the inference endpoint before repair', async (_, change) => {
    withIndex(change);
    const result = await run();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Required SDK evidence is missing/);
    expect(requests).toHaveLength(0);
}, 15000);

test('non-fitting required evidence sends zero inference requests', async () => {
    const result = await run({prompt: 'Correct PluginRegistry and RenderOnLoadModule.\n' + fixture.diagnostics});
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/cannot fit/);
    expect(requests).toHaveLength(0);
});

test('a required PluginRegistry survives selection and the unchanged-file retry', async () => {
    assistant.contextLength = 65536;
    const result = await run({prompt: 'Correct PluginRegistry and RenderOnLoadModule.\n' + fixture.diagnostics});
    expect(result.success).toBe(true);
    expect(requests).toHaveLength(2);
    for (const body of requests) expect(body.messages.at(-1).content).toContain(registry);
}, 30000);

test.each([['non-staged', undefined], ['planning', 'sdk-planning']])('%s checks mandatory declarations', async (_, workspaceId) => {
    withIndex(index => { delete index.authoringApi.typeGraph['type:public:RenderOnLoadHintKind']; });
    const result = await run({repairPaths: undefined, workspaceId, prompt: 'Build a plugin with RenderOnLoadModule.'});
    expect(result.error).toMatch(/Required SDK evidence is missing/);
    expect(requests).toHaveLength(0);
    expect(selections()[0].missingContracts).toContain('type:public:RenderOnLoadHintKind');
}, 15000);

test('developer decision retry keeps the SDK contract when switching schema', async () => {
    firstReply = 'FDO_ASK:{';
    const result = await run();
    expect(result.success).toBe(false);
    expect(requests).toHaveLength(2);
    expect(requests[1].format.properties.developerDecisions).toBeDefined();
    for (const body of requests) expect(body.messages.at(-1).content).toContain(declaration);
}, 15000);

test.each(['import type {RenderOnLoadModule as R}', 'import {type RenderOnLoadModule as R}', 'import type * as api'])(
    '%s resolves the required alias before sending anything', async clause => {
        const alias = clause.includes('*') ? 'api.RenderOnLoadModule' : 'R';
        const content = clause + ' from "@anikitenko/fdo-sdk"; export let value: ' + alias + ';';
        withIndex(index => { delete index.authoringApi.typeGraph['type:public:RenderOnLoadHintKind']; });
        const result = await run({prompt: 'Repair ' + alias + ' and PluginMetadata.', workspaceFiles: [{path: '/index.ts', content}]});
        expect(result.error).toContain('RenderOnLoadHintKind');
        expect(requests).toHaveLength(0);
    });

test('an empty requirement list never treats the next heading as a missing contract', async () => {
    const result = await run({prompt: 'Repair the return type.'});
    expect(result.success).toBe(true);
    expect(requests).toHaveLength(2);
    expect(selections()[0].ok).toBe(true);
}, 30000);

test.each(['absent', 'invalid'])('unrelated repairs can proceed with an %s SDK manifest', async state => {
    withIndex(index => {
        if (state === 'absent') delete index.authoringApi;
        else index.authoringApi.schemaVersion = 'unsupported';
    });
    const content = 'export const value: number = "wrong";';
    const fixed = 'export const value: number = 1;';
    firstReply = JSON.stringify({path: '/index.ts', lines: [content]});
    secondReply = JSON.stringify({path: '/index.ts', lines: [fixed]});
    const result = await run({prompt: 'Repair the assignment.\n/index.ts:1:14 [8] Type string is not assignable to type number.',
        workspaceFiles: [{path: '/index.ts', content}]});
    expect(result.content).toContain(fixed);
    expect(result.success).toBe(true);
    expect(requests).toHaveLength(2);
}, 30000);

test('a failed searchable index cannot downgrade mandatory evidence to an empty request', async () => {
    jest.spyOn(knowledge, 'getCachedFdoSdkKnowledgeIndex').mockImplementation(() => { throw new Error('Index unavailable'); });
    const result = await run();
    expect(result.error).toContain('Required SDK evidence is missing');
    expect(requests).toHaveLength(0);
});

test.each([
    ['conflicting declaration', (api, ui) => { ui.declarationPath = 'dist/@types/ui/other.d.ts'; }],
    ['conflicting import kind', (api, ui) => { ui.importKind = 'type'; }],
    ['conflicting signature', (api, ui) => { ui.signatures = ['class DOM<T>']; }],
    ['conflicting dependency', (api, ui) => { ui.dependencies = []; }],
    ['unknown canonical import', api => { api.typeGraph['type:public:DOM'].importSpecifier = 'elsewhere'; }],
    ['missing nested contract', api => { delete api.typeGraph['type:public:DOMStyleMap']; }],
])('unqualified DOM with %s blocks inference', async (_, mutate) => {
    withIndex(index => {
        const api = index.authoringApi;
        mutate(api, api.symbols.find(item => item.id === 'sym:./ui:DOM'));
    });
    const result = await run({prompt: 'Correct the missing DOM import.',
        workspaceFiles: [{path: '/index.ts', content: 'export const dom = new DOM();'}]});
    expect(result.error).toMatch(/Required SDK evidence is missing/);
    expect(requests).toHaveLength(0);
}, 15000);
