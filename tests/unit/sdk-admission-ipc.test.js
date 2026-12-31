/** @jest-environment node */
import {copyMemorySdk, escapeSdkFile, nestedWildcard} from '../helpers/installedMemorySdk';
import * as runtimeBundle from '../../src/utils/plugins/runtime/pluginRuntimeBundle';
import {captureDependencies} from '../../src/utils/persistence/memoryDependencies';
import {EventEmitter} from 'node:events';
import fs, {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {editorContextAccess} from '../../src/ipc/codingMemory';
import {registrations, sender as invoiceSender, shadowed} from './fixtures/lexicalInvoice';
import {repairContextFixture} from './fixtures/repairContext';
import * as installedSdk from '../../src/utils/sdk/installedSdkValidation';
import * as validation from '../../src/utils/ai/gateway/candidateValidation';
import {usageLedger} from '../../src/utils/ai/billing/ledger';
import {rateKey} from '../../src/utils/ai/billing/pricing';
import {destination} from '../../src/utils/ai/gateway/providerProfile';
import {runPluginWorkspaceTests} from '../../src/utils/plugins/runtime/pluginTestRunner';
import {publishingFixture} from '../helpers/publishingFixture';
import {proposalRevision, workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {parseAiWorkspacePlanResponse} from '../../src/components/editor/utils/aiCodingAgentPlanResponse';
import {install, roseContract} from '../fixtures/plugin-issues/private-contracts.cjs';
import {revisionOf} from '../../src/utils/ai/gateway/repairHistory';
import {app, dialog, ipcMain} from 'electron';
import {settings} from '../../src/utils/persistence/store';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import {buildSdkEvidence} from '../../src/utils/ai/generation/codingEvidence';
import * as knowledge from '../../src/utils/sdk/installedSdkKnowledge';
import fixture from '../fixtures/ai/workspace-unchanged-return-repair.json';

jest.mock('../../src/ipc/pluginIssues', () => ({boundGatewayWorkspace: () => ({generation:'unit-editor'})}));
jest.mock('../../src/ipc/codingMemory', () => ({editorContextAccess: jest.fn()}));
jest.mock('electron', () => ({dialog: {showMessageBox: jest.fn()}, ipcMain: {handle: jest.fn()}, app: {isPackaged: false, getAppPath: () => process.cwd()}}));
// CI runs unit tests before packaging the desktop app.
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: jest.fn(() => require('node:fs').realpathSync('node_modules')),
    ensureExecutableEsbuildBinary: () => {},
    loadHostEsbuild: () => require('esbuild'),
}));
jest.mock('../../src/ipc/plugin', () => ({
    buildUsingEsbuild: files => require('esbuild').transform(files['/logic.ts'], {loader:'ts'}),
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
    runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(fs.realpathSync('node_modules'));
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
function guardedPlan(current = () => true, issueAttempt, direct = false) {
    const fix = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.FIX_CODE)[1];
    const workspaceId = 'dispatch-' + ++sequence;
    const file = join(temp, 'core-gateway', 'tasks', revisionOf(['editor',workspaceId,'unit-editor',...(issueAttempt ? ['attempt',issueAttempt] : [])]) + '.json');
    const gateway = ipcMain.handle.mock.calls.find(([channel]) => channel === AiCodingAgentChannels.GATEWAY_TASK)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    const event = {sender, senderFrame: {isDestroyed: () => false, detached: false, send(channel, message) {
        if (message.type === 'repair-guard') gateway({sender}, {...message, op: 'confirmRepairStep', valid: current(message.action)});
    }}};
    const prompt = 'Repair reported compiler diagnostics:\n' + fixture.diagnostics;
    return {
        file, saved: () => JSON.parse(readFileSync(file)).data,
        submit: (resume, attempt = issueAttempt) => (direct ? fix : plan)(event, {
            ...(direct && {targetFilePath:'/index.ts', code:source, language:'typescript', error:prompt}),
            requestId: 'dispatch-' + ++sequence, assistantId: assistant.id,
            workspaceId, snapshot: 'test', workspaceFiles: workspaceFiles.filter(f => !f.path.includes('test.')),
            repairPaths: ['/index.ts'], prompt, repairTask: resume ? {resume} : {request: prompt, findings: []},
            issueAttempt:attempt, guardedRepair: true, repairPolicy: [{retry: true}]}),
    };
}

test.each([[false,false],[true,false],[false,true]])('an interrupted Ollama POST cannot be replayed on restore (lost issue token: %s, direct: %s)', async (lost,direct) => {
    settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [assistant] :
        key === 'ai.codingRecoveryLimits' ? {maxRequests: 2} : fallback);
    let allowRetry = false;
    const task = guardedPlan(action => action !== 'retry' || allowRetry, lost ? 'linked-issue' : undefined,direct);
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
    if (lost) {
        const other = await task.submit(undefined,'another-attempt');
        expect(other.repairToken.id).not.toBe(id);
        expect(sends).toHaveLength(1);
        expect(readFileSync(task.file)).toEqual(bytes);
        sends.length = 0;
    }
    dialog.showMessageBox.mockResolvedValueOnce({response: 0});
    const stopped = await task.submit(lost ? undefined : {id, sequence});
    expect(sends.length).toBe(0);
    expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({defaultId: 0, cancelId: 0,
        detail: expect.stringMatching(/another charge/)}));
    expect(stopped.error).toMatch(/may have been charged/i);
    const pending = repair.usage.dispatch;
    expect(pending).toMatchObject({status: 'pending', step: '/index.ts', number: 1, input: Buffer.byteLength(original),
        output: direct ? expect.any(Number) : 6144, route: expect.stringMatching(/^[a-f0-9]{64}$/), fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/)});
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
    const fingerprint = installedSdk.createInstalledSdkValidator(repairContextFixture().files).capabilities.fingerprint;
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

test.each([false,true])('staged validation resumes without a resend (direct: %s)', async direct => {
    const task = guardedPlan(undefined,undefined,direct);
    const checked = [];
    let bytes;
    jest.spyOn(validation, 'candidateValidator').mockReturnValue(async files => {
        bytes ??= readFileSync(task.file);
        checked.push(files);
        throw new Error('Interrupted local validator');
    });
    firstReply = JSON.stringify({path: '/index.ts', ...(direct ? {content:corrected} : {lines:corrected.split('\n')})});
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

// Use the real IPC handlers, persisted host checkpoints, validator and Node
// workspace test runner. The provider is scripted only at the HTTP boundary.
const logic = n => 'export function add(i:number, b:number) { return i <= '+n+' ? i+b : 0; }';
const protectedRows = Array.from({length:16}, (_,i) => ({file:'/proof.test.ts', name:'sum '+(i+1), passed:true}));
const proof = ["import test from 'node:test';import assert from 'node:assert/strict';import {add} from './logic';",
    ...protectedRows.map(({name},i)=>"test('"+name+"',()=>assert.equal(add("+(i+1)+",1),"+(i+2)+"));")].join('\n');
const requirements = {requiredInteractionPaths:[], requiredTestRuns:[]};

function protectedRepair(replies, {retry=true, issueAttempt, routing, choose, direct=false, selection, target='/logic.ts', authorize=()=>true}={}) {
    const fix=ipcMain.handle.mock.calls.find(([channel])=>channel===AiCodingAgentChannels.FIX_CODE)[1];
    const workspaceId='protected-'+ ++sequence;
    const gateway=ipcMain.handle.mock.calls.find(([channel])=>channel===AiCodingAgentChannels.GATEWAY_TASK)[1];
    const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
    const event={sender,senderFrame:{isDestroyed:()=>false,detached:false,send(channel,message) {
        if (message.comparison && choose) {
            const answer=ipcMain.handle.mock.calls.find(([channel])=>channel===AiCodingAgentChannels.ANSWER_DECISION)[1];
            answer(event,{requestId:message.requestId,decisionId:message.decisionId,answers:[choose(message)]});
        }
        if (message.type==='repair-guard') {
            const answer=authorize(message.action);
            gateway({sender},{...message,op:'confirmRepairStep',valid:answer===true,paused:answer==='pause'});
        }
    }}};
    const prompt='Fix the addition function in /logic.ts. Preserve all passing tests.';
    const files=Object.entries({...publishingFixture(),'logic.ts':logic(9),'proof.test.ts':proof})
        .map(([name,content])=>({path:'/'+name,content}));
    const context={workspaceId,workspaceFiles:files,snapshot:'before',repairPolicy:[{retry,
        ...(routing && {mode:routing.mode,secondary:freeRouter.id})}]};
    const file=join(temp,'core-gateway','tasks',revisionOf(['editor',workspaceId,'unit-editor',...(issueAttempt ? ['attempt',issueAttempt] : [])])+'.json');
    const saved=()=>JSON.parse(readFileSync(file)).data;
    const sends=[];
    const local=globalThis.fetch;
    globalThis.fetch=async(url,init)=>{
        if (!String(url).endsWith('/api/chat')) return local(url,init);
        sends.push(saved().repair.usage.dispatch);
        const content=replies.shift();
        if (!content) throw new Error('Unexpected provider request');
        firstReply=secondReply=JSON.stringify({path:target,lines:[content]});
        return local(url,init);
    };
    return {saved,bytes:()=>readFileSync(file),context,sends,command:args=>gateway(event,{...context,...args}),
        submit:(resume,extra={})=>(direct ? fix : plan)(event,{...context,
            ...(direct && {targetFilePath:target,code:selection || logic(9),language:'typescript',error:prompt}),
            requestId:'protected-'+ ++sequence,assistantId:assistant.id,
            prompt,repairPaths:[target],guardedRepair:true,routing,issueAttempt,
            repairTask:resume ? {resume} : {request:prompt,findings:[]},...extra})};
}

// Fail the rename, after validation and fsync but before the new envelope
// becomes visible. Read both revisions from disk, independently of the IPC reply.
function failPublication(matches) {
    const rename=fs.renameSync;
    const fault={};
    jest.spyOn(fs,'renameSync').mockImplementation((from,to)=>{
        if (!fault.next && to.includes('core-gateway')) {
            const next=JSON.parse(readFileSync(from)).data;
            if (matches(next.repair)) {
                fault.next=next;
                fault.previous=JSON.parse(readFileSync(to)).data;
                throw Object.assign(new Error('Storage full'),{code:'ENOSPC'});
            }
        }
        return rename(from,to);
    });
    return fault;
}

test.each([true,false])('an unsent reservation can be retried after reopening (direct: %s)',async direct=>{
    settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [assistant] :
        key==='ai.codingRecoveryLimits' ? {maxRequests:1} : fallback);
    const task=protectedRepair([logic(16)],{direct,issueAttempt:direct?undefined:'unsent'});
    const fault=failPublication(r=>r.usage?.dispatch?.status==='pending');
    const failed=await task.submit();
    expect(failed.success).toBe(false);
    expect(fault.next.repair.usage.requests).toBe(1);
    expect(task.sends).toEqual([]);
    expect(task.saved().repair.usage).toEqual(fault.previous.repair.usage);
    expect(task.saved().repair.usage).toMatchObject({requests:0,tokens:0,admissions:[],started:[]});
    const result=await task.submit(direct ? failed.repairToken : undefined);
    expect(result.repairReport.phase).toBe('ready');
    expect(task.sends).toHaveLength(1);
    expect(task.saved().repair.usage.dispatch).toMatchObject({id:task.sends[0].id,status:'completed',number:1});
    expect(task.sends[0].id).not.toBe(fault.next.repair.usage.dispatch.id);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
},30000);

test.each([[true,'ready'],[false,'ready'],[false,'recover']])(
    'direct=%s failed %s publication rechecks staged bytes without a second send',async(direct,phase)=>{
    const proposed=logic(phase==='ready'?16:13);
    const task=protectedRepair([proposed],{direct,issueAttempt:direct?undefined:'lost-publication'});
    const fault=failPublication(r=>r.flow?.phase===phase);
    const failed=await task.submit();
    expect(failed.success).toBe(false);
    const saved=task.saved();
    expect(saved).toEqual(fault.previous);
    expect(saved.sequence+1).toBe(fault.next.sequence);
    const staged=[{path:'/logic.ts',content:proposed}];
    expect(saved.repair).toMatchObject({paths:['/logic.ts'],pending:[],capturedDispatch:task.sends[0].id,
        flow:{phase:'validate',staged,stagedRevision:workspaceRevision(staged),response:{id:task.sends[0].id}}});
    const result=await task.submit(direct ? failed.repairToken : undefined);
    const resumed=task.saved();
    expect(resumed.id).toBe(saved.id);
    expect(task.sends).toHaveLength(1);
    expect(resumed.repair.usage.dispatch).toEqual(saved.repair.usage.dispatch);
    expect(resumed.repair.usage.requests).toBe(1);
    expect(resumed.repair.history.total).toBe(1);
    expect(resumed.repair.history.best.candidate).toBe(fault.next.repair.history.best.candidate);
    expect(resumed.repair.history.best.files).toEqual(staged);
    expect(resumed.repair.applying).toBe(false);
    if(phase==='ready') expect(result.repairReport.phase).toBe('ready');
    else expect(resumed.repair.flow.phase).not.toBe('ready');
},30000);

test('failed ready publication preserves the earlier measured candidate and exact correction',async()=>{
    const task=protectedRepair([logic(13),logic(16)],{issueAttempt:'two-rounds'});
    const fault=failPublication(r=>r.flow?.phase==='ready');
    expect((await task.submit()).success).toBe(false);
    const prior=task.saved();
    expect(prior).toEqual(fault.previous);
    expect(prior.repair.history.total).toBe(1);
    expect(prior.repair.history.best.files[0].content).toBe(logic(13));
    expect(prior.repair.flow.staged[0].content).toBe(logic(16));
    expect(prior.repair.capturedDispatch).toBe(task.sends[1].id);
    expect((await task.submit()).repairReport.phase).toBe('ready');
    const {usage,history}=task.saved().repair;
    expect(usage.requests).toBe(2);
    expect(task.sends).toHaveLength(2);
    expect(history.total).toBe(2);
    expect(history.attempts[0]).toEqual(prior.repair.history.attempts[0]);
    expect(history.attempts.map(a=>a.response.id)).toEqual(task.sends.map(d=>d.id));
    expect(history.best.candidate).toBe(fault.next.repair.history.best.candidate);
    expect(history.best.files[0].content).toBe(logic(16));
},30000);

test('legacy receipts grant no authority until the owning saved review reissues its receipt',async()=>{
    const issueAttempt='legacy-review';
    const task=protectedRepair([logic(16)],{issueAttempt});
    const result=await task.submit();
    const {presented,independent}=result.repairReport;
    const args={op:'checkIndependent',issueAttempt,proposal:task.saved().repair.completed,requirements,
        results:protectedRows,reviewRevision:presented.revision};
    const {workspaceId}=task.context;
    const directory=join(temp,'verification-receipts');
    const file=join(directory,revisionOf(['repair-v2',workspaceId,'unit-editor',result.repairToken.id,issueAttempt])+'.json');
    const {owner,...old}=JSON.parse(readFileSync(file));
    expect(old.report).toEqual(independent);
    fs.unlinkSync(file);
    writeFileSync(join(directory,revisionOf([workspaceId,issueAttempt])+'.json'),JSON.stringify(old));
    expect(task.command(args).success).toBe(false);
    const reopened=await task.submit();
    expect(reopened.repairReport.presented.revision).toBe(presented.revision);
    expect(JSON.parse(readFileSync(file)).owner).toEqual(owner);
    expect(task.command(args).success).toBe(true);
    expect(task.sends).toHaveLength(1);
    expect(task.command({op:'retire',issueAttempt,token:reopened.repairToken}).success).toBe(true);
    expect(task.command(args).success).toBe(false);
},30000);

test('protected repair retains the baseline after a first regression and a restart',async()=>{
    const task=protectedRepair([logic(6),logic(16)],{retry:false});
    const result=await task.submit();
    expect(result.error).toMatch(/no safe draft/i);
    expect(task.saved().repair.history.attempts[0].verdict).toBe('regressed');
    expect(task.saved().repair.completed).toEqual([]);
    expect(task.sends).toHaveLength(1);
    const again=await task.submit(result.repairToken);
    expect(again.error).toMatch(/no safe draft/i);
    expect(task.sends).toHaveLength(1);
    expect(JSON.stringify(task.saved())).not.toContain(logic(6));
    expect(task.command({op:'apply',token:again.repairToken,proposal:[{path:'/logic.ts',content:logic(6)}],requirements}).success).toBe(false);
    const fresh=await task.submit();
    expect(fresh.repairReport?.phase).toBe('ready');
    expect(fresh.repairToken.id).not.toBe(result.repairToken.id);
    expect(task.sends).toHaveLength(2);
},30000);

test.each([logic(6), logic(16).replace('i <= 16','i !== 1')])(
    'protected repair restores the strongest draft after %s and binds Apply to the reviewed revision',async rejected=>{
    const task=protectedRepair([logic(13),rejected,logic(15),logic(16)]);
    const result=await task.submit();
    const {repair}=task.saved();
    expect(repair.history?.attempts.map(row=>row.verdict)).toEqual(['improved','regressed','improved','improved']);
    expect(result.repairReport.phase).toBe('ready');
    const proposal=parseAiWorkspacePlanResponse(result.content).files;
    expect(proposal[0].content).toBe(logic(16));
    expect(repair.flow.presented.candidate).toBe(proposalRevision(proposal,requirements));
    expect(repair.flow.presented.response.revision).toBe(workspaceRevision(proposal));
    const {presented, independent}=repair.flow;
    const attempts=repair.history.attempts;
    expect(independent).toMatchObject({status:'skipped', reason:'absent'});
    expect(attempts.map(a=>a.executed.filter(([,pass])=>pass).length)).toEqual([13,rejected===logic(6)?6:15,15,16]);
    expect(attempts[2].parent).toBe(attempts[0].id);
    expect(attempts.map(a=>a.response.id)).toEqual(task.sends.map(d=>d.id));
    expect(attempts.map(a=>a.response.revision)).toEqual([logic(13),rejected,logic(15),logic(16)]
        .map(content=>workspaceRevision([{path:'/logic.ts',content}])));
    expect(presented.attempt).toBe(attempts[3].id);
    expect(repair.capturedDispatch).toBe(presented.response.id);
    expect(repair.completed[0].content).toBe(logic(16));
    expect(JSON.stringify(repair)).not.toContain(rejected);
    expect(repair.usage.requests).toBe(4);
    expect(task.sends).toHaveLength(4);
    expect(repair.applying).toBe(false);
    const {workspaceFiles}=task.context;
    const {results}=await runPluginWorkspaceTests(Object.fromEntries([...workspaceFiles,...proposal].map(f=>[f.path,f.content])));
    const input={proposal,requirements,reviewRevision:presented.revision,results};
    let token=result.repairToken;
    const step=(op,extra={})=>{
        const reply=task.command({...input,token,op,...extra});
        expect(reply.error).toBeUndefined();
        token=reply.value;
    };
    step('resume');
    step('validate');
    for (const check of ['types','build','tests']) step('passed',{check});
    const changed=path=>workspaceFiles.map(f=>f.path===path ? {...f,content:f.content+'\n// changed'} : f);
    for (const extra of [
        {proposal:[{path:'/logic.ts',content:rejected}]},
        {workspaceFiles:changed('/logic.ts')}, {workspaceFiles:changed('/proof.test.ts')},
        {workspaceFiles:[...workspaceFiles,{path:'/SKILL.md',content:'New guide'}]},
        {requirements:{...requirements,requiredTestRuns:['another']}},
        {repairPolicy:[{retry:false}]}, {reviewRevision:attempts[0].candidate},
        {results:results.slice(1)}, {results:[{...results[0],passed:false},...results.slice(1)]},
    ]) expect(task.command({...input,token,op:'apply',...extra}).success).toBe(false);
    const changedSdk=jest.spyOn(installedSdk,'createInstalledSdkValidator')
        .mockReturnValue({capabilities:{fingerprint:'other-sdk'}});
    try { expect(task.command({...input,token,op:'apply'}).success).toBe(false); }
    finally { changedSdk.mockRestore(); }
    expect(task.saved().repair.applying).toBe(false);
    step('apply');
    expect(task.saved().repair).toMatchObject({applying:true,approvedRevision:presented.revision,usage:repair.usage});
    expect(task.command({...input,token,op:'apply'}).success).toBe(false);
    expect(task.sends).toHaveLength(4);
},45000);

test.each([false,true])('protected repair cannot substitute visible passes for a failed independent contract (direct: %s)',async direct=>{
    const task=protectedRepair([logic(16)],{direct,retry:false});
    install(temp,task.context.workspaceId,roseContract());
    const result=await task.submit();
    const {repair}=task.saved();
    const item=repair.history.attempts[0];
    expect(item.executed.every(([,ok])=>ok)).toBe(true);
    expect(item.independent).toMatchObject({status:'failed',reason:'measured'});
    expect(repair.flow.rejected).toMatchObject({candidate:item.candidate,independent:item.independent});
    expect(repair.completed).toEqual([]);
    const again=await task.submit(result.repairToken);
    expect(again.success).toBe(false);
    expect(task.command({op:'validate',token:again.repairToken,proposal:[{path:'/logic.ts',content:logic(16)}],requirements}).success).toBe(false);
    expect(task.sends).toHaveLength(1);
},30000);

test.each(['unavailable','budget'])('protected repair cannot bypass an %s reviewer',async mode=>{
    const posts=[];
    const routing={enabled:true,mode:'reviewer',primary:destination(assistant),chain:[destination(freeRouter)]};
    const task=protectedRepair([logic(16)],{routing});
    settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [assistant,freeRouter] :
        key==='ai.codingRecoveryLimits' && mode==='budget' && task.sends.length ? {maxRequests:1} : fallback);
    jest.replaceProperty(usageLedger,'rates',{[rateKey(freeRouter.provider,freeRouter.model)]:{input:0,output:0}});
    rejectRouter(body=>posts.push(body),503);
    const result=await task.submit();
    const saved=task.saved().repair;
    expect(saved.flow.phase).toBe('blocked');
    expect(saved.flow.reason).toBe(mode==='budget'?'budget':'checks');
    const again=await task.submit(result.repairToken);
    expect(again.repairReport.phase).toBe('blocked');
    expect(again.repairReport.presented).toBeUndefined();
    expect(saved.completed).toEqual([]);
    expect(saved.history.best).toBeNull();
    expect(saved.history.attempts[0].verdict).toBe('blocked');
    for (const op of ['validate','apply']) expect(task.command({op,token:again.repairToken,
        proposal:[{path:'/logic.ts',content:logic(16)}],requirements}).success).toBe(false);
    expect(posts).toHaveLength(mode==='budget'?0:1);
    expect(task.sends).toHaveLength(1);
    expect(task.saved().repair.usage.requests).toBe(1+posts.length);
},30000);

test('protected repair binds a queued manual review to the exact attempt even without an installed contract',async()=>{
    const issueAttempt='linked-approval';
    const task=protectedRepair([logic(16)],{issueAttempt});
    const result=await task.submit();
    expect(result.repairReport.phase).toBe('ready');
    const {presented,independent}=result.repairReport;
    expect(independent.status).toBe('skipped');
    const proposal=task.saved().repair.completed;
    const args={op:'checkIndependent',issueAttempt,proposal,requirements,results:protectedRows,reviewRevision:presented.revision};
    expect(task.command(args).success).toBe(true);
    for (const change of [{issueAttempt:'another'}, {reviewRevision:'f'.repeat(64)}, {results:protectedRows.slice(1)},
        {proposal:[{path:'/logic.ts',content:logic(15)}]}, {repairPolicy:[{retry:false}]}]) {
        expect(task.command({...args,...change}).success).toBe(false);
    }
    // Closing after Apply requires the exact resulting workspace. Undo cannot reuse it.
    const applied=task.context.workspaceFiles.map(file=>proposal.find(item=>item.path===file.path) || file);
    expect(task.command({...args,proposal:undefined,workspaceFiles:applied}).success).toBe(true);
    expect(task.command({...args,proposal:undefined}).success).toBe(false);
    install(temp,task.context.workspaceId,roseContract());
    expect(task.command(args).success).toBe(false);
    expect(task.sends).toHaveLength(1);
},30000);

test.each([false,true])('consensus binds the selected primary to the completed comparison and reopens without sending (direct: %s)',async direct=>{
    const peer={...assistant,id:'peer',model:'second'};
    const routing={enabled:true,mode:'consensus',primary:destination(assistant),chain:[destination(peer)]};
    const choose=jest.fn(message=>message.questions[0].options[0]);
    const task=protectedRepair([logic(16)],{direct,routing,choose});
    settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [assistant,peer] : fallback);
    const local=globalThis.fetch;
    const comparisons=[];
    globalThis.fetch=async(url,init)=>{
        if (!String(url).endsWith('/api/chat') || JSON.parse(init.body).model!==peer.model) return local(url,init);
        comparisons.push(task.saved().repair);
        const content=JSON.stringify({files:[{path:'/logic.ts',content:logic(17)}]});
        return Response.json({message:{role:'assistant',content},done:true,done_reason:'stop'});
    };
    const result=await task.submit();
    expect(result.error).toBeUndefined();
    expect(choose).toHaveBeenCalledTimes(1);
    const proposal=[{path:'/logic.ts',content:logic(16)}];
    const {presented}=result.repairReport;
    expect(comparisons[0].completed).toEqual([]);
    expect(presented.response).toEqual({id:comparisons[0].usage.dispatch.id,revision:workspaceRevision(proposal)});
    expect(task.saved()).toMatchObject({answers:[],repair:{questions:[],completed:proposal,applying:false,
        capturedDispatch:presented.response.id,usage:{requests:2}}});
    const again=await task.submit(result.repairToken);
    expect(again.repairReport.presented).toEqual(presented);
    const validate={op:'validate',proposal,requirements,token:again.repairToken,reviewRevision:presented.revision};
    for (const change of [{proposal:[{path:'/logic.ts',content:logic(17)}]}, {reviewRevision:'f'.repeat(64)},
        {repairPolicy:[{mode:'consensus',secondary:'different'}]}, {snapshot:'other'}]) {
        expect(task.command({...validate,...change}).success).toBe(false);
    }
    expect(task.command(validate).success).toBe(true);
    expect(task.sends).toHaveLength(1);
    expect(comparisons).toHaveLength(1);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
},30000);

test.each([false,true])('protected repair keeps reviewer and author dispatches distinct through restart (direct: %s)',async direct=>{
    const peer={...assistant,id:'review',model:'review-model'};
    const routing={enabled:true,mode:'reviewer',primary:destination(assistant),chain:[destination(peer)]};
    const task=protectedRepair([logic(16)],{direct,routing});
    settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [assistant,peer] : fallback);
    const local=globalThis.fetch;
    const reviews=[];
    globalThis.fetch=async(url,init)=>{
        if (!String(url).endsWith('/api/chat') || JSON.parse(init.body).model!==peer.model) return local(url,init);
        reviews.push(task.saved().repair);
        return Response.json({message:{role:'assistant',content:'{"findings":[]}'},done:true,done_reason:'stop'});
    };
    const result=await task.submit();
    expect(result.repairReport?.phase).toBe('ready');
    expect(reviews[0].completed).toEqual([]);
    const {presented,reviewer}=result.repairReport;
    expect(presented.response.id).toBe(task.sends[0].id);
    expect(reviewer).toEqual({id:reviews[0].usage.dispatch.id,revision:presented.revision});
    expect(task.saved().repair).toMatchObject({usage:{requests:2},capturedDispatch:reviewer.id,applying:false});
    const again=await task.submit(result.repairToken);
    expect(again.repairReport.presented).toEqual(presented);
    expect(task.command({op:'validate',proposal:task.saved().repair.completed,token:again.repairToken,
        requirements,reviewRevision:presented.revision}).success).toBe(true);
    expect(task.sends).toHaveLength(1);
    expect(reviews).toHaveLength(1);
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
},30000);

test.each([true,false])('protected repair distinguishes a measured independent pass from an unsupported scope, matches=%s',async matches=>{
    const task=protectedRepair([logic(16)],{retry:false});
    const suite={...roseContract(),path:matches?'/logic.ts':'/another.ts',
        criteria:[{name:'Additional sum',kind:'boundary',cases:[[[14,12],26]]}]};
    install(temp,task.context.workspaceId,suite);
    const result=await task.submit();
    const {repair}=task.saved();
    const item=repair.history.attempts[0];
    const input={op:'validate',token:result.repairToken,proposal:[{path:'/logic.ts',content:logic(16)}],
        requirements,reviewRevision:repair.flow.presented?.revision};
    if (matches) {
        expect(item.independent).toMatchObject({status:'passed',reason:'measured',
            baseline:workspaceRevision(task.context.workspaceFiles),
            staged:workspaceRevision(task.context.workspaceFiles.map(f=>f.path==='/logic.ts'?input.proposal[0]:f))});
        expect(repair.flow.phase).toBe('ready');
        const validation=task.command(input);
        expect(validation.success).toBe(true);
        install(temp,task.context.workspaceId,{...suite,seed:suite.seed+1});
        expect(task.command({...input,token:validation.value,op:'apply',results:protectedRows}).error).toMatch(/stale|changed/i);
    } else {
        expect(item.independent).toMatchObject({status:'skipped',reason:'outside'});
        expect(repair.flow.phase).not.toBe('ready');
        expect(repair.completed).toEqual([]);
        expect(task.command(input).success).toBe(false);
    }
    expect(task.sends).toHaveLength(1);
    expect(task.saved().repair.applying).toBe(false);
},30000);

test.each([false, true])(
    'invoice sender receives the intact validator on the encoded Ollama request, staged=%s',
    async (staged) => {
        const adapter =
            'export function accept({payload}: {payload: unknown}) { return typeof payload === "string" && payload.startsWith("invoice:"); }';
        const sender = 'export function send(id:string){ return {payload:id}; }';
        const updated = sender.replace('payload:id', 'payload:"invoice:" + id');
        const repairPaths = staged ? ['/adapter.ts', '/sender.ts'] : ['/sender.ts'];
        secondReply = JSON.stringify({path: '/sender.ts', lines: [updated]});
        firstReply = staged ? JSON.stringify({path: '/adapter.ts', lines: [adapter]}) : secondReply;
        const result = await run({
            prompt: 'Repair the sender to match the receiver payload format. Preserve public interfaces.',
            repairPaths,
            workspaceFiles: [
                {path: '/sender.ts', content: sender},
                {path: '/adapter.ts', content: staged ? adapter.replace('invoice:', 'outdated:') : adapter},
                {path: '/unrelated.ts', content: 'export function unrelated() { let parsed: unknown; return parsed; }'},
            ],
        });
        expect(result.error).toBeUndefined();
        expect(requests).toHaveLength(repairPaths.length);
        const body = requests.at(-1);
        const bytes = Buffer.byteLength(JSON.stringify(body));
        expect(Math.ceil(bytes / 3) + 6144).toBeLessThanOrEqual(32768);
        console.log('Invoice encoded', bytes, JSON.stringify(selections()));
        expect(body.options).toMatchObject({num_ctx: 32768, num_predict: 6144});
        expect(body.messages.at(-1).content).toContain(JSON.stringify(['/adapter.ts', adapter]));
        expect(body.messages.at(-1).content).not.toContain('let parsed: unknown;');
        expect(result.content).toContain(updated);
        expect(body.messages.at(-1).content).not.toContain('outdated:');
        expect([...result.content.matchAll(/^### File: (.+)$/gm)].map((match) => match[1])).toEqual(repairPaths);
    },
);

test('an explicitly required DOM contract is complete on the wire or stops before transport', async () => {
    const content = 'import {DOM} from "@anikitenko/fdo-sdk"; export const builder = new DOM();';
    const input = {
        prompt: 'Repair DOM and preserve createClassFromStyle.',
        workspaceFiles: [{path: '/index.ts', content}],
    };
    firstReply = JSON.stringify({path: '/index.ts', lines: [content.replace('builder', 'renderer')]});
    const result = await run(input);
    expect(result.error).toBeUndefined();
    expect(requests).toHaveLength(1);
    const evidence = requests[0].messages.at(-1).content;
    const dom = buildSdkEvidence(knowledge.getCachedFdoSdkKnowledgeIndex(), {
        source: content,
        prompt: input.prompt,
    }).blocks.find((block) => block.id === 'sym:.:DOM');
    expect(dom).toMatchObject({selection: 'required', complete: true});
    expect(evidence).toContain(dom.text);
    expect(selections()[0].selectedContracts).toContain('sym:.:DOM');
    expect(evidence).toContain('createClassFromStyle(styleObj: DOMStyleMap): string;');
    expect(evidence).toContain('export interface DOMOptions {');
    expect(evidence).toContain('export interface DOMStyleMap {');
    requests.length = 0;
    const tooLarge = await run({
        ...input,
        workspaceFiles: [{path: '/index.ts', content: content + '/*' + 'x'.repeat(38000) + '*/'}],
    });
    console.log('Required DOM admission', JSON.stringify(selections()));
    expect(tooLarge.error).toMatch(/cannot fit/);
    expect(selections().at(-1)).toMatchObject({
        ok: false,
        reason: 'required-evidence-exceeds-context',
        selectedContracts: ['sym:.:DOM'],
        omittedContracts: [],
        responseTokens: 6144,
        contextTokens: 32768,
    });
    expect(requests).toHaveLength(0);
}, 30000);

test('an oversized runtime payload contract cannot be silently omitted before transport', async () => {
    const result = await run({
        prompt: 'Repair the sender to match the receiver payload format.',
        repairPaths: ['/sender.ts'],
        workspaceFiles: [
            {path: '/sender.ts', content: 'export function send(id:string){ return {payload:id}; }'},
            {
                path: '/adapter.ts',
                content:
                    'export function receive({payload}: {payload:unknown}) { return payload === "' +
                    'x'.repeat(25000) +
                    '"; }',
            },
        ],
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Required workspace runtime contracts for \/sender.ts exceed the evidence limit/);
    expect(requests).toHaveLength(0);
});

test.each(registrations)('encoded Ollama POST includes the lexical invoice validator with %s', async (_, adapter) => {
    const updated = invoiceSender.replace('content:id', 'content:"invoice:" + id');
    firstReply = JSON.stringify({path: '/sender.ts', lines: [updated]});
    const result = await run({
        prompt: 'Repair the sender to match the receiver payload format. Preserve public interfaces.',
        repairPaths: ['/sender.ts'],
        workspaceFiles: [
            {path: '/sender.ts', content: invoiceSender},
            {path: '/adapter.ts', content: adapter},
            {path: '/other.ts', content: shadowed},
        ],
    });
    expect(result.error).toBeUndefined();
    expect(requests).toHaveLength(1);
    const [body] = requests;
    expect(body.options).toMatchObject({num_ctx: 32768, num_predict: 6144});
    expect(Math.ceil(Buffer.byteLength(JSON.stringify(body)) / 3) + 6144).toBeLessThanOrEqual(32768);
    const prompt = body.messages.at(-1).content;
    expect(prompt).toContain(JSON.stringify(['/adapter.ts', adapter]));
    expect(prompt).not.toMatch(/wrong-route:|wrong-method:/);
    expect(result.content).toContain(updated);
});


test.each([[{maxRequests:0},0],[{maxTokens:1},0],[{maxCostUsd:0},0],[{maxRequests:1},1],[{maxRequests:2},2]])(
    'guarded direct Fix physical OpenRouter admission %j sends %i POSTs', async (limits,count) => {
        const router = {...freeRouter,id:assistant.id};
        const task = guardedPlan(undefined,undefined,true);
        settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [router] :
            key==='ai.codingRecoveryLimits' ? limits : fallback);
        jest.replaceProperty(usageLedger,'rates',{[rateKey(router.provider,router.model)]:{input:1,output:1}});
        const sends=[];
        rejectRouter(body=>sends.push({size:Buffer.byteLength(body),usage:task.saved().repair.usage}));
        expect((await task.submit()).success).toBe(false);
        expect(sends).toHaveLength(count);
        expect(new Set(sends.map(x=>x.usage.dispatch.id)).size).toBe(count);
        sends.forEach(({usage,size},i)=>expect(usage).toMatchObject({requests:i+1,
            dispatch:{number:i+1,step:'/index.ts',status:'pending',input:size}}));
        if (count) expect(task.saved().repair.usage).toMatchObject({requests:count,
            dispatch:{...sends.at(-1).usage.dispatch,status:'completed',outcome:'rejected'}});
        else expect(task.saved().repair.usage?.requests || 0).toBe(0);
    },30000);


test('selected Fix stages only the replacement range and rechecks the exact revision on Apply',async()=>{
    const task=protectedRepair(['16'],{direct:true,selection:'9',retry:false});
    const result=await task.submit();
    expect(result.error).toBeUndefined();
    const {repair}=task.saved();
    const proposal=[{path:'/logic.ts',content:logic(16)}];
    expect(repair.completed).toEqual(proposal);
    const {presented}=repair.flow;
    expect(presented.response.id).toBe(task.sends[0].id);
    expect(presented.candidate).toBe(proposalRevision(proposal,requirements));
    expect(repair.verification).toBe(presented.tests);
    const command={proposal,requirements,reviewRevision:presented.revision,token:result.repairToken};
    for (const op of ['validate','apply']) {
        for (const patch of [{reviewRevision:'0'.repeat(64)},{proposal:[{path:'/logic.ts',content:logic(17)}]},
            {workspaceFiles:task.context.workspaceFiles.slice(0,-1)}]) {
            expect(task.command({...command,op,results:protectedRows,...patch}).success).toBe(false);
        }
    }
    const validated=task.command({...command,op:'validate'});
    expect(validated.success).toBe(true);
    command.token=validated.value;
    for (const check of ['types','build','tests']) {
        const step=task.command({...command,op:'passed',check});
        expect(step.success).toBe(true);
        command.token=step.value;
    }
    const apply={...command,op:'apply',results:protectedRows};
    expect(task.command({...apply,reviewRevision:undefined}).success).toBe(false);
    expect(task.command({...apply,results:protectedRows.slice(1)}).success).toBe(false);
    expect(task.saved().repair.applying).toBe(false);
    expect(task.command(apply).success).toBe(true);
    expect(task.saved().repair.approvedRevision).toBe(presented.revision);
    expect(task.command(apply).success).toBe(false);
    expect(task.sends).toHaveLength(1);
},30000);

// The counterfactual workspace really passes the public suite. Its result
// cannot grant permission to dispatch, stage, validate or apply that edit.
test.each(Object.entries({
    normal:'assert.equal(add(16,1),n)',
    wrapper:'function check(a:number,b:number){assert.equal(a,b)} check(add(16,1),n)',
    reversed:'assert.equal(n,add(16,1))',
    factory:'function values(){return [n]} for (const v of values()) assert.equal(add(16,1),v)',
}))('neutral dependency · %s · public pass alone cannot authorize Fix',async(_,body)=>{
    const value={path:'/values.ts',content:'export const n = 17;'};
    const bad={...value,content:'export const n = 0;'};
    const prepare=task=>{
        const files=task.context.workspaceFiles;
        files.push(value);
        files.find(f=>f.path==='/proof.test.ts').content=proof.split('\n')[0]+
            "import {n} from './values'; test('sum',()=>{"+body+"});";
        return files;
    };
    const transport=globalThis.fetch;
    const blocked=protectedRepair([bad.content],{direct:true,retry:false,target:value.path,selection:value.content});
    const files=prepare(blocked);
    const run=async changes=>(await runPluginWorkspaceTests(Object.fromEntries([...files,...changes].map(f=>[f.path,f.content])))).results;
    expect(await run([])).toMatchObject([{passed:false,name:'sum'}]);
    expect(await run([bad])).toMatchObject([{passed:true,name:'sum'}]);
    expect(await blocked.submit()).toMatchObject({success:false,error:expect.stringMatching(/Protected verification inputs/)});
    expect(blocked.sends).toEqual([]);
    expect(blocked.saved).toThrow(/ENOENT/);
    globalThis.fetch=transport;
    const good=protectedRepair([logic(16)],{direct:true,retry:false});
    prepare(good);
    const result=await good.submit();
    expect(result.error).toBeUndefined();
    expect(result.repairReport?.phase).toBe('ready');
    const {repair}=good.saved();
    expect(repair.history.attempts).toMatchObject([{verdict:'improved',tests:repair.verification}]);
    expect(repair.history.best.files).toEqual([{path:'/logic.ts',content:logic(16)}]);
    const results=await run(repair.completed);
    expect(results).toMatchObject([{passed:true,name:'sum'}]);
    const cmd={proposal:repair.completed,requirements,reviewRevision:repair.flow.presented.revision,token:result.repairToken,results};
    for (const op of ['validate','types','build','tests','apply']) {
        if (op==='validate' || op==='apply') {
            expect(good.command({...cmd,op,proposal:[bad]}).success).toBe(false);
            expect(good.command({...cmd,op,workspaceFiles:files.map(f=>f===value?bad:f)}).success).toBe(false);
            expect(good.saved().repair.applying).toBe(false);
        }
        const reply=good.command({...cmd,op:['validate','apply'].includes(op)?op:'passed',check:op});
        expect(reply.error).toBeUndefined();
        cmd.token=reply.value;
    }
    expect(good.sends).toHaveLength(1);
    expect(good.saved().repair).toMatchObject({applying:true,usage:{requests:1}});
},30000);

test('duplicate Fix ranges are checked before claim and consensus inference',async()=>{
    const peer={...assistant,id:'peer',model:'second'};
    const routing={enabled:true,mode:'consensus',primary:destination(assistant),chain:[destination(peer)]};
    settings.get.mockImplementation((key,fallback)=>key==='ai.coding' ? [assistant,peer] : fallback);
    const task=protectedRepair(['16'],{direct:true,selection:'9',retry:false});
    const line='// 9\n'+logic(9);
    const start=line.lastIndexOf('9');
    const file=task.context.workspaceFiles.find(f=>f.path==='/logic.ts');
    file.content=line;
    const invalid=[{}, {selectionStart:start-1},{selectionStart:-1},{selectionStart:3.5},
        {selectionStart:start,code:'0'}, {selectionStart:start,routing}];
    for (const change of invalid) {
        const rejected=await task.submit(undefined,change);
        expect(rejected.success).toBe(false);
        if (change.routing) expect(rejected.error).toMatch(/unique range/);
        expect(task.saved).toThrow(/ENOENT/);
        expect(task.sends).toHaveLength(0);
    }
    const first=await task.submit(undefined,{selectionStart:start});
    expect(first.repairReport?.phase).toBe('ready');
    const bytes=task.bytes();
    const {repair}=task.saved();
    expect(repair.range).toEqual([start,start+1]);
    expect(repair.completed).toEqual([{path:file.path,content:'// 9\n'+logic(16)}]);
    for (const change of [...invalid,{selectionStart:start,repairTask:{resume:null}},
        {selectionStart:start,repairTask:{resume:{...first.repairToken,sequence:0}}},
        {selectionStart:start,snapshot:'changed'},{selectionStart:3},{selectionStart:start-1,code:' 9'},
        {selectionStart:start,workspaceFiles:task.context.workspaceFiles.map(f=>f===file?{...f,content:line+' '}:f)}]) {
        const rejected=await task.submit(first.repairToken,change);
        expect(rejected.success).toBe(false);
        expect(task.bytes()).toEqual(bytes);
        expect(task.sends).toHaveLength(1);
    }
    const result=await task.submit(first.repairToken,{selectionStart:start});
    expect(result.repairReport?.phase).toBe('ready');
    expect(task.saved().repair.usage).toEqual(repair.usage);
    expect(task.saved().repair.completed).toEqual(repair.completed);
    expect(task.sends).toHaveLength(1);
},30000);

test.each(['resume','denied','budget','stale'])('measured retry authorization · %s',async mode=>{
    let limit=2, pause=true;
    settings.get.mockImplementation((key,fallback)=>key==='ai.codingRecoveryLimits'?{maxRequests:limit}:
        key==='ai.coding'?[assistant]:fallback);
    const task=protectedRepair([logic(13),logic(16)],{issueAttempt:'measured',authorize:action=>{
        if (action!=='retry') return true;
        if (pause) {pause=false;return 'pause';}
        return mode!=='denied';
    }});
    const first=await task.submit();
    expect(first).toMatchObject({success:false,paused:true,repairReport:{phase:'paused',reason:'intentional',remaining:3}});
    const {repair}=task.saved();
    expect(repair.flow.pendingCorrection).toBe(repair.flow.presented.revision);
    expect(repair.history.best.files[0].content).toBe(logic(13));
    expect(repair.history.attempts).toHaveLength(1);
    expect(task.sends).toHaveLength(1);
    const bytes=task.bytes();
    expect((await task.submit()).success).toBe(false);
    expect(task.bytes()).toEqual(bytes);
    if (mode==='budget') limit=1;
    if (mode==='stale') task.context.workspaceFiles.at(-1).content+=' ';
    const next=await task.submit(first.repairToken);
    const saved=task.saved().repair;
    expect(saved.applying).toBe(false);
    expect(saved.history.attempts[0]).toEqual(repair.history.attempts[0]);
    if (mode==='resume') {
        expect(next.repairReport?.phase).toBe('ready');
        expect(saved.history.attempts.map(row=>row.executed.filter(([,pass])=>pass).length)).toEqual([13,16]);
        expect(saved.history.attempts[1].parent).toBe(repair.history.best.id);
        expect(saved.usage.requests).toBe(2);
        expect(saved.history.attempts.map(row=>row.response.id)).toEqual(task.sends.map(d=>d.id));
        expect((await task.submit(first.repairToken)).success).toBe(false);
        expect(task.sends).toHaveLength(2);
    } else {
        expect(next.success).toBe(false);
        expect(next.content).toBeUndefined();
        if (mode==='stale') expect(task.bytes()).toEqual(bytes);
        else expect(saved.flow).toMatchObject({phase:'blocked',reason:mode==='denied'?'permission':'budget'});
        expect(saved.usage.requests).toBe(1);
        expect(saved.usage.dispatch).toEqual(repair.usage.dispatch);
        expect(task.sends).toHaveLength(1);
    }
},30000);

test.each([['remove', 0], ['change', 0], ['retry', 1], ['expire', 0], ['source', 0], ['valid', 2],
    ['B.1 declaration escape', 0], ['B.1 runtime escape', 0], ['B.1 retry escape', 1],
    ['B.1 shadowed default', 0], ['B.1 overwritten exports', 0], ['B.1 type-only bridge', 0],
    ['B.1 retry runtime escape', 1], ['B.2 conflict', 2], ['B.2 override', 2],
    ['knowledge removed after consent', 0], ['knowledge schema changed on retry', 1]])(
    'Patch B final provider boundary · %s', async (mode, expectedPosts) => {
        const {modules, dist} = copyMemorySdk(mkdtempSync(join(temp, 'installed-')));
        runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(modules);
        if (mode.startsWith('B.2')) nestedWildcard(dist, mode);
        const installed = () => installedSdk.createInstalledSdkValidator(repairContextFixture().files).capabilities;
        const fingerprint = installed().fingerprint;
        const {files, intent, state, targets} = repairContextFixture(fingerprint);
        const child = state.entries[1];
        const parent = structuredClone(child);
        parent.id = 'ancestor';
        const trace = edges => ({version:1, complete:true, origin:crypto.randomUUID(), edges});
        const prior = parent.history.at(-1).outcome;
        prior.lineage = trace([]);
        prior.claim = 'candidate';
        const outcome = child.history.at(-1).outcome;
        outcome.lineage = trace([{kind:'repair', id:parent.id, revision:3, stages:['included']}]);
        outcome.dependencies = captureDependencies(files, targets, [], [{path:targets[0],
            content:"import {DOM as Widget} from '@anikitenko/fdo-sdk/ui';"}]);
        state.entries.push(parent);
        state.limits = {days:90};
        const deadline = Date.now() + 60000;
        state.capacity = {records:state.entries.map(e=>({id:e.id, revision:3, expires:e===parent ? deadline : deadline + 60000}))};
        const posts = [];
        let sourceCurrent = true;
        editorContextAccess.mockReturnValue({current:()=>true, currentSource:()=>sourceCurrent,
            dispatch:jest.fn(), read:async()=>({...state,capture:'learning'})});
        const router = {...freeRouter, contextLength:32768};
        settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [router] : fallback);
        const file = join(dist, 'ui.mjs');
        const change = () => fs.appendFileSync(file, '\n// changed runtime');
        rejectRouter(body => {
            posts.push(body);
            if (mode === 'retry' && posts.length === 1) change();
            if (mode === 'knowledge schema changed on retry' && posts.length === 1)
                fs.appendFileSync(join(dist,'knowledge.schema.json'),' ');
            if (mode === 'B.1 retry runtime escape' && posts.length === 1) escapeSdkFile(dist, 'ui.mjs');
            if (mode === 'B.1 retry escape' && posts.length === 1) escapeSdkFile(dist, '@types/DOM.d.ts');
        });
        const handler = channel => ipcMain.handle.mock.calls.find(([key]) => key === channel)[1];
        const sender = Object.assign(new EventEmitter(), {isDestroyed:()=>false});
        let prompts = 0;
        const event = {sender, senderFrame:{isDestroyed:()=>false, detached:false, send(channel, message) {
            if (!message.memoryConsent) return;
            prompts++;
            handler(AiCodingAgentChannels.ANSWER_DECISION)(event, {requestId:message.requestId,
                decisionId:message.decisionId, answers:['Share this reference']});
            if (mode === 'remove') fs.unlinkSync(file);
            if (mode === 'knowledge removed after consent') fs.unlinkSync(join(dist,'knowledge.json'));
            if (mode === 'change') change();
            if (mode === 'source') sourceCurrent = false;
            if (mode === 'B.1 shadowed default') {
                const manifest = join(dist, '..', 'package.json');
                const pkg = JSON.parse(readFileSync(manifest));
                const {types, ...runtime} = pkg.exports['./ui'];
                pkg.exports['./ui'] = {types, default:'./dist/other.cjs', import:runtime.import, require:runtime.require};
                writeFileSync(join(dist, 'other.cjs'), 'module.exports={}');
                writeFileSync(manifest, JSON.stringify(pkg));
            }
            if (mode === 'B.1 overwritten exports')
                writeFileSync(join(dist, 'ui.cjs'), 'exports.DOM=1; module.exports={}');
            if (mode === 'B.1 type-only bridge') {
                writeFileSync(join(dist, '@types/ui/index.d.ts'), "export * from './bridge'");
                writeFileSync(join(dist, '@types/ui/bridge.d.ts'), "export type * from '../DOM'");
            }
            if (mode === 'B.1 declaration escape') escapeSdkFile(dist, '@types/ui/index.d.ts');
            if (mode === 'B.1 runtime escape') escapeSdkFile(dist, 'ui.cjs');
            if (mode === 'expire') jest.spyOn(Date, 'now').mockReturnValue(deadline);
        }}};
        const result = await handler(AiCodingAgentChannels.SMART_MODE)(event, {requestId:'memory-sdk-' + mode,
            assistantId:router.id, prompt:intent, targetFilePath:targets[0], editorContext:{files,intent}});
        const withheld = mode === 'B.2 conflict';
        expect(posts.filter(body => body.includes('17 findings to zero'))).toHaveLength(withheld ? 0 : expectedPosts);
        expect(prompts).toBe(withheld ? 0 : 1);
        for (const body of posts) {
            expect(body).not.toMatch(/runtimeExportNames|typeOnlyExportNames|authoring-api.json/);
        }
        if (mode === 'remove') expect(installed().entrypoints.some(e=>e.specifier.endsWith('/ui'))).toBe(false);
        expect(posts.length).toBe(expectedPosts);
        if (expectedPosts < 2) expect(result.error).toMatch(/expired|SDK evidence changed|context changed/i);
    }, 30000);

const paragraphTask = 'Use DOMText to render a paragraph and a span.';
const retryTask = 'Retry JSON storage after a failed flush by saving the same value again.';
const paragraphId = 'dom-text:ca124c8808d4ce86';
const storageId = 'storage:c9699cc6933e9b96';

async function captureKnowledge(prompt) {
    firstReply = JSON.stringify({path:'/index.ts',lines:['export const text = "updated";']});
    requests.length = 0;
    const result = await run({prompt, workspaceFiles:[{path:'/index.ts',content:'export const text = "sample";'}]});
    expect(result.error).toBeUndefined();
    expect(requests.length).toBe(1);
    const messages = requests[0].messages.map(m => m.content).join('\n');
    console.log('SDK guide transport', prompt, requests.length, Math.ceil(Buffer.byteLength(JSON.stringify(requests[0])) / 3),
        selections().at(-1)?.afterEstimatedInputTokens, result.error?.slice(0,100));
    return messages;
}

test('knowledge v2 sends cited concepts and ordered store operations in the real coding envelope', async () => {
    const dom = await captureKnowledge(paragraphTask);
    expect(dom).toContain(paragraphId);
    expect(dom).toContain('sym:.:DOMText');
    expect(dom).toContain('createPText(content: string');
    expect(dom).toContain('createSpanText(content: string');
    expect(dom).toContain('ev-5308515007630ff950edf0b0');
    expect(dom).not.toContain(storageId);
    expect(dom.split('SDK KNOWLEDGE BEGIN: ')[1].split('SDK KNOWLEDGE END:')[0]).not.toMatch(/outcome=|Ordered recipe/);
    const store = await captureKnowledge(retryTask);
    expect(store).toContain(storageId);
    expect(store).toContain('StoreWithLifecycle');
    expect(store).toContain('importKind: type-only');
    expect(store).toMatch(/storage:pf072656191bb56e[\s\S]*instance\.flush[^\n]+rejects[\s\S]*instance\.set[^\n]+queues-new-write[\s\S]*instance\.flush[^\n]+resolves-after-write/);
    expect(store).toContain('StoreWithLifecycle = StoreType & StoreLifecycle');
    expect(store).toContain('set<T = unknown>(key: string, value: T): void');
    expect(store).toContain('flush?: () => Promise<void>');
    expect(store).not.toContain(paragraphId);
    expect(await captureKnowledge('Fix the color of this heading')).not.toContain('SDK KNOWLEDGE BEGIN');
}, 60000);

test('knowledge v2 follows one selected installation across cache drift, removal and restoration', async () => {
    const {modules,dist} = copyMemorySdk(mkdtempSync(join(temp,'knowledge-')));
    const file = join(dist,'knowledge.json');
    const original = readFileSync(file,'utf8');
    for (const name of ['@types/node','undici-types']) {
        fs.mkdirSync(join(modules,'@types'),{recursive:true});
        fs.symlinkSync(fs.realpathSync('node_modules/' + name),join(modules,name),'junction');
    }
    const staged = fs.realpathSync('node_modules');
    const installed = () => installedSdk.createInstalledSdkValidator().capabilities.fingerprint;
    runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(modules);
    const before = installed();
    const index = knowledge.getCachedFdoSdkKnowledgeIndex();
    const initial = await captureKnowledge(paragraphTask);
    const evidence = text => text.match(/SDK KNOWLEDGE BEGIN:[\s\S]*?SDK KNOWLEDGE END: [^\n]+/)[0];
    const originalGroup = evidence(initial);
    const stat = fs.statSync(file);
    const replaced = original.replace('ca124c8808d4ce86','ca124c8808d4ce87');
    expect(replaced).not.toBe(original);
    writeFileSync(file,replaced);
    fs.utimesSync(file,stat.atime,stat.mtime);
    expect(installed()).not.toBe(before);
    expect(index.currentKnowledge()).toBe(false);
    for (const change of ['same-size','absent','stale','unsupported','malformed','schema']) {
        if (change === 'absent') fs.unlinkSync(file);
        if (change === 'stale') writeFileSync(file,JSON.stringify({...JSON.parse(original),status:'stale'}));
        if (change === 'unsupported') writeFileSync(file,JSON.stringify({...JSON.parse(original),schemaVersion:'9.0.0'}));
        if (change === 'malformed') writeFileSync(file,'{');
        if (change === 'schema') {
            writeFileSync(file,original);
            fs.appendFileSync(join(dist,'knowledge.schema.json'),' ');
        }
        const body = await captureKnowledge(paragraphTask);
        expect(body).not.toContain('SDK KNOWLEDGE BEGIN');
        expect(body).toContain('createPText(content: string');
        expect(body).toContain('SDK CONTRACT BEGIN: sym:.:DOMText');
        expect(installed()).not.toBe(before);
    }
    runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(staged);
    expect(evidence(await captureKnowledge(paragraphTask))).toBe(originalGroup);
}, 90000);

const helperTask = 'Use createPText and createSpanText.';
test.each(['on','off','tight'])('K.1 helper-only contracts with guide %s', async mode => {
    if (mode === 'off') {
        const {modules,dist} = copyMemorySdk(mkdtempSync(join(temp,'members-')));
        runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(modules);
        fs.mkdirSync(join(modules,'@types'),{recursive:true});
        for (const name of ['@types/node','undici-types'])
            fs.symlinkSync(fs.realpathSync('node_modules/'+name),join(modules,name),'junction');
        fs.unlinkSync(join(dist,'knowledge.json'));
    }
    if (mode === 'tight') assistant.contextLength = 21600;
    const text = await captureKnowledge(helperTask);
    expect(text.includes('SDK CONTRACT BEGIN: sym:.:DOMText')).toBe(true);
    for (const member of ['createPText','createSpanText'])
        expect(text).toContain(member+'(content: string, options?: Partial<DOMOptions>, id?: string): string;');
    expect(text.includes(paragraphId)).toBe(mode === 'on');
    if (mode === 'on') expect(new Set(text.match(/ev-[a-f0-9]{24}/g)).size).toBe(4);
});

test.each([['/ui','DOM'],['/ui','View'],['','DOM'],['','View']])('K.1 binding %s as %s', async (suffix,local) => {
    const content = "import { DOM as "+local+" } from '@anikitenko/fdo-sdk"+suffix+"';";
    firstReply = JSON.stringify({path:'/index.ts',lines:[content,'export const updated = true;']});
    await run({prompt:'Use DOM via '+local+'.',workspaceFiles:[{path:'/index.ts',content}]});
    expect(requests.length).toBe(1);
    const text = requests[0].messages.map(m=>m.content).join('\n');
    expect(text.includes('SDK CONTRACT BEGIN: sym:.'+suffix+':DOM\n')).toBe(true);
    expect(text.includes('dom:cac612d4d6e0de8f')).toBe(!suffix);
    expect(/sym:\.:DOM\b/.test(text)).toBe(!suffix);
});

test.each([['before',0],['off',1],['tight',1],['replace',1],['root',1],['unchanged',2]])(
    'K.1 routing rejection %s', async (mode,count) => {
        const {modules,dist} = copyMemorySdk(mkdtempSync(join(temp,'routing-')));
        runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(modules);
        const file = join(dist,'@types/DOMText.d.ts');
        if (mode !== 'tight') fs.unlinkSync(join(dist,'knowledge.json'));
        // Lifecycle recording slices the array on every event. Keep the
        // hook through those slices and mutate only after evidence selection.
        class Records extends Array {
            push(event) {
                if (event.event === 'sdk-evidence-selection' && fs.existsSync(file)) fs.unlinkSync(file);
                return super.push(event);
            }
        }
        if (mode === 'before') globalThis.__FDO_E2E_CODING_LIFECYCLE__ = new Records();
        const router = {...freeRouter,id:assistant.id,contextLength:mode === 'tight' ? 21600 : 32768};
        settings.get.mockImplementation((key, fallback) => key === 'ai.coding' ? [router] : fallback);
        rejectRouter(body => {
            requests.push(JSON.parse(body));
            if (requests.length !== 1) return;
            if (mode === 'root') {
                const next = copyMemorySdk(mkdtempSync(join(temp,'other-')));
                fs.unlinkSync(join(next.dist,'knowledge.json'));
                runtimeBundle.getHostPluginNodeModulesPath.mockReturnValue(next.modules);
            } else if (mode === 'replace') writeFileSync(file,readFileSync(file,'utf8').replaceAll('createPText','createXText'));
            else if (!['unchanged','before'].includes(mode)) fs.unlinkSync(file);
        });
        const result = await run({prompt:paragraphTask,workspaceFiles:[{path:'/index.ts',content:'export const text = "sample";'}]});
        console.log('K.1 routing',mode,requests.length,selections().at(-1)?.afterEstimatedInputTokens,result.error?.slice(0,90));
        if (mode === 'before') expect(fs.existsSync(file)).toBe(false);
        expect(requests.length).toBe(count);
        for (const body of requests) {
            expect(JSON.stringify(body)).toContain('createPText(content: string');
            expect(JSON.stringify(body)).not.toContain(paragraphId);
        }
    });
