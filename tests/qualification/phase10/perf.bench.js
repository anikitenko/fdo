/** @jest-environment node */
// Invoked by perf.cjs only. Use real capture transitions and a closed scratch
// SQLite profile. The SDK and the publishing check are the installed paths.
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {BrowserWindow, ipcMain} from 'electron';
import {bindCodingMemory, editorContextAccess, registerCodingMemory} from '../../../src/ipc/codingMemory';
import {AiCodingAgentChannels} from '../../../src/ipc/channels';
import {closeCodingMemory} from '../../../src/utils/persistence/codingMemory';
import {fixture} from '../../../src/utils/plugins/publishing/releaseControl/oracle.cjs';
import {checkPublishingWorkspace} from '../../../src/utils/plugins/publishing/publishingWorkspace';
import {classifyDependencyChange, memoryEvolution} from '../../../src/utils/persistence/memoryEvolution';
import {environment} from '../../../src/utils/persistence/failureGroups';
import {dependencyIndex} from '../../../src/utils/persistence/memoryDependencies';
import {registryPolicyRevision as policy} from '../../../src/utils/persistence/repairOutcomes';
import {retrieveRepairs} from '../../../src/utils/ai/gateway/codingReferences';
import {revisionOf} from '../../../src/utils/ai/gateway/repairHistory';
import {createInstalledSdkValidator} from '../../../src/utils/sdk/installedSdkValidation';

jest.mock('electron', () => ({
    app: {isPackaged:false, getAppPath: () => process.cwd(), getVersion: () => require('../../../package.json').version},
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn()},
    ipcMain: {handle: jest.fn()},
}));
jest.mock('../../../src/utils/persistence/store', () => ({settings:{get: () => []}}));
jest.mock('../../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const {PROFILE, RESULT, LAUNCH, PHASE, SIZE} = process.env;
const size = Number(SIZE);
const maximum = size === 64;
const successes = maximum ? 50 : 3;
const failures = maximum ? 12 : 3;
const manifest = fixture()[1];
const source = {path:'/index.ts',content:'export function stop() { window.clearTimeout(1); }'};
const fixed = {...source,content:source.content.replace('window.', '')};
const failing = {...source,content:source.content.replace('(1)', '(2)')};
const files = [source, manifest];
const host = require('../../../package.json').version;
const assistantId = 'test';
const services = {host: () => host, validator:createInstalledSdkValidator, skills: () => []};
const latest = entry => entry.history.at(-1).outcome;
const ms = start => Number(process.hrtime.bigint() - start) / 1e6;

function register() {
    const entry = 'file:///FDO/index.html';
    const url = entry + '#/editor?data=synthetic';
    const sender = Object.assign(new EventEmitter(), {mainFrame:{url}, getURL:()=>url, send:jest.fn()});
    const win = Object.assign(new EventEmitter(), {__fdoEditorWindow:true, __fdoPluginId:'test',
        webContents:sender, isDestroyed:()=>false});
    const event = {sender,senderFrame:sender.mainFrame};
    let handler;
    ipcMain.handle.mockImplementation((channel, fn) => {
        if (channel === AiCodingAgentChannels.MEMORY) handler = fn;
    });
    BrowserWindow.fromWebContents.mockReturnValue(win);
    BrowserWindow.getAllWindows.mockReturnValue([win]);
    registerCodingMemory(entry, PROFILE);
    bindCodingMemory(win,url,{id:'test',home:path.join(PROFILE,'plugin')});
    return {send: command => handler(event,command), event};
}

async function seed() {
    const {send,event} = register();
    const {token} = await send({op:'configure', enabled:true, token:null});
    const {capture} = await send({op:'learning', enabled:true, token});
    const read = () => send({op:'read'});
    async function accept(index, rejected) {
        const task = 'synthetic-' + index;
        editorContextAccess(event).dispatch(task,capture,{version:1, complete:true, origin:randomUUID(), edges:[]});
        return send({op:'accepted', task, attemptId:task, capture, step:'repair', before:files,
            changes:[rejected ? failing : fixed], assistantId, scoped:true, protectedTests:true});
    }
    for (let index = 1; index <= successes + failures; ++index) {
        const rejected = index > successes;
        const {id,revision} = await accept(index, rejected);
        expect(revision).toBe(1);
        expect(await send({op:'checked',capture,id,revision,rejected,checks:{publishing:rejected ? 'failed' : 'passed'}}))
            .toMatchObject({revision:2});
        if (!rejected) expect(await send({op:'applied',capture,id,revision:2,files:[fixed,manifest]}))
            .toMatchObject({revision:3});
        if (maximum && (index === 18 || index === 34)) {
            const state = await read();
            const [{ids}] = state.capacity.offers;
            expect(ids).toHaveLength(index === 18 ? 18 : 16);
            expect((await send({op:'combine',token:state.token,ids,confirmed:true})).error).toBeFalsy();
        }
    }
    const beforeNotes = await read();
    if (maximum) {
        expect(beforeNotes.limits).toMatchObject({entries:32, sources:64, attempts:12, reserved:2});
        expect(beforeNotes.capacity.records.filter(r => r.kind === 'attempts')).toHaveLength(12);
        expect((await accept(100,true)).skipped).toMatch(/reserved/);
    }
    const add = state => send({op:'create',token:state.token, kind:'fact', text:'Synthetic note', evidence:'Fixture'});
    const state = await add(await add(beforeNotes));
    if (maximum) expect((await add(state)).error).toMatch(/full/);
    checkState(state);
    checkDiscovery(await send({op:'memoryEvolution',files,assistantId}));
    return {size, slots:state.count, attempts:failures, verified:successes, bytes:state.capacity.bytes};
}

function checkState(state) {
    expect(state.error).toBeFalsy();
    expect(state.entries).toHaveLength(size);
    expect(state.count).toBe(maximum ? 32 : 8);
    expect(state.capacity.records.filter(r => r.kind === 'verified')).toHaveLength(successes);
    expect(state.capacity.records.filter(r => r.kind === 'attempts')).toHaveLength(failures);
}

function checkDiscovery(result) {
    expect(result.error).toBeFalsy();
    expect(result.evaluations).toHaveLength(successes + failures);
    expect(result.evaluations.every(row => row.revalidation === 'historical')).toBe(true);
    expect(result.candidates).toMatchObject([{operation:'window.clearTimeout', threshold:3, included:true}]);
    expect(result.candidates[0].roots).toHaveLength(failures);
    expect(result.candidates[0].contrary).toHaveLength(successes);
}

function classify(outcomes, sdk) {
    const changed = [failing, manifest];
    const current = {
        host, sdk, policy, index:dependencyIndex({files:changed, targets:[]}),
        environment:environment(changed), manifest:revisionOf(manifest.content),
        paths:new Set(changed.map(file => revisionOf(file.path))),
    };
    return outcomes.map(outcome => classifyDependencyChange(outcome, current));
}

async function measure(startup) {
    const rows = [];
    let ipc, token, bytes;
    for (let i = 0; i < 5; ++i) {
        const row = {};
        let begin = process.hrtime.bigint();
        if (!ipc) ipc = register();
        const state = await ipc.send({op:'read'});
        row.read = ms(begin);
        checkState(state);
        token ??= state.token;
        bytes ??= state.capacity.bytes;
        expect(state.token).toBe(token);
        expect(state.capacity.bytes).toBe(bytes);

        begin = process.hrtime.bigint();
        const inspection = await ipc.send({op:'memoryEvolution',files,assistantId});
        row.inspection = ms(begin);
        expect(inspection.inspection).toBeTruthy();
        expect(inspection.token).toBe(token);
        checkDiscovery(inspection);

        begin = process.hrtime.bigint();
        const discovery = memoryEvolution(state,{files,services,policy,assistantId});
        row.discovery = ms(begin);
        checkDiscovery(discovery);

        const sdk = discovery.candidates[0].versions[0].sdk;
        expect(discovery.candidates[0].versions[0].sdkVersion).toBe('1.17.0');
        begin = process.hrtime.bigint();
        const retrieved = retrieveRepairs({files,state,targets:[source.path],intent:'Fix DANGEROUS_RUNTIME_API for publishing',
            host,sdk,publish:checkPublishingWorkspace,skills:[]});
        row.retrieval = ms(begin);
        expect(retrieved).toHaveLength(1);
        expect(state.entries.filter(e => latest(e)?.applied).map(e => e.id + '/3')).toContain(retrieved[0].revision);

        const outcomes = state.entries.map(latest).filter(Boolean);
        begin = process.hrtime.bigint();
        const changed = classify(outcomes, sdk);
        row.revalidation = ms(begin);
        expect(changed).toHaveLength(successes + failures);
        expect(changed.every(v => v.revalidation === 'required' && v.reason.includes('source'))).toBe(true);
        rows.push(row);
    }
    expect((await ipc.send({op:'read'})).token).toBe(token);
    return {startup,bytes,rows};
}

test('Phase 10 performance protocol v1', async () => {
    const startup = ms(BigInt(LAUNCH));
    const fetch = jest.spyOn(global,'fetch').mockImplementation(async () => Response.error());
    try {
        const result = PHASE === 'seed' ? await seed() : await measure(startup);
        expect(fetch).not.toHaveBeenCalled();
        fs.writeFileSync(RESULT, JSON.stringify(result));
    } finally {
        await closeCodingMemory();
        fetch.mockRestore();
    }
}, 600000);
