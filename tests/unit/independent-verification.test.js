/** @jest-environment node */
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {workspaceRevision} from '../../src/utils/ai/gateway/coreTasks';
import {verifiedRepair} from '../../src/utils/ai/gateway/verifiedLessons';
import {revisionOf,testIdentity,testRevision} from '../../src/utils/ai/gateway/repairHistory';
import {readContract,currentLessonReceipt,assertIndependentCurrent,checkIssueReceipt,independentVerifier,independentSchema,saveIndependentReceipt} from '../../src/utils/ai/gateway/independentVerification';
import {install,roseContract,textContract,decimalSum} from '../fixtures/plugin-issues/private-contracts.cjs';

const workspace='isolated', sdk='v1',policy='read-check';
const owner={workspace,generation:'generation-a',taskId:'task-a'};
const src=content=>({path:'/logic.ts',content});
const adder=body=>src('export function add(a:number,b:number){'+body+'}');
const native=adder('return a+b;');
const good=src('export '+decimalSum.toString().replace('decimalSum','add'));
const files=[native,{path:'/weak.test.ts',content:'// Only whole numbers'}];
let root;
const check=(proposal,extra={})=>independentVerifier(root,workspace,['/logic.ts'])({
    files,proposal:[proposal],sdk,policy,suitePassed:true,guard:jest.fn(),...extra,
});
beforeEach(()=>{
    root=fs.mkdtempSync(path.join(os.tmpdir(),'fdo-independent-'));
    install(root,workspace,roseContract());
});
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}));

test.each([
    ['native drift',native],
    ['hardcoded visible examples',adder('return a===0.1 && b===0.2 ? 0.3 : a+b;')],
    ['blanket rounding',adder('return Number((a+b).toPrecision(15));')],
])('an implementation that passes a weak control still fails independent checks for %s',async(label,proposal)=>{
    const report=await check(proposal);
    expect(report.status).toBe('failed');
    expect(report.criteria.some(row=>row.status==='failed')).toBe(true);
    expect(JSON.stringify(report)).not.toMatch(/9\.876543|1\.0000000000000002|BigInt|decimalSum/);
});
test('seeded checks replay, bind the code and contract, and survive a new issue taking the task slot',async()=>{
    const report=await check(good);
    expect(independentSchema.parse(report)).toEqual(await check(good));
    expect(report.status).toBe('passed');
    expect(report.criteria[0]).toMatchObject({baseline:'failed',status:'passed'});
    const context={...owner,sdk,policy,files};
    const validate=(ctx=context,draft=[good])=>assertIndependentCurrent(root,ctx,report,draft);
    validate();
    for (const change of [{workspace:'elsewhere'},{sdk:'other'},{policy:'new'},{files:[native,{...files[1],content:'different'}]}])
        expect(()=>validate({...context,...change})).toThrow(/stale/);
    expect(()=>validate(context,[native])).toThrow(/stale/);
    const review={revision:revisionOf('review'),candidate:revisionOf(good),execution:revisionOf('execution')};
    context.flow={phase:'ready',presented:review,independent:report};
    const verify=(ctx=context,proof=review)=>checkIssueReceipt(root,ctx,'one',[good],report.revision,proof);
    const directory=path.join(root,'verification-receipts');
    fs.mkdirSync(directory);
    const legacy=path.join(directory,revisionOf([workspace,'one'])+'.json');
    fs.writeFileSync(legacy,JSON.stringify({report,...review}));
    expect(()=>verify()).toThrow(/expired/);
    saveIndependentReceipt(root,owner,'one',report,review);
    verify();
    checkIssueReceipt(root,{...context,files:[good,files[1]]},'one',undefined,report.revision,review);
    expect(()=>checkIssueReceipt(root,context,'another',[good],report.revision,review)).toThrow();
    for(const change of [{taskId:'other'},{generation:'other'}]){
        const peer={...context,...change};
        expect(()=>verify(peer)).toThrow(/expired/);
        saveIndependentReceipt(root,peer,'one',report,review);
        verify(peer);
        verify();
        saveIndependentReceipt(root,peer,'one');
        expect(()=>verify(peer)).toThrow(/expired/);
        verify();
    }
    for(const key of ['revision','execution','candidate'])
        expect(()=>verify(context,{...review,[key]:revisionOf('different')})).toThrow(/changed/);
    const fault=jest.spyOn(fs,'renameSync').mockImplementationOnce(()=>{throw new Error('full');});
    try {
        expect(()=>saveIndependentReceipt(root,owner,'one',report,{...review,revision:revisionOf('new')})).toThrow('full');
    } finally {fault.mockRestore();}
    verify();
    expect(fs.readdirSync(directory)).toHaveLength(2);
    saveIndependentReceipt(root,owner,'one');
    expect(()=>verify()).toThrow(/expired/);
    install(root,workspace,roseContract(27));
    expect(()=>validate()).toThrow(/stale/);
});
test('a separate Unicode reference rejects lossy text transformations and never exposes its probes',async()=>{
    install(root,workspace,textContract());
    const reverse=body=>src('export function reverse(text:string){return '+body+';}');
    const data={files:[reverse('text')]};
    const ok=await check(reverse('Array.from(text).reverse().join("")'),data);
    expect(ok.status).toBe('passed');
    expect(JSON.stringify(ok)).not.toContain('private-probe');
    expect((await check(reverse('text.trim().split("").reverse().join("")'),data)).status).toBe('failed');
});
test('no private code runs before a complete protected suite or without permission',async()=>{
    const guard=jest.fn();
    expect((await check(good,{suitePassed:false,guard})).status).toBe('blocked');
    expect(guard).not.toHaveBeenCalled();
    await expect(check(good,{guard:()=>{throw Error('Permission changed');}})).rejects.toThrow('Permission changed');
    const verify=independentVerifier(root,workspace,['/logic.ts']);
    install(root,workspace,textContract());
    expect((await verify({files,proposal:[good],sdk,policy,guard})).status).toBe('stale');
    expect(guard).not.toHaveBeenCalled();
    expect((await independentVerifier(root,'missing',[] )({files,proposal:[good],sdk,policy})).status).toBe('skipped');
    install(root,workspace,{bad:true});
    expect((await check(good)).status).toBe('blocked');
});
test('a timeout, unavailable dependency or attempted host mutation cannot earn a pass or change the host',async()=>{
    const before=JSON.stringify(files);
    expect((await check(adder('for(;;){}'),{remainingMs:600})).status).toBe('inconclusive');
    expect((await check(src('import {writeFile} from "node:fs"; export function add(){return 0}'))).status).toBe('inconclusive');
    const marker=path.join(root,'marker');
    const draft=adder('globalThis.polluted=true;process.getBuiltinModule("fs").writeFileSync('+JSON.stringify(marker)+',"bad");return a+b;');
    expect((await check(draft)).status).toBe('failed');
    expect(fs.existsSync(marker)).toBe(false);
    expect(globalThis.polluted).toBeUndefined();
    expect(JSON.stringify(files)).toBe(before);
});

test('a decimal lesson requires the current host receipt for the exact attempt, policy and suite',async()=>{
    const before=[src('export function add(a,b) {return a+b;}'),{path:'/arithmetic.test.ts',content:
        "import test from 'node:test';import assert from 'node:assert/strict';import {add} from './logic';"+
        "test('public',()=>assert.equal(add(0.01,0.07),0.08));"}];
    const key=testIdentity({file:before[1].path,name:'public'});
    const policy=revisionOf('checks');
    const independent=await check(good,{files:before,sdk:'host/sdk',policy});
    const negative={technique:'rounding',repeated:true,probes:1,lost:1,unresolved:0,gained:1,protected:1,
        independentOnly:false,replayed:true};
    const candidate=revisionOf(good);
    const response={id:randomUUID(),revision:workspaceRevision([good]),generation:{skills:revisionOf([]),owner:revisionOf('assistant')}};
    const tests=testRevision(before);
    const presented={tests,attempt:'b',candidate,response,revision:revisionOf(response),execution:revisionOf(key)};
    const repair={verification:tests,policy,history:{tests,baselineChecks:[[key,false]],best:{id:'b',candidate,files:[good],executed:[[key,true]]},
        attempts:[{id:'a',behavior:negative,response:{...response,id:randomUUID(),revision:workspaceRevision([before[0]])}},
            {id:'b',candidate,response,tests}]},flow:{phase:'ready',independent,presented,measuredCandidate:candidate}};
    const proof=verifiedRepair({repair,before,proposal:[good],config:readContract(root,workspace)});
    expect(proof).toMatchObject({kind:'decimal',failures:[negative]});
    expect(JSON.stringify(proof)).not.toMatch(/public|logic|decimalSum|\/|\.ts|Signed decimal/);
    const outcome={host:'host',sdk:'sdk',candidate:proof.after,issue:{attempt:'one'},verifiedRepair:proof};
    const context={...owner,flow:repair.flow};
    const current=()=>currentLessonReceipt(root,context,outcome,policy);
    expect(current()).toBe(false);
    saveIndependentReceipt(root,owner,'one',independent);
    expect(current()).toBe(false);
    saveIndependentReceipt(root,owner,'one',independent,{...presented,revision:revisionOf('different')});
    expect(current()).toBe(false);
    saveIndependentReceipt(root,owner,'one',independent,presented);
    expect(current()).toBe(true);
    for(const change of [{generation:'other'},{taskId:'other'},{flow:undefined},
        {flow:{...repair.flow,phase:'failed'}},
        {flow:{...repair.flow,presented:{...presented,execution:revisionOf('stale')}}}])
        expect(currentLessonReceipt(root,{...context,...change},outcome,policy)).toBe(false);
    expect(currentLessonReceipt(root,context,outcome,revisionOf('changed'))).toBe(false);
    saveIndependentReceipt(root,owner,'one',await check(native,{files:before,sdk:'host/sdk',policy}));
    expect(current()).toBe(false);
    saveIndependentReceipt(root,owner,'one',independent,presented);
    install(root,workspace,roseContract(27));
    expect(current()).toBe(false);
});
