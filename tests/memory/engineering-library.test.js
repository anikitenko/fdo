/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createStorageWorker} from '../../src/utils/persistence/storageWorkerClient';
import {createHash, randomUUID} from 'node:crypto';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {createCodingContext} from '../../src/utils/ai/gateway/codingContext';
import {createInstalledSdkValidator} from '../../src/utils/sdk/installedSdkValidation';
import {editorContextAccess} from '../../src/ipc/codingMemory';
import {readExamples, readTest} from '../../src/utils/persistence/readExamples';
import {readRepair, readTarget} from '../../src/utils/persistence/readContracts';
import {acceptance, heldOut, requests} from './readFixtures';
import {lessonText} from '../../src/utils/persistence/lessonText';
import {publishingFixture} from '../helpers/publishingFixture';
import {fileActions} from '../../src/utils/ai/gateway/fileActions';
import {session} from './scriptedAdapter';

jest.mock('electron', () => ({app: {getVersion: () => '1.0', getPath: jest.fn(), getAppPath: () => process.cwd(),
    isPackaged: false}, ipcMain: {handle: jest.fn()}}));
jest.mock('electron-log/main', () => ({warn: jest.fn()}));
jest.mock('../../src/ipc/codingMemory', () => ({editorContextAccess: jest.fn()}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn(), set: jest.fn()}}));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
}));
jest.mock('node:child_process', () => ({spawn: jest.fn(), execFile: jest.fn()}));
jest.mock('../../src/utils/ai/codex/codexCli', () => ({resolveCodexCliInvocation: async () => ({
    command: '/fixture/codex', args: [], native: true, execCapabilities: {supportsJson: true, supportsModel: true},
})}));
jest.mock('../../src/utils/plugins/security/pluginAssistantIsolation', () => ({
    CODEX_PROPOSAL_FEATURES: [], createPluginAssistantIsolation: async invocation => ({
        command: invocation.command, args: invocation.args, options: {shell: false}, cleanup: async () => {},
    }),
}));
jest.mock('../../src/utils/ai/providers/aiProviderClient', () => ({
    __esModule: true, default: class {system() {} abort() {} chat(...args) {return mockChat(...args);}},
}));

const mockChat = jest.fn();
// Re-evaluating TypeScript's sync channel registers another process exit
// handler. Share only the tool binary and API constructors. Every SDK scan
// creates and disposes its own compiler and snapshot.
const compiler = jest.requireActual('../../src/utils/sdk/typeScriptRuntime').loadTypeScriptRuntime(require);
jest.doMock('../../src/utils/sdk/typeScriptRuntime', () => ({loadTypeScriptRuntime: () => compiler}));

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => {
        if (mockLocked) throw new Error();
        return JSON.parse(Buffer.from(data));
    },
}));

const aws = 'private-aws-origin', finops = 'finops', other = 'unrelated';
const marker = 'PrivateCustomerZZ arn:aws:iam::123456789012:root $914.22 DO_NOT_DISCLOSE';
const intent = 'Repair pagination in this plugin';
const target = '/pages.ts';
const signature = `export async function collect<T>(
    fetchPage: (token: string | undefined, signal: AbortSignal) => Promise<{items: T[], nextToken?: string}>,
    signal: AbortSignal
) {
    const items: T[] = [];
    let token: string | undefined;`;
// Author the executable test fixtures once. The typed workspace variants
// differ only in the exported signature and annotations.
async function brokenPages(fetchPage, signal) {
    const items = [];
    let token;
    do {
        const page = await fetchPage(token, signal);
        if (!page.items.length) break;
        items.push(...page.items);
        token = page.nextToken;
    } while (token);
    return items;
}
async function fixedPages(fetchPage, signal) {
    const items = [];
    let token;
    const seen = new Set();
    do {
        signal.throwIfAborted();
        const page = await fetchPage(token, signal);
        signal.throwIfAborted();
        items.push(...page.items);
        token = page.nextToken;
        if (token && seen.has(token)) throw new Error('Repeated token');
        if (token) seen.add(token);
    } while (token);
    return items;
}
function typed(fn) {
    return signature + fn.toString().split('let token;')[1].replace('new Set()', 'new Set<string>()');
}
const broken = typed(brokenPages);
const fixed = typed(fixedPages);
const base = publishingFixture();
function files(scope, content = broken) {
    return [{path: '/package.json', content: base['package.json']},
        {path: '/index.ts', content: base['index.ts'] + "\nimport './pages';"},
        {path: '/README.md', content: '# Cost Report'},
        {path: target, content: scope === aws ? '// ' + marker + '\n' + content : content.replace('collect', 'readCosts')}];
}
const after = files(aws, fixed);
let sdk, db, dir, memory, mockLocked, source;
const services = {host: () => '1.0', sdk: () => sdk, validator: () => ({capabilities: {fingerprint: sdk}}),
    skills: () => [], publish: () => ({valid: true, errors: []})};
const open = () => {
    db = openCodingMemoryDatabase(path.join(dir, 'cases.sqlite'));
    memory = createCodingMemory({request: db.execute}, services);
};
const read = scope => memory(scope, {op: 'read'});
const send = async (scope, op, fields) => memory(scope, {op, token: (await read(scope)).token, ...fields});
const subscribe = (scope = finops, ...audiences) => send(scope, 'subscribe', {audiences});
const choice = (audience = 'AWS') => ({id: source.id, audience, detailed: true, files: after});
async function approve(audience) {
    const fields = choice(audience);
    const result = await send(aws, 'lessonPreview', fields);
    expect(result).toMatchObject({text: lessonText('pagination', true), audience: fields.audience});
    expect(JSON.stringify(result)).not.toMatch(/PrivateCustomerZZ|123456789012|DO_NOT_DISCLOSE|private-aws|pages.ts/);
    const saved = await send(aws, 'publishLesson', {...fields, preview: result.preview, approved: true});
    expect(saved.library).toMatchObject({audiences: [], outgoing: [{text: result.text, expires: result.expires}]});
}
async function capture(scope, trace = {version: 1, origin: randomUUID(), complete: true, edges: []},
    before = files(scope), current = files(scope, fixed), checks = {types: 'passed', tests: 'passed'}) {
    const capture = (await read(scope)).capture;
    const {id} = await memory(scope, {capture, op: 'accepted', task: randomUUID(), before,
        changes: current.slice(-1), step: 'repair', scoped: true, protectedTests: true}, {trace});
    await memory(scope, {op: 'checked', capture, id, revision: 1, checks, rejected: false});
    await memory(scope, {op: 'applied', capture, id, revision: 2, files: current});
    return (await read(scope)).entries.find(e => e.id === id);
}
beforeAll(() => { sdk = createInstalledSdkValidator(after).capabilities.fingerprint; });
beforeEach(async () => {
    mockLocked = false;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engineering-'));
    open();
    for (const scope of [aws, finops, other]) {
        await send(scope, 'configure', {enabled: true});
        await send(scope, 'learning', {enabled: true});
    }
    source = await capture(aws);
    expect(source.strategy).toMatchObject({technique: 'pagination', status: 'draft'});
    expect(await send(aws, 'lessonPreview', choice())).toHaveProperty('error');
    const reviewed = await send(aws, 'strategyReview', {id: source.id, strategyId: source.strategy.id,
        strategyRevision: 1, reviewed: true, files: after});
    expect(reviewed.entries[0].strategy.status).toBe('reviewed');
});
afterEach(() => {
    jest.restoreAllMocks();
    db.close();
    fs.rmSync(dir, {recursive: true, force: true});
});

const assistant = {provider: 'openai', model: 'scripted-v1', id: 'test'};
const access = scope => ({read: () => read(scope), current: () => true,
    library: (token, query) => memory.library(scope, token, query)});
const prepare = (scope = finops, options = {}, request = {}) => createCodingContext({
    ...access(scope), files: files(scope), primary: assistant, intent, targets: [target],
    host: services.host(), publish: services.publish, validator: services.validator(),
    ask: async () => true, localOnly: () => false, configured: () => assistant, inspect: () => {}, ...options,
})({assistant, prompt: intent, outputTokens: 500, ...request});
const text = lessonText('pagination', true);

test('private defaults, closed review, one-use approval bound to audience, wording and revision', async () => {
    expect((await read(aws)).library).toEqual({audiences: [], outgoing: []});
    expect(await send(aws, 'lessonPreview', {...choice(), text: marker})).toHaveProperty('error');
    expect(await send(aws, 'lessonPreview', {...choice(), files: files(other)})).toHaveProperty('error');
    for (const change of [{audience: 'Global'}, {detailed: false}]) {
        const {preview} = await send(aws, 'lessonPreview', choice());
        expect(await send(aws, 'publishLesson', {...choice(), ...change, preview, approved: true})).toHaveProperty('error');
        expect(await send(aws, 'publishLesson', {...choice(), preview, approved: true})).toHaveProperty('error');
    }
    const {preview} = await send(aws, 'lessonPreview', choice());
    await send(aws, 'cancelLesson', {preview});
    expect(await send(aws, 'publishLesson', {...choice(), preview, approved: true})).toHaveProperty('error');
    await approve();
    expect((await prepare()).prompt).not.toContain(text);
    expect(await memory(other, {op: 'catalog'})).toHaveProperty('error');
    await subscribe(other, 'Global', 'FinOps');
    expect((await prepare(other)).prompt).not.toContain(text);
    await subscribe(finops, 'AWS');
    db.close();
    open();
    expect((await prepare()).prompt).toContain(text);
    expect(JSON.stringify(await read(finops))).not.toContain(source.id);
    await approve('Global');
    expect((await prepare()).prompt).not.toContain(text);
    expect((await prepare(other)).prompt).toContain(text);
});

test('fresh dispatch, refusal, budget, local mode, routing, contract, SDK, skills and guide changes', async () => {
    await approve();
    await subscribe(finops, 'AWS');
    const ask = jest.fn(async () => true);
    const dispatch = jest.fn();
    const a = await prepare(finops, {ask, dispatch});
    expect(a.prompt).toContain(text);
    a.verify(2200);
    a.dispatched();
    expect(() => a.verify(2200)).toThrow(/permission/);
    const trace = dispatch.mock.calls[0][1];
    expect(trace).toMatchObject({complete: false, external: true, edges: []});
    expect(JSON.stringify(trace)).not.toContain(source.id);
    const retry = await prepare(finops, {ask, resumed: true});
    expect(ask).toHaveBeenCalledTimes(2);
    expect(retry.prompt).toContain(text);
    const local = await prepare(finops, {localOnly: () => true});
    expect(() => local.verify(2200)).toThrow();
    for (const [options, request] of [
        [{ask: async () => false}], [{intent: 'Unrelated rename'}],
        [{validator: {capabilities: {fingerprint: 'b'.repeat(64)}}}],
        [{files: files(finops, broken.replace('nextToken?: string', 'nextToken?: number'))}],
        [{files: [...files(finops), {path: '/AGENTS.md', content: 'End on empty pages'}]}],
        [{}, {skills: [{name: 'policy', content: 'reject pagination'}]}],
        [{}, {routed: true, prompt: 'echo ' + text}], [{}, {assistant: {...assistant, model: 'other'}}],
    ]) expect((await prepare(finops, options, request)).prompt).not.toContain(text);
    const derived = await capture(finops, trace);
    expect(derived.strategy).toBeUndefined();
    expect(await send(finops, 'lessonPreview', {...choice(), id: derived.id, files: files(finops, fixed)})).toHaveProperty('error');
});

test.each(['forget','withdrawLesson','disable','clear','feedback','expiry','locked','unsubscribe','revision'])(
    '%s invalidates a prepared dispatch', async operation => {
        await approve();
        await subscribe(finops, 'AWS');
        await subscribe(other, 'AWS');
        const a = await prepare();
        expect(a.prompt).toContain(text);
        const id = source.id;
        if (operation === 'locked') mockLocked = true;
        else if (operation === 'expiry') jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 100 * 86400000);
        else if (operation === 'unsubscribe') await subscribe(finops);
        else if (operation === 'revision') await send(aws, 'status', {id, disabled: true});
        else if (operation === 'disable') await send(aws, 'configure', {enabled: false});
        else if (operation === 'feedback') await send(aws, 'feedback', {id, feedback: 'wrong', correction: ''});
        else await send(aws, operation, operation === 'clear' ? {} : {id});
        expect(() => a.verify(2000)).toThrow();
        expect((await prepare()).prompt).not.toContain(text);
        expect((await prepare(other)).prompt.includes(text)).toBe(operation === 'unsubscribe');
    });

test('a concurrent deletion during consent cannot restore the source from the preview', async () => {
    await approve();
    await subscribe(finops, 'AWS');
    const token = (await read(aws)).token;
    const {preview} = await send(aws, 'lessonPreview', choice());
    const a = await prepare(finops, {ask: async () => {
        await send(aws, 'forget', {id: source.id});
        return true;
    }});
    expect(a.prompt).not.toContain(text);
    expect(await memory(aws, {op: 'publishLesson', token, ...choice(), preview, approved: true})).toHaveProperty('error');
});

test('local conditions and the exact context limit are checked before sending', async () => {
    await approve();
    await subscribe(finops, 'AWS');
    const ask = jest.fn(async () => true);
    const small = {...assistant, contextLength: 600};
    expect((await prepare(finops, {ask, primary: small}, {assistant: small})).prompt).not.toContain(text);
    expect(ask).not.toHaveBeenCalled();
    for (const change of [{currentSdk: () => 'changed'}, {currentSkills: () => [{name: 'new', content: 'skill'}]},
        {configured: () => ({...assistant, model: 'switched'})}]) {
        const result = await prepare(finops, change);
        expect(result.prompt).toContain(text);
        expect(() => result.verify(2000)).toThrow();
    }
    const pending = await prepare();
    const write = memory(aws, {op: 'withdrawLesson', id: source.id, token: (await read(aws)).token});
    expect(() => pending.verify(2000)).toThrow();
    await write;
});

test('full workspaces publish in place without renewing evidence or dropping private cases', async () => {
    const original = await read(aws);
    for (let i = 1; i < original.limits.entries; i++)
        await send(aws, 'create', {kind: 'fact', text: 'Private ' + i, evidence: ''});
    await approve();
    const loaded = await read(aws);
    expect(loaded.count).toBe(original.limits.entries);
    expect(loaded.library.outgoing[0].expires).toBe(original.capacity.records[0].expires);
    const raw = db.execute('read', {scope: aws}).rows.find(row => row.id === source.id);
    expect(Buffer.from(raw.contribution).toString()).not.toMatch(/PrivateCustomerZZ|123456789012|DO_NOT_DISCLOSE|pages.ts/);
});

async function run(provider, scope, code = broken, denyShare = false) {
    const task = {files: files(scope, code), intent, target, denyShare};
    // Deliberately simple scripted repair. Both arms see identical input
    // and budgets. The responder sees only the actual outgoing prompt.
    function reply(prompt, input) {
        const candidate = prompt.includes('Follow the continuation token') ? fixed.replace('collect','readCosts') : input.code;
        return JSON.stringify({path: target, content: candidate});
    }
    return dispatchTask(provider, scope, task, reply);
}

async function dispatchTask(provider, scope, task, reply) {
    const events = {prompts: [], transports: [], previews: [], questions: 0};
    const request = session(provider, await read(scope), dir, task, events, mockChat, reply);
    const trace = [];
    editorContextAccess.mockReturnValue({...access(scope), dispatch: (...args) => trace.push(args)});
    const [result] = fileActions(await request([]), {target, mode: 'file',
        sources: new Map(task.files.map(f => [f.path, f.content]))});
    expect(events.transports).toEqual([provider]);
    const visible = JSON.stringify([events, trace, await read(scope), require('electron-log/main').warn.mock.calls]);
    expect(visible).not.toMatch(/PrivateCustomerZZ|DO_NOT_DISCLOSE|123456789012|private-aws-origin|914\.22/);
    expect(visible).not.toContain(source.id);
    return {...events, result};
}

test.each(['codex-cli','openai'])('%s sees exactly the approved excerpt, with fresh destination consent', async provider => {
    await approve();
    await subscribe(finops, 'AWS');
    const refused = await run(provider, finops, broken, true);
    expect(refused.previews).toHaveLength(1);
    expect(refused.prompts[0]).not.toContain(text);
    const accepted = await run(provider, finops);
    expect(accepted.previews).toEqual([expect.objectContaining({destination: expect.stringContaining(provider),
        excerpt: text, library: true, reason: expect.stringContaining('Domain · AWS')})]);
    const line = JSON.stringify({source: 'library', scope: 'Domain · AWS', evidence: text});
    expect(accepted.prompts[0].split(line)).toHaveLength(2);
    expect(accepted.prompts[0].replace(line, '')).not.toContain('Historical evidence v1');
    for (const result of [await run(provider, other), await run(provider, finops, broken.replace('nextToken?', 'offset?'))]) {
        expect(result.previews).toEqual([]);
        expect(result.prompts[0]).not.toContain(text);
    }
    await send(aws, 'withdrawLesson', {id: source.id});
    expect((await run(provider, finops)).prompts[0]).not.toContain(text);
}, 60000);

// Only these two authored functions can execute. No generated code, retrieved
// text or workspace content is evaluated.
async function exercise(content, scenario) {
    const improved = content === fixed.replace('collect', 'readCosts');
    if (!improved && content !== broken.replace('collect', 'readCosts')) throw new Error('Unexpected response');
    const controller = new AbortController();
    const signal = controller.signal;
    let calls = 0;
    async function fetchPage(token) {
        if (++calls > 3) throw new Error('budget');
        if (scenario === 'cancel') controller.abort();
        if (scenario === 'cycle') return {items: [calls], nextToken: 'again'};
        return token ? {items: [3, 2]} : {items: [], nextToken: 'next'};
    }
    try {
        const items = await (improved ? fixedPages : brokenPages)(fetchPage, signal);
        return scenario === 'empty' && items.join() === '3,2' && calls === 2;
    } catch (error) {
        return (scenario === 'cycle' && error.message === 'Repeated token' && calls === 2) ||
            (scenario === 'cancel' && error.name === 'AbortError' && calls === 1);
    }
}

test.each(['openai','codex-cli'])('%s paired held-out empty, cycle, cancellation and unrelated control', async provider => {
    await approve();
    const control = 'export const displayName = "Cost Report";';
    for (const shared of [false, true]) {
        await subscribe(finops, ...(shared ? ['AWS'] : []));
        const {result, prompts} = await run(provider, finops);
        expect(prompts[0].includes(text)).toBe(shared);
        expect(result.path).toBe(target);
        for (const scenario of ['empty', 'cycle', 'cancel']) expect(await exercise(result.content, scenario)).toBe(shared);
        const unrelated = await run(provider, finops, control);
        expect(unrelated.previews).toEqual([]);
        expect(unrelated.result.content).toBe(control);
    }
}, 60000);

async function review(scope) {
    const entry = await capture(scope);
    const state = await send(scope, 'strategyReview', {id: entry.id, strategyId: entry.strategy.id,
        strategyRevision: 1, reviewed: true, files: files(scope, fixed)});
    expect(state.entries[0].strategy.status).toBe('reviewed');
    return entry.id;
}

test('reviewed workspace evidence wins over domain, which wins over global without revealing sources', async () => {
    await approve('Global');
    const id = await review(other);
    const fields = {...choice('FinOps'), id, files: files(other, fixed)};
    const {preview} = await send(other, 'lessonPreview', fields);
    const published = await send(other, 'publishLesson', {...fields, approved: true, preview});
    expect(published.library.outgoing).toHaveLength(1);
    await subscribe(finops, 'Global', 'FinOps');
    const domain = await prepare();
    expect(domain.prompt).toContain('"scope":"Domain · FinOps"');
    expect(domain.prompt).not.toContain('Global');
    await review(finops);
    const own = await prepare();
    expect(own.prompt).toContain('"source":"repair","scope":"workspace"');
    expect(own.prompt).not.toContain('"source":"library"');
});

test('corruption or injected text is withheld without a preview or an existence signal', async () => {
    await approve();
    await subscribe(finops, 'AWS');
    const raw = db.execute('read', {scope: aws});
    const grant = JSON.parse(Buffer.from(raw.rows[0].contribution));
    db.execute('publishLesson', {scope: aws, id: source.id, token: raw.token,
        payload: Buffer.from(JSON.stringify({...grant, text: marker}))});
    const ask = jest.fn(), inspect = jest.fn();
    const request = await prepare(finops, {ask, inspect});
    expect(request.prompt).toBe(intent);
    expect(ask).not.toHaveBeenCalled();
    expect(JSON.stringify(inspect.mock.calls)).not.toMatch(/PrivateCustomerZZ|private-aws-origin|123456789012/);
    expect((await read(aws)).error).toMatch(/unavailable/);
    expect((await send(aws, 'clear')).entries).toEqual([]);
});


const checks = {types: 'passed', tests: 'passed', acceptance: 'passed'};
function readFiles(kind, scope, repaired = false) {
    const example = readExamples[kind];
    const name = scope === aws ? example.name : 'fetchReport';
    const code = (repaired ? example.after : example.before).replace(example.name, name);
    const criteria = [{id: kind, testName: example.testName, testFile: '/reads.test.ts', description: example.testName}];
    const guide = '<!-- fdo-sdk-fingerprint: ' + sdk + ' -->\n<!-- fdo-acceptance -->\n~~~json\n' +
        JSON.stringify(criteria) + '\n~~~';
    return [...files(scope).slice(0, -1), {path: '/SKILL.md', content: guide},
        {path: '/reads.test.ts', content: readTest(example, 'pages', name)},
        {path: target, content: (scope === aws ? '// ' + marker + '\n' : '') + code}];
}

async function reviewRead(kind, scope) {
    const before = readFiles(kind, scope), applied = readFiles(kind, scope, true);
    await acceptance(kind, true);
    const entry = await capture(scope, undefined, before, applied, checks);
    expect(entry.strategy).toMatchObject({technique: kind, status: 'draft'});
    const state = await send(scope, 'strategyReview', {id: entry.id, strategyId: entry.strategy.id,
        strategyRevision: 1, reviewed: true, files: applied});
    expect(state.entries.find(e => e.id === entry.id).strategy.status).toBe('reviewed');
    return {id: entry.id, audience: 'FinOps', detailed: true, files: applied};
}

async function contribute(kind) {
    const fields = await reviewRead(kind, aws);
    const expected = lessonText(kind, true);
    const preview = await send(aws, 'lessonPreview', fields);
    expect(preview.text).toBe(expected);
    const state = await send(aws, 'publishLesson', {...fields, preview: preview.preview, approved: true});
    expect(state.library.outgoing).toMatchObject([{text: expected, audience: 'FinOps'}]);
    return fields.id;
}

function recipient(kind) {
    const files = readFiles(kind, finops);
    return {files, intent: requests[kind], validator: createInstalledSdkValidator(files)};
}

describe.each(['retry', 'coalescing'])('%s v1', kind => {
    const expected = lessonText(kind, true);
    test('no promotion from passing types and generic tests, or a misleading test or repair', async () => {
        const before = readFiles(kind, aws), applied = readFiles(kind, aws, true);
        const generic = await capture(aws, undefined, before, applied);
        expect(generic.strategy).toBeUndefined();
        expect(generic.history.at(-1).outcome.readRepair.kind).toBe(kind);
        const change = applied.at(-1);
        expect(readRepair(before, [{...change, content: change.content.replace('GET', 'POST')}], sdk)).toBeUndefined();
        expect(readRepair(before, [change, applied.at(-2)], sdk)).toBeUndefined();
        for (const test of [before.at(-2).content.replace('./pages', './unrelated'),
            before.at(-2).content.replace('assert.equal(calls, 3)', 'assert.equal(1, 1)')]) {
            const fake = structuredClone(before);
            fake.at(-2).content = test;
            expect(readRepair(fake, [change], sdk)).toBeUndefined();
        }
        const noProof = await capture(other, undefined, before, applied, {...checks, acceptance: 'failed'});
        expect(noProof.strategy).toBeUndefined();
    });

    test('rejects ambiguous, incompatible, conflicting or unsafe transfers and prefers reviewed local work', async () => {
        await contribute(kind);
        await subscribe(finops, 'FinOps');
        const options = recipient(kind);
        const ask = jest.fn(async () => true);
        const changed = replace => options.files.map(f => f.path === target ? {...f, content: replace(f.content)} : f);
        const near = [
            changed(s => s.replace('GET', 'POST')), changed(s => s.replace("'v1'", "'v2'")),
            changed(s => kind === 'retry' ? s.replace('sdkRetries: 0', 'sdkRetries: 2') : s.replace('in-flight', 'persistent')),
            changed(s => kind === 'retry' ? s.replace('idempotent: true', 'idempotent: boolean') : s.replace('region:', 'zone:')),
        ];
        for (const files of near) expect(readTarget(files, [target], sdk, options.intent)).toBeUndefined();
        const ambiguous = [...options.files, {path: '/pages.js', content: 'export function fetchReport() {}'}];
        expect(readTarget(ambiguous, [target], sdk, options.intent)).toBeUndefined();
        const guide = {path: '/AGENTS.md', content: 'Never retry or share requests'};
        const dependency = structuredClone(options.files);
        dependency[0].content = dependency[0].content.replace('1.9.1', '1.9.2');
        for (const [change, request] of [
            ...near.map(files => [{files}]), [{files: [...options.files, guide]}], [{files: dependency}],
            [{host: '2.0'}], [{validator: Object.assign(() => [], {capabilities: {fingerprint: 'a'.repeat(64)}})}],
            [{intent: options.intent + ' after permission denied'}], [{targets: [target, '/index.ts']}],
            [{}, {skills: [{name: 'rule', content: 'stop'}]}], [{}, {routed: true}],
        ]) expect((await prepare(finops, {...options, ...change, ask}, request)).prompt).not.toContain(expected);
        expect(ask).not.toHaveBeenCalled();
        await reviewRead(kind, finops);
        const local = await prepare(finops, options);
        expect(local.prompt).toContain('"source":"repair","scope":"workspace"');
        expect(local.prompt).not.toContain('"source":"library"');
    });

    test('a superseded contract can be withdrawn without changing legacy grants or granting access', async () => {
        const id = await contribute(kind);
        const fields = choice();
        const {preview} = await send(aws, 'lessonPreview', fields);
        await send(aws, 'publishLesson', {...fields, preview, approved: true});
        const raw = db.execute('read', {scope: aws});
        const grant = key => JSON.parse(Buffer.from(raw.rows.find(row => row.id === key).contribution));
        expect(grant(source.id).version).toBe(1);
        expect(grant(id).version).toBe(2);
        db.execute('publishLesson', {scope: aws, id, token: raw.token,
            payload: Buffer.from(JSON.stringify({...grant(id), contract: 'b'.repeat(64), content: 'a'.repeat(64)}))});
        const owner = await read(aws);
        expect(owner.library.outgoing.find(e => e.id === id)).toEqual({id, audience: 'FinOps', stale: true});
        await subscribe(finops, 'AWS', 'FinOps');
        expect((await prepare(finops, recipient(kind))).prompt).not.toContain(expected);
        expect((await prepare()).prompt).toContain(text);
        const withdrawn = await send(aws, 'withdrawLesson', {id});
        expect(withdrawn.library.outgoing).toMatchObject([{id: source.id, text}]);
    });

    test('restart, provider switch, unsaved edits, withdrawal, pending consent and deletion', async () => {
        const id = await contribute(kind);
        await subscribe(finops, 'FinOps');
        db.close();
        open();
        const options = recipient(kind);
        const switched = await prepare(finops, {...options, configured: () => ({...assistant, model: 'other'})});
        expect(switched.prompt).toContain(expected);
        expect(() => switched.verify(2500)).toThrow(/assistant change/);
        const edited = recipient(kind);
        const pending = await prepare(finops, edited);
        edited.files.at(-1).content += '\n// changed';
        expect(() => pending.verify(2500)).toThrow(/permission/);
        const revoked = await prepare(finops, options);
        await send(aws, 'withdrawLesson', {id});
        expect(() => revoked.verify(2500)).toThrow(/permission/);
        expect((await prepare(finops, options)).prompt).not.toContain(expected);
        const fields = {id, files: readFiles(kind, aws, true), audience: 'FinOps', detailed: true};
        const {preview} = await send(aws, 'lessonPreview', fields);
        await send(aws, 'publishLesson', {...fields, preview, approved: true});
        const ask = jest.fn(async () => {
            await send(aws, 'forget', {id});
            return true;
        });
        expect((await prepare(finops, {...options, ask})).prompt).not.toContain(expected);
        expect(ask).toHaveBeenCalledTimes(1);
        expect((await prepare(finops, options)).prompt).not.toContain(expected);
    });

    test.each(['openai','codex-cli'])('%s paired transfer, no-match, refusal and exact provider boundary', async provider => {
        const id = await contribute(kind);
        const repaired = readFiles(kind, finops, true).at(-1).content;
        const original = readFiles(kind, finops).at(-1).content;
        const control = original.replace('GET', 'POST');
        const line = JSON.stringify({source: 'library', scope: 'Domain · FinOps', evidence: expected});
        async function request(scope, code, denyShare = false) {
            const files = readFiles(kind, scope);
            files.at(-1).content = code;
            const task = {files, intent: requests[kind], target, denyShare};
            const events = await dispatchTask(provider, scope, task, (prompt, input) =>
                JSON.stringify({path: target, content: prompt.includes(line) ? repaired : input.code}));
            expect(JSON.stringify(events)).not.toContain(id);
            return events;
        }
        for (const shared of [false, true]) {
            await subscribe(finops, ...(shared ? ['FinOps'] : []));
            const result = await request(finops, original);
            expect(result.prompts[0].split(line)).toHaveLength(shared ? 2 : 1);
            expect(result.previews).toEqual(shared ? [expect.objectContaining({library: true, excerpt: expected,
                destination: expect.stringContaining(provider)})] : []);
            expect(result.result.content).toBe(shared ? repaired : original);
            expect(await heldOut(kind, result.result.content === repaired)).toBe(shared);
            const noMatch = await request(finops, control);
            expect(noMatch.previews).toHaveLength(0);
            expect(noMatch.result.content).toBe(control);
            expect(noMatch.prompts[0]).not.toContain(expected);
        }
        const refused = await request(finops, original, true);
        expect(refused.previews).toHaveLength(1);
        expect(refused.prompts[0]).not.toContain(expected);
        const excluded = await request(other, original);
        expect(excluded.previews).toHaveLength(0);
        expect(excluded.prompts[0]).not.toContain(expected);
    }, 60000);
});

// A restored backup can contain a contribution alongside a different
// protected envelope. Change only that envelope, never reissue the grant.
test.each(['unchanged', 'legacy', 'missing parent', 'changed lineage', 'superseded', 'review', 'dependencies'])(
    'Patch C · worker restart preserves history and checks grant support · %s', async mode => {
        const filename = path.join(dir, 'cases.sqlite');
        const start = () => {
            const worker = createStorageWorker('Coding memory', 'codingMemoryWorker.cjs', () => ({filename}));
            memory = createCodingMemory(worker, services);
            return worker;
        };
        let worker = start();
        try {
            await approve();
            await subscribe(finops, 'AWS');
            expect((await prepare()).prompt).toContain(text);
            const original = await read(aws);
            const destination = await read(finops);
            await worker.close();
            const raw = db.execute('read', {scope: aws}).rows[0];
            const saved = JSON.parse(Buffer.from(raw.payload));
            const latest = saved.history.at(-1);
            const o = latest.outcome;
            if (mode === 'legacy') o.dependencies.version = 1;
            if (mode === 'dependencies') o.dependencies.tests = '1'.repeat(64);
            if (mode === 'changed lineage') o.lineage.origin = randomUUID();
            if (mode === 'missing parent') o.lineage.edges.push({kind:'repair',id:randomUUID(),revision:1,stages:['included']});
            if (mode === 'superseded') {
                saved.history.push({...latest, supersedes:latest.revision, revision:latest.revision+1});
                saved.strategy.caseRevision++;
            }
            if (mode === 'review') saved.strategy.revision++;
            const sql = new DatabaseSync(filename);
            try {
                sql.prepare('UPDATE entries SET payload=? WHERE scope=? AND id=?')
                    .run(Buffer.from(JSON.stringify(saved)), aws, source.id);
            } finally { sql.close(); }
            worker = start();
            const restored = await read(aws);
            expect(restored.error).toBeUndefined();
            expect(restored.token).toBe(original.token);
            expect(restored.entries[0].history).toEqual(saved.history);
            expect(restored.entries[0].strategy).toEqual(saved.strategy);
            expect(restored.capacity.records[0].expires).toEqual(original.capacity.records[0].expires);
            expect((await read(finops)).token).toBe(destination.token);
            if (['legacy','missing parent'].includes(mode))
                expect(await send(aws,'lessonPreview',choice())).toHaveProperty('error');
            const ask = jest.fn(async () => true);
            const prepared = await prepare(finops,{ask});
            expect(prepared.prompt.includes(text)).toBe(mode === 'unchanged');
            expect(ask).toHaveBeenCalledTimes(mode === 'unchanged' ? 1 : 0);
            expect(db.execute('read',{scope:aws}).rows[0].contribution).toEqual(raw.contribution);
            expect((await read(aws)).token).toBe(original.token);
            expect((await read(finops)).token).toBe(destination.token);
        } finally { await worker.close(); }
    });

test('an unbound pre-C grant remains inspectable but only fresh explicit approval can replace it', async () => {
    await approve();
    await subscribe(finops, 'AWS');
    const {token, rows:[row]} = db.execute('read', {scope:aws});
    const prior = JSON.parse(Buffer.from(row.contribution));
    const manifest = JSON.parse(after[0].content);
    const o = source.history.at(-1).outcome;
    // Exact pre-C applicability digest for this guide/skill/lock-free fixture.
    prior.conditions = createHash('sha256').update(JSON.stringify([o.host,o.sdk,o.policy,[],[],[],
        manifest.dependencies,manifest.devDependencies,manifest.fdo?.compatibility])).digest('hex');
    expect(db.execute('publishLesson',{scope:aws,id:source.id,token,payload:Buffer.from(JSON.stringify(prior))})).toBe('ok');
    const before = await read(aws);
    db.close();
    open();
    expect((await prepare()).prompt).not.toContain(text);
    expect(await read(aws)).toEqual(before);
    expect(before.library.outgoing[0]).toMatchObject({id:source.id,expires:prior.expires});
    await approve();
    expect((await prepare()).prompt).toContain(text);
    expect((await read(aws)).capacity.records).toEqual(before.capacity.records);
});
