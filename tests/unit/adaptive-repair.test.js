/** @jest-environment node */
import {chooseRepairStep, strategyInstruction} from '../../src/utils/ai/gateway/adaptiveRepair';
import {repairShape} from '../../src/utils/ai/gateway/repairHistory';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';
import {withCodingTransientRecovery} from '../../src/utils/ai/assistant/aiCodingTransientRecovery';

const local = {provider:'ollama',model:'local',context:800};
const priced = {provider:'openai',model:'other',rate:{input:10,output:20}};
const pool = (limits={},options={})=>createRecoveryBudget({...local,adaptive:true,limits,...options});
const run = (budget,target=local,step='fix',input=300,output=100)=>budget.run(step,output,
    async admit=>{admit(input);return {content:'done'};},jest.fn(),target);
const sample = (method,extra={})=>({method,verdict:'unchanged',shape:method,candidate:method,
    family:'failing-control',failures:[method],parent:null,executed:[['a',false],['b',false]],...extra});
const focus = {symbol:'transform',examples:[{input:'[1]'},{expected:'3'}]};
const decide = (attempts,extra={})=>chooseRepairStep({history:{attempts},focus,...extra});

test('model identifiers, prose and equivalent patches do not reset semantic recovery',()=>{
    const shape=content=>repairShape([{path:'/f.ts',content}]);
    const a=shape('export function f(x:number){ return x + 1; }');
    const b=shape('// another model\n export function f( x: number ) { return (x+1) }');
    expect(a).toBe(b);
    expect(a).not.toBe(shape('export function f(x:number){ return x + 2; }'));
    const history=[sample('initial',{shape:a,route:'free'}),sample('correct',{shape:b,route:'other'})];
    expect(decide(history)).toMatchObject({action:'change',cause:'patch'});
    history.push(sample('change',{shape:b,route:'third'}));
    expect(decide(history)).toMatchObject({action:'stop',reason:'repeat'});
    expect(strategyInstruction('correct')).not.toEqual(strategyInstruction('change'));
});

test('evicting large result matrices cannot grant another strategy against the same checkpoint',()=>{
    const history={compacted:[{...sample('change'),executed:true}], attempts:[sample('decompose')]};
    expect(chooseRepairStep({history,focus})).toMatchObject({action:'stop',cause:'cycle'});
});

test('invalid limits are rejected before coercion or clamping',()=>{
    expect(()=>pool({maxRequests:'3'})).toThrow(/Invalid/);
    expect(()=>pool({maxTokens:null})).toThrow(/Invalid/);
    expect(()=>pool({maxDurationMs:Infinity},{saved:{maxDurationMs:200}})).toThrow(/Invalid/);
});

test('different wrong outputs for the same checks exhaust only useful alternatives',()=>{
    const history=[sample('initial')];
    expect(decide(history).action).toBe('correct');
    history.push(sample('correct',{failures:['different value']}));
    expect(decide(history)).toMatchObject({action:'change',cause:'cycle'});
    history.push(sample('change',{family:'new failure'}));
    expect(decide(history).action).toBe('decompose');
    history.push(sample('decompose',{family:'a third failure'}));
    expect(decide(history).action).toBe('stop');
    const best={attempts:[sample('initial',{verdict:'improved'}),sample('correct',{verdict:'regressed',parent:'saved'})],best:{id:'saved'}};
    expect(chooseRepairStep({history:best,focus}).action).toBe('restore');
    expect(chooseRepairStep({history:best,focus,restricted:true}).action).toBe('pause');
    expect(decide([sample('initial'),sample('correct',{family:'other'})],{focus:{}}).action).toBe('diagnose');
});

test.each([[199,0],[200,1],[800,1]])('preflight honors the current window of %i tokens',async(context,requests)=>{
    const budget=pool();
    const send=run(budget,{...local,context});
    if (requests) await send;
    else await expect(send).rejects.toMatchObject({limit:'context'});
    expect(budget.balance().requests).toBe(requests);
    expect(budget.audit()).toHaveLength(requests);
});

test('image bytes are charged separately from context, including a smaller output ceiling on another route', async()=>{
    const budget=pool();
    const target={...local,imageBytes:3000,imageTokens:600};
    await run(budget,target,'file',3300);
    expect(budget.balance().tokens).toBe(3400);
    await expect(run(budget,{...target,context:799},'file',3300)).rejects.toMatchObject({limit:'context'});
    await expect(run(budget,{...target,maxOutput:99},'file',3300)).rejects.toMatchObject({limit:'context'});
    expect(budget.balance().requests).toBe(1);
});

test('pending work, review and diagnosis share the same reservations across a restart',async()=>{
    let saved;
    const budget=pool({maxRequests:3,maxTokens:1200},{checkpoint:row=>{saved=structuredClone(row);}});
    await expect(run(budget,{...local,pending:3,peers:[local]})).rejects.toMatchObject({limit:'request'});
    expect(budget.balance().requests).toBe(0);
    await run(budget,{...local,peers:[local,local]});
    await run(budget,{...local,collaborator:true,diagnostic:true,handoff:true},'review');
    const resumed=pool({maxRequests:30,maxTokens:12000},{saved});
    await run(resumed,{...local,handoff:true},'switch');
    expect(resumed.balance()).toMatchObject({remainingRequests:0,remainingTokens:0,collaborators:1,diagnostics:1,transports:1});
    await expect(run(resumed,priced)).rejects.toMatchObject({limit:'request'});
    expect(resumed.audit().map(row=>row.kind)).toEqual(['initial','diagnosis','transport']);
    expect(JSON.stringify(resumed.audit())).not.toMatch(/switch|local|other/);
});

test('a spend cap or known-price requirement rejects unpriced work without charging a preflight',async()=>{
    const unpriced={provider:'codex-cli',model:'fixture'};
    for (const limits of [{requirePrice:true},{maxCostUsd:2}]) {
        const budget=pool(limits,{...unpriced});
        await expect(run(budget,unpriced)).rejects.toMatchObject({limit:'estimated cost'});
        expect(budget.balance()).toMatchObject({requests:0,tokens:0,cost:0});
    }
    const external=pool({},unpriced);
    await run(external,unpriced);
    expect(external.balance().unpriced).toBe(1);
    expect(external.audit()[0].cost).toBeNull();
    const metered=pool({maxCostUsd:0.006});
    await expect(run(metered,{...priced,peers:[priced]})).rejects.toMatchObject({limit:'estimated cost'});
    await run(metered,priced);
    expect(metered.balance().cost).toBeCloseTo(0.005);
    await expect(run(metered,{...priced,handoff:true})).rejects.toMatchObject({limit:'estimated cost'});
    expect(metered.balance().requests).toBe(1);
});

test('time for checks and rate-limit backoff competes with the next request',async()=>{
    jest.useFakeTimers();
    try {
        const budget=pool({maxDurationMs:10000});
        await budget.verify(async()=>{jest.advanceTimersByTime(1500);});
        await run(budget);
        const forecast=budget.forecast();
        expect(forecast.verifyMs).toBe(1500);
        expect(budget.retryWindow().canWait(8000)).toBe(false);
        const failure=Object.assign(new Error('slow down'),{status:429,retryAfterMs:8000});
        const wait=jest.fn();
        await expect(withCodingTransientRecovery({budget:budget.retryWindow(),wait,random:()=>0,
            run:async()=>{throw failure;},onRetry:jest.fn()})).rejects.toBe(failure);
        expect(wait).not.toHaveBeenCalled();
        expect(budget.balance()).toMatchObject({requests:1,elapsed:1500});
    } finally {jest.useRealTimers();}
});

test('the transport cannot spend a disabled retry or use an unapproved handoff',async()=>{
    const budget=pool({},{retryAllowed:false});
    await run(budget);
    await expect(run(budget)).rejects.toMatchObject({limit:'permission'});
    await expect(run(budget,{...priced,handoff:true},'other')).rejects.toMatchObject({limit:'permission'});
    expect(budget.balance().requests).toBe(1);
});

test('a host answer grants one paid continuation, including after reload, without turning on automatic retries',async()=>{
    let saved;
    const start=()=>pool({},{saved, retryAllowed:false, checkpoint:usage=>{saved=structuredClone(usage);}});
    await run(start());
    const answered={...local,answerCount:1};
    await run(start(),answered);
    const resumed=start();
    expect(resumed.audit().map(row=>row.kind)).toEqual(['initial','continuation']);
    await expect(run(resumed,answered)).rejects.toMatchObject({limit:'permission'});
    await expect(run(resumed,{...answered,answerCount:2,handoff:true})).rejects.toMatchObject({limit:'permission'});
    expect(resumed.balance().requests).toBe(2);
});

test('a repeated technique with the same failures cannot earn another decomposition by renaming values',()=>{
    const attempted=[sample('initial'),sample('correct'),sample('change',{behavior:{repeated:true}})];
    expect(decide(attempted)).toMatchObject({action:'stop',cause:'cycle'});
    expect(decide(attempted,{forecast:{limit:'token'}})).toMatchObject({action:'stop',cause:'budget'});
});

test('a newly isolated regression gets a distinct reconciliation step even with one remaining failure',()=>{
    const approach=sample('change',{family:'lost-identity',verdict:'regressed',executed:[['a',true],['b',false]],
        behavior:{gained:1,lost:1,repeated:false}});
    const steps=[sample('initial'),sample('correct'),approach];
    const context={focus:{symbol:'transform',examples:[{change:'lost',expected:'0'}]}};
    expect(decide(steps,context)).toEqual({action:'decompose',cause:'separable'});
    expect(decide(steps,{...context,denied:'permission'}).action).toBe('pause');
    expect(decide(steps,{...context,forecast:{limit:'time'}}).action).toBe('stop');
    expect(decide(steps,{focus:{}}).action).toBe('stop');
    expect(decide([...steps,{...approach,method:'decompose'}],context).action).toBe('stop');
});
