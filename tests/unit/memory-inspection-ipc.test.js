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
import {BrowserWindow,ipcMain,dialog} from 'electron';
import {bindCodingMemory, editorContextAccess, registerCodingMemory} from '../../src/ipc/codingMemory';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import {closeCodingMemory} from '../../src/utils/persistence/codingMemory';
import * as storage from '../../src/utils/persistence/storageWorkerClient';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('electron', () => ({
    dialog:{showSaveDialog:jest.fn()},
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

const selected = (view, op, fields={}) => ({
    op, files, assistantId:'test', token:view.token, inspection:view.inspection, ...fields,
});
const opportunities = (editor=a) => send(editor,{op:'memoryEvolution',files,assistantId:'test'});
const settingsFor = (view, sharing=true) => selected(view,'improvementSettings',{threshold:2,sharing});
const decide = (view, action='review', fields={}) => selected(view,'improvementReview',{
    id:view.candidates[0].id, action, ...fields,
});
async function rejectSynthetic(task,content,assistantId='test') {
    const {capture} = saved;
    const attemptId = randomUUID();
    editorContextAccess(a).dispatch(attemptId,capture,{version:1,complete:true,origin:randomUUID(),edges:[]});
    const {id,revision} = await send(a,{op:'accepted',attemptId,task,capture,step:'repair',before:files,
        changes:[{path:'/private.ts',content}],assistantId,scoped:true,protectedTests:true});
    expect(await send(a,{op:'checked',id,capture,revision,checks:{publishing:'failed'},rejected:true}))
        .toMatchObject({changed:true});
    return id;
}

test('a token-changing write retires the owner inspection and refreshes peers only in its workspace', async () => {
    const view = await opportunities();
    for (const editor of [a, peer, other]) editor.sender.send.mockClear();
    const unrelated = await send(other, {op:'configure', enabled:true, token:null});
    expect(unrelated.enabled).toBe(true);
    expect(a.sender.send).not.toHaveBeenCalled();
    expect(peer.sender.send).not.toHaveBeenCalled();
    other.sender.send.mockClear();

    const off = await send(a, {op:'learning', enabled:false, token:view.token});
    expect(off.token).not.toBe(view.token);
    expect(off.capture).toBeFalsy();
    expect(a.sender.send.mock.calls).toEqual([[AiCodingAgentChannels.MEMORY_CHANGED,'inspection']]);
    expect(peer.sender.send.mock.calls).toEqual([[AiCodingAgentChannels.MEMORY_CHANGED]]);
    expect(other.sender.send).not.toHaveBeenCalled();
    expect(await send(a,settingsFor(view))).toHaveProperty('error');
    expect((await send(a,{op:'read'})).token).toBe(off.token);
    expect(requests).not.toHaveBeenCalled();
});

test.each([inspect, {op:'issueLearning',files}, {op:'regressionHints',files,targets:['/private.ts'],tests:[]}])(
    'owner writes notify once per delivered $op view, even after a refused write', async query => {
        const owner = editor('/same');
        const note = token => send(owner,{op:'create',token,kind:'fact',text:'Synthetic note',evidence:''});
        const first = await note(saved.token);
        expect(first.error).toBeFalsy();
        expect(owner.sender.send).not.toHaveBeenCalled();
        expect(await send(owner,query)).not.toHaveProperty('error');
        expect(await note(saved.token)).toHaveProperty('error');
        expect(owner.sender.send).not.toHaveBeenCalled();
        const next = await note(first.token);
        expect(next.error).toBeFalsy();
        expect(owner.sender.send.mock.calls).toEqual([[AiCodingAgentChannels.MEMORY_CHANGED,'inspection']]);
        const last = await note(next.token);
        expect(last.error).toBeFalsy();
        expect(owner.sender.send).toHaveBeenCalledTimes(1);
        expect(await send(owner,query)).not.toHaveProperty('error');
        owner.sender.emit('did-navigate');
        expect((await note(last.token)).error).toBeFalsy();
        expect(owner.sender.send).toHaveBeenCalledTimes(1);
    });

test('discovery settings and attribution are explicit, protected, revision-bound and withdrawable', async () => {
    const initial = await opportunities();
    expect(initial).toMatchObject({threshold:3,sharing:false,candidates:[{reviewed:false,cause:'unknown'}]});
    expect(await send(peer,settingsFor(initial))).toHaveProperty('error');
    expect(await send(a,settingsFor(initial))).toEqual({changed:true});
    const before = await opportunities();
    expect(before).toMatchObject({threshold:2,sharing:true});
    expect(await send(a,decide(before,'review',{cause:'sdk',severity:'high'}))).toEqual({changed:true});
    expect(await send(a,decide(before,'dismiss'))).toHaveProperty('error');
    await closeCodingMemory();
    registerCodingMemory(entry,dir);
    invoke = handlers.get(AiCodingAgentChannels.MEMORY);
    const restored = await opportunities(peer);
    expect(restored.candidates[0]).toMatchObject({reviewed:true,cause:'sdk',severity:'high',included:false});
    expect((await send(a,{op:'read'})).capacity.records).toEqual(saved.capacity.records);
    expect(await send(peer,decide(restored,'snooze'))).toEqual({changed:true});
    const paused = await opportunities();
    expect(paused.candidates[0].snoozeUntil).toBeGreaterThan(Date.now());
    expect(await send(a,decide(paused,'restore'))).toEqual({changed:true});
    expect(await send(a,decide(await opportunities(),'dismiss'))).toEqual({changed:true});
    expect((await opportunities()).candidates[0].dismissed).toBe(true);
    expect(await send(a,decide(await opportunities(),'withdraw'))).toEqual({changed:true});
    expect((await opportunities()).candidates[0]).toMatchObject({reviewed:false,cause:'unknown',dismissed:false});
    expect((await opportunities(other)).candidates).toEqual([]);
},30000);

test('inspection decisions are retired by peer edits even with identical files, not by unrelated changes', async () => {
    const view = await opportunities();
    await send(peer,{op:'sourceChanged'});
    expect(await send(a,settingsFor(view))).toHaveProperty('error');
    const current = await opportunities();
    await send(other,{op:'sourceChanged'});
    expect(await send(a,settingsFor(current))).toEqual({changed:true});
    const updated = await opportunities();
    expect(await send(a,{...decide(updated,'dismiss'),files:[...files,file(42)]})).toHaveProperty('error');
    expect(await send(a,{...decide(updated,'dismiss'),repairPolicy:['new']})).toHaveProperty('error');
    await send(peer,{op:'learning',enabled:false,token:updated.token});
    expect(await send(a,decide(updated))).toHaveProperty('error');
    expect((await opportunities()).candidates).toEqual([]);
},30000);

test.each([['dismiss','test'],['dismiss','second'],['review','test'],['review','second']])(
    'disjoint %s survives another review by %s and restart until evidence changes',async(action,assistantId)=>{
        const first = await opportunities();
        const original = first.candidates[0];
        expect(await send(a,decide(first,action,{cause:'project',severity:'high'}))).toEqual({changed:true});
        await rejectSynthetic('second task','window.setTimeout(fn,1)',assistantId);
        const alternate = await send(a,{op:'memoryEvolution',files,assistantId});
        const other = alternate.candidates.find(c=>c.id!==original.id);
        expect(other.roots).toHaveLength(1);
        expect(await send(a,decide(alternate,'review',{assistantId,id:other.id,cause:'sdk',severity:'low'})))
            .toEqual({changed:true});
        await closeCodingMemory();
        registerCodingMemory(entry,dir);
        invoke = handlers.get(AiCodingAgentChannels.MEMORY);
        const restored = await opportunities();
        const match = restored.candidates.find(c=>c.id===original.id);
        expect(match.versions[0].stamp).toBe(original.versions[0].stamp);
        expect(match).toMatchObject(action==='dismiss' ? {dismissed:true} :
            {reviewed:true,cause:'project',severity:'high'});
        const id = original.roots[0].id;
        for (const disabled of [true,false])
            await send(peer,{op:'status',id,disabled,token:(await opportunities(peer)).token});
        expect((await opportunities()).candidates.find(c=>c.id===original.id))
            .toMatchObject({dismissed:false,reviewed:false,cause:'unknown'});
    },30000);

describe('host-owned synthetic report export', () => {
    const prior = process.env.FDO_FEEDBACK_STORE;
    let view, file, store, prepare;
    beforeEach(async () => {
        process.env.FDO_FEEDBACK_STORE = store = path.join(dir,'feedback');
        file = path.join(dir,'report.json');
        dialog.showSaveDialog.mockReset().mockResolvedValue({filePath:file});
        const first = await opportunities();
        const root = first.candidates[0].roots[0];
        const selection = {id:first.candidates[0].id,manual:root.id};
        expect(await send(a,selected(first,'improvementDraft',selection))).toHaveProperty('error');
        expect(await send(a,settingsFor(first))).toEqual({changed:true});
        view = await opportunities();
        prepare = selected(view,'improvementDraft',selection);
    });
    afterEach(()=>{
        if (prior === undefined) delete process.env.FDO_FEEDBACK_STORE;
        else process.env.FDO_FEEDBACK_STORE = prior;
    });
    const exportOf = preview => selected(view,'improvementExport',{id:prepare.id,draft:preview.draft,approved:true});
    const navigate = (editor=a) => editor.sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});
    describe('document-bound GitHub approval',()=>{
        beforeEach(()=>{process.env.FDO_FEEDBACK_GITHUB_TOKEN='offline-only';});
        afterEach(()=>{delete process.env.FDO_FEEDBACK_GITHUB_TOKEN;});
        const local = fn => require('../../services/feedback/store.mjs').withStore(store,fn);
        const action = (id,fields) => selected(view,'improvementPublication',{id:prepare.id,reportId:id,...fields});
        const review = id => local(db=>{
            db.prepare("INSERT INTO reviews VALUES(?,1,'accepted','isolated-check',?)").run(id,new Date().toISOString());
            db.prepare("UPDATE reports SET status='accepted',revision=1,review='isolated-check' WHERE id=?").run(id);
        });
        const submit = {purpose:'submit',repo:'anikitenko/fdo'};
        async function offer() {
            const draft = await send(a,prepare);
            const id = draft.report.id;
            expect(await send(a,exportOf(draft))).toMatchObject({exported:true});
            review(id);
            const preview = await send(a,action(id,{action:'prepare',...submit}));
            expect(preview).toMatchObject({method:'POST',approval:expect.any(String),
                endpoint:'https://api.github.com/repos/anikitenko/fdo/issues'});
            expect(JSON.stringify(preview)).not.toContain('offline-only');
            expect(preview.payload.body).not.toContain(id);
            return action(id,{action:'execute',...submit,approved:true,approval:preview.approval});
        }
        const retire = cmd => action(cmd.reportId,{action:'cancel',approval:cmd.approval});
        const replace = cmd => action(cmd.reportId,{action:'prepare',...submit,replaces:cmd.approval});
        const rows = () => local(db=>db.prepare('SELECT state FROM submissions').all());
        function capture(request) {
            requests.mockImplementation(async(url,options)=>{
                expect(options.method).toBe('POST');
                return request(JSON.parse(options.body));
            });
        }
        const created = body => Response.json({...body,number:5,repository_url:'https://api.github.com/repos/anikitenko/fdo',
            html_url:'https://github.com/anikitenko/fdo/issues/5'},{status:201});
        test.each(['execute','cancel','prepare'])('stale %s consumes the old approval even after skill restoration',async mode=>{
            const cmd=await offer();
            settings.get.mockReturnValue([{enabled:true,name:'test',assistantIds:['test'],
                content:'---\nname: test\ndescription: test\n---\nSynthetic'}]);
            const stale = mode==='execute'?cmd:mode==='cancel'?retire(cmd):action(cmd.reportId,{action:'prepare',...submit});
            expect(await send(a,stale)).toHaveProperty('error');
            settings.get.mockReturnValue([]);
            expect(await send(a,cmd)).toHaveProperty('error');
            expect(rows()).toEqual([]);
            expect(requests).not.toHaveBeenCalled();
        },30000);
        test('obsolete execute, cancel and replacement cannot retire the current offer',async()=>{
            const cmd=await offer();
            const fresh=await send(a,replace(cmd));
            expect(fresh.approval).toBeDefined();
            for (const obsolete of [cmd,retire(cmd),replace(cmd)])
                expect(await send(a,obsolete)).toHaveProperty('error');
            expect(rows()).toEqual([]);
            capture(created);
            try {
                const current={...cmd,approval:fresh.approval};
                expect(await send(a,current)).toMatchObject({state:'submitted'});
                expect(await send(a,current)).toHaveProperty('error');
                expect(requests).toHaveBeenCalledTimes(1);
                expect(rows()).toEqual([{state:'submitted'}]);
            } finally { requests.mockClear(); }
        },30000);
        test.each(['cancel','replace'])('%s during the held execution check fences dispatch',async mode=>{
            const cmd=await offer();
            const {result,release}=await pending(cmd);
            const early=await send(a,mode==='cancel'?retire(cmd):replace(cmd));
            release();
            const end=await result;
            if (mode==='cancel') expect(early).toEqual({cancelled:true});
            else expect(early.error).toMatch(/retired/);
            expect(end).toHaveProperty('error');
            expect(await send(a,cmd)).toHaveProperty('error');
            expect(requests).not.toHaveBeenCalled();
            expect(rows()).toEqual([]);
            const next=await send(a,action(cmd.reportId,{action:'prepare',...submit}));
            expect(next.approval).toBeDefined();
        },30000);
        test.each(['lost','confirmed'])('after dispatch cancellation is refused and %s response settles independently',async mode=>{
            const cmd=await offer(), sent=Promise.withResolvers(), reply=Promise.withResolvers();
            capture(body=>{sent.resolve(body);return reply.promise;});
            try {
                const result=send(a,cmd);
                const payload=await sent.promise;
                const cancel=await send(a,retire(cmd));
                expect(cancel.error).toMatch(/dispatched/);
                expect(cancel.cancelled).toBeUndefined();
                expect(await send(a,replace(cmd))).toHaveProperty('error');
                expect(rows()).toEqual([{state:'pending'}]);
                reply.resolve(mode==='lost'?Response.error():created(payload));
                const state=mode==='lost'?'pending':'submitted';
                expect(await result).toMatchObject({state});
                expect(await send(a,retire(cmd))).toHaveProperty('error');
                expect(rows()).toEqual([{state}]);
                expect(requests).toHaveBeenCalledTimes(1);
            } finally { reply.resolve(Response.error()); requests.mockClear(); }
        },30000);
        test('a local export is reported, unbound IDs and forged approval fields have no authority',async()=>{
            const draft = await send(a,prepare);
            const id = draft.report.id;
            const inspect = action(id,{action:'inspect'});
            expect(await send(a,inspect)).toHaveProperty('error');
            expect(fs.existsSync(store)).toBe(false);
            expect(await send(a,exportOf(draft))).toMatchObject({exported:true});
            expect(await send(a,inspect)).toMatchObject({eligible:false,status:'reported',report:draft.report});
            expect(await send(a,action(id,{action:'prepare',...submit}))).toHaveProperty('error');
            expect(await send(a,{...inspect,reportId:randomUUID()})).toHaveProperty('error');
            review(id);
            expect(await send(a,action(id,{action:'prepare',...submit,repo:'elsewhere/project'}))).toHaveProperty('error');
            expect(await send(a,action(id,{action:'prepare',...submit,payload:{title:'other'}}))).toHaveProperty('error');
            expect(await send(a,inspect)).toMatchObject({eligible:true,status:'accepted',issues:[]});
            local(db=>db.exec('DELETE FROM desktop_receipts'));
            expect(await send(a,inspect)).toHaveProperty('error');
        },30000);
        test.each(['reload','peer','revision','revoke','token','purpose','destination','cancel','timeout','profile','held read'])(
            '%s invalidates a reviewed action before reservation',async mode=>{
                const command = await offer();
                if (mode==='reload') navigate();
                if (mode==='peer') await send(peer,{op:'sourceChanged'});
                if (mode==='revision') local(db=>db.exec('UPDATE reports SET revision=revision+1'));
                if (mode==='revoke') local(db=>db.exec("UPDATE reports SET status='rejected'"));
                if (mode==='token') process.env.FDO_FEEDBACK_GITHUB_TOKEN='other-offline-only';
                if (mode==='purpose') command.purpose='lookup';
                if (mode==='destination') command.repo='anikitenko/fdo-sdk';
                if (mode==='cancel') expect(await send(a,action(command.reportId,{action:'cancel',approval:command.approval})))
                    .toEqual({cancelled:true});
                if (mode==='profile') process.env.FDO_FEEDBACK_STORE=path.join(dir,'elsewhere');
                if (mode==='timeout') jest.spyOn(Date,'now').mockReturnValue(Date.now()+310000);
                if (mode==='held read') {
                    const {result,release}=await pending(command);
                    navigate();
                    release();
                    expect(await result).toHaveProperty('error');
                } else expect(await send(a,command)).toHaveProperty('error');
                expect(local(db=>db.prepare('SELECT * FROM submissions').all())).toEqual([]);
                expect(fs.existsSync(path.join(dir,'elsewhere'))).toBe(false);
                expect(requests).not.toHaveBeenCalled();
            },30000);
    });

    test.each(['reload','new frame','picker','final read','renderer gone'])(
        'document replacement at %s retires a cancelled approval and permits a fresh review',async mode=>{
            const draft = await send(a,prepare);
            const command = exportOf(draft);
            dialog.showSaveDialog.mockResolvedValueOnce({canceled:true});
            expect(await send(a,command)).toEqual({cancelled:true});
            let event = a;
            if (mode==='reload') navigate();
            if (mode==='renderer gone') a.sender.emit('render-process-gone');
            if (mode==='new frame') {
                a.sender.mainFrame = {url};
                event = {...a,senderFrame:a.sender.mainFrame};
            }
            const held = Promise.withResolvers(), resume = Promise.withResolvers();
            if (mode==='picker' || mode==='final read') dialog.showSaveDialog.mockImplementationOnce(async()=>{
                if (mode==='picker') navigate();
                else hold = {phase:'captureState',pause:()=>{held.resolve();return resume.promise;}};
                return {filePath:file};
            });
            const result = send(event,command);
            if (mode==='final read') {
                await held.promise;
                navigate();
                resume.resolve();
            }
            expect(await result).toHaveProperty('error');
            expect(dialog.showSaveDialog).toHaveBeenCalledTimes(['picker','final read'].includes(mode)?2:1);
            expect(fs.existsSync(file) || fs.existsSync(store)).toBe(false);
            view = await opportunities(event);
            const fresh = await send(event,{...prepare,inspection:view.inspection});
            expect(fresh.draft).toBeDefined();
            expect(fresh.draft).not.toBe(draft.draft);
            navigate(other);
            event.sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});
            event.sender.emit('did-start-navigation',{isMainFrame:false,isSameDocument:false});
            expect(await send(event,exportOf(fresh))).toMatchObject({exported:true});
            expect(fs.readFileSync(file,'utf8')).toBe(JSON.stringify(fresh.report));
        },30000);

    test('a held inspection cannot offer a review to the next document',async()=>{
        const {result,release} = await pending({op:'memoryEvolution',files,assistantId:'test'});
        navigate();
        release();
        expect(await result).toHaveProperty('error');
        expect(await opportunities()).toHaveProperty('inspection');
    });

    test.each(['intact','edited','replaced','retired'])('partial commit with %s file never retries the file write',async mode=>{
        const {withStore} = require('../../services/feedback/store.mjs');
        const rows = () => withStore(store,db=>db.prepare('SELECT id,body,status FROM reports').all());
        const draft = await send(a,prepare);
        const command = exportOf(draft);
        expect(rows()).toEqual([]);
        const reader = new DatabaseSync(path.join(store,'feedback.sqlite'),{readOnly:true});
        let partial;
        try {
            reader.exec('BEGIN');
            reader.prepare('SELECT * FROM reports').all();
            partial = await send(a,command);
        } finally {reader.close();}
        const body = JSON.stringify(draft.report);
        expect(fs.readFileSync(file,'utf8')).toBe(body);
        expect(rows()).toEqual([]);
        expect(partial).toMatchObject({partial:true,store:'blocked',error:expect.stringMatching(/file was written/i),
            recovery:expect.any(String)});
        if (mode==='edited') fs.writeFileSync(file,'user edit');
        if (mode==='replaced') {
            fs.renameSync(file,file+'.prior');
            fs.writeFileSync(file,'replacement');
        }
        const existing = fs.readFileSync(file,'utf8');
        expect(await send(a,command)).toEqual(partial);
        expect(rows()).toEqual([]);
        const retry = {...command,recovery:partial.recovery};
        expect(await send(a,{...retry,approved:false})).toHaveProperty('error');
        expect(await send(a,{...retry,recovery:randomUUID()})).toHaveProperty('error');
        if (mode==='retired') {
            await send(peer,{op:'sourceChanged'});
            expect(await send(a,retry)).toHaveProperty('error');
            expect(rows()).toEqual([]);
        } else {
            const success = await send(a,retry);
            expect(success).toMatchObject({reconciled:true,id:draft.report.id});
            expect(await send(a,retry)).toEqual(success);
            expect(rows()).toEqual([{id:draft.report.id,body,status:'reported'}]);
            const inspect = selected(view,'improvementPublication',{action:'inspect',id:prepare.id,reportId:draft.report.id});
            expect(await send(a,inspect)).toMatchObject({status:'reported',eligible:false,issues:[]});
        }
        expect(fs.readFileSync(file,'utf8')).toBe(existing);
        expect(dialog.showSaveDialog).toHaveBeenCalledTimes(1);
    },30000);

    test('pre-existing file is never claimed for recovery',async()=>{
        const {withStore} = require('../../services/feedback/store.mjs');
        expect(withStore(store, db=>db.prepare('SELECT * FROM reports').all())).toEqual([]);
        fs.writeFileSync(file,'existing');
        const draft = await send(a,prepare);
        const failed = await send(a,exportOf(draft));
        expect(failed.error).toBeTruthy();
        expect(failed.recovery).toBeUndefined();
        expect(fs.readFileSync(file,'utf8')).toBe('existing');
        const db = new DatabaseSync(path.join(store,'feedback.sqlite'),{readOnly:true});
        try {expect(db.prepare('SELECT * FROM reports').all()).toEqual([]);}
        finally {db.close();}
    });

    test('lost acknowledgement after a real commit reconciles one existing row without opening the picker again',async()=>{
        const draft = await send(a,prepare);
        const command = exportOf(draft);
        const exec = DatabaseSync.prototype.exec;
        const fault = jest.spyOn(DatabaseSync.prototype,'exec').mockImplementation(function(sql) {
            const reply = exec.call(this,sql);
            if (sql==='COMMIT') throw Error('Synthetic lost acknowledgement');
            return reply;
        });
        const partial = await send(a,command);
        fault.mockRestore();
        expect(partial).toMatchObject({partial:true,store:'unknown',recovery:expect.any(String)});
        const db = new DatabaseSync(path.join(store,'feedback.sqlite'),{readOnly:true});
        const rows = ()=>db.prepare('SELECT id,body,status FROM reports').all();
        try {
            const expected = [{id:draft.report.id,body:JSON.stringify(draft.report),status:'reported'}];
            expect(rows()).toEqual(expected);
            expect(await send(a,{...command,recovery:partial.recovery})).toMatchObject({created:false,reconciled:true});
            expect(rows()).toEqual(expected);
            expect(fs.readFileSync(file,'utf8')).toBe(expected[0].body);
            expect(dialog.showSaveDialog).toHaveBeenCalledTimes(1);
        } finally {db.close();}
    },30000);

    test('temporary threshold overrides and a new capture cannot inherit a reviewed selection', async()=>{
        const hypothetical = await send(a,inspect);
        expect(hypothetical.candidates[0].included).toBe(true);
        expect(await send(a,selected(hypothetical,'improvementDraft',{id:prepare.id}))).toHaveProperty('error');
        const current = await opportunities();
        expect(await send(a,decide(current,'review',{cause:'fdo',severity:'high'}))).toEqual({changed:true});
        const off = await send(peer,{op:'learning',token:(await opportunities(peer)).token,enabled:false});
        await send(peer,{op:'learning',token:off.token,enabled:true});
        const fresh = await opportunities();
        expect(fresh).toMatchObject({sharing:false,threshold:3,candidates:[{reviewed:false,cause:'unknown'}]});
        expect(await send(a,prepare)).toHaveProperty('error');
        expect(fs.existsSync(file) || fs.existsSync(store)).toBe(false);
    },30000);
    test('three independent failures allow one local threshold report. Forgetting A withdraws the opportunity only', async()=>{
        expect(await send(a,{...settingsFor(view),threshold:3})).toEqual({changed:true});
        const b = await rejectSynthetic('B','window.clearTimeout(2)');
        const c = await rejectSynthetic('C','window.clearTimeout(3)');
        view = await opportunities();
        expect(view.candidates).toMatchObject([{included:true,threshold:3,occurrences:3}]);
        expect(await send(a,decide(view,'review',{cause:'documentation',severity:'medium'}))).toEqual({changed:true});
        view = await opportunities();
        const candidate = view.candidates[0];
        expect(candidate.roots.map(r=>r.id).sort()).toEqual([prepare.manual,b,c].sort());
        const preview = await send(a,selected(view,'improvementDraft',{id:candidate.id}));
        expect(preview.report).toMatchObject({category:'documentation-gap',severity:'medium',
            observed:expect.stringContaining('Independent roots 3'),description:expect.stringContaining('threshold')});
        const write = exportOf(preview);
        expect(fs.existsSync(store)).toBe(false);
        expect(await send(a,write)).toMatchObject({exported:true});
        await send(peer,{op:'forget',token:view.token,id:prepare.manual});
        expect(await send(a,write)).toHaveProperty('error');
        await closeCodingMemory();
        registerCodingMemory(entry,dir);
        invoke = handlers.get(AiCodingAgentChannels.MEMORY);
        const remaining = await opportunities();
        expect(remaining).toMatchObject({sharing:false,threshold:3,candidates:[{id:candidate.id,
            included:false,reviewed:false,cause:'unknown'}]});
        expect(remaining.candidates[0].roots.map(r=>r.id).sort()).toEqual([b,c].sort());
        expect(JSON.parse(fs.readFileSync(file,'utf8'))).toEqual(preview.report);
        expect(dialog.showSaveDialog).toHaveBeenCalledTimes(1);
        expect(requests).not.toHaveBeenCalled();
    },30000);
    test.each(['restart','peer edit','forget','sharing','expiry','issue'])('no export after %s while native picker open',async mode=>{
        const preview = await send(a,prepare);
        expect(preview.report).toMatchObject({schemaVersion:1,category:'other'});
        dialog.showSaveDialog.mockImplementationOnce(async()=>{
            if (mode==='restart') {
                await closeCodingMemory();
                registerCodingMemory(entry,dir);
                invoke = handlers.get(AiCodingAgentChannels.MEMORY);
            }
            if (mode==='peer edit') await send(peer,{op:'sourceChanged'});
            if (mode==='forget') await send(peer,{op:'forget',token:view.token,id:prepare.manual});
            if (mode==='sharing') expect(await send(peer,settingsFor(await opportunities(peer),false))).toEqual({changed:true});
            if (mode==='expiry') jest.spyOn(Date,'now').mockReturnValue(view.candidates[0].expiry);
            if (mode==='issue') await handlers.get(AiCodingAgentChannels.PLUGIN_ISSUES)(peer,
                {op:'create', commandId:'during-save',title:'Synthetic issue'});
            return {filePath:file};
        });
        expect(await send(a,exportOf(preview))).toHaveProperty('error');
        expect(fs.existsSync(file) || fs.existsSync(store)).toBe(false);
    },30000);

    test('draft cannot migrate to a replacement storage session', async()=>{
        const preview = await send(a,prepare);
        await closeCodingMemory();
        registerCodingMemory(entry,dir);
        invoke = handlers.get(AiCodingAgentChannels.MEMORY);
        expect(await send(a,exportOf(preview))).toHaveProperty('error');
        expect(dialog.showSaveDialog).not.toHaveBeenCalled();
        expect(fs.existsSync(file) || fs.existsSync(store)).toBe(false);
    },30000);

    test('manual selection, exact edited preview, cancellation, denial and double-click',async()=>{
        expect(await send(a,{...prepare,manual:undefined})).toHaveProperty('error');
        expect(await send(a,{...prepare,manual:randomUUID()})).toHaveProperty('error');
        const draft = await send(a,prepare);
        expect(draft.report.description).toMatch(/Manual single case/);
        expect(await send(a,prepare)).toEqual(draft);
        for (const value of ['private-user@example.test','/Users/synthetic','secret=mock','x'.repeat(33000)])
            expect(await send(a,{...prepare,draft:draft.draft,edits:{description:value}})).toHaveProperty('error');
        const revised = await send(a,{...prepare,draft:draft.draft,edits:{reproduction:'Check the result twice.'}});
        expect(revised.report.id).toBe(draft.report.id);
        expect(await send(a,exportOf(draft))).toHaveProperty('error');
        const write = exportOf(revised);
        expect(await send(peer,write)).toHaveProperty('error');
        expect(await send(a,{...write,approved:false})).toHaveProperty('error');
        expect(await send(a,{...write,report:draft.report})).toHaveProperty('error');
        expect(dialog.showSaveDialog).not.toHaveBeenCalled();
        dialog.showSaveDialog.mockResolvedValueOnce({canceled:true});
        expect(await send(a,write)).toEqual({cancelled:true});
        expect(fs.existsSync(store)).toBe(false);

        const shown = Promise.withResolvers(), confirm = Promise.withResolvers();
        dialog.showSaveDialog.mockImplementationOnce(()=>{shown.resolve();return confirm.promise;});
        const first = send(a,write);
        await shown.promise;
        expect(await send(a,write)).toHaveProperty('error');
        confirm.resolve({filePath:file});
        expect(await first).toMatchObject({exported:true});
        expect(await send(a,write)).toMatchObject({exported:true});
        expect(dialog.showSaveDialog).toHaveBeenCalledTimes(2);
        expect(JSON.parse(fs.readFileSync(file,'utf8'))).toEqual(revised.report);
        const db = new DatabaseSync(path.join(store,'feedback.sqlite'),{readOnly:true});
        try {expect(db.prepare('SELECT status FROM reports').all()).toEqual([{status:'reported'}]);}
        finally {db.close();}
    },30000);
});

test('an explicit bridge survives restart without crediting the old SDK or surviving revision withdrawal', async () => {
    const copy = copyMemorySdk(dir);
    const manifest = path.join(copy.dist,'..','package.json');
    fs.writeFileSync(manifest,JSON.stringify({...JSON.parse(fs.readFileSync(manifest)),version:'1.17.1'}));
    jest.spyOn(runtime,'getHostPluginNodeModulesPath').mockReturnValue(copy.modules);
    const newId = await rejectSynthetic('synthetic-new','window.clearTimeout(2)');
    await rejectSynthetic('synthetic-unrelated','window.setTimeout(fn,2)');
    const before = await opportunities();
    const matches = before.candidates.filter(c=>c.operation==='window.clearTimeout');
    expect(matches).toHaveLength(2);
    const other = before.candidates.find(c=>c.seed!==matches[0].seed);
    const join = {op:'improvementReview',action:'equivalent',id:matches[0].id};
    expect(await send(a,selected(before,join.op,{...join,other:other.id}))).toHaveProperty('error');
    expect(await send(a,selected(before,join.op,{...join,other:matches[1].id}))).toEqual({changed:true});
    await closeCodingMemory();
    registerCodingMemory(entry,dir);
    invoke = handlers.get(AiCodingAgentChannels.MEMORY);
    const merged = await opportunities();
    const combined = merged.candidates.find(c=>c.versions.length===2);
    expect(combined.roots).toEqual([{id:newId,revision:2}]);
    expect(combined.unresolved).toMatchObject([{reason:'SDK changed'}]);
    expect(combined.versions.map(v=>v.sdkVersion).sort()).toEqual(['1.17.0','1.17.1']);
    expect(await send(a,selected(merged,join.op,{id:combined.id,action:'withdraw'}))).toEqual({changed:true});
    const withdrawn = await opportunities();
    expect(withdrawn.candidates).toHaveLength(3);
    expect(await send(a,selected(withdrawn,join.op,{...join,other:matches[1].id}))).toEqual({changed:true});
    const current = await opportunities();
    await send(peer,{op:'status',token:current.token,id:newId,disabled:true});
    const next = await opportunities();
    expect(next.candidates.every(c=>c.versions.length===1)).toBe(true);
    expect(await send(a,selected(current,join.op,{id:combined.id,action:'withdraw'}))).toHaveProperty('error');
},30000);
