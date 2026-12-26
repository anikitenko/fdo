/** @jest-environment node */
import {EventEmitter} from 'node:events';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {editorContextAccess} from '../../src/ipc/codingMemory';
import {repairContextFixture} from './fixtures/repairContext';
import {createInstalledSdkValidator} from '../../src/utils/sdk/installedSdkValidation';
import * as validation from '../../src/utils/ai/gateway/candidateValidation';
import {usageLedger} from '../../src/utils/ai/billing/ledger';
import {rateKey} from '../../src/utils/ai/billing/pricing';
import {destination} from '../../src/utils/ai/gateway/providerProfile';
import {revisionOf} from '../../src/utils/ai/gateway/repairHistory';
import {app, dialog, ipcMain} from 'electron';
import {settings} from '../../src/utils/persistence/store';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import * as knowledge from '../../src/utils/sdk/installedSdkKnowledge';
import fixture from '../fixtures/ai/workspace-unchanged-return-repair.json';

jest.mock('../../src/ipc/codingMemory', () => ({editorContextAccess: jest.fn()}));
jest.mock('electron', () => ({dialog: {showMessageBox: jest.fn()}, ipcMain: {handle: jest.fn()}, app: {isPackaged: false, getAppPath: () => process.cwd()}}));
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
    app.getVersion = () => '1.0';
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
    dialog.showMessageBox.mockReset();
    editorContextAccess.mockReset();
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

// Capture the host's atomic checkpoint at fetch, before any provider reply.
function guardedPlan(current = () => true, issueAttempt) {
    const workspaceId = 'dispatch-' + ++sequence;
    const file = join(temp, 'core-gateway', 'tasks', revisionOf(['editor', workspaceId]) + '.json');
    const gateway = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.GATEWAY_TASK)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    const event = {sender, senderFrame: {isDestroyed: () => false, detached: false, send(channel, message) {
        if (message.type === 'repair-guard') gateway({sender}, {...message, op: 'confirmRepairStep', valid: current(message.action)});
    }}};
    const prompt = 'Repair reported compiler diagnostics:\n' + fixture.diagnostics;
    return {
        file, saved: () => JSON.parse(readFileSync(file)).data,
        submit: resume => plan(event, {requestId: 'dispatch-' + ++sequence, assistantId: assistant.id,
            workspaceId, snapshot: 'test', workspaceFiles: workspaceFiles.filter(f => !f.path.includes('test.')),
            repairPaths: ['/index.ts'], prompt, repairTask: resume ? {resume} : {request: prompt, findings: []},
            issueAttempt, guardedRepair: true, repairPolicy: [{retry: true}]}),
    };
}

test.each([false, true])('an interrupted Ollama POST cannot be replayed on restore (lost issue token: %s)', async lost => {
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] :
        key === 'ai.codingRecoveryLimits' ? {maxRequests: 2} : fallback);
    let allowRetry = false;
    const task = guardedPlan(action => action !== 'retry' || allowRetry, lost ? 'linked-issue' : undefined);
    const mock = globalThis.fetch;
    let bytes;
    const sends = [];
    globalThis.fetch = async (url, init) => {
        if (String(url).endsWith('/api/chat')) {
            bytes ??= readFileSync(task.file);
            sends.push(init.body);
        }
        return mock(url, init);
    };
    firstReply = secondReply = '{}';
    await task.submit();
    const {data: {id, sequence, repair}} = JSON.parse(bytes);
    expect(repair.usage.requests).toBe(1);
    expect(repair.usage.inFlight).toBeDefined();
    writeFileSync(task.file, bytes);
    const original = sends[0];
    sends.length = 0;
    dialog.showMessageBox.mockResolvedValueOnce({response: 0});
    const stopped = await task.submit(lost ? undefined : {id, sequence});
    expect(sends.length).toBe(0);
    expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({defaultId: 0, cancelId: 0,
        detail: expect.stringMatching(/another charge/)}));
    expect(stopped.error).toMatch(/may have been charged/i);
    const pending = repair.usage.dispatch;
    expect(pending).toMatchObject({status: 'pending', step: '/index.ts', number: 1, input: Buffer.byteLength(original),
        output: 6144, route: expect.stringMatching(/^[a-f0-9]{64}$/), fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect(task.saved().repair.usage).toMatchObject({requests: 1, tokens: repair.usage.tokens,
        dispatch: {...pending, status: 'uncertain'}});
    let token = stopped.repairToken;
    if (lost) {
        const originalUrl = assistant.baseUrl;
        assistant.baseUrl = 'http://127.0.0.1:12345';
        try {
            const changed = await task.submit(token);
            expect(changed.error).toMatch(/destination/i);
            expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
            expect(sends.length).toBe(0);
            token = changed.repairToken;
        } finally { assistant.baseUrl = originalUrl; }
    }
    allowRetry = true;
    dialog.showMessageBox.mockResolvedValueOnce({response: 1});
    await task.submit(token);
    expect(sends).toEqual([original]);
    expect(task.saved().repair.usage).toMatchObject({requests: 2, dispatch: {status: 'completed', number: 2,
        fingerprint: pending.fingerprint, id: expect.not.stringMatching(pending.id)}});
}, 30000);

test.each([['local-only', 1], ['changed destination', 1], ['workspace revoked', 1], ['retry grant revoked', 1], ['smaller context', 1],
    ['exhausted', 1], ['tightened', 1], ['token ceiling', 1], ['unchanged', 2]])('OpenRouter native routing retry with %s sends %i POSTs', async (mode, count) => {
    const router = {...freeRouter, id: assistant.id, contextLength: 32768};
    const task = guardedPlan(action => !requests.length ||
        (mode !== 'workspace revoked' && !(action === 'retry' && mode === 'retry grant revoked')));
    settings.get.mockImplementation((key, fallback) => {
        if (key === 'ai.coding') {
            if (requests.length && mode === 'changed destination') return [{...router, model: 'another/model:free'}];
            if (requests.length && mode === 'smaller context') return [{...router, contextLength: 1024}];
            return [router];
        }
        if (key === 'ai.localOnly') return !!requests.length && mode === 'local-only';
        if (key === 'ai.codingRecoveryLimits' && mode === 'token ceiling' && requests.length)
            return {maxRequests: 2, maxTokens: requests[0].usage.tokens};
        if (key === 'ai.codingRecoveryLimits') return {maxRequests: mode === 'exhausted' || (mode === 'tightened' && requests.length) ? 1 : 2};
        return fallback;
    });
    rejectRouter(body => requests.push({model: JSON.parse(body).model, contract: body.includes('RenderOnLoadModule'),
        usage: task.saved().repair.usage, size: Buffer.byteLength(body)}));
    const result = await task.submit();
    expect(requests).toHaveLength(count);
    expect(result.success).toBe(false);
    for (const [i, request] of requests.entries()) {
        expect(request).toMatchObject({model: 'openrouter/free', contract: true,
            usage: {requests: i + 1, dispatch: {number: i + 1, status: 'pending', input: request.size}}});
    }
    expect(task.saved().repair.usage).toMatchObject({requests: count, transports: count - 1, dispatch: {status: 'completed', outcome: 'rejected'}});
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
}, 30000);

const freeRouter = {id: 'free', contextLength: 131072, provider: 'openrouter', model: 'openrouter/free', apiKey: 'test-only', defaultThinkingMode: 'off'};
function rejectRouter(onPost, status = 404) {
    const local = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        if (!String(url).includes('openrouter.ai')) return local(url, init);
        if (String(url).endsWith('/auth/key')) return Response.json({data: {label: 'test', usage: 0, limit: null, is_free_tier: true}});
        if (String(url).includes('/models')) return Response.json({data: [{id: 'openrouter/free',
            pricing: {prompt: '0', completion: '0'}, architecture: {input_modalities: ['text'], output_modalities: ['text']}}]});
        if (!String(url).endsWith('/chat/completions')) throw Error('Unexpected mock route');
        onPost(init.body);
        return Response.json({error: {message: status === 404 ? 'No endpoints found that can handle the requested parameters.' : 'Unavailable', code: status}}, {status});
    };
}

test('revoking the reviewer after its routing rejection prevents a second review POST', async () => {
    const posts = [];
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ?
        [assistant, {...freeRouter, disabled: !!posts.length}] : fallback);
    // Explicit zero rate lets the priced local task route to this free model.
    jest.replaceProperty(usageLedger, 'rates', {[rateKey(freeRouter.provider, freeRouter.model)]: {input: 0, output: 0}});
    // Only isolate local compilation. Use the real gateway, reviewer, adapter and HTTP body.
    jest.spyOn(validation, 'candidateValidator').mockReturnValue(async () => ({checks: [], errors: []}));
    rejectRouter(body => posts.push(body));
    const file = {path: '/view.ts', content: 'export const value = 1;'};
    firstReply = JSON.stringify({path: file.path, lines: ['export const value = 2;']});
    const result = await run({workspaceFiles: [file], repairPaths: [file.path], prompt: 'Update the view.', routing: {enabled: true, mode: 'reviewer',
        primary: destination(assistant), chain: [destination(freeRouter)]}});
    expect(requests).toHaveLength(1);
    expect(posts.length).toBe(1);
    expect(posts[0]).toContain('READ-ONLY REVIEW');
    expect(result.success).toBe(false);
}, 30000);

test.each(['memory disabled', 'learning revoked', 'unchanged'])('native retries revalidate one memory consent, %s', async mode => {
    const fingerprint = createInstalledSdkValidator(repairContextFixture().files).capabilities.fingerprint;
    const {files, intent, state, targets} = repairContextFixture(fingerprint);
    const posts = [];
    const revoked = mode !== 'unchanged';
    editorContextAccess.mockReturnValue({current: () => true, dispatch: jest.fn(), read: async () => ({...state,
        enabled: mode !== 'memory disabled' || !posts.length,
        capture: mode === 'learning revoked' && posts.length ? undefined : 'learning'})});
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [freeRouter] : fallback);
    rejectRouter(body => posts.push(body));
    let prompts = 0;
    const handler = channel => ipcMain.handle.mock.calls.find(([key]) => key === channel)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    const event = {sender, senderFrame: {isDestroyed: () => false, detached: false, send(channel, message) {
        if (!message.memoryConsent) return;
        prompts++;
        handler(AiCodingAgentChannels.ANSWER_DECISION)(event, {requestId: message.requestId,
            decisionId: message.decisionId, answers: ['Share this reference']});
    }}};
    const result = await handler(AiCodingAgentChannels.SMART_MODE)(event, {requestId: 'disable-learning',
        assistantId: freeRouter.id, prompt: intent, targetFilePath: targets[0], editorContext: {files, intent}});
    expect(prompts).toBe(1);
    expect(posts.length).toBe(revoked ? 1 : 2);
    for (const body of posts) expect(body).toContain('17 findings to zero');
    if (revoked) expect(result.error).toMatch(/memory permission expired/i);
}, 30000);

test('resume during staged validation rechecks the same candidate without sending or asking to resend', async () => {
    const task = guardedPlan();
    const checked = [];
    let bytes;
    jest.spyOn(validation, 'candidateValidator').mockReturnValue(async files => {
        bytes ??= readFileSync(task.file);
        checked.push(files);
        throw new Error('Interrupted local validator');
    });
    firstReply = JSON.stringify({path: '/index.ts', lines: corrected.split('\n')});
    await task.submit();
    expect(checked).toHaveLength(1);
    const {data: {id, sequence, repair}} = JSON.parse(bytes);
    expect(repair.flow.staged).toEqual(checked[0]);
    expect(repair.capturedDispatch).toBe(repair.usage.dispatch.id);
    expect(repair.usage.dispatch.outcome).toBe('response');
    expect(repair.usage).toMatchObject({activity: 'local', requests: 1, dispatch: {status: 'completed'}});
    writeFileSync(task.file, bytes);
    await task.submit({id, sequence});
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(checked).toEqual([repair.flow.staged, repair.flow.staged]);
    expect(requests).toHaveLength(1);
    expect(task.saved().repair.usage.requests).toBe(1);
}, 30000);

test.each([true, false])('fallback rechecks the live window after model lookup, shrunk=%s', async shrunk => {
    const fallback = {...assistant, model: 'backup-' + shrunk};
    let inspected = false;
    settings.get.mockImplementation((key, value) => key === 'ai.coding' ? [freeRouter,
        inspected && shrunk ? {...fallback, contextLength: 1024} : fallback] : value);
    const local = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        if (String(url).endsWith('/api/show')) inspected = true;
        return local(url, init);
    };
    const posts = [];
    rejectRouter(body => posts.push(body), 503);
    firstReply = 'Ready.';
    const smart = ipcMain.handle.mock.calls.find(([key]) => key === AiCodingAgentChannels.SMART_MODE)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
    const result = await smart(event, {requestId: 'fallback-' + shrunk, assistantId: freeRouter.id,
        routing: {enabled: true, mode: 'fallback', primary: destination(freeRouter), chain: [destination(fallback)]},
        prompt: 'Explain this view.'});
    expect(posts.length).toBe(1);
    expect(inspected).toBe(true);
    expect(requests.length).toBe(shrunk ? 0 : 1);
    expect(result.success).toBe(!shrunk);
}, 15000);

test('route classifier respects local-only revocation inside the adapter', async () => {
    const posts = [];
    settings.get.mockImplementation((key, value) => key === 'ai.coding' ? [freeRouter] :
        key === 'ai.localOnly' ? !!posts.length : value);
    rejectRouter(body => posts.push(body));
    const judge = ipcMain.handle.mock.calls.find(([key]) => key === AiCodingAgentChannels.ROUTE_JUDGE)[1];
    const result = await judge({}, {assistantId: freeRouter.id, prompt: 'Explain this view.'});
    expect(posts.length).toBe(1);
    expect(result.judge.available).toBe(false);
});

test('a dropped Ollama connection cannot trigger an automatic second POST in the running repair', async () => {
    const task = guardedPlan();
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] :
        key === 'ai.codingRecoveryLimits' ? {maxRequests: 2} : fallback);
    const local = globalThis.fetch;
    const sends = [];
    globalThis.fetch = async (url, init) => {
        if (!String(url).endsWith('/api/chat')) return local(url, init);
        sends.push(task.saved().repair.usage);
        throw Object.assign(new Error('socket reset after upload'), {code: 'ECONNRESET'});
    };
    const result = await task.submit();
    expect(result.success).toBe(false);
    expect(sends.length).toBe(1);
    expect(task.saved().repair.usage).toMatchObject({requests: 1, tokens: sends[0].tokens,
        dispatch: {...sends[0].dispatch, status: 'uncertain'}});
    dialog.showMessageBox.mockResolvedValueOnce({response: 0});
    await task.submit(result.repairToken);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(sends.length).toBe(1);
}, 15000);

test('a crash after the provider response but before candidate persistence cannot repeat the POST', async () => {
    let bytes;
    const task = guardedPlan(action => {
        if (action === 'read' && requests.length && !bytes) {
            bytes = readFileSync(task.file);
            return false;
        }
        return true;
    });
    firstReply = JSON.stringify({path: '/index.ts', lines: corrected.split('\n')});
    jest.spyOn(validation, 'candidateValidator').mockReturnValue(async () => { throw new Error('Unexpected validation'); });
    secondReply = firstReply;
    await task.submit();
    const {data: {id, sequence, repair}} = JSON.parse(bytes);
    expect(repair.flow.staged).toBeUndefined();
    expect(repair.usage.dispatch).toMatchObject({status: 'completed', outcome: 'response'});
    expect(repair.capturedDispatch).not.toBe(repair.usage.dispatch.id);
    expect(requests.length).toBe(1);
    writeFileSync(task.file, bytes);
    dialog.showMessageBox.mockResolvedValueOnce({response: 0});
    const stopped = await task.submit({id, sequence});
    expect(requests.length).toBe(1);
    expect(stopped.error).toMatch(/not saved|not captured/i);
    expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
        message: expect.stringMatching(/not saved/i), detail: expect.stringMatching(/another charge/i), defaultId: 0,
    }));
    expect(task.saved().repair.usage).toMatchObject({requests: 1, tokens: repair.usage.tokens,
        dispatch: {id: repair.usage.dispatch.id, status: 'completed'}});
}, 15000);

test('a confirmed routing rejection cannot settle the next disconnected POST', async () => {
    const task = guardedPlan();
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [{...freeRouter, id: assistant.id}] :
        key === 'ai.codingRecoveryLimits' ? {maxRequests: 3} : fallback);
    const sends = [];
    rejectRouter(() => {
        sends.push(task.saved().repair.usage);
        if (sends.length > 1) throw Object.assign(new Error('socket reset after upload'), {code: 'ECONNRESET'});
    });
    const result = await task.submit();
    expect(result.success).toBe(false);
    expect(sends).toHaveLength(2);
    expect(sends[0].dispatch.id).not.toBe(sends[1].dispatch.id);
    expect(task.saved().repair.usage).toMatchObject({requests: 2, tokens: sends[1].tokens,
        dispatch: {...sends[1].dispatch, status: 'uncertain'}});
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
}, 15000);

test('a terminal output limit permits the authorized compact retry', async () => {
    const local = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        const response = await local(url, init);
        if (!String(url).endsWith('/api/chat') || requests.length !== 1) return response;
        return Response.json({...await response.json(), done_reason: 'length'});
    };
    const smart = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.SMART_MODE)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    secondReply = 'The view renders the plugin.';
    const result = await smart({sender, senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}},
        {assistantId: assistant.id, requestId: 'output-' + ++sequence, prompt: 'Explain the view.'});
    expect(result.success).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.at(-1).content).toContain('OUTPUT-LIMIT RECOVERY');
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
}, 15000);
