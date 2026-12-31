/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {EventEmitter} from 'node:events';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {app, BrowserWindow, dialog, ipcMain} from 'electron';
import {AiCodingAgentChannels} from '../../../src/ipc/channels';
import {bindCodingMemory, editorContextAccess, registerCodingMemory} from '../../../src/ipc/codingMemory';
import {closeCodingMemory} from '../../../src/utils/persistence/codingMemory';
import {dispatchEvidence, guideDigest} from '../../../src/utils/persistence/evidenceLineage';
import {retrieveRepairs} from '../../../src/utils/ai/gateway/codingReferences';
import {checkPublishingWorkspace} from '../../../src/utils/plugins/publishing/publishingWorkspace';
import {createInstalledSdkValidator} from '../../../src/utils/sdk/installedSdkValidation';
import corpus from './corpus-v1.json';
import expected from './corpus-expected-v1.json';

jest.mock('electron', () => ({
    app: {getVersion: jest.fn(), getAppPath: () => process.cwd()},
    BrowserWindow: {fromWebContents: jest.fn(), getAllWindows: jest.fn()},
    ipcMain: {handle: jest.fn()}, dialog: {showSaveDialog: jest.fn()},
}));
jest.mock('../../../src/utils/persistence/store', () => ({settings:{get:()=>[]}}));
jest.mock('../../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: data => Buffer.from(JSON.stringify(data)),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const entry = 'file:///FDO%20Desktop/index.html';
const url = entry + '#/editor?data=same';
const assistantId = 'fixture';
const target = '/private-827.ts';
const files = Object.entries(corpus.files).map(([path,content]) => ({path,content}));
const modify = (name,content) => files.map(f => f.path === name ? {...f,content} : f);
const bound = (view,op,fields) => ({op,files,assistantId,token:view.token,inspection:view.inspection,...fields});
const timer = view => view.candidates.find(c => c.operation === 'window.clearTimeout');
const select = (view,op,fields) => bound(view,op,{id:timer(view).id,...fields});

function setup(directory) {
    const windows = new Map();
    BrowserWindow.fromWebContents.mockImplementation(sender => windows.get(sender));
    BrowserWindow.getAllWindows.mockImplementation(() => [...windows.values()]);
    app.getVersion.mockReturnValue(corpus.host);
    let invoke;
    ipcMain.handle.mockImplementation((channel,handler) => {
        if (channel === AiCodingAgentChannels.MEMORY) invoke = handler;
    });
    registerCodingMemory(entry,directory);
    const editor = home => {
        const sender = Object.assign(new EventEmitter(),{mainFrame:{url}, getURL:()=>url, send:jest.fn()});
        const win = Object.assign(new EventEmitter(),{__fdoEditorWindow:true,__fdoPluginId:'same',webContents:sender,isDestroyed:()=>false});
        windows.set(sender,win);
        bindCodingMemory(win,url,{id:'same',home:path.join(directory,home)});
        const event = {sender,senderFrame:sender.mainFrame};
        const send = command => invoke(event,command);
        return {
            send, read:()=>send({op:'read'}), inspect:()=>send({op:'memoryEvolution',files,assistantId}),
            dispatch:(key,capture,trace)=>editorContextAccess(event).dispatch(key,capture,trace),
        };
    };
    return {
        main:editor(corpus.workspace), peer:editor(corpus.workspace), isolated:editor(corpus.independentWorkspace),
        async restart() {
            await closeCodingMemory();
            registerCodingMemory(entry,directory);
        },
    };
}

// Only the fixed synthetic test and replacement are materialized in a temporary directory.
function namedCheck(directory,code) {
    fs.writeFileSync(path.join(directory,'timer.test.mjs'),corpus.files['/timer.test.mjs']);
    fs.writeFileSync(path.join(directory,'private-827.ts'),code);
    const tap = execFileSync(process.execPath,['--test','--test-reporter=tap','timer.test.mjs'],
        {cwd:directory,encoding:'utf8',timeout:10000,env:{}});
    expect(tap).toContain('ok 1 - cancel zero');
    expect(tap).toContain('# pass 1');
}

async function observe(editor,row,directory,keys) {
    const {send,read} = editor;
    let state = await read();
    if (!state.capture) {
        const enabled = await send({op:'configure',token:state.token,enabled:true});
        state = await send({op:'learning',token:enabled.token,enabled:true});
    }
    const {token,capture} = state;
    const records = [], guides = new Map();
    if (row.guideFrom) {
        const origin = corpus.rows.find(r=>r.key===row.guideFrom);
        const id = [...keys.keys()].find(key=>keys.get(key)===origin.key);
        const result = await send({op:'guidance',token,id,assistantId,destination:'workspace',
            files:modify(target,origin.code),reverse:false,detailed:false});
        expect(result).toMatchObject({proposal:{draftOnly:false,delta:expect.any(String)}});
        state = await send({op:'linkGuidance',token,id});
        const {delta} = result.proposal;
        const digest = guideDigest(corpus.files['/AGENTS.md'] + delta);
        records.push({revision:digest,action:'included'});
        guides.set(digest,{digest});
    }
    const trace = dispatchEvidence({state,records,guides,resumed:row.resumed,citations:[],previews:new Set(),failures:[]});
    if (row.guideFrom) expect(trace.edges).toMatchObject([{kind:'guidance',revision:3,stages:['retrieved','included']}]);
    editor.dispatch(row.key,capture,trace);
    const result = await send({op:'accepted',task:'task-private-952-'+row.task,capture,step:'repair',
        attemptId:row.key,assistantId,before:files,changes:[{path:target,content:row.code}],scoped:true,protectedTests:true});
    expect(result).toMatchObject({revision:1,changed:true});
    const revised = modify(target,row.code);
    const publishing = checkPublishingWorkspace(revised);
    expect(publishing.valid).toBe(!!row.apply);
    if (!row.apply) expect(publishing.errors).toEqual([expect.stringMatching(/^DANGEROUS_RUNTIME_API:/)]);
    const checks = {publishing:publishing.valid ? 'passed' : 'failed'};
    if (row.apply) {
        namedCheck(directory,row.code);
        checks.acceptance = checks.tests = 'passed';
    }
    const {id} = result;
    const checked = await send({op:'checked',capture,id,revision:result.revision,checks,rejected:!row.apply});
    expect(checked).toMatchObject({id,revision:2,changed:true});
    if (row.apply) expect(await send({op:'applied',id,capture,revision:checked.revision,files:revised}))
        .toMatchObject({id,revision:3,changed:true});
    keys.set(id,row.key);
}

function comparisons(primary) {
    const names = expected.primary.flatMap(c=>c.cases);
    const together = (families,x,y) => families.some(c=>c.cases.includes(x) && c.cases.includes(y));
    const pairs = names.flatMap((x,i)=>names.slice(i+1).map(y=>[x,y]));
    const positives = pairs.filter(pair=>together(expected.primary,...pair));
    const negatives = pairs.filter(pair=>!together(expected.primary,...pair));
    const roots = primary.flatMap(c=>c.roots);
    const eligible = expected.primary.flatMap(c=>c.roots);
    return {
        missedJoins:[positives.filter(pair=>!together(primary,...pair)).length,positives.length],
        falseJoins:[negatives.filter(pair=>together(primary,...pair)).length,negatives.length],
        missedRoots:[eligible.filter(k=>!roots.includes(k)).length,eligible.length],
        falseRoots:[roots.filter(k=>!eligible.includes(k)).length,corpus.rows.filter(r=>!r.separateWorkspace && !r.alternate).length-eligible.length],
    };
}

test('Phase 10 v1 · frozen observation, lineage, review and export corpus',async()=>{
    const previous = process.env.FDO_FEEDBACK_STORE;
    const directory = fs.mkdtempSync(path.join(os.tmpdir(),'phase10-'));
    const store = process.env.FDO_FEEDBACK_STORE = path.join(directory,'feedback');
    const filePath = path.join(directory,'reviewed.json');
    const requests = jest.spyOn(global,'fetch').mockImplementation(async()=>Response.error());
    dialog.showSaveDialog.mockResolvedValue({filePath});
    const keys = new Map();
    const names = refs => refs.map(r=>keys.get(r.id)).sort();
    const result = {version:corpus.version,checkpoints:{},retrieval:{}};
    const summary = c => ({roots:names(c.roots),included:c.included,validations:c.validations.length});
    const ranking = (state,workspace) => {
        const capabilities = createInstalledSdkValidator(workspace).capabilities;
        expect(capabilities.sdkVersion).toBe(corpus.sdk);
        return retrieveRepairs({state,files:workspace,targets:[target],host:app.getVersion(),sdk:capabilities.fingerprint,
            intent:'Fix DANGEROUS_RUNTIME_API for publishing',skills:[],capabilities,publish:checkPublishingWorkspace})
            .map(r=>keys.get(r.revision.split('/')[0]));
    };
    try {
        const {main,peer,isolated,restart} = setup(directory);
        const {read,send,inspect} = main;
        for (const row of corpus.rows.filter(r=>!r.alternate)) {
            await observe(row.separateWorkspace ? isolated : main,row,directory,keys);
            if (expected.checkpoints[row.key]) result.checkpoints[row.key] = summary(timer(await inspect()));
        }
        await restart();
        const state = await read();
        const initial = await inspect();
        result.threshold = initial.threshold;
        result.primary = initial.candidates.map(c=>({...summary(c),operation:c.operation,cases:names(c.cases),
            contrary:names(c.contrary),recoveries:c.recoveries.length,unresolved:names(c.unresolved),occurrences:c.occurrences}))
            .sort((x,y)=>x.operation.localeCompare(y.operation));
        result.metrics = comparisons(result.primary);
        const classified = new Set(result.primary.flatMap(c=>[...c.cases,...c.contrary]));
        result.unclassified = names(state.entries).filter(key=>!classified.has(key));
        const separate = await isolated.inspect();
        expect(separate.candidates).toHaveLength(1);
        result.isolated = summary(timer(separate));
        result.retrieval.current = ranking(state,files);
        result.retrieval.unrelated = ranking(state,modify('/README.md','# Updated'));
        result.retrieval.changed = ranking(state,modify(target,'window.clearTimeout(928)'));
        expect((await read()).token).toBe(state.token);
        expect(fs.existsSync(store)).toBe(false);
        expect(await send(select(initial,'improvementDraft'))).toHaveProperty('error');
        expect(await send(bound(initial,'improvementSettings',{threshold:3,sharing:true}))).toEqual({changed:true});
        expect(await send(select(await inspect(),'improvementReview',{action:'review',cause:'documentation',severity:'medium'})))
            .toEqual({changed:true});
        const reviewed = await inspect();
        const {cause,severity,reviewed:assessed} = timer(reviewed);
        result.review = {cause,severity,reviewed:assessed};
        const preview = await send(select(reviewed,'improvementDraft'));
        expect(preview).toHaveProperty('draft');
        const {draft,report} = preview;
        const bytes = JSON.stringify(report);
        expect(report.observed).toContain('Independent roots 3, distinct checks 1, recoveries 1, competing cases 1.');
        for (const value of corpus.markers) {
            expect(await send(select(reviewed,'improvementDraft',{draft,edits:{description:value}}))).toHaveProperty('error');
        }
        const approve = select(reviewed,'improvementExport',{draft,approved:true});
        expect(await send({...approve,approved:false})).toHaveProperty('error');
        expect(dialog.showSaveDialog).not.toHaveBeenCalled();
        expect(fs.existsSync(store)).toBe(false);
        expect(await send(approve)).toMatchObject({exported:true});
        expect(fs.readFileSync(filePath,'utf8')).toBe(bytes);
        const {id:reportId,createdAt,...publicFields} = report;
        result.report = publicFields;
        app.getVersion.mockReturnValue(corpus.alternateHost);
        await observe(main,corpus.rows.find(r=>r.alternate),directory,keys);
        const variants = await inspect();
        result.retrieval.alternate = ranking(await read(),files);
        const find = key => variants.candidates.find(c=>names(c.cases).includes(key)).id;
        const merge = other => send(bound(variants,'improvementReview',{action:'equivalent',id:find('N'),other:find(other)}));
        expect(await merge('X')).toHaveProperty('error');
        expect(await merge('A')).toEqual({changed:true});
        await restart();
        const reviewedVersions = await inspect();
        const combined = timer(reviewedVersions);
        expect(combined.versions.every(v=>v.model===null && v.sdkVersion===corpus.sdk)).toBe(true);
        expect(await send(select(reviewedVersions,'improvementReview',{action:'withdraw'}))).toEqual({changed:true});
        result.alternate = {beforeFamilies:variants.candidates.length,reviewedFamilies:reviewedVersions.candidates.length,
            hosts:combined.versions.map(v=>v.host).sort(),...summary(combined),contrary:names(combined.contrary),
            recoveries:combined.recoveries.length,withdrawnFamilies:(await inspect()).candidates.length};
        app.getVersion.mockReturnValue(corpus.host);
        const id = state.entries.find(e=>keys.get(e.id)==='A').id;
        expect(await peer.send({op:'forget',token:(await read()).token,id})).not.toHaveProperty('error');
        await restart();
        const reduced = await inspect();
        const surviving = reduced.candidates.find(c=>names(c.cases).includes('B'));
        result.forgotten = {roots:names(surviving.roots),included:surviving.included,sharing:reduced.sharing,reviewed:surviving.reviewed};
        expect((await read()).entries.some(e=>e.id===id)).toBe(false);
        expect(await send({op:'learning',token:reduced.token,enabled:false})).not.toHaveProperty('error');
        result.disabled = {candidates:(await inspect()).candidates.length};
        const ledger = new DatabaseSync(path.join(store,'feedback.sqlite'),{readOnly:true});
        try {
            const reports = ledger.prepare('SELECT id,body,status FROM reports').all();
            expect(reports).toEqual([{id:reportId,body:bytes,status:'reported'}]);
            result.local = {picker:dialog.showSaveDialog.mock.calls.length,reports:reports.length,status:reports[0].status,
                submissions:ledger.prepare('SELECT count(*) n FROM submissions').get().n,outbound:requests.mock.calls.length,
                markerLeaks:corpus.markers.filter(marker=>bytes.includes(marker)).length};
        } finally {ledger.close();}
        expect(fs.readFileSync(filePath,'utf8')).toBe(bytes);
        expect(result).toMatchObject(expected);
    } finally {
        console.log('PHASE10_CORPUS',JSON.stringify(result));
        await closeCodingMemory();
        requests.mockRestore();
        if (previous===undefined) delete process.env.FDO_FEEDBACK_STORE;
        else process.env.FDO_FEEDBACK_STORE = previous;
        fs.rmSync(directory,{recursive:true,force:true});
    }
},120000);
