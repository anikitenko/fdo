/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {bindPluginIssues, registerPluginIssues} from '../../src/ipc/pluginIssues';
import {bindPluginIssueEvidence, registerPluginIssueEvidence} from '../../src/ipc/pluginIssueEvidence';
import {settings} from '../../src/utils/persistence/store';
import * as runtime from '../../src/utils/plugins/runtime/pluginRuntimeBundle';
import {copyMemorySdk} from '../helpers/installedMemorySdk';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BrowserWindow,ipcMain} from 'electron';
import {bindCodingMemory, editorContextAccess, registerCodingMemory} from '../../src/ipc/codingMemory';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import {closeCodingMemory} from '../../src/utils/persistence/codingMemory';
import * as storage from '../../src/utils/persistence/storageWorkerClient';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('electron', () => ({
    app: {getVersion: () => '1.0.0', getAppPath: () => process.cwd()},
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn()},
    ipcMain: {handle: jest.fn()},
}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn(() => [])}}));
jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const entry = 'file:///FDO%20Desktop/index.html';
const url = entry + '#/editor?data=same';
const file = n => ({path:'/private.ts',content:'window.clearTimeout('+n+')'});
const files = [...Object.entries(publishingFixture()).map(([name,content])=>({path:'/'+name,content})),file(0)];
const inspect = {op:'memoryEvolution', files, assistantId:'test', threshold:1};
const originalWorker = storage.createStorageWorker;
let dir, windows, invoke, worker, hold, a, peer, other, saved, requests;
const handlers = new Map();
function editor(home) {
    const sender = Object.assign(new EventEmitter(),{mainFrame:{url}, getURL:()=>url, send:jest.fn()});
    const win = Object.assign(new EventEmitter(), {__fdoEditorWindow:true, __fdoPluginId:'same', webContents:sender,
        isDestroyed:()=>!windows.has(sender)});
    windows.set(sender,win);
    const plugin = {id:'same',home:path.join(dir,home)};
    bindCodingMemory(win,url,plugin);
    bindPluginIssues(win,url,plugin);
    bindPluginIssueEvidence(win,url,plugin);
    return {sender,senderFrame:sender.mainFrame,win};
}
const send = (event,command) => invoke(event,command);
const positive = {candidates:[{included:true}],evaluations:[{revalidation:'historical'}]};
async function pending(command = inspect, phase = 'read') {
    const reached = Promise.withResolvers();
    const release = Promise.withResolvers();
    hold = {phase, pause:() => {reached.resolve(); return release.promise;}};
    const result = send(a,command);
    await reached.promise;
    return {result,release:release.resolve};
}
beforeEach(async () => {
    jest.clearAllMocks();
    windows = new Map();
    requests = jest.spyOn(global,'fetch').mockImplementation(async ()=>Response.error());
    settings.get.mockReturnValue([]);
    ipcMain.handle.mockImplementation((channel, handler)=>handlers.set(channel, handler));
    BrowserWindow.fromWebContents.mockImplementation(sender=>windows.get(sender));
    BrowserWindow.getAllWindows.mockImplementation(()=>[...windows.values()]);
    dir = fs.mkdtempSync(path.join(os.tmpdir(),'memory-inspection-'));
    jest.spyOn(storage,'createStorageWorker').mockImplementation((...args) => {
        const client = originalWorker(...args);
        worker = jest.fn(async (op,input) => {
            const result = await client.request(op,input);
            if (op===hold?.phase) {
                const {pause} = hold;
                hold = undefined;
                await pause();
            }
            return result;
        });
        return {...client, request:worker};
    });
    registerCodingMemory(entry,dir);
    registerPluginIssues(entry,dir);
    registerPluginIssueEvidence(entry,dir);
    invoke = handlers.get(AiCodingAgentChannels.MEMORY);
    a = editor('/same');
    peer = editor('/same');
    other = editor('/other');
    await seedInspection();
});

async function seedInspection() {
    const {token} = await send(a,{op:'configure',enabled:true,token:null});
    const {capture} = await send(a,{op:'learning',enabled:true,token});
    const attemptId = randomUUID();
    editorContextAccess(a).dispatch(attemptId,capture,{version:1,complete:true,origin:randomUUID(),edges:[]});
    const {id,revision} = await send(a,{op:'accepted',attemptId,task:'test',capture,step:'repair',before:files,
        changes:[file(1)],assistantId:'test',scoped:true,protectedTests:true});
    expect(await send(a,{op:'checked',capture,id,revision,checks:{publishing:'failed'},rejected:true})).toMatchObject({changed:true});
    saved = await send(a,{op:'read'});
    expect(await send(a,inspect)).toMatchObject(positive);
    worker.mockClear();
}
afterEach(async () => {
    await closeCodingMemory();
    expect(requests).not.toHaveBeenCalled();
    jest.restoreAllMocks();
    fs.rmSync(dir,{recursive:true,force:true});
});

test.each(['requester','peer','unrelated'])('held projection and %s source change', async mode => {
    const {result,release} = await pending();
    await send({requester:a,peer,unrelated:other}[mode],{op:'sourceChanged'});
    release();
    expect(await result).toMatchObject(mode==='unrelated' ? positive : {error:expect.any(String)});
    expect(worker.mock.calls.every(([op])=>['read','captureState'].includes(op))).toBe(true);
    expect(await send(a,{op:'read'})).toEqual(saved);
});

const conflict = {error:expect.stringMatching(/Memory changed/)};
test('latest inspection supersedes a held reader without retiring fresh readers', async () => {
    const {result,release} = await pending();
    const latest = send(peer,inspect);
    release();
    expect(await result).toMatchObject(conflict);
    expect(await latest).toMatchObject(positive);
    expect(await send(a,inspect)).toMatchObject(positive);
});

test('late completion after final token check cannot cross a peer change or unregister the fresh generation', async () => {
    const {result,release} = await pending(inspect,'captureState');
    await send(peer,{op:'lessonSourceChanged'});
    const next = send(peer,inspect);
    release();
    expect(await result).toMatchObject(conflict);
    expect(await next).toMatchObject(positive);
});

test('queued permission change invalidates an older snapshot even before committing', async () => {
    const {result,release} = await pending();
    const update = send(peer,{op:'learning',enabled:false,token:saved.token});
    release();
    expect(await result).toMatchObject(conflict);
    expect(await update).toMatchObject({capture:null});
    expect(await send(a,inspect)).toMatchObject({candidates:[]});
});

test.each(['token','capture'])('a worker snapshot with a changed %s is discarded', async field => {
    const {result,release} = await pending();
    const db = new DatabaseSync(path.join(dir,'coding-memory.sqlite'));
    try {
        db.prepare('UPDATE workspaces SET '+field+'=? WHERE token=?').run(randomUUID(),saved.token);
    } finally { db.close(); }
    release();
    expect(await result).toMatchObject(conflict);
});

test('retention deadline at delivery invalidates an earlier worker snapshot', async () => {
    const {result,release} = await pending(inspect,'captureState');
    jest.spyOn(Date,'now').mockReturnValue(saved.capacity.records[0].expires);
    release();
    expect(await result).toMatchObject(conflict);
});

test.each(['close','rebind','replace requester','detach','redock'])('%s during an inspection', async mode => {
    const child = new EventEmitter();
    const detach = () => peer.sender.emit('did-create-window', child, {frameName:'fdo-ai-assistant'});
    if (mode === 'redock') detach();
    const {result,release} = await pending();
    if (mode === 'close') {
        windows.delete(peer.sender);
        peer.win.emit('closed');
    }
    if (mode === 'rebind' || mode === 'replace requester')
        bindCodingMemory(mode === 'rebind' ? peer.win : a.win,url,{id:'same',home:path.join(dir,'new')});
    if (mode === 'detach') detach();
    if (mode === 'redock') child.emit('closed');
    release();
    expect(await result).toMatchObject(conflict);
    if (mode === 'replace requester') expect(await send(a,{op:'read'})).toMatchObject({enabled:false});
    else expect(await send(a,inspect)).toMatchObject(positive);
});

test('closing storage retires a delayed completion even when the new session has identical bytes', async () => {
    const {result,release} = await pending(inspect,'captureState');
    await closeCodingMemory();
    registerCodingMemory(entry,dir);
    invoke = handlers.get(AiCodingAgentChannels.MEMORY);
    release();
    expect(await result).toMatchObject(conflict);
    expect(await send(a,{op:'read'})).toEqual(saved);
    expect(await send(a,inspect)).toMatchObject(positive);
});

test.each(['issue','evidence'])('only commits in this bound %s store retire pending inspections', async kind => {
    const issue = kind === 'issue';
    const apply = handlers.get(issue ? AiCodingAgentChannels.PLUGIN_ISSUES : AiCodingAgentChannels.PLUGIN_ISSUE_EVIDENCE);
    const data = issue ? {op:'create', commandId:'issue-test',title:'Synthetic issue'} : {
        op:'capture', commandId:'evidence-test',kind:'screenshot',source:'preview',description:'Synthetic evidence',
        bytesBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    };
    for (const target of [other,peer]) {
        const {result,release} = await pending();
        const changed = await apply(target,data);
        release();
        expect(changed.ok).toBe(true);
        expect(await result).toMatchObject(target===peer ? conflict : positive);
    }
    expect(worker.mock.calls.every(([op])=>['read','captureState'].includes(op))).toBe(true);
});

test('only the relevant assistant assignment is bound to the pending inspection', async () => {
    const skill = {enabled:true,name:'test',content:'---\nname: test\ndescription: test\n---\nSynthetic'};
    for (const id of ['unrelated','test']) {
        const {result,release} = await pending();
        settings.get.mockReturnValue([{...skill,assistantIds:[id]}]);
        release();
        expect(await result).toMatchObject(id==='test' ? conflict : positive);
    }
});

test('a replacement SDK root with identical installed files invalidates inspection', async () => {
    const replacement = copyMemorySdk(dir);
    const {result,release} = await pending();
    jest.spyOn(runtime,'getHostPluginNodeModulesPath').mockReturnValue(replacement.modules);
    release();
    expect(await result).toMatchObject(conflict);
});

test.each([{op:'issueLearning',files},{op:'regressionHints',files,targets:['/private.ts'],tests:[]}])(
    'peer changes retire the pending $op consumer',async command => {
        const {result,release} = await pending(command);
        await send(peer,{op:'lessonSourceChanged'});
        release();
        expect(await result).toMatchObject(conflict);
    });

test('a source invalidation notifies only the bound peer, without a memory write or transfer of authority', async () => {
    for (const editor of [a, peer, other]) editor.sender.send.mockClear();
    const access = editorContextAccess(a);
    await send(peer,{op:'lessonSourceChanged'});
    expect(a.sender.send.mock.calls).toEqual([[AiCodingAgentChannels.MEMORY_CHANGED,'inspection']]);
    expect(other.sender.send).not.toHaveBeenCalled();
    expect(peer.sender.send).not.toHaveBeenCalled();
    expect(access.current()).toBe(true);
    expect(worker).not.toHaveBeenCalled();
});

// Seed the same exact scope through an installed binding and a draft binding.
// Hold only delivery of the worker response, never its value or the IPC call.
async function delayedDraft() {
    const reached = Promise.withResolvers();
    const unblock = Promise.withResolvers();
    hold = {phase:'draft', pause:() => { reached.resolve(); return unblock.promise; }};
    const late = editor(randomUUID());
    bindCodingMemory(late.win, url);
    await reached.promise;
    return {late, release:unblock.resolve};
}

test.each(['peer edit','newer completed','newer pending','unrelated','unchanged','close','rebind','restart'])(
    'inspection invoked before draft identity resolves · %s', async mode => {
        bindCodingMemory(a.win, url, undefined, true);
        const generation = await editorContextAccess(a).owner.generation;
        bindCodingMemory(peer.win, url, {id:'same', home:dir, editorWorkspaceId:generation});
        await seedInspection();
        expect(await send(peer,inspect)).toMatchObject(positive);
        worker.mockClear();

        const {late,release} = await delayedDraft();
        late.sender.send.mockClear();
        const old = send(late,inspect);
        const originalWorkerCalls = worker.mock.calls;
        let fresh;
        if (mode === 'peer edit' || mode === 'unrelated')
            expect(await send(mode === 'peer edit' ? peer : other,{op:'sourceChanged'})).toEqual({});
        if (mode === 'newer completed') expect(await send(peer,inspect)).toMatchObject(positive);
        if (mode === 'newer pending') fresh = await pending();
        if (mode === 'close') late.win.emit('closed');
        if (mode === 'rebind') bindCodingMemory(late.win,url,{id:'same',home:dir});
        if (mode === 'restart') {
            await closeCodingMemory();
            registerCodingMemory(entry,dir);
            invoke = handlers.get(AiCodingAgentChannels.MEMORY);
            expect(worker.mock.calls.map(([op]) => op)).toEqual(['prune']);
        }
        release();
        // The older request must settle without waiting on the newer read.
        const actual = await old.finally(() => fresh?.release());
        if (fresh) expect(await fresh.result).toMatchObject(positive);
        if (mode === 'peer edit' || mode === 'unrelated')
            expect(late.sender.send.mock.calls).toEqual(mode === 'peer edit' ?
                [[AiCodingAgentChannels.MEMORY_CHANGED,'inspection']] : []);
        expect(actual).toMatchObject(['unrelated','unchanged'].includes(mode) ? positive : {error:expect.any(String)});
        expect(originalWorkerCalls.every(([op])=>['draft','read','captureState'].includes(op))).toBe(true);
        expect(await send(peer,{op:'read'})).toEqual(saved);
        expect(await send(peer,inspect)).toMatchObject(positive);
    }, 30000);

test('two delayed draft replies in reverse order preserve the newer inspection', async () => {
    bindCodingMemory(a.win,url,undefined,true);
    await seedInspection();
    const first = await delayedDraft();
    const second = await delayedDraft();
    const old = send(first.late,inspect);
    const latest = send(second.late,inspect);
    second.release();
    expect(await latest).toMatchObject(positive);
    first.release();
    expect(await old).toMatchObject(conflict);
    expect(await send(first.late,inspect)).toMatchObject(positive);
}, 30000);
