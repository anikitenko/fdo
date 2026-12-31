/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {app, BrowserWindow, ipcMain} from 'electron';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {bindCodingMemory, editorContextAccess, registerCodingMemory} from '../../src/ipc/codingMemory';
import {AiCodingAgentChannels as channels} from '../../src/ipc/channels';
import {closeCodingMemory} from '../../src/utils/persistence/codingMemory';
import {encryptDiagnostic, decryptDiagnostic} from '../../src/utils/persistence/osProtection';
import {lessonText} from '../../src/utils/persistence/lessonText';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('electron', () => ({
    dialog:{showMessageBox:jest.fn()},
    ipcMain:{handle:jest.fn()},
    BrowserWindow:{fromWebContents:jest.fn(), getAllWindows:jest.fn()},
    app:{isPackaged:false, getAppPath:()=>process.cwd(), getVersion:()=>'1.0'},
}));
jest.mock('electron-log/main', () => ({warn:jest.fn(), error:jest.fn(), info:jest.fn()}));
jest.mock('../../src/ipc/pluginIssues', () => ({boundGatewayWorkspace:()=>({generation:'test'}), boundPluginIssues:()=>null}));
jest.mock('../../src/ipc/plugin', () => ({}));
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath:()=>require('node:path').resolve('node_modules'),
    loadHostEsbuild:()=>require('esbuild'),
    ensureExecutableEsbuildBinary:()=>{},
}));
jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value=>Buffer.from(JSON.stringify(value)).reverse(),
    decryptDiagnostic: bytes=>JSON.parse(Buffer.from(bytes).reverse().toString()),
}));
let mockSkills;
jest.mock('../../src/utils/persistence/store', () => ({settings:{get:(key,fallback)=>key==='ai.coding' ? [{
    id:'router', provider:'openrouter', model:'openrouter/free', apiKey:'test-only', contextLength:32768,
    defaultThinkingMode:'off',
}] : key==='ai.codexSkills' ? mockSkills : fallback}}));

const target = '/pages.ts';
const excerpt = lessonText('pagination',true);
const intent = 'Repair pagination in this plugin';
const signature = `export async function collect<T>(
    fetchPage: (token: string | undefined, signal: AbortSignal) => Promise<{items: T[], nextToken?: string}>,
    signal: AbortSignal
) {
    const items: T[] = [];
    let token: string | undefined;`;
function workspace(fixed, origin = false) {
    const fixture = publishingFixture();
    return [{path:'/package.json', content:fixture['package.json']},
        {path:'/index.ts', content:fixture['index.ts']+"\nimport './pages';"},
        {path:target,content:(origin?'// private-source-marker\n':'')+signature+(fixed ? `
    const seen = new Set<string>();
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
}` : `
    do {
        const page = await fetchPage(token, signal);
        if (!page.items.length) break;
        items.push(...page.items);
        token = page.nextToken;
    } while (token);
    return items;
}`)}];
}

const entry = 'file:///FDO/index.html';
const handle = channel => ipcMain.handle.mock.calls.findLast(([key])=>key===channel)[1];
function editor(id) {
    const url = entry+'#/editor?data='+id;
    const sender = Object.assign(new EventEmitter(), {isDestroyed:()=>false, getURL:()=>url, send:jest.fn(),
        mainFrame:{url, isDestroyed:()=>false, detached:false, send:jest.fn()}});
    const win = {__fdoEditorWindow:true, webContents:sender, isDestroyed:()=>false};
    bindCodingMemory(win,url,{id,home:'/synthetic/'+id});
    const event = {sender, senderFrame:sender.mainFrame};
    const command = data => handle(channels.MEMORY)(event,data);
    const read = () => command({op:'read'});
    async function apply(op,data = {}) {
        const result = await command({op, token:(await read()).token, ...data});
        expect(result.error).toBeUndefined();
        return result;
    }
    return {event, win, command, read, apply};
}

let directory, source, destination, id, choice, expires;
function open() {
    registerCodingMemory(entry,directory);
    source = editor('origin');
    destination = editor('destination');
    const windows = [source.win,destination.win];
    BrowserWindow.fromWebContents.mockImplementation(sender => windows.find(win=>win.webContents===sender));
    BrowserWindow.getAllWindows.mockReturnValue(windows);
}

const originalFetch = globalThis.fetch;
beforeAll(registerAiCodingAgentHandlers);
beforeEach(async () => {
    mockSkills = [];
    directory = mkdtempSync(join(tmpdir(),'grant-ipc-'));
    app.getPath = () => directory;
    open();
    for (const workspace of [source,destination]) {
        await workspace.apply('configure',{enabled:true});
        await workspace.apply('learning',{enabled:true});
    }
    const {capture} = await source.read();
    const files = workspace(true,true);
    const attemptId = randomUUID();
    editorContextAccess(source.event).dispatch(attemptId,capture,{version:1,origin:randomUUID(),complete:true,edges:[]});
    ({id} = await source.command({op:'accepted',capture,attemptId,assistantId:'source-assistant',task:randomUUID(),before:workspace(false,true),
        changes:files.slice(-1),step:'repair',scoped:true,protectedTests:true}));
    expect(await source.command({op:'checked',capture,id,revision:1,checks:{types:'passed',tests:'passed'},rejected:false}))
        .toMatchObject({revision:2});
    expect(await source.command({op:'applied',capture,id,revision:2,files})).toMatchObject({revision:3});
    const {strategy} = (await source.read()).entries[0];
    await source.apply('strategyReview',{id,strategyId:strategy.id,strategyRevision:strategy.revision,reviewed:true,files});
    choice = {id,audience:'AWS',detailed:true,files};
    const preview = await source.apply('lessonPreview',choice);
    expect(preview.text).toBe(excerpt);
    expires = preview.expires;
    await source.apply('publishLesson',{...choice,preview:preview.preview,approved:true});
    await destination.apply('subscribe',{audiences:['AWS']});
},30000);
afterEach(async () => {
    jest.restoreAllMocks();
    globalThis.fetch = originalFetch;
    await closeCodingMemory();
    rmSync(directory,{recursive:true,force:true});
});

// Simulate an independently restored protected envelope. The grant, workspace
// token and expiry deliberately survive, unlike a normal editor mutation.
function restore(edit) {
    const db = new DatabaseSync(join(directory,'coding-memory.sqlite'));
    try {
        const row = db.prepare('SELECT payload, contribution FROM entries WHERE id=?').get(id);
        expect(row.contribution).toBeTruthy();
        const entry = decryptDiagnostic(row.payload);
        edit(entry);
        db.prepare('UPDATE entries SET payload=? WHERE id=?').run(encryptDiagnostic(entry),id);
    } finally { db.close(); }
}
const legacy = entry => { entry.history.at(-1).outcome.dependencies.version = 1; };

async function request({onConsent, onIncluded, onPost, prompt=intent, consent=true} = {}) {
    const posts = [], previews = [];
    let included = 0;
    const {event} = destination;
    let answer;
    event.senderFrame.send.mockImplementation((channel,message)=>{
        if (message.type==='coding-context' && message.report.items.some(item=>
            item.source==='library' && item.action==='included') && ++included===1) onIncluded?.();
        if (!message.memoryConsent) return;
        previews.push(message.memoryConsent);
        const respond = () => handle(channels.ANSWER_DECISION)(event,{requestId:message.requestId,
            decisionId:message.decisionId,answers:[consent?'Share this reference':'Continue without memory']});
        answer = Promise.resolve(onConsent?.()).finally(respond);
    });
    globalThis.fetch = async (url,init) => {
        if (String(url).endsWith('/auth/key')) return Response.json({data:{label:'test',usage:0,limit:null,is_free_tier:true}});
        if (String(url).includes('/models')) return Response.json({data:[{id:'openrouter/free',
            pricing:{prompt:'0',completion:'0'},architecture:{input_modalities:['text']}}]});
        if (!String(url).endsWith('/chat/completions') || init.method!=='POST') throw new Error('Unexpected mock request');
        posts.push(JSON.parse(init.body).messages.map(m=>m.content).join('\n'));
        if (posts.length===1) await onPost?.();
        return Response.json({error:{message:'No endpoints found that can handle the requested parameters.',code:404}},{status:404});
    };
    const result = await handle(channels.SMART_MODE)(event,{requestId:randomUUID(),assistantId:'router',prompt,
        targetFilePath:target, editorContext:{files:workspace(false),intent:prompt}});
    await answer;
    const protectedPosts = posts.filter(text=>text.includes(excerpt));
    const counts = {previews:previews.length, posts:posts.length, protectedPosts:protectedPosts.length};
    console.log('Library transport',expect.getState().currentTestName,counts,result.error?.slice(0,80));
    for (const preview of previews) expect(preview).toMatchObject({library:true,excerpt});
    for (const text of posts) {
        expect(text).not.toContain('private-source-marker');
        expect(text).not.toContain(id);
        expect(text.includes('Empty intermediate page.')).toBe(text.includes(excerpt));
    }
    return {counts, included, result};
}

const clean = {previews:0, posts:2, protectedPosts:0};
const used = {previews:1, posts:1, protectedPosts:1};
test('reviewed pagination grant after a worker restart permits one physical send per consent', async () => {
    await closeCodingMemory();
    open();
    const original = await source.read();
    const membership = await destination.read();
    const first = await request();
    expect(first.counts).toEqual(used);
    expect(first.result.error).toMatch(/Library permission expired/);
    expect((await request({consent:false})).counts).toEqual({...clean,previews:1});
    expect((await request()).counts).toEqual(used);
    expect((await request({prompt:'Rename this function'})).counts).toEqual(clean);
    expect(await source.read()).toMatchObject({token:original.token,capture:original.capture,entries:original.entries,
        library:original.library, capacity:{records:[{id,expires}]}});
    expect(await destination.read()).toMatchObject({token:membership.token,capture:membership.capture,
        library:membership.library,entries:[]});
},30000);

test.each([
    ['legacy dependencies',legacy],
    ['missing ancestor',entry=>entry.history.at(-1).outcome.lineage.edges.push({
        id:randomUUID(), revision:3, kind:'repair', stages:['included'],
    })],
    ['superseded review',entry=>{entry.strategy.revision++;}],
])('%s cannot authorize an existing catalog grant after worker restart', async (mode,edit) => {
    const original = await source.read();
    await closeCodingMemory();
    restore(edit);
    open();
    const state = await source.read();
    expect(state).toMatchObject({token:original.token, capture:original.capture, capacity:{records:[{id,expires}]}});
    expect(state.entries[0].history).toHaveLength(original.entries[0].history.length);
    if (mode==='legacy dependencies') {
        expect(state.entries[0].history.at(-1).outcome.dependencies.version).toBe(1);
        expect(await source.command({op:'lessonPreview',token:state.token,...choice})).toHaveProperty('error');
    }
    expect((await request()).counts).toEqual(clean);
    expect(await source.read()).toMatchObject({token:original.token,entries:state.entries});
},30000);

test.each([
    ['withdrawal',()=>source.apply('withdrawLesson',{id})],
    ['source permission',()=>source.apply('learning',{enabled:false})],
    ['changed supporting envelope',()=>restore(legacy)],
])('during preview, %s withholds the lesson despite a positive answer', async (_,onConsent) => {
    const {counts,included} = await request({onConsent});
    expect(counts).toEqual({...clean,previews:1});
    expect(included).toBe(0);
},30000);

test.each([
    ['dependency restoration',()=>restore(legacy)],
    ['exact expiry',()=>jest.spyOn(Date,'now').mockReturnValue(expires)],
])('after inclusion, %s prevents the first HTTP POST', async (_,onIncluded) => {
    const {counts,included} = await request({onIncluded});
    expect(included).toBeGreaterThan(0);
    expect(counts).toEqual({previews:1,posts:0,protectedPosts:0});
},30000);

test('withdrawal during a routing rejection prevents any replay and subsequent consent', async () => {
    const {counts} = await request({onPost:()=>source.apply('withdrawLesson',{id})});
    expect(counts).toEqual(used);
    expect((await source.read()).library.outgoing).toEqual([]);
    expect((await request()).counts).toEqual(clean);
},30000);

test('reopening source memory preserves history without reviving publication', async () => {
    const original = await source.read();
    await source.apply('configure',{enabled:false});
    const reopened = await source.apply('configure',{enabled:true});
    expect(reopened).toMatchObject({entries:original.entries, library:{outgoing:[]}, capacity:{records:[{id,expires}]}});
    expect((await request()).counts).toEqual(clean);
},30000);

test('destination unsubscribe cancels the pending permission without clearing the source grant', async () => {
    const {counts} = await request({onConsent:()=>destination.apply('subscribe',{audiences:[]})});
    expect(counts).toEqual({previews:1,posts:0,protectedPosts:0});
    expect((await source.read()).library.outgoing).toMatchObject([{id,expires}]);
    expect((await request()).counts).toEqual(clean);
},30000);

test.each(['onConsent','onIncluded'])('destination membership restored without a token change · %s', async phase => {
    const {token,capture} = await destination.read();
    // A restored backup can contain the same workspace identity and learning
    // state but no subscription. A cached catalog cannot restore that permit.
    const drop = () => {
        const db = new DatabaseSync(join(directory,'coding-memory.sqlite'));
        try {
            expect(db.prepare('UPDATE workspaces SET subscriptions=NULL WHERE subscriptions IS NOT NULL')
                .run().changes).toBe(1);
        } finally { db.close(); }
    };
    const {counts,included} = await request({[phase]:drop});
    expect(await destination.read()).toMatchObject({token,capture,library:{audiences:[]}});
    expect(counts).toEqual({previews:1,posts:phase==='onConsent' ? 2 : 0,protectedPosts:0});
    expect(included>0).toBe(phase==='onIncluded');
},30000);

test('source assignment changes after consent invalidate only the bound assistant', async () => {
    const change = id => {
        mockSkills = [{enabled:true, assistantIds:[id], name:'policy',
            content:'---\nname: policy\ndescription: Synthetic policy\n---\nSynthetic guidance'}];
    };
    change('unrelated');
    expect((await request({onIncluded:()=>change('source-assistant')})).counts)
        .toEqual({previews:1,posts:0,protectedPosts:0});
    expect((await request()).counts).toEqual(clean);
},30000);
