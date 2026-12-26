/** @jest-environment node */
import {validateAiWorkspaceCandidate} from '../../src/components/editor/utils/validateAiWorkspaceCandidate';
import {workspaceTestBaseline, recordWorkspaceTests, recordTestSignals, testOutcomes} from '../../src/components/editor/utils/regressionSignals';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createCoreTaskStore} from '../../src/utils/ai/gateway/coreTasks';
import {openRepair, repairCommand} from '../../src/utils/ai/gateway/repairTasks';
import {appendRepairAttempt, measuredTests, revisionOf} from '../../src/utils/ai/gateway/repairHistory';
import {collectRepairObservations} from '../../src/utils/ai/gateway/repairObservations';

const files = [{path:'/logic.ts',content:'export const n = 0;'}, {path:'/proof.test.ts',content:'// immutable suite'}];
const rows = n => Array.from({length:16},(_,i)=>({file:files[1].path,name:'private control '+i,passed:i<n}));
const proposalFor = n => [{path:files[0].path,content:'export const n = '+n+';'}];
const context = {workspace:'rose',files,snapshot:'snap',sdk:'sdk-1',policy:'granted',baselineChecks:measuredTests(files,rows(9))};
const options = {paths:['/logic.ts'], request:'Fix pricing'};
const requirements = {requiredTestRuns:[], requiredInteractionPaths:[]};
const owner = ['editor','rose'];
let directory, token;
const store = () => createCoreTaskStore(directory);
const inspect = () => store().inspect(owner);
const call = (op, fields={}, ctx=context) => {
    const result = repairCommand(store(),ctx,{op,token,...fields});
    if (result) token = {id:result.id, sequence:result.sequence};
    return result;
};
const prepare = (n, {results=rows(n),dispatchId='send-'+n,route='provider-A',build='passed',proposal=proposalFor(n)}={}) => {
    const checks = ['source','publishing','types','contracts','build','tests'].map(id=>({id,status:
        id==='build' ? build : id==='tests' && results.some(row=>!row.passed) ? 'failed' : 'passed'}));
    const observations = collectRepairObservations({workspaceFiles:files,files:proposal,scope:options.paths,
        taskId:token.id,attemptId:dispatchId}, {checks,tests:{results}});
    return {proposal,dispatchId,observations,results,requirements,
        receipt:{route:revisionOf(route),elapsed:750,cost:0.12,requests:2}};
};
const observe = (n, overrides) => {
    const record = prepare(n,overrides);
    call('validate',record);
    return call('observe',record);
};
beforeEach(()=>{
    directory = fs.mkdtempSync(path.join(os.tmpdir(),'fdo-attempts-'));
    const job = openRepair(store(),context,options);
    job.checkpoint({completed:proposalFor(13),pending:[]});
    job.save({usage:{started:['step'],requests:2,tokens:1800,cost:0.12,elapsed:750}});
    token = job.token;
});
afterEach(()=>fs.rmSync(directory,{recursive:true,force:true}));

test('9 → 13 → 6 → 15 → 16 always resumes the strongest comparable draft',()=>{
    const original = JSON.stringify(files);
    expect(observe(13).verdict).toBe('improved');
    const first = inspect().repair.history.best;
    expect(observe(6)).toMatchObject({verdict:'regressed',retained:true});
    const resumed = repairCommand(store(),context,{op:'inspect'});
    expect(resumed.repair.completed).toEqual(proposalFor(13));
    expect(resumed.repair.history.best).toEqual(first);
    expect(resumed.repair.checks).toEqual([]);
    expect(resumed.repair.usage).toMatchObject({requests:2,tokens:1800,cost:0.12});
    call('resume');
    expect(observe(15).verdict).toBe('improved');
    expect(observe(16).verdict).toBe('improved');
    const {best,attempts,total} = inspect().repair.history;
    expect(total).toBe(4);
    expect(attempts[2].parent).toBe(first.id);
    expect(best.files).toEqual(proposalFor(16));
    expect(attempts[3]).toMatchObject({parent:attempts[2].id,elapsed:750,cost:0.12,requests:2});
    expect(JSON.stringify(inspect())).not.toMatch(/private control|provider-A|n = 6;/);
    expect(JSON.stringify(files)).toEqual(original);
    expect(()=>call('apply',prepare(16))).toThrow(/validation/);
});

test.each(['lost baseline','lost improvement','renamed','deleted','duplicate','skipped','todo','missing','unavailable','stale'])(
    '%s cannot replace a protected pass even when aggregate score increases',kind=>{
        observe(13);
        const results=rows(16);
        if (kind==='lost baseline') results[0].passed=false;
        if (kind==='lost improvement') results[12].passed=false;
        if (kind==='renamed') results[5].name='different';
        if (kind==='deleted') results.pop();
        if (kind==='duplicate') results.push(results[0]);
        if (kind==='skipped') results[0].skipped=true;
        if (kind==='todo') results[0].todo=true;
        if (kind==='missing') results.length=0;
        expect(observe(16,{results,build:['stale','unavailable'].includes(kind)?kind:'passed'}).retained).toBe(true);
        expect(inspect().repair.completed).toEqual(proposalFor(13));
    });

test('replays and competing windows never duplicate a dispatch or change the winner',()=>{
    observe(13);
    const previous=token;
    expect(call('observe',prepare(13))).toMatchObject({replay:true});
    expect(token).toEqual(previous);
    expect(inspect().repair.history.total).toBe(1);
    const repeated = observe(13,{route:'provider-B',dispatchId:'next'});
    expect(repeated.verdict).toBe('unchanged');
    const [a,b]=inspect().repair.history.attempts;
    expect(b.recurrence).toBe(2);
    expect(a.route).not.toEqual(b.route);
    expect(()=>repairCommand(store(),context,{op:'resume',token:previous})).toThrow(/changed/);
});

test('a crash between writing and replacing the task leaves the last safe files and receipts intact',()=>{
    observe(13);
    const next=prepare(15);
    call('validate',next);
    const saved=inspect();
    const rename=jest.spyOn(fs,'renameSync').mockImplementationOnce(()=>{throw Error('disk full');});
    try {expect(()=>call('observe',next)).toThrow('disk full');} finally {rename.mockRestore();}
    expect(inspect()).toEqual(saved);
    expect(inspect().repair.completed).toEqual(proposalFor(13));
    expect(fs.readdirSync(directory)).toHaveLength(1);
    expect(call('observe',next).verdict).toBe('improved');
});

test('recovery rejects changed workspace, tests, SDK, snapshot, policy, criteria and scope',()=>{
    observe(13);
    for (const change of [{files:proposalFor(1)}, {files:[files[0],{...files[1],content:'edited'}]},
        {sdk:'sdk-2'}, {snapshot:'changed'}, {policy:'revoked'}, {policy:undefined}]) {
        expect(()=>call('resume',{}, {...context,...change})).toThrow(/changed|switched/);
    }
    expect(()=>call('validate',{...prepare(14),requirements:{requiredTestRuns:['other']}})).toThrow(/checks changed/);
    expect(()=>call('validate',{...prepare(14),proposal:[files[1]]})).toThrow(/authorized paths/);
    call('discard');
    expect(inspect()).toBeNull();
});

test('a first observation is only a reference, then a weaker candidate cannot displace it',()=>{
    const job = openRepair(store(),{...context,baselineChecks:null},options);
    job.checkpoint({completed:proposalFor(9),pending:[]});
    token=job.token;
    expect(observe(9).verdict).toBe('reference');
    expect(inspect().repair.history.best).toBeNull();
    expect(observe(6).retained).toBe(true);
    expect(inspect().repair.completed).toEqual(proposalFor(9));
    expect(observe(13).verdict).toBe('improved');
    expect(inspect().repair.completed).toEqual(proposalFor(13));
    expect(()=>call('resume',{paths:['/proof.test.ts']})).toThrow(/scope changed/);
    expect(()=>call('resume',{requirements:{}})).toThrow(/checks changed/);
});

test('a linked attempt only accepts the exact approved issue and proposal, without apply authority',()=>{
    const issueAttempt='linked-1';
    store().discard(owner, token);
    const job=openRepair(store(),context,{...options,issueAttempt});
    job.checkpoint({completed:proposalFor(13),pending:[]});
    token=job.token;
    expect(call('inspect')).toBeNull();
    expect(()=>call('issueEvidence',{...prepare(13),issueAttempt:'older'})).toThrow(/linked issue/);
    expect(()=>call('issueEvidence',{...prepare(15),issueAttempt})).toThrow(/proposal changed/);
    call('issueEvidence',{...prepare(13),issueAttempt});
    expect(store().inspect([...owner,'attempt',issueAttempt]).repair.history.best.files).toEqual(proposalFor(13));
    expect(()=>call('apply',{...prepare(13),issueAttempt})).toThrow(/linked issue/);
});

test('explicit runs stay bound to the workspace and cannot be replaced by candidate signals',()=>{
    recordWorkspaceTests('rose',files,{results:rows(9)});
    recordTestSignals('rose',files,{results:rows(16)});
    expect(workspaceTestBaseline('rose',files)).toEqual(testOutcomes({results:rows(9)}));
    expect(workspaceTestBaseline('other',files)).toBeUndefined();
    expect(workspaceTestBaseline('rose',proposalFor(13))).toBeUndefined();
    recordWorkspaceTests('rose',files,null);
    expect(measuredTests(files,workspaceTestBaseline('rose',files))).toBeNull();
});

test('a fixture edit, mismatched measurement or stale result cannot manufacture an improvement',()=>{
    const job=openRepair(store(),context,{...options,paths:files.map(file=>file.path)});
    job.checkpoint({completed:files,pending:[]});
    token=job.token;
    observe(13);
    const proposal=[...proposalFor(16),{...files[1],content:'// deleted assertions'}];
    expect(observe(16,{proposal}).verdict).toBe('incomparable');
    const record=prepare(15);
    call('validate',record);
    expect(call('observe',{...record,observations:prepare(16).observations}).verdict).toBe('blocked');
    expect(inspect().repair.completed).toEqual(proposalFor(13));
});

test('the shared candidate validator supplies comparable observations for partial and full success',async()=>{
    for(const n of [13,16]) {
        const record=prepare(n);
        call('validate',record);
        let observed;
        await validateAiWorkspaceCandidate({
            workspaceFiles:files,files:record.proposal,readWorkspace:()=>files,assertActive:()=>{},
            observation:{sourceChecks:[{id:'source',status:'passed'}],taskId:token.id,attemptId:record.dispatchId},
            typecheck:async()=>({success:true}), build:async()=>({success:true}),
            checkPublishing:async()=>({valid:true,errors:[]}),
            runTests:async()=>({success:n===16,results:rows(n)}),
            onTestResults:result=>{record.results=testOutcomes(result);},
            onVerification:report=>{observed=report.observations;},
        });
        expect(call('observe',{...record,observations:observed}).verdict).toBe('improved');
    }
});

test('losing a verified deployment gate blocks a higher score and discards its receipts',()=>{
    const staged = (n,status) => {
        const record=prepare(n);
        record.observations.push(...collectRepairObservations({workspaceFiles:files,files:record.proposal},
            {checks:[{id:'deployment',status}]}));
        call('validate',record);
        call('passed',{...record,check:'types'});
        return call('observe',record);
    };
    expect(staged(13,'passed').verdict).toBe('improved');
    expect(staged(16,'not-run')).toMatchObject({retained:true,verdict:'blocked'});
    expect(inspect().repair.checks).toEqual([]);
    expect(inspect().repair.completed).toEqual(proposalFor(13));
});

test('a restored dispatch retains its own route and never converts unknown cost to a free turn',()=>{
    const job = openRepair(store(),context,options);
    job.checkpoint({completed:proposalFor(13),pending:[]});
    const receipt={cost:null,requests:1,elapsed:873,route:revisionOf(['provider',null])};
    job.save({receipt});
    token=job.token;
    call('resume');
    const record=prepare(13);
    delete record.receipt;
    call('validate',record);
    call('observe',record);
    expect(inspect().repair.history.attempts[0]).toMatchObject(receipt);
    expect(()=>call('observe',prepare(15,{dispatchId:record.dispatchId}))).toThrow(/different candidate/);
});

test('compacting rejection summaries keeps the best draft and rejects a replay of an evicted dispatch',()=>{
    observe(13);
    const task=inspect();
    const record=prepare(6);
    const history=task.repair.history;
    // Model a long series of large reports without spending provider requests.
    const large={...history.attempts[0],executed:Array.from({length:1000},(_,i)=>[revisionOf(i),true])};
    history.attempts=Array.from({length:9},(_,i)=>({...large,parent:history.best.id,method:'change',id:revisionOf([task.id,'earlier-'+i])}));
    task.repair.history=appendRepairAttempt(task,files,record,revisionOf(6));
    expect(Buffer.byteLength(JSON.stringify(task.repair.history.attempts))).toBeLessThanOrEqual(512*1024);
    expect(task.repair.history.best).toEqual(history.best);
    expect(task.repair.history.compacted[0]).toMatchObject({parent:history.best.id,method:'change',executed:true});
    expect(task.repair.history.compacted[0]).not.toHaveProperty('files');
    expect(()=>appendRepairAttempt(task,files,{...record,dispatchId:'earlier-0'},revisionOf(6))).toThrow(/already been processed/);
});

test('a first regression retains the workspace baseline and cannot become a resumable draft',()=>{
    expect(observe(6)).toMatchObject({verdict:'regressed',baselineRetained:true});
    const saved=repairCommand(store(),context,{op:'inspect'});
    expect(saved.reason).toMatch(/passing workspace test/);
    expect(saved.steps).toEqual([]);
    expect(saved.repair.completed).toEqual([]);
    expect(saved.repair.history.best).toBeNull();
    expect(JSON.stringify(saved)).not.toContain('n = 6;');
    expect(()=>call('resume')).toThrow(/fresh repair/);
    expect(()=>call('apply',prepare(6))).toThrow(/candidate changed/);
    expect(observe(13).verdict).toBe('improved');
});

test('linked A survives B, token loss and a store restart without replacing the standalone task', () => {
    const ctx = {...context, generation:'generation-a'};
    const open = (issueAttempt, fields = {}) => openRepair(store(), ctx, {...options, issueAttempt, ...fields});
    const standalone = open();
    const a = open('attempt-a');
    const stale = a.token;
    a.checkpoint({completed:proposalFor(13), pending:[]});
    a.save({usage:{started:['step'], requests:2, maxRequests:3, tokens:1800, cost:0.12, elapsed:750}});
    const evidence = repairCommand(store(),ctx,{op:'issueEvidence',token:a.token,issueAttempt:'attempt-a',...prepare(13)});
    const b = open('attempt-b');
    const resumed = open('attempt-a');
    expect(resumed.token.id).toBe(a.token.id);
    expect(resumed.token.sequence).toBe(evidence.sequence+1);
    expect(resumed.record.repair.history.best.files).toEqual(proposalFor(13));
    expect(resumed.record.repair.usage).toMatchObject({requests:2,maxRequests:3,tokens:1800});
    expect(()=>open('attempt-a',{resume:stale})).toThrow(/changed/);
    expect(()=>open('attempt-a',{request:'Something else'})).toThrow(/changed/);
    expect(()=>open('attempt-b',{resume:resumed.token})).toThrow(/changed/);
    expect(()=>openRepair(store(),{...ctx,generation:'generation-b'},{...options,issueAttempt:'attempt-a',resume:resumed.token})).toThrow();
    expect(()=>repairCommand(store(),ctx,{op:'retire',issueAttempt:'attempt-a',token:stale})).toThrow();
    repairCommand(store(),ctx,{op:'retire',issueAttempt:'attempt-a',token:resumed.token});
    expect(()=>open('attempt-a')).toThrow(/retired/);
    expect(open('attempt-b',{resume:b.token}).token.id).toBe(b.token.id);
    expect(repairCommand(store(),ctx,{op:'inspect'}).id).toBe(standalone.token.id);
});

test('migrate the old workspace slot only with a matching generation and keep its CAS token', () => {
    const issueAttempt='legacy-link';
    const original=inspect();
    const legacy=store().save(owner,{...original,repair:{...original.repair,issueAttempt}},original);
    const ctx={...context,generation:'bound',ownsAttempt:id=>id===issueAttempt};
    const resume={...options,issueAttempt,resume:{id:legacy.id,sequence:legacy.sequence}};
    expect(()=>openRepair(store(),{...ctx,ownsAttempt:()=>false},resume)).toThrow(/generation/);
    expect(inspect()).toEqual(legacy);
    const migrated=openRepair(store(),ctx,resume);
    expect(migrated.record.id).toBe(legacy.id);
    expect(migrated.record.sequence).toBe(legacy.sequence+1);
    expect(migrated.record.repair).toEqual(legacy.repair);
    expect(inspect()).toBeNull();
    expect(()=>openRepair(store(),ctx,resume)).toThrow(/changed/);
});

test('a failed migration or answer save does not replace the authoritative revision', () => {
    const issueAttempt='legacy-save';
    const previous=inspect();
    const questions=[{question:'Which output?',options:['Short','Detailed']}];
    const original=store().save(owner,{...previous,repair:{...previous.repair,issueAttempt,questions}},previous);
    const ctx={...context,generation:'bound',ownsAttempt:()=>true};
    const resume=()=>openRepair(store(),ctx,{...options,issueAttempt});
    const deny=()=>jest.spyOn(fs,'renameSync').mockImplementationOnce(()=>{throw Error('Full disk');});
    const failMigration=deny();
    try { expect(resume).toThrow(/Full disk/); } finally { failMigration.mockRestore(); }
    expect(inspect()).toEqual(original);
    const job=resume();
    const before=job.record;
    const failAnswer=deny();
    try { expect(()=>job.accept(['Short'])).toThrow(/Full disk/); } finally { failAnswer.mockRestore(); }
    expect(job.record).toEqual(before);
    job.accept(['Detailed']);
    expect(resume().record.answers).toEqual([{question:'Which output?',answer:'Detailed'}]);
});

test('expiry erases the draft without renewing that attempt or blocking other tasks', () => {
    const ctx={...context,generation:'bound'};
    const attempt={...options,issueAttempt:'expired-a'};
    const job=openRepair(store(),ctx,attempt);
    job.checkpoint({completed:proposalFor(13),pending:[]});
    const later=createCoreTaskStore(directory,()=>Date.now()+8*86400000);
    later.prune();
    expect(()=>openRepair(later,ctx,attempt)).toThrow();
    expect(fs.readdirSync(directory).map(file=>fs.readFileSync(path.join(directory,file),'utf8')).join('')).not.toContain('n = 13');
    expect(openRepair(later,ctx,{...options,issueAttempt:'new-b'}).token.id).not.toBe(job.token.id);
    expect(()=>openRepair(later,ctx,attempt)).toThrow();
});

test('only a failed guide preflight can add SKILL.md to a linked attempt before dispatch',()=>{
    const ctx={...context,files:[...files,{path:'/SKILL.md',content:'Guide'}],generation:'bound'};
    const linked={...options,issueAttempt:'guide'};
    const job=openRepair(store(),ctx,linked);
    const add=paths=>openRepair(store(),ctx,{...linked,migrateGuide:true,paths});
    const scope=['/SKILL.md',...options.paths];
    expect(()=>add(scope)).toThrow(/scope/);
    job.save({guidePreflight:true});
    expect(()=>add([...scope,'/proof.test.ts'])).toThrow(/scope/);
    const reviewed=add(scope);
    expect(reviewed.token.id).toBe(job.token.id);
    expect(reviewed.record.repair).toMatchObject({paths:scope,pending:scope,migrateGuide:true});
});
