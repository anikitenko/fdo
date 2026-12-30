/** @jest-environment node */
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BrowserWindow,ipcMain,dialog} from 'electron';
import {bindCodingMemory, editorContextAccess, registerCodingMemory} from '../../src/ipc/codingMemory';
import {AiCodingAgentChannels} from '../../src/ipc/channels';
import {closeCodingMemory} from '../../src/utils/persistence/codingMemory';

import * as runner from '../../src/utils/plugins/publishing/releaseControl';
import {fixture} from '../../src/utils/plugins/publishing/releaseControl/oracle.cjs';
import {withStore} from '../../services/feedback/store.mjs';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {retrieveRepairs} from '../../src/utils/ai/gateway/codingReferences';
import {retrieveStrategies} from '../../src/utils/ai/gateway/repairStrategies';
import {settings} from '../../src/utils/persistence/store';

jest.mock('electron', () => ({
    dialog:{showSaveDialog:jest.fn()},
    app: {isPackaged:false, getVersion: () => '1.0.0', getAppPath: () => process.cwd()},
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn()},
    ipcMain: {handle: jest.fn()},
}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: jest.fn(() => []),onDidChange:jest.fn()}}));
jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: value => Buffer.from(JSON.stringify(value)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const entry = 'file:///FDO%20Desktop/index.html';
const url = entry + '#/editor?data=same';
const files=fixture();
const {after}=runner.controlSource(files);
const context={files,assistantId:'test'};
let builds,dir,windows,invoke,a,peer,other,requests,store,scanner,assignments;
const envKeys=['FDO_E2E','FDO_E2E_USER_DATA_DIR','FDO_E2E_RELEASE_CONTROL','FDO_FEEDBACK_STORE','FDO_FEEDBACK_GITHUB_TOKEN'];
const previous=envKeys.map(k=>process.env[k]);
function editor(home) {
    const sender = Object.assign(new EventEmitter(),{mainFrame:{url}, getURL:()=>url, send:jest.fn()});
    const win = Object.assign(new EventEmitter(), {__fdoEditorWindow:true, __fdoPluginId:'same', webContents:sender,
        isDestroyed:()=>!windows.has(sender)});
    windows.set(sender,win);
    const plugin = {id:'same',home:path.join(dir,home)};
    bindCodingMemory(win,url,plugin);
    return {sender,senderFrame:sender.mainFrame,win};
}
const send = (event,command) => invoke(event,command);
const install=variant=>fs.copyFileSync(path.join(builds,variant,'control.cjs'),path.join(dir,'release-control/control.cjs'));
function register() {
    windows=new Map();
    ipcMain.handle.mockImplementation((channel,handler)=>{if (channel===AiCodingAgentChannels.MEMORY) invoke=handler;});
    BrowserWindow.fromWebContents.mockImplementation(sender=>windows.get(sender));
    BrowserWindow.getAllWindows.mockImplementation(()=>[...windows.values()]);
    registerCodingMemory(entry,dir);
    a=editor('/same');
    peer=editor('/same');
    other=editor('/other');
}
beforeAll(()=>{
    builds=fs.mkdtempSync(path.join(os.tmpdir(),'release-builds-'));
    require('../../scripts/build-release-control.cjs')(builds);
});
afterAll(()=>fs.rmSync(builds,{recursive:true,force:true}));
const actual=runner.measureRelease;
beforeEach(()=>{
    jest.clearAllMocks();
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'release-ipc-'));
    fs.mkdirSync(path.join(dir,'release-control'));
    install('affected');
    store=path.join(dir,'feedback');
    Object.assign(process.env,{FDO_E2E:'1',FDO_E2E_USER_DATA_DIR:dir,FDO_E2E_RELEASE_CONTROL:'1',
        FDO_FEEDBACK_STORE:store,FDO_FEEDBACK_GITHUB_TOKEN:'offline-only'});
    requests=jest.spyOn(global,'fetch').mockImplementation(async()=>Response.error());
    scanner=jest.spyOn(runner,'measureRelease');
    settings.get.mockReturnValue([]);
    settings.onDidChange.mockImplementation((key,fn)=>{
        expect(key).toBe('ai.codexSkills');
        assignments=fn;
        return ()=>{assignments=undefined;};
    });
    register();
});
afterEach(async()=>{
    await closeCodingMemory();
    envKeys.forEach((k,i)=>{if (previous[i]===undefined) delete process.env[k]; else process.env[k]=previous[i];});
    jest.restoreAllMocks();
    fs.rmSync(dir,{recursive:true,force:true});
});
const inspect=(event=a,input=files)=>send(event,{op:'memoryEvolution',...context,files:input});
const command=({token,inspection},op,params)=>({...context,token,inspection,op,...params});
const read=()=>send(a,{op:'read'});
const local=fn=>withStore(store,fn);
const ledger=()=>local(db=>db.prepare('SELECT * FROM submissions').all());
const release=(view,action='check')=>command(view,'improvementRelease',{
    id:view.releaseChecks[0].id,request:randomUUID(),action,approved:true});
const lesson=state=>state.entries.find(e=>e.history.at(-1).outcome.resolved.includes('feature declarations'));
const timer=[{path:'/index.ts',content:'export function stop() { window.clearTimeout(1); }'},files[1]];
const strategy=(state,op)=>{
    const {id,strategy}=lesson(state);
    return {id,op,token:state.token,strategyId:strategy.id,strategyRevision:strategy.revision,files:after,assistantId:'test'};
};
const run=async(action='check')=>send(a,release(await inspect(),action));

async function setup(control=false) {
    const {token}=await send(a,{op:'configure',enabled:true,token:null});
    const {capture}=await send(a,{op:'learning',enabled:true,token});
    for (const rejected of [true,false]) {
        const attemptId=randomUUID();
        editorContextAccess(a).dispatch(attemptId,capture,{version:1,complete:true,origin:randomUUID(),edges:[]});
        const changes=rejected?[{...files[1],content:files[1].content+'\n'}]:[after[1]];
        const {id,revision}=await send(a,{op:'accepted',attemptId,task:randomUUID(),capture,step:'repair',before:files,
            changes,assistantId:'test',scoped:true,protectedTests:true});
        expect(revision).toBe(1);
        const checked=await send(a,{op:'checked',capture,id,revision,checks:{publishing:rejected?'failed':'passed'},rejected});
        expect(checked.revision).toBe(2);
        if (!rejected) expect(await send(a,{op:'applied',capture,id,revision:2,files:after})).toMatchObject({revision:3});
    }
    if (control) {
        const state=await read();
        const reviewed=await send(a,{...strategy(state,'strategyReview'),reviewed:true});
        expect(lesson(reviewed).strategy.status).toBe('reviewed');
        const change={...timer[0],content:timer[0].content.replace('window.','')};
        const {id,revision}=await send(a,{op:'accepted',task:'other',capture,step:'repair',before:timer,
            changes:[change],assistantId:'test',scoped:true,protectedTests:true});
        expect(await send(a,{op:'checked',capture,id,revision,checks:{publishing:'passed'},rejected:false})).toMatchObject({revision:2});
        expect(await send(a,{op:'applied',capture,id,revision:2,files:[change,files[1]]})).toMatchObject({revision:3});
    }
    const first=await inspect();
    expect(first.candidates).toMatchObject([{operation:'pluginDoctorReport',roots:[{revision:2}]}]);
    expect(first.releaseChecks).toMatchObject([{phase:'unsupported'}]);
    expect(fs.existsSync(store)).toBe(false);
    const {id}=first.candidates[0];
    expect(await send(a,command(first,'improvementSettings',{threshold:1,sharing:true}))).toEqual({changed:true});
    expect(await send(a,command(await inspect(),'improvementReview',{id,action:'review',cause:'fdo',severity:'high'}))).toEqual({changed:true});
    const view=await inspect();
    const {draft,report}=await send(a,command(view,'improvementDraft',{id}));
    dialog.showSaveDialog.mockResolvedValue({filePath:path.join(dir,'report.json')});
    expect(await send(a,command(view,'improvementExport',{id,draft,approved:true}))).toMatchObject({exported:true});
    local(db=>{
        db.prepare("INSERT INTO reviews VALUES(?,1,'accepted','offline-control',?)").run(report.id,new Date().toISOString());
        db.prepare("UPDATE reports SET status='accepted',revision=1,review='offline-control' WHERE id=?").run(report.id);
    });
    const pub={id,reportId:report.id,purpose:'submit',repo:'anikitenko/fdo'};
    const {approval}=await send(a,command(view,'improvementPublication',{...pub,action:'prepare'}));
    expect(requests).not.toHaveBeenCalled();
    requests.mockImplementationOnce(async (url,opts)=>Response.json({...JSON.parse(opts.body),number:8156,
        repository_url:'https://api.github.com/repos/anikitenko/fdo',html_url:'https://github.com/anikitenko/fdo/issues/8156'},
        {status:201}));
    await send(a,command(view,'improvementPublication',{...pub,action:'execute',approval,approved:true}));
    expect(requests.mock.calls.map(c=>c[1].method)).toEqual(['POST']);
    requests.mockClear();
    expect(ledger()).toMatchObject([{state:'submitted',reportId:report.id}]);
    expect(scanner).not.toHaveBeenCalled();
    expect((await inspect()).releaseChecks).toMatchObject([{phase:'suggested',action:'link'}]);
}

async function linked() {
    await setup();
    expect(await run('link')).toEqual({changed:true});
    expect((await inspect()).releaseChecks).toMatchObject([{phase:'linked'}]);
    install('fixed');
    expect((await inspect()).releaseChecks).toMatchObject([{phase:'eligible',action:'check'}]);
}
const inputs=state=>({files,state,targets:['/package.json'],intent:'Fix MISSING_FEATURE for publishing',
    sdk:lesson(state).history.at(-1).outcome.sdk,host:'1.0.0',publish:checkPublishingWorkspace,skills:[],semantic:false});

test('registered checks require independent evidence and preserve history and publication across restart',async()=>{
    await setup();
    const before=await read();
    const receipt=ledger();
    expect(retrieveRepairs(inputs(before))).toHaveLength(1);
    expect(await run('link')).toEqual({changed:true});
    const held=await read();
    expect(held.token).not.toBe(before.token);
    expect(lesson(held).release).toMatchObject({status:'linked',publication:receipt[0].key});
    expect(retrieveRepairs(inputs(held))).toEqual([]);
    expect((await inspect()).releaseChecks).toMatchObject([{phase:'linked'}]);
    install('fixed');
    expect(await run()).toEqual({changed:true});
    const retired=await read();
    expect(lesson(retired).release).toMatchObject({status:'retired',affected:lesson(held).release.affected,
        latest:{artifact:runner.releaseControl.fixed,report:{status:'passed',staged:lesson(held).release.source}}});
    expect(lesson(retired).history).toEqual(lesson(before).history);
    expect(retired.capacity.records).toEqual(before.capacity.records);
    expect(retired.entries).toHaveLength(2);
    await closeCodingMemory();
    register();
    const reopened=await read();
    expect(lesson(reopened).release).toEqual(lesson(retired).release);
    expect((await inspect()).releaseChecks).toMatchObject([{phase:'retired'}]);
    expect(retrieveRepairs(inputs(reopened))).toEqual([]);
    expect(retrieveStrategies(inputs(reopened))).toEqual([]);
    expect(await run()).toHaveProperty('error');
    expect(scanner).toHaveBeenCalledTimes(2);
    await send(a,{op:'forget',id:lesson(reopened).id,token:reopened.token});
    expect((await read()).entries).toHaveLength(1);
    expect(ledger()).toEqual(receipt);
    expect(requests).not.toHaveBeenCalled();
},30000);

// Hold delivery, never substitute a passing report. Every held test starts
// the real scanner child and lets the host measure the original first.
async function held() {
    const command=release(await inspect());
    const reached=Promise.withResolvers(),finish=Promise.withResolvers();
    scanner.mockImplementationOnce(async(...args)=>{
        const result=await actual(...args);
        reached.resolve({result,signal:args[2].signal});
        await finish.promise;
        return result;
    });
    const pending=send(a,command);
    const started=await Promise.race([reached.promise,pending]);
    expect(started.result?.status).toBe('passed');
    return {command,signal:started.signal,finish:()=>{finish.resolve();return pending;}};
}
const unchanged=async(before)=>{
    const state=await read();
    expect(state.token).toBe(before.token);
    expect(lesson(state).release).toEqual(lesson(before).release);
    expect(retrieveRepairs(inputs(state))).toEqual([]);
    expect(requests).not.toHaveBeenCalled();
};
const deadline=90000;

test('a newer peer request, cancellation, rebind and restart irrevocably discard delayed passes',async()=>{
    await linked();
    const before=await read();
    const cancelled=await held();
    const {approved,...cancel}={...cancelled.command,action:'cancel'};
    expect(await send(peer,cancel)).toHaveProperty('error');
    expect(await send(a,{...cancel,request:randomUUID()})).toHaveProperty('error');
    expect(cancelled.signal.aborted).toBe(false);
    expect(await send(a,cancel)).toEqual({cancelled:true});
    expect(cancelled.signal.aborted).toBe(true);
    expect(await cancelled.finish()).toEqual({cancelled:true});
    expect(await send(a,cancelled.command)).toHaveProperty('error');
    await unchanged(before);
    const navigate=await held();
    a.sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});
    expect(await navigate.finish()).toHaveProperty('error');
    await unchanged(before);
    const restart=await held();
    await closeCodingMemory();
    register();
    expect(await restart.finish()).toHaveProperty('error');
    expect(await send(a,restart.command)).toHaveProperty('error');
    await unchanged(before);
    const old=await held();
    const newer=release(await inspect(peer));
    expect(old.signal.aborted).toBe(true);
    expect(await old.finish()).toHaveProperty('error');
    await unchanged(before);
    expect(await send(peer,newer)).toEqual({changed:true});
    expect(await send(peer,newer)).toHaveProperty('error');
    expect(lesson(await read()).release.status).toBe('retired');
    expect(scanner).toHaveBeenCalledTimes(6);
    expect(requests).not.toHaveBeenCalled();
},deadline);

test('source and installation ABA, policy, peer evidence, expiry and unrelated scope',async()=>{
    await linked();
    const before=await read();
    for (const change of [
        async()=>{await send(peer,{op:'sourceChanged'}); await send(peer,{op:'sourceChanged'});},
        async()=>{install('affected'); install('fixed');},
        async()=>{peer.win.emit('fdo-memory-evidence-changed');},
        async()=>{
            const added=[{enabled:true,assistantIds:['test'],name:'added',
                content:'---\nname: added\ndescription: added\n---\nSynthetic'}];
            assignments(added,[]);
            assignments([],added);
        },
        async()=>{settings.get.mockReturnValue([{enabled:true,assistantIds:['test'],name:'gate',
            content:'---\nname: gate\ndescription: gate\n---\nSynthetic'}]);},
        async()=>{jest.spyOn(Date,'now').mockReturnValue(Date.now()+16000);},
        async()=>{jest.spyOn(Date,'now').mockReturnValue(Math.min(...before.capacity.records.map(r=>r.expires)));},
    ]) {
        const pending=await held();
        await change();
        expect(await pending.finish()).toHaveProperty('error');
        settings.get.mockReturnValue([]);
        Date.now.mockRestore?.();
        expect(await send(a,pending.command)).toHaveProperty('error');
        await unchanged(before);
    }
    const valid=await held();
    await send(other,{op:'sourceChanged'});
    assignments([{enabled:true,assistantIds:['unrelated']}],[]);
    expect(valid.signal.aborted).toBe(false);
    expect(await valid.finish()).toEqual({changed:true});
    expect(assignments).toBeUndefined();
    expect(lesson(await read()).release.status).toBe('retired');
    expect(requests).not.toHaveBeenCalled();
},deadline);

test('no oracle selection by the caller, copied issue, wrong behavior or a version bump',async()=>{
    await setup();
    const receipt=ledger()[0];
    const before=await read();
    const unsigned=release(await inspect(),'link');
    for (const forged of [{approved:false},{artifact:runner.releaseControl.fixed},{report:{status:'passed'}},
        {issue:'closed'},{approved:undefined},{oracle:runner.releaseControl.oracle}])
        expect(await send(a,{...unsigned,...forged})).toHaveProperty('error');
    expect(await send(a,{...unsigned,action:'check'})).toHaveProperty('error');
    for (const [column,value] of [['state','associated'],['digest','0'.repeat(64)],['approval',null],
        ['url','https://github.com/anikitenko/fdo/issues/12'],['repo','anikitenko/fdo-sdk']]) {
        const write=value=>local(db=>db.prepare('UPDATE submissions SET '+column+'=?').run(value));
        write(value);
        expect((await inspect()).releaseChecks[0].action).toBeUndefined();
        expect(await run('link')).toHaveProperty('error');
        write(receipt[column]);
    }
    install('fixed');
    expect(await run('link')).toHaveProperty('error');
    expect(scanner).not.toHaveBeenCalled();
    expect(lesson(await read()).release).toBeUndefined();
    install('affected');
    expect(await run('link')).toEqual({changed:true});
    const linked=await read();
    expect(lesson(linked).history).toEqual(lesson(before).history);
    expect(await run()).toHaveProperty('error');
    install('fixed');
    for (const changed of [after,[{...files[0],content:files[0].content+' '},files[1]]]) {
        const view=await inspect(a,changed);
        expect(view.releaseChecks[0].action).toBeUndefined();
        expect(await send(a,{...release(view),files:changed})).toHaveProperty('error');
    }
    const selected=release(await inspect());
    const file=path.join(dir,'release-control/control.cjs');
    fs.appendFileSync(file,'\n');
    expect(await send(a,selected)).toHaveProperty('error');
    install('fixed');
    expect(await send(a,selected)).toHaveProperty('error');
    fs.unlinkSync(file);
    expect(await run()).toHaveProperty('error');
    expect(scanner).toHaveBeenCalledTimes(1);
    await unchanged(linked);
},deadline);

test('partial, failed, timeout and substituted criterion are never credited and require fresh approval',async()=>{
    await linked();
    const before=await read();
    for (const [reason,damage] of [
        ['incomplete',report=>({...report,criteria:report.criteria.slice(1)})],
        ['failed',report=>({...report,status:'failed'})],
        ['incomplete',report=>({...report,criteria:report.criteria.map(c=>({...c,name:'Unrelated'}))})],
        ['incomplete',report=>({...report,environment:'a'.repeat(64)})],
        ['timeout',()=>{jest.spyOn(Date,'now').mockReturnValue(Date.now()+3001);}],
    ]) {
        const cmd=release(await inspect());
        scanner.mockImplementationOnce(async(...args)=>damage(await actual(...args)));
        expect(await send(a,cmd)).toEqual({changed:true});
        Date.now.mockRestore?.();
        expect(await send(a,cmd)).toHaveProperty('error');
        const state=await read();
        expect(lesson(state).release).toMatchObject({status:'unresolved',unresolved:reason});
        expect(lesson(state).release.latest).toBeUndefined();
        expect(lesson(state).history).toEqual(lesson(before).history);
        expect(retrieveRepairs(inputs(state))).toEqual([]);
        expect((await inspect()).releaseChecks[0]).toMatchObject({phase:'unresolved',action:'check'});
    }
    expect(await run()).toEqual({changed:true});
    expect(lesson(await read()).release.status).toBe('retired');
    install('affected');
    expect((await inspect()).releaseChecks[0].phase).not.toBe('retired');
    expect(retrieveRepairs(inputs(await read()))).toEqual([]);
    expect(requests).not.toHaveBeenCalled();
},deadline);

test.each(['forget','learning','sharing','review'])('pending result cannot survive %s withdrawal',async change=>{
    await linked();
    const before=await read();
    const receipt=ledger();
    const view=await inspect(peer);
    const pending=await held();
    const {token}=before;
    if (change==='sharing') {
        expect(await send(peer,command(view,'improvementSettings',{threshold:1,sharing:false}))).toEqual({changed:true});
    } else if (change==='review') {
        local(db=>db.prepare("UPDATE reports SET status='reported',revision=2").run());
    } else {
        const op=change==='forget'?{op:change,id:lesson(before).id,token}:{op:change,enabled:false,token};
        expect(await send(peer,op)).not.toHaveProperty('error');
    }
    expect(await pending.finish()).toHaveProperty('error');
    expect(await send(a,pending.command)).toHaveProperty('error');
    await closeCodingMemory();
    register();
    const state=await read();
    if (change==='forget') expect(lesson(state)).toBeUndefined();
    else expect(lesson(state).release).toEqual(lesson(before).release);
    expect((await inspect()).releaseChecks?.some(item=>!!item.action)).toBeFalsy();
    expect(ledger()).toEqual(receipt);
    expect(requests).not.toHaveBeenCalled();
},deadline);

test('the original registry ranking and reviewed strategy are withdrawn without suppressing a separate repair',async()=>{
    await setup(true);
    const before=await read();
    expect(await send(a,strategy(before,'strategyCheck'))).toEqual({reason:null,reusable:true});
    const unrelated=state=>retrieveRepairs({...inputs(state),files:timer,targets:['/index.ts'],
        intent:'Fix DANGEROUS_RUNTIME_API for publishing'});
    const [first]=retrieveRepairs(inputs(before));
    const [other]=unrelated(before);
    expect(first.revision).toBe(lesson(before).id+'/3');
    expect(other.revision).not.toBe(first.revision);
    for (const action of ['link','check']) {
        if (action==='check') install('fixed');
        expect(await run(action)).toEqual({changed:true});
        const state=await read();
        expect(lesson(state).techniques).toEqual([]);
        expect(lesson(state).strategy).toEqual(lesson(before).strategy);
        expect(await send(a,strategy(state,'strategyCheck'))).toMatchObject({reusable:false});
        expect(await send(a,{...strategy(state,'strategyReview'),reviewed:true})).toHaveProperty('error');
        expect(retrieveRepairs(inputs(state))).toEqual([]);
        expect(unrelated(state).map(item=>item.revision)).toEqual([other.revision]);
    }
    expect(requests).not.toHaveBeenCalled();
},deadline);

test('even byte-identical measured output cannot be replayed from another execution',async()=>{
    await linked();
    const control=await actual(path.join(dir,'release-control'),files,{signal:new AbortController().signal});
    expect(control.status).toBe('passed');
    scanner.mockResolvedValueOnce(control);
    expect(await run()).toEqual({changed:true});
    expect(lesson(await read()).release.status).toBe('unresolved');
    expect(await run()).toEqual({changed:true});
    expect(lesson(await read()).release.status).toBe('retired');
    expect(requests).not.toHaveBeenCalled();
},deadline);

test('synthetic trust is unavailable to packaged, unidentified and ordinary installations',()=>{
    const {releaseProjection}=require('../../src/ipc/releaseChecks');
    expect(releaseProjection({isPackaged:true},dir)).toBeUndefined();
    expect(releaseProjection(undefined,dir)).toBeUndefined();
    expect(releaseProjection({},dir)).toBeUndefined();
    expect(releaseProjection({isPackaged:false},dir+'/other')).toBeUndefined();
    delete process.env.FDO_E2E_RELEASE_CONTROL;
    expect(releaseProjection({isPackaged:false},dir)).toBeUndefined();
    expect(scanner).not.toHaveBeenCalled();
    expect(requests).not.toHaveBeenCalled();
});
