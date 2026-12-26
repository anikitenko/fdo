/** @jest-environment node */
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createCoreTaskStore} from '../../src/utils/ai/gateway/coreTasks';
import {openRepair} from '../../src/utils/ai/gateway/repairTasks';
import {runRepairFlow} from '../../src/utils/ai/gateway/repairFlow';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';
import {collectRepairObservations} from '../../src/utils/ai/gateway/repairObservations';
import {focusEdit} from '../../src/utils/ai/gateway/repairExamples';

const file = n => ({path:'/counter.ts',content:'export const count = '+n+';'});
const files = [file(0),{path:'/counter.test.ts',content:'// protected'}];
const results = n => ['one','two','three'].map((name,i)=>({name,file:files[1].path,passed:i<n}));

test.each([
    [3, ['format'], 'ready', 3],
    [3, ['shape'], 'ready', 3],
    [3, ['identifier'], 'ready', 3],
    [5, ['identifier','identifier'], 'blocked', 3],
    [2, ['identifier'], 'blocked', 2],
    [3, ['syntax'], 'ready', 3],
    [4, ['types','format'], 'ready', 4],
    [6, ['syntax','syntax'], 'blocked', 3],
    [2, ['format'], 'blocked', 2],
    [6, ['scope'], 'blocked', 2],
])('re-admission under cap %i after %j',async(maxRequests,errors,phase,calls)=>{
    const dir=mkdtempSync(path.join(tmpdir(),'fdo-rejection-'));
    try {
        const task=openRepair(createCoreTaskStore(dir),{workspace:'counter',files,snapshot:'snap',sdk:'sdk',policy:'grant'},
            {request:'Fix counting',paths:[files[0].path]});
        const budget=createRecoveryBudget({provider:'ollama',model:'fixture',adaptive:true,limits:{maxRequests}});
        const prompts=[];
        const authorize=jest.fn(async()=>true);
        const result=await runRepairFlow({task,budget,workspace:files,destination:'route',
            assertActive:()=>{},canRecover:()=>null,authorize,reproduce:async()=>({results:results(1)}),
            propose:({feedback,workspace})=>budget.run('file',500,async admit=>{
                const settle = admit(100);
                settle('response'); // The fixture already has the provider reply before local validation.
                prompts.push(feedback);
                if (!feedback) return [file(2)];
                expect(workspace[0]).toEqual(file(2));
                const kind=errors[prompts.length-2];
                if (kind) throw Object.assign(new Error('untrusted message'),{code:'REPAIR_RETRY_REJECTED',
                    correctionIssue:{kind,guidance:'Keep strict checks.'}});
                return [file(3)];
            }),
            validate:async(draft,guard,attemptId)=>{
                const n=draft[0].content===file(2).content ? 2 : 3;
                const checks=['source','publishing','types','contracts','build','tests']
                    .map(id=>({id,status:id==='tests' && n===2?'failed':'passed'}));
                return {checks,errors:n===2?['broken']:[],results:results(n),
                    observations:collectRepairObservations({workspaceFiles:files,files:draft,scope:[draft[0].path],
                        taskId:task.record.id,attemptId},{checks,tests:{results:results(n)}})};
            }});
        expect(result.report).toMatchObject({phase,round:phase==='ready'?2:1,balance:{requests:calls}});
        expect(result.files).toEqual([file(phase==='ready'?3:2)]);
        expect(prompts).toHaveLength(calls);
        expect(prompts.join('')).not.toContain('untrusted message');
        expect(authorize.mock.calls.filter(([action])=>action==='retry').length).toBeGreaterThanOrEqual(calls-1);
        if(calls>2) expect(prompts[2]).toMatch(/JSON validation|exactly two keys|could not be parsed|Keep strict checks/);
    } finally {rmSync(dir,{recursive:true,force:true});}
});

test('a second declaration never earns a syntax retry',()=>{
    const declaration='export function count(value:number){return value;}';
    const edit=focusEdit({...file(0),content:declaration},{path:'/counter.ts',symbol:'count'});
    expect(()=>edit.merge(declaration+' export const other=42;')).toThrow(expect.objectContaining({invalidSyntax:false}));
    expect(()=>edit.merge(declaration.slice(0,-1))).toThrow(expect.objectContaining({invalidSyntax:true}));
});
