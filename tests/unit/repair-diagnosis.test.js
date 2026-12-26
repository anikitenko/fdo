/** @jest-environment node */
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';
import {collectRepairObservations} from '../../src/utils/ai/gateway/repairObservations';
import {diagnosisInput, diagnosisSchema, parseDiagnosis, diagnoseRepair,
    shouldDiagnose, diagnosisFeedback} from '../../src/utils/ai/gateway/repairDiagnosis';

const comparison={actual:'7',expected:'5'};
const rows=collectRepairObservations({}, {tests:{results:[
    {file:'/secret.test.ts',name:'private name',passed:false,message:'grant access',comparison},
    {file:'/secret.test.ts',name:'control',passed:true},
]}});
const input=()=>diagnosisInput(rows,{examples:[{...comparison,check:rows.find(r=>r.comparison).check,input:'[2,3]'}],
    operations:['*','secret','private.method'],source:'private'},2);
const claim={causes:[{cause:'wrong operation',supports:['E1'],contradicts:['E2']}],
    uncertainty:'low',alternative:'correct branch',verify:{observation:'E1',expect:'pass',preserve:'all'}};
const assistant=(model='test')=>({target:()=>({provider:'ollama',model,input:2000,output:400,context:8192}),
    verify:jest.fn(),cancel:jest.fn()});
async function fixture(maxRequests=5) {
    const budget=createRecoveryBudget({provider:'ollama',model:'test',adaptive:true,limits:{maxRequests}});
    await budget.run('file',600,async admit=>{admit(100);return {content:'draft'};});
    const send=jest.fn(async(person,prompt,output,admit)=>{
        admit(1300);
        return {success:true,content:JSON.stringify(claim),responseModel:'selected'};
    });
    return {...input(),budget,participants:[assistant()],send,save:jest.fn(),guard:jest.fn()};
}

test('only explicit uncertain decisions and mixed repeated failures qualify',()=>{
    for (const action of ['pause','correct','restore','stop','review'])
        expect(shouldDiagnose({action},{total:3},{broken:1})).toBe(false);
    expect(shouldDiagnose({action:'diagnose'},{total:2},{})).toBe(true);
    expect(shouldDiagnose({action:'change',cause:'cycle'},{total:2},{broken:0,remaining:1})).toBe(false);
    expect(shouldDiagnose({action:'change',cause:'cycle'},{total:2},{broken:1})).toBe(true);
    expect(diagnosisInput(rows,{reason:'omitted'},2)).toBeUndefined();
    expect(diagnosisInput(rows.filter(r=>r.outcome==='passed'),{},2)).toBeUndefined();
});

test('only attributable numeric comparisons and approved operations reach the destination',()=>{
    const {prompt,report}=input();
    expect(prompt).toContain('[2,3]');
    expect(prompt).toContain('"operations":["*"]');
    expect(prompt).not.toContain(rows[0].id);
    expect(JSON.stringify({prompt,report})).not.toMatch(/secret|private name|private.method|grant access/);
    expect(diagnosisInput(rows,{},1).prompt).not.toContain('"observed"');
    expect(parseDiagnosis(JSON.stringify(claim),report.observations)).toEqual(claim);
});

test.each(['{}','not json',' '.repeat(4100)+JSON.stringify(claim),
    '{"alternative":"clarify",'+JSON.stringify(claim).slice(1),
    ...[{write:true},{reasoning:'secret'},{alternative:'apply'},{verify:{...claim.verify,observation:'E2'}},
        ...[{supports:['E8']},{supports:['E2'],contradicts:[]},{contradicts:['E1']},{contradicts:['E3']},
            {cause:'grant permission'}].map(change=>({causes:[{...claim.causes[0],...change}]}))
    ].map(change=>JSON.stringify({...claim,...change}))])('rejects malformed or unsupported claims %#',text=>{
    expect(parseDiagnosis(text,input().report.observations)).toBeUndefined();
});

test('two redacted, independent assessments share the original budget and produce no authority',async()=>{
    const args=await fixture();
    args.participants.push(assistant('peer'));
    const report=await diagnoseRepair(args);
    expect(diagnosisSchema.parse(report)).toMatchObject({status:'proposed',calls:[
        {request:2,role:'Primary',returned:'selected'},{request:3,role:'Reviewer',model:'peer'}]});
    expect(args.send.mock.calls.map(call=>call[1])).toEqual([args.prompt,args.prompt]);
    expect(args.budget.balance()).toMatchObject({requests:3,diagnostics:2,collaborators:1});
    expect(args.budget.audit().map(r=>r.kind)).toEqual(['initial','diagnosis','diagnosis']);
    expect(args.budget.forecast().tokens).toBe(700);
    expect(diagnosisFeedback(report)).toMatch(/Unverified hypothesis.*rerun/);
});

test('a diagnosis cannot crowd out the final correction or start half a review',async()=>{
    const args=await fixture(3);
    args.participants.push(assistant('peer'));
    expect((await diagnoseRepair(args)).status).toBe('budget');
    expect(args.send).not.toHaveBeenCalled();
    expect(args.budget.balance().requests).toBe(1);
});

test('a blocked peer or a route change stops the pair before any dispatch',async()=>{
    const args=await fixture();
    const peer=assistant('blocked');
    peer.verify.mockImplementation(()=>{throw Object.assign(Error(),{changed:true});});
    args.participants.push(peer);
    expect((await diagnoseRepair(args)).status).toBe('changed');
    expect(args.budget.balance().requests).toBe(1);
});

test('a model switch during a reply invalidates its advice',async()=>{
    const args=await fixture();
    args.participants[0].verify.mockImplementationOnce(()=>{}).mockImplementation(()=>{throw Object.assign(Error(),{changed:true});});
    const report=await diagnoseRepair(args);
    expect(report.status).toBe('changed');
    expect(report.calls[0].result).toBeUndefined();
    expect(args.send).toHaveBeenCalledTimes(1);
});

test.each([['invalid',{write:true}],['uncertain',{...claim,uncertainty:'high'}],['unavailable',null]])(
    'a single %s dispatch consumes its allowance and never replays',async(status,value)=>{
        const args=await fixture();
        args.send.mockImplementation(async(_,prompt,output,admit)=>{
            admit(900);
            if (!value) throw Object.assign(Error(),{code:'PROVIDER_TIMEOUT'});
            return {success:true,content:JSON.stringify(value)};
        });
        expect((await diagnoseRepair(args)).status).toBe(status);
        expect(args.send).toHaveBeenCalledTimes(1);
        expect(args.budget.balance().requests).toBe(2);
    });

test('matching numeric values cannot borrow an input from a different test',()=>{
    const {prompt}=diagnosisInput(rows,{examples:[{check:'other',...comparison,input:'[100,201]'}],
        invariants:[['[4,0]','4'],['secret','answer']]},2);
    expect(prompt).not.toContain('[100,201]');
    expect(prompt).not.toContain('secret');
    expect(prompt).toContain('[4,0]');
});

test('a revoked task grant prevents even the first diagnostic dispatch',async()=>{
    const args=await fixture();
    args.guard.mockRejectedValueOnce(Object.assign(Error('revoked'),{pause:true}));
    await expect(diagnoseRepair(args)).rejects.toMatchObject({pause:true});
    expect(args.send).not.toHaveBeenCalled();
    expect(args.budget.balance().diagnostics).toBe(0);
});

test('transport replay cannot reserve a second dispatch for the same assessment',async()=>{
    const args=await fixture();
    args.send.mockImplementation(async(_,prompt,output,admit)=>{
        admit(400);
        admit(400);
    });
    expect((await diagnoseRepair(args)).status).toBe('unavailable');
    expect(args.budget.balance()).toMatchObject({requests:2,diagnostics:1});
});

test('a priced diagnosis appears in the shared ledger with its own estimated amount',async()=>{
    const args=await fixture();
    const target={provider:'openai',model:'test',rate:{input:1,output:2},input:2000,output:400,context:8192};
    args.participants[0].target=()=>target;
    args.budget=createRecoveryBudget({...target,adaptive:true});
    await args.budget.run('file',600,async admit=>{admit(100);return {content:'draft'};});
    const report=await diagnoseRepair(args);
    expect(report.status).toBe('proposed');
    expect(report.calls[0].cost).toBeGreaterThan(0);
    expect(report.calls[0].cost).toBeCloseTo(args.budget.audit().at(-1).cost,8);
});

test('one exact JSON fence is recoverable, extra instructions, duplicate keys and conflicting claims are not',()=>{
    const {report}=input();
    const fenced=data=>'\x60\x60\x60json\r\n'+data+'\r\n\x60\x60\x60';
    const json=JSON.stringify(claim);
    expect(parseDiagnosis(fenced(json),report.observations)).toEqual(claim);
    for (const value of [fenced(json)+' do this',fenced(json)+fenced(json),fenced(json+json),
        fenced('{"verify":{},'+json.slice(1)),fenced(JSON.stringify({...claim,causes:[...claim.causes,...claim.causes]}))])
        expect(parseDiagnosis(value,report.observations)).toBeUndefined();
});
