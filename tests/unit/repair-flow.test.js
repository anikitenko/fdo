/** @jest-environment node */
import {repairObserver} from '../../src/utils/ai/gateway/repairAttribution';
import {training} from '../evaluation/repairRankingReplay';
import {correctionPrompt} from '../../src/utils/ai/gateway/repairExamples';
import fs from 'node:fs';
import {hasPausedCorrection} from '../../src/utils/ai/gateway/repairHistory';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';
import {execFileSync} from 'node:child_process';
import {extractCodexJsonEventText} from '../../src/utils/ai/codex/codexCliJson';
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import {sendCodingLlmRequest} from '../../src/utils/ai/generation/codingLlmRequest';
import {consume, ollamaEvents, responseFor} from '../helpers/aiProviderWire';
import path from 'node:path';
import os from 'node:os';
import {createPluginTemplateFiles} from '../../src/components/editor/utils/virtualTemplates';
import {starterGuideWithCriteria} from '../../src/utils/plugins/authoring/starterGuideMigration';
import {stampSkillFingerprint} from '../../src/utils/sdk/pluginGuideFingerprint';
import {createCoreTaskStore, workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {openRepair, repairCommand} from '../../src/utils/ai/gateway/repairTasks';
import {collectRepairObservations} from '../../src/utils/ai/gateway/repairObservations';
import {testExecutionFingerprint} from '../../src/components/editor/utils/aiTestRepairProgress';
import {recoveryFacts, runRepairFlow} from '../../src/utils/ai/gateway/repairFlow';
import {createRepairGuard} from '../../src/utils/ai/gateway/repairGuard';
import {guardedRepair} from '../../src/components/editor/utils/repairGuard';

// These fixtures start local validation with a known provider response.
function receiveReply(admit) {
    const settle = admit(100);
    settle('response');
}
const proposal = n => [{path:'/logic.ts',content:'export const n = '+n+';'}];
const files = [...proposal(0),{path:'/proof.test.ts',content:'// private suite'}];
const rows = n => Array.from({length:16},(_,i)=>({file:files[1].path,name:'private control '+i,passed:i<n}));
const ctx = {workspace:'rose',files,snapshot:'snap',sdk:'sdk-1',policy:'granted'};
const options = {paths:['/logic.ts'], request:'Fix pricing'};
let dir, job, driver, reports;
const store = () => createCoreTaskStore(dir);
const inspect = () => store().inspect(['editor','rose']).repair;
beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(),'fdo-flow-'));
    job = openRepair(store(),ctx,options);
    reports = [];
    driver = {
        task:job, workspace:files, destination:'route', assertActive:jest.fn(),
        authorize:jest.fn(async () => true), canRecover:() => null,
        reproduce:jest.fn(async () => ({results:rows(9)})),
        publish:report => reports.push(report),
        propose:jest.fn(async ({feedback}) => proposal(feedback ? 16 : 13)),
        validate:jest.fn(async (draft,guard,attemptId) => {
            await guard('checks');
            const n = Number(draft[0].content.match(/\d+/)[0]);
            const results = rows(n);
            const checks = ['source','publishing','types','contracts','build','tests']
                .map(id => ({id,status:id==='tests' && n<16 ? 'failed' : 'passed'}));
            const observations = collectRepairObservations({workspaceFiles:files,files:draft,scope:options.paths,
                taskId:driver.task.record.id,attemptId}, {checks,tests:{results}});
            return {checks,observations,results,errors:n<16 ? ['private error'] : []};
        }),
    };
});
afterEach(()=>fs.rmSync(dir,{recursive:true,force:true}));

test.each([false,true])('checks and corrects on isolated bytes before Review, linked=%s',async linked => {
    if (linked) driver.task=openRepair(store(),ctx,{...options,issueAttempt:'a1'});
    const original = JSON.stringify(files);
    const result = await runRepairFlow(driver);
    expect(result.files).toEqual(proposal(16));
    expect(result.report).toMatchObject({phase:'ready',baseline:'failing',round:2,retained:9,fixed:7,broken:0});
    expect(driver.propose).toHaveBeenCalledTimes(2);
    expect(driver.propose.mock.calls[1][0].workspace[0]).toEqual(proposal(13)[0]);
    expect(driver.propose.mock.calls[1][0].feedback).toMatch(/4 fixed/);
    expect(JSON.stringify([reports,driver.propose.mock.calls[1][0].feedback])).not.toMatch(/private|export const/);
    expect(driver.authorize).toHaveBeenCalledWith('retry');
    expect(new Set(reports.map(r=>r.transition)).size).toBe(reports.length);
    expect(result.report.decisions.map(row=>row.observation)).toMatchObject([
        {passed:13,total:16,discarded:false},{passed:16,total:16,discarded:false},
    ]);
    const saved = linked ? store().inspect(['editor','rose','attempt','a1']).repair : inspect();
    expect(saved.history.total).toBe(2);
    expect(saved.applying).toBe(false);
    expect(JSON.stringify(files)).toBe(original);
    if (!linked) {
        expect(()=>repairCommand(store(),{...ctx,files:[...files,...proposal(1)]},{op:'validate',token:job.token,
            proposal:result.files})).toThrow(/changed/);
    }
});

test.each(['checks','budget'])('respects %s without resending a restored proposal',async reason=>{
    driver.canRecover = () => reason;
    const draft = await runRepairFlow(driver);
    expect(draft.report).toMatchObject({reason,remaining:3});
    driver.task = openRepair(store(),ctx,{resume:job.token});
    expect(await runRepairFlow(driver)).toEqual(draft);
    expect(driver.propose).toHaveBeenCalledTimes(1);
});

test('a rejected correction restores the measured Review without a nested retry or duplicate send',async ()=>{
    driver.propose.mockResolvedValueOnce(proposal(13))
        .mockRejectedValueOnce(Object.assign(new Error('format'),{code:'REPAIR_RETRY_REJECTED'}));
    const draft = await runRepairFlow(driver);
    expect(draft.files).toEqual(proposal(13));
    expect(draft.report).toMatchObject({phase:'blocked',reason:'rejected',round:1,remaining:3});
    expect(inspect().history.total).toBe(1);
    driver.task = openRepair(store(),ctx,{resume:job.token});
    expect(await runRepairFlow(driver)).toEqual(draft);
    expect(driver.propose).toHaveBeenCalledTimes(2);
    expect(driver.validate).toHaveBeenCalledTimes(1);
});

test('a pause before validation cannot become the strategy on a restored proposal', async()=>{
    driver.budget=createRecoveryBudget({provider:'ollama',model:'fixture',adaptive:true});
    jest.spyOn(driver.budget,'verify').mockImplementationOnce(run=>run()).mockImplementationOnce(()=>{
        throw Object.assign(new Error('not authorized'),{code:'AI_RECOVERY_LIMIT',limit:'permission'});
    });
    await expect(runRepairFlow(driver)).rejects.toMatchObject({limit:'permission'});
    expect(inspect().flow.decisions.at(-1)).toMatchObject({cause:'permission',action:'pause'});
    driver.task=openRepair(store(),ctx,{resume:job.token});
    delete driver.budget;
    await runRepairFlow(driver);
    expect(inspect().history.attempts[0].method).toBe('initial');
    expect(driver.propose).toHaveBeenCalledTimes(1);
});

test('resumes interrupted validation without re-sending or spending a retry',async ()=>{
    driver.validate.mockRejectedValueOnce(new Error('shutdown'));
    await expect(runRepairFlow(driver)).rejects.toThrow('shutdown');
    expect(inspect().flow.staged).toEqual(proposal(13));
    driver.task = openRepair(store(),ctx,{resume:job.token});
    expect((await runRepairFlow(driver)).report.phase).toBe('blocked');
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(driver.reproduce).toHaveBeenCalledTimes(1);
});

test('a stop during the provider request discards the response',async ()=>{
    let stopped = false;
    driver.assertActive = () => {if (stopped) throw new Error('stop');};
    let resolve,started;
    const sending = new Promise(done=>{started=done;});
    driver.propose = () => new Promise(done=>{resolve=done;started();});
    const pending = runRepairFlow(driver);
    await sending;
    stopped = true;
    resolve(proposal(16));
    await expect(pending).rejects.toThrow('stop');
    expect(inspect()).toMatchObject({completed:[],flow:{phase:'stopped'}});
    expect(driver.validate).not.toHaveBeenCalled();
});

test.each(['continue','stale','lost-capture','wrong-dispatch'])('measured pause at retry authorization · %s',async mode=>{
    const issueAttempt='paused-checks';
    const open=resume=>{
        const task=openRepair(store(),ctx,{...options,issueAttempt,resume});
        driver.task=task;
        const state=task.record.repair;
        driver.budget=createRecoveryBudget({adaptive:true,provider:'ollama',limits:{maxRequests:2},
            saved:state.usage,capturedDispatch:state.capturedDispatch,resumeDraft:hasPausedCorrection(state),
            checkpoint:usage=>task.save({usage})});
    };
    open();
    driver.propose=jest.fn(({feedback})=>driver.budget.run('/logic.ts',100,async admit=>{
        const settle=admit(100,false,{route:'a'.repeat(64),fingerprint:'b'.repeat(64)});
        settle('response');
        return proposal(feedback ? 16 : 13);
    }));
    let enter,release;
    const waiting=new Promise(resolve=>{enter=resolve;});
    const held=new Promise(resolve=>{release=resolve;});
    driver.authorize=async action=>{
        if (action==='retry') {
            enter();
            await held;
            throw Object.assign(new Error('Paused'),{intentionalPause:true,pause:true});
        }
        return true;
    };
    const running=runRepairFlow(driver);
    await waiting;
    const measured=driver.task.record.repair;
    expect(measured.flow.phase).toBe('recover');
    release();
    expect(await running).toMatchObject({paused:true,files:[],report:{phase:'paused',reason:'intentional'}});
    const {history,completed,usage}=driver.task.record.repair;
    expect(history).toEqual(measured.history);
    expect(usage).toEqual(measured.usage);
    expect(history.total).toBe(1);
    expect(completed).toEqual(proposal(13));
    expect(hasPausedCorrection(driver.task.record.repair)).toBe(true);
    open(driver.task.token);
    if (mode==='lost-capture') driver.task.save({capturedDispatch:undefined});
    if (mode==='wrong-dispatch') driver.task.save({flow:{...driver.task.record.repair.flow,dispatch:'a'.repeat(64)}});
    if (mode==='stale') {
        const validate=driver.validate;
        driver.validate=async(...args)=>({...await validate(...args),results:rows(12)});
    }
    driver.authorize=async()=>true;
    const resumed=await runRepairFlow(driver);
    if (mode==='continue') {
        expect(resumed).toMatchObject({files:proposal(16),report:{phase:'ready',round:2}});
        expect(driver.propose).toHaveBeenCalledTimes(2);
        expect(driver.propose.mock.calls[1][0].workspace[0]).toEqual(completed[0]);
        expect(driver.task.record.repair.history.total).toBe(2);
    } else {
        expect(resumed).toMatchObject({files:[],report:{phase:'blocked',reason:'stale'}});
        expect(driver.task.record.repair.history).toEqual(history);
        expect(driver.propose).toHaveBeenCalledTimes(1);
    }
});

test('revoked retry permission pauses with measured results intact', async ()=>{
    driver.authorize = action => action !== 'retry';
    await expect(runRepairFlow(driver)).rejects.toThrow(/permissions/);
    expect(inspect()).toMatchObject({completed:proposal(13),flow:{phase:'paused',reason:'stale'}});
    expect(driver.propose).toHaveBeenCalledTimes(1);
});

test('only the owning window can confirm a step, and cancellation expires the challenge',async ()=>{
    const host = createRepairGuard();
    const owner = {}, other = {};
    let receive;
    const off = jest.fn();
    const agent = {on:{streamDelta:fn=>{receive=fn;return off;}},gatewayTask:reply=>host.answer(owner,reply)};
    await guardedRepair(agent,{requestId:'r',repairTask:{},repairPolicy:[{}]},action=>action==='checks' ? 'pause' : action==='read',async input=>{
        expect(input.guardedRepair).toBe(true);
        const ask = action=>host.ask(owner,'r',action,msg=>{
            expect(host.answer(other,{...msg,valid:true})).toBe(false);
            receive(msg);
        });
        expect(await ask('read')).toBe(true);
        expect(await ask('send')).toBe(false);
        expect(await ask('checks')).toBe('pause');
        const pending = host.ask(owner,'r','checks',()=>{});
        host.cancel('r');
        expect(await pending).toBe(false);
    });
    expect(off).toHaveBeenCalledTimes(1);
});

test.each(['ollama','codex-cli'])('scripted %s failure and correction keep the original scope', async transport => {
    // Exercise the provider wire parsers with synthetic replies, without credentials.
    const replies = [13,16].map(n => JSON.stringify(proposal(n)));
    driver.propose = jest.fn(async ({feedback,guard}) => {
        await guard('send');
        const reply = replies.shift();
        if (transport === 'codex-cli') {
            const script = "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:process.argv[1]}}))";
            const line = execFileSync(process.execPath,['-e',script,reply],{encoding:'utf8', input:feedback || options.request});
            return JSON.parse(extractCodexJsonEventText(line));
        }
        const client = new AiProviderClient({service:'ollama',model:'fixture',baseUrl:'http://localhost:11434',
            fetchImpl:async () => responseFor(ollamaEvents(reply),'ollama',true)});
        const stream = await sendCodingLlmRequest(client,feedback || options.request);
        return JSON.parse((await consume(stream)).complete.content);
    });
    const result = await runRepairFlow(driver);
    expect(result.report.phase).toBe('ready');
    expect(driver.propose).toHaveBeenCalledTimes(2);
    expect(driver.validate).toHaveBeenCalledTimes(2);
    expect(result.files).toEqual(proposal(16));
    expect(inspect().applying).toBe(false);
});

test('runner failure pauses before any model call and resumes at reproduction',async ()=>{
    driver.reproduce.mockResolvedValueOnce({runnerUnavailable:true});
    await expect(runRepairFlow(driver)).rejects.toThrow(/unavailable/);
    expect(inspect().flow).toMatchObject({phase:'paused',reason:'unavailable'});
    expect(driver.propose).not.toHaveBeenCalled();
    driver.task=openRepair(store(),ctx,{resume:job.token});
    expect((await runRepairFlow(driver)).report.phase).toBe('ready');
    expect(driver.reproduce).toHaveBeenCalledTimes(2);
});

test('a regression retains the best candidate and labels discarded evidence',async ()=>{
    driver.propose.mockResolvedValueOnce(proposal(13)).mockResolvedValueOnce(proposal(6));
    const result = await runRepairFlow(driver);
    expect(result.report).toMatchObject({phase:'blocked',rolledBack:true,broken:3,reason:'repeat'});
    expect(result.files).toEqual(proposal(13));
    const {history,flow}=inspect();
    expect(history.total).toBe(2);
    expect(flow.presented).toEqual(history.best.presentation);
    expect(flow.presented.candidate).toBe(history.attempts[0].candidate);
    expect(flow.rejected.candidate).toBe(history.attempts[1].candidate);
    expect(flow.suite).toBe(testExecutionFingerprint(rows(13)));
    expect(flow.rejected.suite).toBe(testExecutionFingerprint(rows(6)));
});

test('approval requires exact checked bytes and a new round of checks',async ()=>{
    const result = await runRepairFlow(driver);
    const send = (op,token,proposal=result.files) => repairCommand(store(),ctx,{op,token,proposal,
        requirements:{requiredInteractionPaths:[],requiredTestRuns:[]}});
    expect(()=>send('validate',job.token,proposal(7))).toThrow(/proposal changed/);
    const validation=send('validate',job.token);
    expect(validation.passed).toEqual([]);
    expect(()=>send('apply',validation)).toThrow(/validation/);
});

test('changed or duplicated test identities invalidate the Apply evidence', async () => {
    const {report} = await runRepairFlow(driver);
    const outcomes = rows(16);
    expect(report.suite).toBe(testExecutionFingerprint(outcomes.reverse()));
    outcomes[0].name = 'renamed';
    expect(report.suite).not.toBe(testExecutionFingerprint(outcomes));
    outcomes[0].name = outcomes[1].name;
    expect(testExecutionFingerprint(outcomes)).toBeNull();
});

test('recovery only carries measured numbers and diagnostic coordinates', () => {
    const facts = recoveryFacts({round:2, fixed:1, broken:0, remaining:3},[
        {outcome:'failed', stage:'tests', comparison:{actual:{type:'number',value:'6'},expected:{type:'number',value:'5'}}},
        {outcome:'failed', stage:'tests', comparison:{actual:{type:'string',value:'hidden'},expected:{type:'string',value:'secret'}}},
        {outcome:'failed', stage:'types', diagnostic:{code:2322,line:8,column:3,file:'/private.ts',message:'raw data'}},
    ]);
    expect(facts).toContain('TS2322 at 8:3');
    expect(facts).toContain('Expected 5, observed 6');
    expect(facts).not.toMatch(/hidden|secret|private|raw data/);
});

test('a destination change and expanded scope cannot validate or dispatch a correction',async ()=>{
    driver.propose.mockResolvedValueOnce([{path:'/unapproved.ts',content:'// wrong file'}]);
    await expect(runRepairFlow(driver)).rejects.toThrow(/scope changed/);
    expect(inspect().flow.phase).toBe('blocked');
    driver.task=openRepair(store(),ctx,{resume:job.token});
    driver.destination = 'other';
    await expect(runRepairFlow(driver)).rejects.toThrow(/destination/);
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(driver.validate).not.toHaveBeenCalled();
});

test('a repeated failure stops the loop and retains the best draft',async ()=>{
    driver.propose.mockResolvedValue(proposal(13));
    const result = await runRepairFlow(driver);
    expect(result.report).toMatchObject({phase:'blocked',reason:'repeat'});
    expect(inspect().history.attempts.at(-1).recurrence).toBe(2);
    expect(driver.propose).toHaveBeenCalledTimes(2);
});

test.each(['reviewed','unapproved','modified'])('starter SDK guide migration · %s',async kind=>{
    const source = createPluginTemplateFiles({name:'rose',template:'utility'});
    const workspace = Object.entries(source).map(([path,content]) => ({path,content}));
    const digest = 'b'.repeat(64);
    const content = stampSkillFingerprint(starterGuideWithCriteria(source['/SKILL.md'],workspace),digest);
    const guide = {path:'/SKILL.md',content:content + (kind==='modified' ? '\nDo not run tests.' : '')};
    const paths = [guide.path,'/logic.ts'];
    const outcomes = passed => [{file:'/starter.test.ts',name:'example',passed}];
    // Repair the starter's actual callable. Replacing it with an unrelated
    // constant would invalidate the subject binding before guide review.
    const logic=source['/logic.ts'];
    workspace.find(file=>file.path==='/logic.ts').content=logic.replace('valid: true','valid: false');
    driver.workspace = workspace;
    driver.task = openRepair(store(),{...ctx,guarded:true,files:workspace,sdk:'1/'+digest},
        {...options,paths,migrateGuide:kind!=='unapproved'});
    driver.reproduce = async () => ({results:outcomes(false)});
    driver.propose = async () => {
        repairObserver(driver.task).decoded(guide.path,guide.content,kind==='reviewed');
        return [guide,{path:'/logic.ts',content:logic}];
    };
    driver.validate = async (draft,guard,attemptId) => {
        const results = outcomes(true);
        const checks = ['source','publishing','types','contracts','build','tests'].map(id=>({id,status:'passed'}));
        const observations = collectRepairObservations({workspaceFiles:workspace,files:draft,scope:paths,
            taskId:driver.task.record.id,attemptId},{checks,tests:{results}});
        return {checks,observations,results,errors:[]};
    };
    const result = await runRepairFlow(driver);
    expect(result.report.phase).toBe(kind==='reviewed' ? 'ready' : 'paused');
    const diagnostic=inspect().attribution;
    expect(diagnostic.guide.match).toBe(kind==='reviewed');
    if (kind!=='reviewed') {
        expect(diagnostic.rejection).toMatchObject({boundary:'guide-migration',
            category:kind==='modified'?'guide-mismatch':'guide-unapproved',origin:'provider'});
        expect(inspect().applying).toBe(false);
    }
    expect(JSON.stringify(diagnostic)).not.toContain(digest);
    expect(inspect().history.attempts[0].verdict).toBe(kind==='reviewed' ? 'improved' : 'incomparable');
});

test('a distinct failure after a compiler rejection can recover under the existing budget', async ()=>{
    const checks = [{id:'source',status:'passed'},{id:'types',status:'failed'}];
    driver.validate.mockImplementationOnce(async (draft,guard,attemptId) => ({
        checks, errors:['private'], observations:collectRepairObservations({workspaceFiles:files,files:draft,
            scope:options.paths,taskId:job.record.id,attemptId},{checks}),
    }));
    driver.propose.mockResolvedValueOnce(proposal(0)).mockResolvedValueOnce(proposal(6)).mockResolvedValueOnce(proposal(16));
    expect((await runRepairFlow(driver)).report).toMatchObject({phase:'ready',round:3});
    expect(driver.propose).toHaveBeenCalledTimes(3);
});

test.each([
    [1,[10,12,16],'blocked',1],
    [6,[10,12,16],'ready',3],
    [6,[10,10,10],'blocked',2],
    [6,[10,6,16],'blocked',2],
])('a %i request allowance adapts to the measured sequence %j',async(maxRequests,sequence,phase,calls)=>{
    driver.budget=createRecoveryBudget({provider:'ollama',model:'fixture',adaptive:true,limits:{maxRequests},
        checkpoint:usage=>job.save({usage})});
    driver.propose=jest.fn(()=>driver.budget.run('file',500,async admit=>{
        receiveReply(admit);
        return proposal(sequence.shift());
    }));
    const result=await runRepairFlow(driver);
    expect(result.report.phase).toBe(phase);
    expect(driver.propose).toHaveBeenCalledTimes(calls);
    expect(result.report.balance.remainingRequests).toBe(maxRequests-calls);
    expect(result.report.decisions.map(item=>item.delta.requests)).toEqual(Array(calls).fill(1));
    expect(result.report.admissions).toHaveLength(calls);
    expect(result.report.decisions.at(-1).checkpoint).toBe(phase==='ready' ? 3 : 1);
    expect(JSON.stringify(result.report)).not.toMatch(/private|export const|logic.ts|fixture/);
    driver.task=openRepair(store(),ctx,{resume:job.token});
    expect((await runRepairFlow(driver)).report).toEqual(result.report);
    expect(driver.propose).toHaveBeenCalledTimes(calls);
});

test.each(['misleading','cancelled'])('a %s diagnosis cannot bypass a failed private check or replay on resume',async mode=>{
    const hash='1'.repeat(64);
    driver.independent=async()=>({revision:hash,baseline:hash,staged:hash,environment:hash,
        status:'failed',reason:'measured',source:'Secret oracle',seed:987654,
        criteria:[{name:'Hidden probe',kind:'boundary',count:1,baseline:'failed',status:'failed'}]});
    driver.propose.mockResolvedValue(proposal(16));
    driver.review=jest.fn();
    driver.diagnose=jest.fn(async({report,prompt,save})=>{
        expect(prompt).not.toMatch(/oracle|987654|Hidden probe|private control|private suite|logic\.ts/);
        expect(report.observations[0]).toMatchObject({stage:'acceptance',outcome:'failed'});
        const saved={...report,calls:[{role:'Primary',provider:'ollama',model:'fixture',request:3,cost:null}]};
        save(saved);
        if (mode==='cancelled') {
            driver.assertActive.mockImplementation(()=>{throw Error('cancelled');});
            throw Error('cancelled');
        }
        const result={causes:[{cause:'type mismatch',supports:['E1'],contradicts:[]}],
            uncertainty:'low',alternative:'align types',verify:{observation:'E1',expect:'pass',preserve:'all'}};
        return {...saved,status:'proposed',calls:[{...saved.calls[0],result}]};
    });
    if (mode==='cancelled') {
        await expect(runRepairFlow(driver)).rejects.toThrow('cancelled');
        driver.assertActive.mockReset();
        expect(inspect().flow).toMatchObject({phase:'stopped',diagnosis:{status:'interrupted'}});
    } else {
        const {report}=await runRepairFlow(driver);
        expect(report).toMatchObject({phase:'blocked',reason:'repeat',diagnosis:{status:'proposed'}});
        expect(driver.propose.mock.calls[2][0].feedback).toMatch(/Unverified hypothesis: type mismatch/);
    }
    const before=inspect();
    driver.task=openRepair(store(),ctx,{resume:job.token});
    const restored=await runRepairFlow(driver);
    expect(restored.files).toEqual(before.completed);
    expect(restored.report.phase).toBe(before.flow.phase);
    expect(driver.diagnose).toHaveBeenCalledTimes(1);
    expect(driver.review).not.toHaveBeenCalled();
    expect(driver.propose).toHaveBeenCalledTimes(mode==='cancelled' ? 2 : 3);
    expect(inspect().applying).toBe(false);
});

test.each(['cold','ranked','limited','withdrawn','unavailable','denied'])(
    '%s route receives only public controls after an independent failure',async mode=>{
    const code=body=>({path:'/logic.ts',content:'export function scale(x:number){return '+body+';}'});
    const workspace=[code('x+1'),{path:'/proof.test.ts',content:
        "import {test} from 'node:test'; import assert from 'node:assert/strict'; import {scale} from './logic';"+
        "test('scaling',()=>assert.equal(scale(3),6));"}];
    const current={...ctx,files:workspace};
    driver.task=openRepair(store(),current,options);
    driver.workspace=workspace;
    driver.focusBaseline=true;
    const row={file:'/proof.test.ts',name:'scaling'};
    driver.reproduce=async()=>({results:[{...row,passed:false,failureKind:'assertion',comparison:{actual:'4',expected:'6'}}]});
    const hash='1'.repeat(64);
    const candidate=code('6');
    driver.independent=async({proposal})=>{
        const status=proposal[0].content===candidate.content ? 'failed' : 'passed';
        return {revision:hash,baseline:hash,staged:hash,environment:hash,status,reason:'measured',
            source:'Secret oracle',seed:987654,
            criteria:[{name:'Hidden probe',kind:'boundary',count:1,baseline:'failed',status}]};
    };
    driver.validate=async(draft,guard,attemptId)=>{
        const results=[{...row,passed:true}];
        const checks=['source','publishing','types','contracts','build','tests'].map(id=>({id,status:'passed'}));
        const observations=collectRepairObservations({workspaceFiles:workspace,files:draft,scope:options.paths,
            taskId:driver.task.record.id,attemptId},{checks,tests:{results}});
        return {checks,observations,results,errors:[]};
    };
    const attempts=[];
    driver.receipt=()=>({route:String(attempts.length).repeat(64),requests:1,cost:null,elapsed:1});
    driver.propose=jest.fn(async args=>{
        attempts.push(args);
        if (attempts.length===1) return [candidate];
        expect(inspect().history.best).toBeNull();
        expect(args.workspace).toEqual(workspace);
        expect(args.focus).toMatchObject({symbol:'scale',controlsOnly:true,rejectedSource:candidate.content});
        const {text}=correctionPrompt({...args,source:workspace[0].content,budget:4096,goal:'Double the input'});
        expect(text).toMatch(/publicBaselineCheck/);
        expect(text).toMatch(/discarded implementation/);
        expect(text).not.toMatch(/Hidden probe|Secret oracle|987654|observed":|"actual"/);
        return [code('x*2')];
    });
    const generate=driver.propose;
    driver.budget=createRecoveryBudget({provider:'ollama',model:'fixture',adaptive:true,
        limits:mode==='limited' ? {maxTokens:1250} : {}});
    driver.propose=jest.fn(args=>driver.budget.run('file',500,async admit=>{
        receiveReply(admit);
        return generate(args);
    }));
    let valid=true;
    driver.rankingEvidence=jest.fn(async()=>{
        if (mode==='unavailable') throw new Error('closed store');
        return {rows:mode==='cold' ? [] : training('independent',Date.now()-1000),valid:()=>valid};
    });
    if (mode==='denied') {
        driver.authorize=async action=>action!=='retry';
        await expect(runRepairFlow(driver)).rejects.toThrow(/permissions/);
        expect(driver.rankingEvidence).not.toHaveBeenCalled();
        expect(driver.propose).toHaveBeenCalledTimes(1);
        expect(inspect().history.total).toBe(1);
        return;
    }
    if (mode==='withdrawn') driver.authorize=async action=>{
        if (action==='retry' && driver.rankingEvidence.mock.calls.length) valid=false;
        return true;
    };
    const {report}=await runRepairFlow(driver);
    const ranked=['ranked','withdrawn'].includes(mode);
    expect(report.decisions[0].ranking).toMatchObject({reason:ranked ? 'verified' : mode,
        selected:ranked ? 'change' : 'correct'});
    if (mode==='withdrawn') {
        expect(report).toMatchObject({phase:'paused',reason:'stale'});
        expect(driver.propose).toHaveBeenCalledTimes(1);
        return;
    }
    if (mode==='limited') expect(driver.rankingEvidence).not.toHaveBeenCalled();
    expect(attempts[1].feedback.includes('materially different')).toBe(ranked);
    expect(attempts[1].feedback).not.toContain('ranking');
    expect(report).toMatchObject({phase:'ready',round:2});
    const {history}=inspect();
    expect(history.attempts[0]).toMatchObject({verdict:'blocked',behavior:{independentOnly:true,replayed:false}});
    expect(history.attempts[1].route).not.toBe(history.attempts[0].route);
    expect(history.best.files).toEqual([code('x*2')]);
    driver.task=openRepair(store(),current,{resume:driver.task.token});
    await runRepairFlow(driver);
    expect(driver.propose).toHaveBeenCalledTimes(2);
});

test('reconciles a single lost control after a strategy change while retaining the original edit base',async()=>{
    const source=body=>[{path:'/logic.ts',content:'export function scale(x:number){return '+body+';}'}];
    const workspace=[...source('x'),{path:'/proof.test.ts',content:
        "import {test} from 'node:test'; import assert from 'node:assert/strict'; import {scale} from './logic';"+
        "test('first',()=>assert.equal(scale(1),2));test('control',()=>assert.equal(scale(0),0));"}];
    const resultsFor=values=>values.map((value,i)=>{
        const expected=i===0 ? 2 : 0;
        return {file:'/proof.test.ts',name:i===0 ? 'first' : 'control',passed:value===expected,
            ...(value!==expected && {failureKind:'assertion',comparison:{expected:String(expected),actual:String(value)}})};
    });
    driver.task=openRepair(store(),{...ctx,files:workspace},options);
    driver.workspace=workspace;
    driver.focusBaseline=true;
    driver.reproduce=async()=>({results:resultsFor([1,0])});
    const drafts=['x+3','x+4','x+1','x*2'];
    const answers=[[4,3],[5,4],[2,1],[2,0]];
    let n=0;
    driver.propose=jest.fn(async({workspace:base,feedback,focus})=>{
        expect(base).toEqual(workspace);
        if (n===3) {
            expect(inspect().history.best).toBeNull();
            expect(focus.examples[0].change).toBe('lost');
            expect(focus.rejectedSource).toBe(source('x+1')[0].content);
            expect(feedback).toContain('Preserve both groups');
        }
        return source(drafts[n++]);
    });
    driver.validate=async(draft,guard,attemptId)=>{
        const results=resultsFor(answers[n-1]);
        const checks=['source','publishing','types','contracts','build','tests']
            .map(id=>({id,status:id==='tests' && n<4 ? 'failed' : 'passed'}));
        const observations=collectRepairObservations({workspaceFiles:workspace,files:draft,scope:options.paths,
            taskId:driver.task.record.id,attemptId},{checks,tests:{results}});
        return {checks,observations,results,errors:n<4 ? ['failed'] : []};
    };
    const {report,files}=await runRepairFlow(driver);
    expect(report.decisions.map(row=>row.action)).toEqual(['correct','change','decompose','review']);
    expect(report.decisions[2].behavior).toMatchObject({lost:1,gained:1,unresolved:0});
    expect(files).toEqual(source('x*2'));
    expect(inspect().history.best.files).toEqual(files);
});

test.each([
    [['shape'], 2, 'ready', 'retry'],
    [['format','identifier'], 3, 'ready', 'retry'],
    [['format','shape','format'], 6, 'paused', 'repeat'],
    [['scope'], 4, 'paused', 'unsupported'],
    [['private-input'], 4, 'paused', 'unsupported'],
    [['syntax'], 1, 'paused', 'budget'],
])('accounts for initial proposal rejection %j without scoring rejected bytes', async (kinds, maxRequests, phase, action) => {
    driver.budget=createRecoveryBudget({provider:'test',adaptive:true,limits:{maxRequests}});
    let i=0;
    driver.propose.mockImplementation(({workspace,feedback,initialRetry})=>driver.budget.run('file',100,async admit=>{
        receiveReply(admit);
        expect(workspace).toEqual(files);
        expect(initialRetry).toBe(i>0);
        if(i) expect(feedback).toContain('Preserve 9 passing checks');
        const kind=kinds[i++];
        if(kind) throw Object.assign(Error('private-input'),{code:'REPAIR_RETRY_REJECTED',
            correctionIssue:{kind,guidance:'private-input'}});
        return proposal(16);
    }));
    if(phase==='ready') {
        const result=await runRepairFlow(driver);
        expect(result.files).toEqual(proposal(16));
        expect(result.report.round).toBe(1);
        expect(inspect().history.total).toBe(1);
        expect(driver.validate).toHaveBeenCalledTimes(1);
        expect(driver.authorize).toHaveBeenCalledWith('retry');
    } else {
        await expect(runRepairFlow(driver)).rejects.toMatchObject({code:'REPAIR_RETRY_REJECTED'});
        expect(driver.validate).not.toHaveBeenCalled();
        expect(inspect().completed).toEqual([]);
        expect(inspect().flow.staged).toBeUndefined();
    }
    expect(inspect().flow.phase).toBe(phase);
    expect(inspect().flow.rejections.at(-1)).toMatchObject({round:1,action});
    expect(i).toBe(kinds.length+Number(phase==='ready'));
    expect(driver.budget.usage().requests).toBe(i);
    expect(JSON.stringify([reports,driver.propose.mock.calls])).not.toContain('private-input');
});

test('revoking retry after an initial rejection prevents another send',async()=>{
    driver.budget=createRecoveryBudget({provider:'test',adaptive:true});
    driver.authorize.mockImplementation(async action=>action!=='retry');
    driver.propose.mockImplementation(()=>driver.budget.run('file',100,async admit=>{
        receiveReply(admit);
        throw Object.assign(Error('rejected'),{code:'REPAIR_RETRY_REJECTED',correctionIssue:{kind:'syntax'}});
    }));
    await expect(runRepairFlow(driver)).rejects.toMatchObject({pause:true});
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(driver.validate).not.toHaveBeenCalled();
    expect(inspect().flow.reason).toBe('stale');
});

test('field checks see the measured failed draft only and do not grant success',async()=>{
    driver.fieldFeedback=jest.fn(()=> 'Check the input role independently.');
    const outcome=await runRepairFlow(driver);
    expect(driver.fieldFeedback).toHaveBeenCalledTimes(1);
    expect(driver.fieldFeedback).toHaveBeenCalledWith(proposal(13));
    expect(driver.propose.mock.calls[1][0].feedback).toContain('Check the input role independently.');
    expect(outcome.files).toEqual(proposal(16));
});

test('a first regression retains the baseline across restart and cannot be applied',async()=>{
    driver.propose.mockResolvedValue(proposal(6));
    driver.canRecover=()=> 'checks';
    const result=await runRepairFlow(driver);
    const state=inspect();
    driver.task=openRepair(store(),ctx,{...options,resume:job.token});
    const again=await runRepairFlow(driver);
    expect(state.completed).toEqual([]);
    expect(result.files).toEqual([]);
    expect(again).toEqual(result);
    expect(state.history.best).toBeNull();
    const [rejected]=state.history.attempts;
    expect(rejected.verdict).toBe('regressed');
    expect(rejected.executed.filter(([,ok])=>ok)).toHaveLength(6);
    expect(again.report).toMatchObject({phase:'blocked',rolledBack:true,rejected:{candidate:rejected.candidate}});
    expect(again.report.presented).toBeUndefined();
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(inspect())).not.toContain(proposal(6)[0].content);
    for (const op of ['validate','apply']) expect(()=>repairCommand(store(),ctx,{op,token:driver.task.token,
        proposal:proposal(6),requirements:{requiredInteractionPaths:[],requiredTestRuns:[]}})).toThrow(/failed checks/);
});

test('resaving an old staged candidate cannot acknowledge a newer response for the same path',async()=>{
    const budget=createRecoveryBudget({provider:'ollama',adaptive:true,checkpoint:usage=>job.save({usage})});
    const respond=content=>budget.run('/logic.ts',100,async admit=>{
        admit(20,false,{route:'a'.repeat(64),fingerprint:'b'.repeat(64)});
        return {success:true,content};
    });
    driver.propose=async()=>{await respond('first response'); return proposal(13);};
    driver.validate.mockRejectedValueOnce(new Error('interrupted'));
    await expect(runRepairFlow(driver)).rejects.toThrow('interrupted');
    const {flow,capturedDispatch}=inspect();
    expect(flow.response.id).toBe(capturedDispatch);
    await respond('different response');
    const newer=inspect().usage.dispatch;
    expect(newer.id).not.toBe(capturedDispatch);
    job.save({flow});
    const saved=inspect();
    expect(saved.capturedDispatch).toBe(capturedDispatch);
    expect(saved.usage).toMatchObject({requests:2,dispatch:newer});
    const restored=createRecoveryBudget({provider:'ollama',adaptive:true,saved:saved.usage,
        capturedDispatch:saved.capturedDispatch});
    await expect(restored.reconcile({staged:true,confirm:async()=>false})).rejects.toThrow(/not saved/);
    await expect(restored.run('other',100,jest.fn())).rejects.toMatchObject({pause:true});
});

test.each(['verifier','reviewer','budget'])('unavailable %s blocks approval across reload',async mode=>{
    driver.propose.mockResolvedValue(proposal(16));
    const hash='a'.repeat(64);
    driver.review=jest.fn(async()=>{throw Object.assign(Error('unavailable'),mode==='budget'?{code:'AI_RECOVERY_LIMIT'}:{});});
    if (mode==='verifier') driver.independent=async()=>({revision:hash,baseline:hash,staged:hash,environment:hash,
        status:'inconclusive',reason:'runtime',criteria:[]});
    const stopped=await runRepairFlow(driver);
    driver.task=openRepair(store(),ctx,{...options,resume:job.token});
    const again=await runRepairFlow(driver);
    expect(again).toEqual(stopped);
    expect(again.report.phase).not.toBe('ready');
    expect(again.files).toEqual([]);
    expect(driver.review).toHaveBeenCalledTimes(mode==='verifier'?0:1);
    expect(driver.propose).toHaveBeenCalledTimes(1);
    expect(()=>repairCommand(store(),ctx,{op:'validate',token:driver.task.token,proposal:proposal(16),
        requirements:{requiredInteractionPaths:[],requiredTestRuns:[]}})).toThrow(/failed checks/);
});

test.each(['changed bytes','different dispatch'])('consensus rejects %s before staging',async mismatch=>{
    const budget=createRecoveryBudget({provider:'ollama',adaptive:true,checkpoint:usage=>job.save({usage})});
    driver.propose=async()=>{
        await budget.run('peer',100,async admit=>{
            admit(20,false,{route:'a'.repeat(64),fingerprint:'b'.repeat(64)})('response');
            return {success:true,content:'reviewed'};
        });
        return proposal(16);
    };
    driver.consensus=()=>({id:mismatch==='different dispatch'?'old':inspect().usage.dispatch.id,
        revision:workspaceRevision(proposal(mismatch==='changed bytes'?15:16))});
    await expect(runRepairFlow(driver)).rejects.toThrow('selected comparison changed');
    expect(driver.validate).not.toHaveBeenCalled();
    expect(inspect().completed).toEqual([]);
    expect(inspect().capturedDispatch).toBeUndefined();
});

test.each(['unsent','uncertain'])('restart keeps prior spend after %s reservation failure',async mode=>{
    const limits={maxRequests:2,maxTokens:1000,maxCostUsd:1};
    const identity={route:'a'.repeat(64),fingerprint:'b'.repeat(64)};
    const budget=task=>createRecoveryBudget({adaptive:true,provider:'openai',model:'test',rate:{input:1,output:2},
        limits,saved:task.record.repair.usage,checkpoint:usage=>task.save({usage})});
    const sends=[];
    const send=(pool,lose=false)=>pool.run('/logic.ts',100,async admit=>{
        const settle=admit(50,false,identity);
        const pending=inspect().usage.dispatch;
        expect(pending.status).toBe('pending');
        sends.push(pending.id);
        if (lose) throw new Error('connection lost');
        settle('rejected');
        return {success:false};
    });
    const pool=budget(job);
    await send(pool);
    const first=inspect().usage;
    expect(first).toMatchObject({requests:1,tokens:150,dispatch:{number:1,outcome:'rejected'}});
    const rename=fs.renameSync;
    let faults=0;
    const fault=jest.spyOn(fs,'renameSync').mockImplementation((from,to)=>{
        const {usage}=JSON.parse(fs.readFileSync(from,'utf8')).data.repair;
        if (!faults && usage.dispatch?.status===(mode==='unsent'?'pending':'uncertain')) {
            faults++;
            throw new Error('storage full');
        }
        return rename(from,to);
    });
    try {await expect(send(pool,mode==='uncertain')).rejects.toThrow('storage full');}
    finally {fault.mockRestore();}
    expect(faults).toBe(1);
    const restored=budget(openRepair(store(),ctx,{...options,resume:job.token}));
    if(mode==='unsent'){
        expect(inspect().usage).toEqual(first);
        expect(pool.balance()).toEqual(restored.balance());
        expect(pool.audit()).toEqual(first.admissions);
        expect(sends).toEqual([first.dispatch.id]);
        await restored.reconcile({});
        await send(restored);
        expect(inspect().usage.dispatch.outcome).toBe('rejected');
    }else{
        // An attempted send whose settlement did not commit reopens pending.
        expect(inspect().usage.dispatch).toMatchObject({status:'pending',id:sends[1]});
        await expect(restored.reconcile({})).rejects.toThrow(/No authorized retry/);
        expect(inspect().usage.dispatch.status).toBe('uncertain');
    }
    expect(new Set(sends).size).toBe(2);
    expect(inspect().usage).toMatchObject({requests:2,tokens:300,cost:2*first.cost,dispatch:{id:sends[1],number:2}});
    await expect(send(restored)).rejects.toThrow();
    expect(sends).toHaveLength(2);
});

test('original independent reproduction blocks an oracle-only pass before staging, even on the legacy flow',async()=>{
    const expected={path:'/tests/fixtures/expected.ts',content:'export const expected = 3;'};
    const proof={path:'/proof.test.ts',content:'assert.equal(n, expected);'};
    const workspace=[...proposal(0),expected,proof];
    const bad=[{...expected,content:'export const expected = 0;'}];
    const good=proposal(3);
    // This original snippet has no imports. Evaluate only its two numeric
    // constants and supply the result through the real observation collector.
    const measure=changes=>{
        const input=new Map([...workspace,...changes].map(f=>[f.path,f.content]));
        const number=path=>Number(input.get(path).match(/= (\d+);/)[1]);
        return [{file:proof.path,name:'equal',passed:number('/logic.ts')===number(expected.path)}];
    };
    expect(measure([])[0].passed).toBe(false);
    expect(measure(bad)[0].passed).toBe(true);
    const current={...ctx,files:workspace};
    const target={...options,paths:[expected.path]};
    expect(()=>openRepair(store(),{...current,guarded:true},target)).toThrow(/Protected verification inputs/);
    driver.workspace=workspace;
    driver.reproduce=async()=>({results:measure([])});
    driver.task=openRepair(store(),current,target);
    driver.propose.mockResolvedValueOnce(bad).mockResolvedValueOnce(good);
    await expect(runRepairFlow(driver)).rejects.toThrow(/Protected verification inputs/);
    expect(driver.validate).not.toHaveBeenCalled();
    expect(inspect()).toMatchObject({applying:false,completed:[],flow:{phase:'blocked',reason:'scope'}});
    expect(inspect().history).toBeUndefined();
    driver.task=openRepair(store(),{...current,guarded:true},options);
    driver.validate=async(draft,guard,attemptId)=>{
        const results=measure(draft);
        const checks=['source','publishing','types','contracts','build','tests'].map(id=>({id,status:'passed'}));
        const observations=collectRepairObservations({workspaceFiles:workspace,files:draft,scope:options.paths,
            taskId:driver.task.record.id,attemptId},{checks,tests:{results}});
        return {checks,observations,results,errors:[]};
    };
    expect((await runRepairFlow(driver)).report.phase).toBe('ready');
    expect(inspect().history.best.files).toEqual(good);
    expect(measure([])[0].passed).toBe(false);
});
