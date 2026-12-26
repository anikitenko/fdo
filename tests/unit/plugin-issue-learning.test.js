/** @jest-environment node */
import {rankStrategies} from '../../src/utils/ai/gateway/repairRanking';
import {scenario} from '../evaluation/repairRankingReplay';
import {checkApplication, verifiedRepair, targetEvidence} from '../../src/utils/ai/gateway/verifiedLessons';
import {revisionOf,testIdentity,testRevision} from '../../src/utils/ai/gateway/repairHistory';
import {workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {skillRevisions} from '../../src/utils/persistence/memoryDependencies';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import limits from '../../src/utils/persistence/codingMemoryLimits.cjs';
import {createCodingMemory} from '../../src/utils/persistence/codingMemory';
import {openCodingMemoryDatabase} from '../../src/utils/persistence/codingMemoryDatabase.cjs';
import {fingerprintWorkspaceFiles} from '../../src/components/editor/utils/workspaceFingerprint';
import {observeRepair} from '../../src/components/editor/utils/repairOutcome';
import {publishingFixture} from '../helpers/publishingFixture';

jest.mock('../../src/utils/persistence/osProtection', () => ({
    encryptDiagnostic: jest.fn(value => Buffer.from(JSON.stringify(value))),
    decryptDiagnostic: data => JSON.parse(Buffer.from(data)),
}));

const source = {path:'/private-logic.ts', content:'export function x(input:string) { return input; }'};
const changed = {...source,content:'export function x(input:string) { return input.trim().toLowerCase(); }'};
const testFile = {path:'/private.test.ts',content:`import test from 'node:test';
import assert from 'node:assert/strict';
import {x} from './private-logic';
test('SECRET CASE', () => assert.equal(x(' Hi '),'hi'));`};
const other = Object.entries(publishingFixture()).map(([name,content]) => ({path:'/'+name,content}));
const before = [...other,source,testFile];
const files = [...other,changed,testFile];
let issues, directory, db, client, receipt, invoke, memory, skills, sdk, capture;
const read = () => memory({op:'read'});
const view = () => memory({op:'issueLearning',files});
const update = async command => memory({...command, token:(await read()).token});
const hints = async (extra = {}) => (await memory({op:'regressionHints',targets:[source.path],files,
    tests:[testFile],assistantId:'coder',...extra})).hints;
const pass = {passes:1,failures:0};
const issue = () => {
    const record = {id:randomUUID(), number:issues.length+1, status:'needs_review', revision:4,
        relativePaths:['private-logic.ts'],expected:'PRIVATE EXPECTATION',evidenceRefs:[{id:randomUUID()}],
        attempts:[{id:randomUUID(),status:'completed',taskLink:'linked'}],activity:[]};
    issues.push(record);
    return record;
};
const close = item => {
    item.status = 'closed';
    item.verifiedRevision = item.revision++;
    item.activity.push({actor:'developer',attemptId:item.attempts.at(-1).id,toStatus:'closed',
        revision:item.revision,workspaceRevision:fingerprintWorkspaceFiles(files)});
};
const reopen = item => {
    item.status = 'open';
    item.activity.push({fromStatus:'closed',toStatus:'open',revision:++item.revision});
    delete item.verifiedRevision;
};
async function record(item, tests = 'passed') {
    const rejected = tests === 'failed';
    const attemptId = item.attempts.at(-1).id;
    const accepted = await memory({op:'accepted',capture,before,changes:[changed],issueId:item.id,attemptId,
        assistantId:'coder',step:'workspace',task:attemptId,protectedTests:true,scoped:true});
    if (!accepted.id) return accepted;
    const checked = await memory({op:'checked',capture,id:accepted.id,revision:accepted.revision,
        rejected,checks:{build:'passed',types:'passed',tests},runs:[{path:testFile.path,passed:!rejected}]});
    if (rejected) return checked;
    return memory({op:'applied',capture,id:checked.id,revision:checked.revision,files});
}
beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(),'fdo-issue-learning-'));
    db = openCodingMemoryDatabase(path.join(directory,'memory.sqlite'));
    issues = []; skills = []; sdk = 'b'.repeat(64);
    receipt = {issues:()=>issues, evidence:()=>['PRIVATE SCREENSHOT',1]};
    client={request:db.execute};
    invoke = createCodingMemory(client,{publish:()=>({errors:[],valid:true}),
        host:()=>'1.0.0',sdk:()=>sdk,skills:()=>skills});
    memory = command => invoke('rose',command,receipt);
    await update({op:'configure',enabled:true});
    capture = (await update({op:'learning',enabled:true})).capture;
});
afterEach(() => {
    db.close();
    fs.rmSync(directory,{recursive:true,force:true});
    delete global.window;
});

test('a rejected attempt and a verified repair remain distinct through duplicate events, reopen and revalidation', async () => {
    const item = issue();
    expect((await record(item,'failed')).id).toBeTruthy();
    item.attempts.push({id:randomUUID(),status:'completed',taskLink:'linked'});
    await record(item);
    expect(await hints()).toEqual({[testFile.path]:{passes:0,failures:1}});
    expect((await view()).counts).toMatchObject({issues:1,attempts:2,verified:0,failed:1});
    close(item);
    await record(item);
    for (let i=0;i<2;i++) expect((await view()).counts.verified).toBe(1);
    expect(await hints()).toEqual({[testFile.path]:{passes:1,failures:1}});
    expect((await read()).entries).toHaveLength(2);
    expect(JSON.stringify((await read()).entries)).not.toMatch(/PRIVATE|private-logic|\.test\.ts|SECRET CASE/);
    reopen(item);
    expect(await hints()).toEqual({[testFile.path]:{passes:0,failures:1}});
    expect((await view()).counts).toMatchObject({verified:0,reopened:1});
    close(item);
    expect((await view()).counts.verified).toBe(1);
});

test('same candidate supported by independent issues only loses the affected evidence', async () => {
    const first = issue(), second = issue();
    await record(first);
    const entry = await record(second);
    close(first); close(second);
    expect(await hints()).toEqual({[testFile.path]:{passes:2,failures:0}});
    reopen(first);
    expect(await hints()).toEqual({[testFile.path]:pass});
    await update({op:'status',id:entry.id,disabled:true});
    expect(await hints()).toEqual({});
    await update({op:'forget',id:entry.id});
    expect(second.status).toBe('closed');
    expect((await view()).counts.verified).toBe(0);
});

test('withdrawn evidence, revoked skills, stale code and disabled learning invalidate suggestions before retrieval', async () => {
    const item = issue();
    await record(item); close(item);
    expect(await hints()).toEqual({[testFile.path]:pass});
    expect(await hints({files:before})).toEqual({});
    skills = [{name:'extra',content:'unexpected'}];
    expect(await hints()).toEqual({});
    skills = []; sdk = 'f'.repeat(64);
    expect(await hints()).toEqual({});
    sdk = 'b'.repeat(64);
    receipt.evidence = () => undefined;
    expect(await hints()).toEqual({});
    expect((await view()).lessons[0].reason).toMatch(/unavailable/);
    receipt.evidence = () => ['PRIVATE SCREENSHOT',1];
    item.evidenceRefs = [];
    expect(await hints()).toEqual({});
    expect((await invoke('finops',{op:'issueLearning',files},receipt)).lessons).toBeUndefined();
    await update({op:'learning',enabled:false});
    expect(await hints()).toEqual({});
    expect((await view()).reason).toMatch(/off/);
    expect(item.status).toBe('closed');
});

test('test skips, stops, repeated failures and zero attempts have explicit denominators', async () => {
    expect((await view()).counts.attempts).toBe(0);
    const item = issue();
    await record(item,'not-run'); close(item);
    const other = issue();
    other.attempts = ['failed','failed','stopped'].map(status => ({status,id:randomUUID()}));
    expect((await view()).counts).toMatchObject({issues:2,attempts:4,stopped:1,recurring:1,verified:0,failed:2});
    expect(await hints()).toEqual({});
});

test('a full workspace explicitly skips recording and keeps issue verification independent', async () => {
    for (let i = 0; i < limits.entries; i++) {
        const result = await update({op:'create',kind:'decision',text:'Manual choice '+i,evidence:'Developer'});
        expect(result.error).toBeUndefined();
    }
    const item = issue();
    expect((await record(item)).skipped).toMatch(/full/);
    close(item);
    expect(await view()).toMatchObject({skipped:'Workspace memory is full',counts:{issues:1,verified:0}});
    expect(item.status).toBe('closed');
    expect(await hints()).toEqual({});
});

test('the renderer records a linked outcome without acquiring approval authority', async () => {
    const item = issue();
    global.window = {electron:{aiCodingAgent:{memory}}};
    const observer = observeRepair({requestId:item.attempts[0].id,issueId:item.id,assistantId:'coder',
        repairPaths:[source.path]},'workspace',before,[changed],true);
    observer.checked(['types','tests','build'].map(id => ({id,status:'passed'})),false,undefined,[{path:testFile.path,passed:true}]);
    observer.applied(files);
    await new Promise(resolve => setImmediate(resolve));
    expect((await read()).entries[0].history.at(-1).outcome.issue.id).toBe(item.id);
    expect(await hints()).toEqual({});
    close(item);
    expect(await hints()).toEqual({[testFile.path]:pass});
    await memory({op:'regression',capture,files,restored:before,reason:'reverted'});
    expect(await hints()).toEqual({});
});

// The gateway supplies a proof. The renderer cannot assert its own verification.
const policy=revisionOf('policy');
const config={contract:{path:source.path,symbol:'x'},revision:revisionOf('suite')};
function experiment(id=randomUUID()) {
    const check=testIdentity({file:testFile.path,name:'SECRET CASE'});
    const candidate=revisionOf(changed);
    const response={id:randomUUID(),revision:workspaceRevision([changed]),
        generation:{skills:revisionOf(skillRevisions(skills)),owner:revisionOf(['coder',capture])}};
    const tests=testRevision(before);
    const presented={tests,attempt:id,candidate,response,revision:revisionOf(response)};
    const history={tests,baselineChecks:[[check,false]],best:{id,candidate,files:[changed],executed:[[check,true]]},
        attempts:[{id,candidate,response,tests}]};
    const independent={status:'passed',reason:'measured',revision:config.revision,baseline:workspaceRevision(before),
        staged:workspaceRevision(files),criteria:[{baseline:'failed',status:'passed'}]};
    return {before,proposal:[changed],config,repair:{verification:tests,history,policy,flow:{phase:'ready',independent,presented,measuredCandidate:candidate}}};
}

test('the host requires a current attributable improvement, even with green type and build checks',()=>{
    const e=experiment();
    expect(verifiedRepair(e)).toMatchObject({version:1,kind:'normalization',criteria:1,repaired:1});
    e.repair.flow.decisions=[{ranking:{reason:'verified'}}];
    expect(verifiedRepair(e).assisted).toBe(true);
    for (const mutate of [
        x=>x.repair.flow.phase='stopped',
        x=>delete x.repair.verification,
        x=>x.repair.history.tests=revisionOf('other suite'),
        x=>x.repair.history.attempts[0].tests=revisionOf('other suite'),
        x=>x.repair.flow.presented.tests=revisionOf('other suite'),
        x=>delete x.repair.history.attempts[0].response.generation,
        x=>x.repair.flow.measuredCandidate=revisionOf('different'),
        x=>x.repair.flow.presented.response={...x.repair.flow.presented.response,id:randomUUID()},
        x=>x.repair.flow.independent.criteria[0].baseline='passed',
        x=>x.repair.flow.independent.revision=revisionOf('new'),
        x=>x.repair.history.baselineChecks[0][1]=true,
        x=>x.repair.history.best.executed[0][1]=false,
        x=>x.config.contract.symbol='unknown',
        x=>x.repair.history.attempts.push({id:'rejected'}),
        x=>x.before.at(-1).content="test('SECRET CASE',()=>{})",
    ]) {
        const example=structuredClone(e);
        mutate(example);
        expect(verifiedRepair(example)).toBeUndefined();
    }
});

async function verifiedCase(experimentId,assisted=false,family,priorSkills=skills) {
    receipt.proof=()=>{
        const example=experiment(experimentId);
        const {history,flow}=example.repair;
        history.total=2;
        const response=flow.presented.response;
        history.attempts=[{response:{...response,id:randomUUID()},family:revisionOf('category'),behavior:{technique:'unknown',repeated:false,probes:0,
            lost:0,unresolved:1,gained:0,protected:1,independentOnly:false,replayed:true}},
            {...history.best,tests:history.tests,response,method:'correct',cost:null}];
        history.attempts[0].response.generation={...response.generation,skills:revisionOf(skillRevisions(priorSkills))};
        flow.decisions=[{action:'correct',round:1},{action:'review',round:2,delta:{requests:1,elapsed:300}}];
        if (family) {
            history.total=3;
            history.attempts[0].family=revisionOf(family);
            history.attempts.splice(1,0,{...history.attempts[0],response:{...response,id:randomUUID()},method:'correct',executed:history.baselineChecks});
            history.attempts[2].method='change';
            flow.decisions[1].action='change';
            flow.decisions.push({action:'review',round:3,delta:{requests:1,elapsed:400}});
        }
        return verifiedRepair({...example,assisted});
    };
    receipt.independent=()=>true;
    receipt.watch=()=>()=>receipt.independent();
    const item=issue();
    await record(item);
    expect((await view()).lessons.find(row=>row.issueId===item.id).engineering).toBeUndefined();
    close(item);
    const row=(await view()).lessons.find(row=>row.issueId===item.id);
    expect(row.engineering).toMatchObject({kind:'normalization',decision:'pending',assisted});
    const fields={id:row.entryId,files,audience:'FinOps',detailed:true};
    const review=(decision,correction='')=>update({op:'reviewRepairLesson',id:row.entryId,files,
        verification:row.engineering.verification,decision,correction});
    return {item,fields,review,row};
}

async function subscribe(scope='compatible') {
    const readTarget=()=>invoke(scope,{op:'read'});
    for (const change of [{op:'configure',enabled:true},{op:'learning',enabled:true},{op:'subscribe',audiences:['FinOps']}])
        await invoke(scope,{...change,token:(await readTarget()).token});
    return async (overrides={})=>{
        const state=await readTarget();
        const targets=[source.path];
        const input=overrides.files || before;
        const verifiedTarget=targetEvidence(input,targets,config,policy);
        return invoke.library(scope,state.token,{state,files:input,targets,skills:[],host:'1.0.0',sdk,
            verifiedTarget,currentTarget:()=>true,...overrides});
    };
}

async function share(family) {
    const sourceCase=await verifiedCase(undefined,false,family);
    const {fields,review}=sourceCase;
    expect((await update({op:'lessonPreview',...fields})).error).toBeTruthy();
    expect((await review('reviewed')).error).toBeUndefined();
    const preview=await update({op:'lessonPreview',...fields});
    expect(preview.text).toContain('String normalization');
    expect((await update({op:'publishLesson',...fields,approved:true,preview:preview.preview})).error).toBeUndefined();
    await view();
    return sourceCase;
}

test('subscription, source permission and exact current applicability are separate requirements',async()=>{
    const lookup=await subscribe();
    const {item}=await share();
    const result=await lookup();
    const ranked=await lookup({ranking:true});
    expect(ranked.valid()).toBe(true);
    expect(ranked.rows).toMatchObject([{record:{steps:[{action:'correct',result:'verified'}]}}]);
    expect(JSON.stringify(ranked.rows)).not.toMatch(/PRIVATE|private-logic|SECRET|trim|\.ts/);
    expect(JSON.stringify(ranked.rows)).not.toContain(item.id);
    expect(result?.text).toContain('String normalization');
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|private-logic|SECRET|\.ts|trim\(|\bHi\b/);
    expect(await lookup({skills:[{name:'extra',content:'changed'}]})).toBeUndefined();
    expect(await lookup({sdk:'d'.repeat(64)})).toBeUndefined();
    expect(await lookup({currentTarget:()=>false})).toBeUndefined();
    for (const key of ['policy','contract','scope','tests']) {
        expect(await lookup({verifiedTarget:{...targetEvidence(before,[source.path],config,policy),
            [key]:revisionOf('changed')}})).toBeUndefined();
    }
    const aws=await subscribe('AWS FinOps');
    expect(await aws({files:[...other,{...source,content:'export const cost = 10;'},testFile]})).toBeUndefined();
    skills=[{name:'extra',content:'unexpected'}];
    expect(result.valid()).toBe(false);
    skills=[];
    reopen(item);
    expect(result.valid()).toBe(false);
    expect(ranked.valid()).toBe(false);
    expect((await lookup({ranking:true})).rows).toEqual([]);
    expect(await lookup()).toBeUndefined();
    expect((await view()).counts.verified).toBe(0);
    expect(issues).toHaveLength(1);
});

test('one dispatch counts once, assisted outcomes never provide independent repetition',async()=>{
    const first=await verifiedCase('same');
    await verifiedCase('same');
    await verifiedCase('assisted',true);
    expect((await view()).lessons.find(l=>l.issueId===first.item.id).engineering.support).toBe(1);
    await verifiedCase('new');
    expect((await view()).lessons.find(l=>l.issueId===first.item.id).engineering.support).toBe(2);
});

test.each(['rejected','restricted','withdrawLesson','status','forget','learning','independent','evidence'])(
    '%s immediately stops a live grant and leaves local issue history intact',async action=>{
        const lookup=await subscribe();
        const {fields,review}=await share();
        const prior=await lookup();
        const ranked=await lookup({ranking:true});
        expect(ranked.valid()).toBe(true);
        expect(ranked.rows).toHaveLength(1);
        expect(prior?.valid()).toBe(true);
        if (action==='independent') receipt.independent=()=>false;
        else if (action==='evidence') receipt.evidence=()=>null;
        else if (action==='status') await update({op:'status',id:fields.id,disabled:true});
        else if (action==='learning') await update({op:'learning',enabled:false});
        else if (['restricted','rejected'].includes(action)) await review(action,'Private note');
        else await update({op:action,id:fields.id});
        expect(prior.valid()).toBe(false);
        expect(ranked.valid()).toBe(false);
        await view();
        expect((await lookup({ranking:true})).rows).toEqual([]);
        expect(await lookup()).toBeUndefined();
        if (['restricted','rejected','independent','evidence','forget','learning'].includes(action))
            expect(await hints()).toEqual({});
        expect(issues[0].status).toBe('closed');
    });

test('a failed storage write cannot grant permission or erase the local issue',async()=>{
    const lookup=await subscribe();
    const {review,fields}=await verifiedCase();
    expect(await lookup()).toBeUndefined();
    const execute=client.request;
    client.request=(op,...args)=>{
        if (op==='revise') throw Error('storage unavailable');
        return execute(op,...args);
    };
    expect((await review('reviewed')).error).toBeTruthy();
    expect((await view()).lessons[0].engineering.decision).toBe('pending');
    expect((await update({op:'lessonPreview',...fields})).error).toBeTruthy();
    expect(await lookup()).toBeUndefined();
    expect(issues[0].status).toBe('closed');
});

test('a single withdrawal reverses a borderline preference across reviewed SQLite grants',async()=>{
    const lookup=await subscribe();
    const decide=samples=>rankStrategies({...scenario(),now:Date.now(),sources:samples.rows});
    for (const family of ['a','b','c']) await share(family);
    expect(decide(await lookup({ranking:true}))).toMatchObject({selected:'correct',reason:'uncertain'});
    const last=await share('d');
    const samples=await lookup({ranking:true});
    expect(decide(samples)).toMatchObject({selected:'change',reason:'verified'});
    await last.review('rejected');
    expect(samples.valid()).toBe(false);
    // A write invalidates the whole source snapshot until the inbox refreshes.
    expect(decide(await lookup({ranking:true}))).toMatchObject({selected:'correct',reason:'cold'});
    await view();
    expect(decide(await lookup({ranking:true}))).toMatchObject({selected:'correct',reason:'uncertain'});
});

test('a reviewed technique is checked against exact current bytes, independently of the verdict',()=>{
    const e=experiment();
    const evidence=e.repair.flow.independent;
    const input={lesson:{valid:()=>true,kind:'normalization'},config,files:e.proposal,workspace:e.before,evidence,suitePassed:true};
    expect(checkApplication(input)).toEqual({technique:'matched',checks:'passed'});
    expect(checkApplication({...input,evidence:{...evidence,status:'failed'}})).toEqual({technique:'matched',checks:'failed'});
    expect(checkApplication({...input,suitePassed:false,publicFailure:true})).toEqual({technique:'matched',checks:'failed'});
    expect(checkApplication({...input,evidence:{...evidence,status:'skipped'}}).checks).toBe('unverified');
    expect(checkApplication({...input,lesson:{...input.lesson,kind:'decimal'}})).toEqual({technique:'different',checks:'passed'});
    for(const stale of [{files:[source]},{workspace:files},{lesson:{...input.lesson,valid:()=>false}},
        {lesson:{...input.lesson,kind:'untrusted'}},{config:{...config,revision:'other'}},{evidence:undefined}]){
        expect(checkApplication({...input,...stale})).toBeUndefined();
    }
});

test('only the generating assignment set transfers and contributes to ranking', async()=>{
    const a={name:'normalize',content:'---\nname: normalize\ndescription: Synthetic guidance\n---\nRevision A'};
    const b={...a,content:a.content.replace('Revision A','Revision B')};
    const other={name:'format',content:'Synthetic format'};
    skills=[a,other];
    const stamp=list=>revisionOf(skillRevisions(list));
    const lookup=await subscribe();
    const {item}=await share();
    const saved=await read();
    const proof=saved.entries.at(-1).history.at(-1).outcome.verifiedRepair;
    expect(proof.generation.skills).toBe(stamp(skills));
    const sample=()=>lookup({ranking:true,skills});
    const initial=await sample();
    expect(initial.rows).toHaveLength(1);
    expect((await lookup({skills})).text).toContain('String normalization');
    skills=[other,a];
    expect(initial.valid()).toBe(true);
    expect((await sample()).rows).toHaveLength(1);
    for(const change of [[b,other],[a,other,{name:'extra',content:'Extra'}],[a]]) {
        // Change the receiver alone, then the source alone, then both.
        expect(await lookup({skills:change})).toBeUndefined();
        expect((await lookup({ranking:true,skills:change})).rows).toHaveLength(0);
        skills=change;
        expect(initial.valid()).toBe(false);
        expect(await lookup({skills:[a,other]})).toBeUndefined();
        expect((await lookup({ranking:true,skills:[a,other]})).rows).toHaveLength(0);
        expect(await lookup({skills})).toBeUndefined();
        expect((await sample()).rows).toHaveLength(0);
        skills=[a,other];
    }
    skills=[a,other];
    expect((await sample()).rows).toHaveLength(1);
    reopen(item);
    expect(initial.valid()).toBe(false);
    expect(await lookup({skills})).toBeUndefined();
    expect((await sample()).rows).toHaveLength(0);
    expect((await read()).entries).toEqual(saved.entries);
});

test('an acceptance with changed skills keeps the local record without a transferable proof',async()=>{
    skills=[{name:'normalize',content:'A'}];
    const proof=verifiedRepair(experiment());
    receipt.proof=()=>proof;
    skills=[{name:'normalize',content:'B'}];
    const item=issue();
    await record(item);
    close(item);
    const outcome=(await read()).entries[0].history.at(-1).outcome;
    expect(outcome.issue.id).toBe(item.id);
    expect(outcome.verifiedRepair).toBeUndefined();
    expect((await view()).lessons[0].engineering).toBeUndefined();
});

test('a measured correction cannot use another assignment set as strategy evidence',async()=>{
    skills=[{name:'normalize',content:'B'}];
    await verifiedCase(undefined,false,undefined,[{name:'normalize',content:'A'}]);
    const proof=(await read()).entries[0].history.at(-1).outcome.verifiedRepair;
    expect(proof.generation.skills).toBe(revisionOf(skillRevisions(skills)));
    expect(proof.ranking).toBeUndefined();
    expect(proof.failures).toEqual([]);
});

test('lesson matching requires the same neutral dependencies and an unambiguous target',()=>{
    const data={path:'/values.ts',content:'export const n=1;'};
    const target=content=>targetEvidence([...before.slice(0,-1),{...testFile,content},data],[source.path],config,policy);
    const suite=testFile.content+"\nimport {n} from './values'; assert.equal(n,1);";
    const evidence=target(suite);
    expect(evidence.tests).toBe(testRevision([...before.slice(0,-1),{...testFile,content:suite},data]));
    data.content='export const n=2;';
    expect(target(suite).tests).not.toBe(evidence.tests);
    expect(target(suite+'const inputs=[x];')).toBeUndefined();
});
