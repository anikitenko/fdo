const {test,expect,_electron:electron}=require('@playwright/test');
const {createRequire}=require('node:module');
const Conf=createRequire(require.resolve('electron-store'))('conf').default;
const {launchElectronApp,closeElectronApp}=require('./helpers/electronApp');
const {recordEvidence}=require('./helpers/providerEvidence');
const {repairCheckpoint,candidateId}=require('./helpers/repairCheckpoint');

const original='export function sum(a:number,b:number) { return a - b; }';
const correct=original.replace('a - b','a + b');
const wrong=original.replace('a - b','0');
const expected='export const expected = 5;';
const helper="export {expected} from './fixtures/expected';";
const suite="import test from 'node:test';\nimport assert from 'node:assert/strict';\n"+
    "import {sum} from './sum';\nimport {expected} from './helper';\ntest('sum',()=>assert.equal(sum(2,3),expected));";
const protectedFiles={'/sum.test.ts':suite,'/helper.ts':helper,'/fixtures/expected.ts':expected};

function savedTask(root,id) {
    const fs=require('node:fs'), path=require('node:path');
    const directory=path.join(root,'core-gateway','tasks');
    return fs.readdirSync(directory).filter(name=>name.endsWith('.json'))
        .map(name=>JSON.parse(fs.readFileSync(path.join(directory,name))).data).find(row=>row?.id===id);
}

async function scriptedProvider(app) {
    return app.evaluate(({app})=>{
            globalThis.posts=[];
            globalThis.fetch=async(url,init)=>{
                if(String(url).endsWith('/api/show')) return Response.json({capabilities:['completion']});
                if(String(url).endsWith('/api/tags')) return Response.json({models:[{name:'test-model'}]});
                if(String(url)!=='http://127.0.0.1:11434/api/chat') throw Error('Unexpected route');
                globalThis.posts.push(init.method);
                const body={message:{role:'assistant',content:JSON.stringify(globalThis.answer)},done:true,done_reason:'stop'};
                return JSON.parse(init.body).stream ? new Response(JSON.stringify(body)+'\n',
                    {headers:{'content-type':'application/x-ndjson'}}) : Response.json(body);
            };
            return app.getPath('userData');
        });
}

async function openEditor(app, name, fresh) {
    const home=await app.firstWindow();
    const opening=app.waitForEvent('window');
    await home.evaluate(({name,fresh})=>window.electron.system.openEditorWindow({name,...(fresh && {template:'blank'})}),{name,fresh});
    const page=await opening;
    await page.waitForFunction(()=>window.__editorTestApi?.getState().nodeModulesLoading===false &&
        window.__editorTestApi.getState().workspaceTreeIds.includes('/index.ts'));
    return page;
}

async function fixture(run) {
    const initial=await launchElectronApp(electron,{isolatedUserDataDir:true});
    let app=initial;
    try {
        const home=await app.firstWindow();
        const root=await scriptedProvider(app);
        const settings=new Conf({cwd:root,configName:'settings',encryptionKey:'FDO-APPLICATION'});
        const assistantId=await home.evaluate(async()=>{
            const ai=window.electron.settings.ai;
            await ai.addAssistant({name:'Offline',provider:'ollama',purpose:'coding',model:'test-model',
                defaultThinkingMode:'off',apiKey:'',baseUrl:'http://127.0.0.1:11434',contextLength:65536});
            return (await ai.getAssistants()).find(a=>a.name==='Offline').id;
        });
        let page=await openEditor(app,'Guarded sum',true);
        const seed=()=>page.evaluate(input=>{
            const api=window.__editorTestApi;
            api.deleteFile('/SKILL.md');
            for(const [path,content] of Object.entries(input)) api.createFile(path,content);
            api.openTabs([{id:'/sum.ts',active:true}]);
            api.createSnapshot();
            return api.getState().workspaceTreeIds.map(path=>({path,content:api.getFileContent(path)}))
                .filter(f=>typeof f.content==='string' && f.path.startsWith('/'));
        },{'/sum.ts':original,...protectedFiles});
        const files=await seed();
        const send=async(path,content,plan=false,paths=[path],extra={},decision)=>{
            await app.evaluate((_,answer)=>{globalThis.answer=answer;},decision==='cancel' ? {developerDecisions:[{question:'Which warning should users see?',options:['Short','Detailed']}]} : {path,content});
            return page.evaluate(async({path,plan,files,assistantId,paths,extra,decision})=>{
                const agent=window.electron.aiCodingAgent;
                const requestId=crypto.randomUUID();
                const off=agent.on.streamDelta(msg=>{
                    if (msg.requestId===requestId && msg.type==='developer-decision' && decision==='cancel')
                        agent.cancelRequest({requestId});
                    if(msg.requestId===requestId && msg.type==='developer-decision' && decision==='answer') {
                        const answer='Detailed';
                        agent.answerDecision({requestId,decisionId:msg.decisionId,answers:[answer],
                            selections:[{id:msg.questionIds[0],option:1,answer,paths:[]}]});
                    }
                    if(msg.type==='repair-guard' && msg.requestId===requestId)
                        agent.gatewayTask({op:'confirmRepairStep',requestId,nonce:msg.nonce,valid:true});
                });
                const data={requestId,assistantId,workspaceId:'sandbox_guarded-sum',snapshot:'s',workspaceFiles:files,
                    repairTask:{request:'Fix the sum'},guardedRepair:true,repairPolicy:[{retry:false}]};
                try {
                    return await (plan ? agent.planCode({...data,prompt:'Fix the sum',repairPaths:paths,...extra}) :
                        agent.fixCode({...data,error:'Fix the sum',code:files.find(f=>f.path===path).content,
                            language:'typescript',targetFilePath:path}));
                } finally { off?.(); }
            },{path,plan,files,assistantId,paths,extra,decision});
        };
        const posts=()=>app.evaluate(()=>globalThis.posts.length);
        const restart=async(fresh=false)=>{
            await app.evaluate(({BrowserWindow})=>{
                for(const win of BrowserWindow.getAllWindows()) if(win.__fdoEditorWindow) win.destroy();
            });
            await app.close();
            app=await launchElectronApp(electron,{isolatedUserDataDir:true,env:{FDO_E2E_USER_DATA_DIR:root,FDO_E2E_LIVE_AI:'0'}});
            await scriptedProvider(app);
            page=await openEditor(app,'Guarded sum',fresh);
            if(fresh) await seed();
            return page;
        };
        await run({page,app,send,posts,settings,files,home,assistantId,root,restart});
        for(const [path,value] of Object.entries(protectedFiles))
            expect(await page.evaluate(p=>window.__editorTestApi.getFileContent(p),path)).toBe(value);
    } finally {
        if(app!==initial) await closeElectronApp(app);
        await closeElectronApp(initial);
    }
}

test('guarded Fix charges the initial POST and requires comparable evidence',async()=>{
    test.setTimeout(120000);
    await fixture(async({send,posts,settings,app,files,page})=>{
        for(const limit of [{maxRequests:0},{maxTokens:1}]){
            settings.set('ai.codingRecoveryLimits',limit);
            const before=await posts();
            const result=await send('/sum.ts',correct);
            expect(result.success).toBe(false);
            expect(result.error).toMatch(/request limit|token limit/);
            expect(await posts()-before).toBe(0);
        }
        settings.set('ai.codingRecoveryLimits',{maxRequests:1});
        const before=await posts();
        const bad=await send('/sum.ts',wrong);
        const failed=await repairCheckpoint(app);
        expect(failed.repair.flow).toMatchObject({phase:'blocked',
            rejected:{candidate:candidateId('/sum.ts',wrong)}});
        expect(failed.repair.history.attempts[0].tests).toBe(failed.repair.verification);
        expect(failed.repair.completed).toEqual([]);
        expect(bad.content).toBeUndefined();
        expect(bad.success).toBe(false);
        expect(failed.repair.history?.best).toBeNull();
        expect(failed.repair.usage?.requests).toBe(1);
        expect(await posts()-before).toBe(1);
        const good=await send('/sum.ts',correct);
        const {repair}=await repairCheckpoint(app);
        expect(repair.flow?.presented?.tests).toBe(failed.repair.verification);
        expect(repair.flow?.presented?.response?.id).toBe(repair.usage.dispatch.id);
        expect(repair.usage.dispatch.id).not.toBe(failed.repair.usage.dispatch.id);
        expect(good.repairReport?.phase).toBe('ready');
        expect(repair.flow.presented.candidate).toBe(candidateId('/sum.ts',correct));
        expect(repair.usage).toMatchObject({requests:1,dispatch:{number:1,status:'completed',outcome:'response',id:repair.capturedDispatch}});
        expect(repair.completed).toEqual([{path:'/sum.ts',content:correct}]);
        expect(await posts()-before).toBe(2);
        const command={op:'validate',token:good.repairToken,workspaceId:'sandbox_guarded-sum',snapshot:'s',
            workspaceFiles:files,repairPolicy:[{retry:false}],proposal:repair.completed,
            requirements:{requiredInteractionPaths:[],requiredTestRuns:[]},reviewRevision:repair.flow.presented.revision};
        for(const patch of [{reviewRevision:'stale'},{proposal:[{path:'/sum.ts',content:wrong}]},
            {workspaceFiles:files.filter(f=>f.path!=='/helper.ts')},
            {workspaceFiles:files.map(f=>f.path==='/helper.ts'?{...f,path:'/moved.ts'}:f)},
            {workspaceFiles:[...files,{path:'/mocks/new.ts',content:'export const expected = 0;'}]},
            {workspaceFiles:files.map(f=>f.path==='/sum.ts'?{...f,content:wrong}:f)}]){
            const result=await page.evaluate(data=>window.electron.aiCodingAgent.gatewayTask(data),{...command,...patch});
            expect(result.success).toBe(false);
        }
        expect(await page.evaluate(()=>window.__editorTestApi.getFileContent('/sum.ts'))).toBe(original);
    });
});

test('guarded plans cannot repair the expected value or its re-export',async()=>{
    await fixture(async({send,posts,app})=>{
        expect((await send('/sum.ts',correct,true,['/sum.ts','/helper.ts'])).success).toBe(false);
        expect((await send('/sum.test.ts',suite.replace('2,3','2,-3'),true)).success).toBe(false);
        expect((await send('/helper.ts','export const expected = -1;')).success).toBe(false);
        for(const [path,content] of [['/fixtures/expected.ts','export const expected = -1;'],['/helper.ts','export const expected = -1;']]){
            const result=await send(path,content,true);
            expect(result.error).toContain('Protected verification inputs');
            expect(result.success).toBe(false);
            expect(await posts()).toBe(0);
            expect(result.repairReport?.presented).toBeUndefined();
        }
        const fixed=await send('/sum.ts',correct,true);
        expect(fixed.repairReport?.phase).toBe('ready');
        const {repair}=await repairCheckpoint(app);
        expect(repair.history.best.files).toEqual([{path:'/sum.ts',content:correct}]);
        expect(repair.flow.presented.tests).toBe(repair.verification);
        expect(await posts()).toBe(1);
    });
});

for(const valid of [false,true]) test('direct Fix Review · '+(valid?'one approved edit':'failed behavior cannot apply'),async()=>{
    test.setTimeout(90000);
    await fixture(async({app,page,posts})=>{
        await app.evaluate((_,content)=>{globalThis.answer={path:'/sum.ts',content};},valid?correct:wrong);
        await expect.poll(()=>page.evaluate(()=>{
            const api=window.__editorTestApi;
            const active=api.getEditorLocation()?.uri;
            if (!active?.endsWith('/sum.ts')) api.openTabs([{id:'/sum.ts',active:true}]);
            return active;
        })).toMatch(/\/sum\.ts$/);
        const read=()=>page.evaluate(()=>window.__editorTestApi.getFileContent('/sum.ts'));
        const version=()=>page.evaluate(()=>window.__editorTestApi.getFileVersion('/sum.ts'));
        const before=await version();
        await page.getByRole('tab',{name:/AI Coding Assistant/}).click({modifiers:['Shift']});
        await page.locator('#action-select').selectOption('fix');
        await page.locator('#ai-change-mode').selectOption('review');
        await page.locator('#prompt-input').fill('Fix sum to return the sum of both inputs.');
        await page.getByRole('button',{name:'Submit',exact:true}).click();
        const apply=page.getByRole('button',{name:'Apply proposed changes',exact:true});
        const error=page.getByTestId('ai-coding-error');
        const review=page.getByRole('button',{name:'Review 1 file'});
        await expect(review.or(apply).or(error).first()).toBeVisible({timeout:30000});
        if(await review.isVisible()) await review.click();
        const checkpoint=await repairCheckpoint(app);
        const {flow,usage,history,verification}=checkpoint.repair;
        expect(usage.requests).toBe(1);
        expect(flow.phase).toBe(valid?'ready':'blocked');
        expect(checkpoint.repair.direct).toBe(true);
        expect(await read()).toBe(original);
        expect(await version()).toEqual(before);
        if(valid){
            await expect(page.getByRole('region',{name:'Proposed line changes'})).toContainText('a + b');
            // Solo mode binds this explicit Apply click to the presented revision.
            // The extra sharing dialog is only for routes that require it.
            await apply.click();
            await expect.poll(read,{timeout:25000}).toBe(correct);
            expect(await version()).toBe(before+1);
            await expect(apply).toHaveCount(0);
            expect(checkpoint.repair.flow.presented.candidate).toBe(candidateId('/sum.ts',correct));
        }else{
            expect(checkpoint.repair.history.attempts.at(-1).gates).toEqual(expect.arrayContaining([
                ['publishing','passed'],['tests','failed']]));
            expect(await version()).toBe(before);
            await expect(apply).toHaveCount(0);
            expect(checkpoint.repair.history.best).toBeNull();
        }
        expect(await posts()).toBe(1);
        const evidence={posts:await posts(),writes:(await version())-before,verification,dispatch:usage.dispatch,
            presented:flow.presented,rejected:flow.rejected,execution:history.attempts[0].executed};
        await recordEvidence(test.info(),evidence);
    });
});

test('linked checkpoint survives another task and a lost token',async()=>{
    test.setTimeout(90000);
    await fixture(async({send,posts,page,settings,app,root})=>{
        settings.set('ai.codingRecoveryLimits',{maxRequests:2});
        const submit=(issueAttempt,extra={})=>send('/sum.ts',correct,true,['/sum.ts'],{issueAttempt,...extra});
        const first=await submit('attempt-A');
        expect(first.error).toBeUndefined();
        const before=await repairCheckpoint(app);
        const second=await submit('attempt-B');
        expect(second.error).toBeUndefined();
        const again=await submit('attempt-A');
        console.log('Linked recovery',JSON.stringify({A:first.repairToken,B:second.repairToken,reopened:again.repairToken,
            posts:await posts(),dispatch:before.repair.usage.dispatch.id,candidate:before.repair.history.best.candidate}));
        expect(again.repairToken.id).toBe(first.repairToken.id);
        const after=savedTask(root,first.repairToken.id);
        expect(after.repair.history).toEqual(before.repair.history);
        expect(after.repair.usage).toEqual(before.repair.usage);
        expect(after.repair.usage).toMatchObject({requests:1,maxRequests:2});
        expect(again.repairReport.presented).toEqual(first.repairReport.presented);
        expect((await submit('attempt-A',{repairTask:{resume:first.repairToken}})).success).toBe(false);
        const retire=token=>page.evaluate(token=>window.electron.aiCodingAgent.gatewayTask({
            op:'retire',workspaceId:'sandbox_guarded-sum',issueAttempt:'attempt-A',token,
        }),token);
        const other=savedTask(root,second.repairToken.id);
        expect((await retire(first.repairToken)).success).toBe(false);
        expect((await retire(again.repairToken)).success).toBe(true);
        expect((await submit('attempt-A')).error).toMatch(/retired/);
        expect(savedTask(root,first.repairToken.id)).toMatchObject({retired:true,id:first.repairToken.id});
        expect(savedTask(root,second.repairToken.id)).toEqual(other);
        expect(await posts()).toBe(2);
        expect(await page.evaluate(()=>window.__editorTestApi.getFileContent('/sum.ts'))).toBe(original);
    });
});

test('gateway checkpoint operations require the owning editor generation',async()=>{
    await fixture(async({page,send,files,home,posts})=>{
        const result=await send('/sum.ts',correct);
        expect(result.error).toBeUndefined();
        const input={workspaceId:'sandbox_guarded-sum',workspaceFiles:files,snapshot:'s',repairPolicy:[{retry:false}]};
        const inspect=(window,data)=>window.evaluate(input=>window.electron.aiCodingAgent.gatewayTask({...input,op:'inspect'}),data);
        expect((await inspect(page,input)).value.id).toBe(result.repairToken.id);
        expect((await inspect(home,input)).success).toBe(false);
        const foreign={...input,workspaceId:'sandbox_other'};
        expect((await inspect(page,foreign)).success).toBe(false);
        const blocked=await page.evaluate(async data=>{
            const agent=window.electron.aiCodingAgent;
            return Promise.all([agent.gatewayTask({...data,op:'discard'}),agent.getGenerationCheckpoint(data),
                agent.discardGenerationCheckpoint({...data,id:null}),agent.planCode({...data,requestId:crypto.randomUUID(),
                    checkpointId:'lost',recoveryMode:'resume',prompt:'Resume generation'})]);
        },{...foreign,token:result.repairToken});
        expect(blocked.every(r=>r.success===false)).toBe(true);
        expect((await inspect(page,input)).value.id).toBe(result.repairToken.id);
        expect(await posts()).toBe(1);
    });
});

test('a fresh same-name workspace cannot recover or discard the preceding generation',async()=>{
    test.setTimeout(90000);
    await fixture(async({send,posts,files,restart,app,root})=>{
        const first=await send('/sum.ts',correct);
        const before=await repairCheckpoint(app);
        const page=await restart(true);
        const input={workspaceId:'sandbox_guarded-sum',workspaceFiles:files,snapshot:'s',repairPolicy:[{retry:false}]};
        const command=(op)=>page.evaluate(data=>window.electron.aiCodingAgent.gatewayTask(data),
            {...input,op,token:first.repairToken});
        expect(await command('inspect')).toMatchObject({success:true,value:null});
        expect((await command('resume')).success).toBe(false);
        await command('discard');
        expect(savedTask(root,before.id)).toEqual(before);
        expect(await posts()).toBe(0);
        const second=await send('/sum.ts',correct);
        expect(second.success).toBe(true);
        expect(second.repairToken.id).not.toBe(before.id);
        expect((await command('inspect')).value.id).toBe(second.repairToken.id);
        expect((await command('discard')).success).toBe(false);
        expect(savedTask(root,before.id)).toEqual(before);
        expect(await posts()).toBe(1);
        expect(await page.evaluate(()=>window.__editorTestApi.getFileContent('/sum.ts'))).toBe(original);
    });
});

test('a cancelled linked question survives B and a process restart without a new allowance',async()=>{
    test.setTimeout(90000);
    await fixture(async({send,posts,settings,root,restart,app})=>{
        settings.set('ai.codingRecoveryLimits',{maxRequests:2});
        const submit=(issueAttempt,decision)=>send('/sum.ts',correct,true,['/sum.ts'],{issueAttempt},decision);
        await submit('cancelled-A','cancel');
        const before=await repairCheckpoint(app);
        expect(before.repair.questions).toHaveLength(1);
        expect(before.repair.usage.requests).toBe(1);
        expect(before.answers).toEqual([]);
        const second=await submit('independent-B');
        expect(second.success).toBe(true);
        expect(await posts()).toBe(2);
        const page=await restart();
        expect(await posts()).toBe(0);
        const read=id=>savedTask(root,id);
        expect(read(before.id)).toEqual(before);
        const other=read(second.repairToken.id);
        const result=await submit('cancelled-A','answer');
        const after=read(before.id);
        console.log('Restart',JSON.stringify({attempt:after.repair.issueAttempt,id:after.id,B:other.id,
            first:before.repair.usage.dispatch.id,second:after.repair.usage.dispatch.id,
            requests:after.repair.usage.requests,limit:after.repair.usage.maxRequests,
            candidate:after.repair.history?.best?.candidate,attempts:after.repair.history?.total,error:result.error}));
        expect(result.error).toBeUndefined();
        expect(result.repairToken.id).toBe(before.id);
        expect(read(other.id)).toEqual(other);
        expect(after.answers).toEqual([{question:before.repair.questions[0].question,answer:'Detailed'}]);
        expect(after.repair.history.total).toBe(1);
        expect(after.repair.usage).toMatchObject({requests:2,maxRequests:2,dispatch:{number:2}});
        expect(await posts()).toBe(1);
        expect(await page.evaluate(()=>window.__editorTestApi.getFileContent('/sum.ts'))).toBe(original);
    });
});

test('uncertain last POST survives A to B to A and process restart without renewing admission',async()=>{
    test.setTimeout(90000);
    await fixture(async({app,posts,send,root,settings,restart})=>{
        settings.set('ai.codingRecoveryLimits',{maxRequests:1});
        await app.evaluate(()=>{
            const transport=globalThis.fetch;
            globalThis.fetch=async(url,init)=>{
                if(String(url).endsWith('/api/chat') && !globalThis.posts.length) {
                    globalThis.posts.push(init.method);
                    throw new TypeError('Scripted connection lost before response headers');
                }
                return transport(url,init);
            };
        });
        const submit=issueAttempt=>send('/sum.ts',correct,true,['/sum.ts'],{issueAttempt,repairPolicy:[{retry:true}]});
        const failed=await submit('uncertain-A');
        expect(failed.success).toBe(false);
        expect(await posts()).toBe(1);
        const first=await repairCheckpoint(app);
        expect(first.repair.usage).toMatchObject({requests:1,maxRequests:1,dispatch:{status:'uncertain'}});
        const b=await submit('independent-B');
        expect(b.success).toBe(true);
        expect(await posts()).toBe(2);
        const other=savedTask(root,b.repairToken.id);
        const page=await restart();
        for (let i=0;i<2;i++) {
            const result=await submit('uncertain-A');
            expect(result.repairToken.id).toBe(first.id);
            expect(result.error).toMatch(/may have been charged.*no authorized retry budget/i);
            const after=savedTask(root,first.id);
            expect(after.repair.usage).toEqual(first.repair.usage);
            expect(after.repair.history).toEqual(first.repair.history);
            expect(savedTask(root,other.id)).toEqual(other);
            expect(await posts()).toBe(0);
        }
        console.log('Uncertain recovery',JSON.stringify({A:first.id,B:other.id,dispatch:first.repair.usage.dispatch,
            Bcandidate:other.repair.history.best.candidate,requests:first.repair.usage.requests,limit:first.repair.usage.maxRequests}));
        expect(await page.evaluate(()=>window.__editorTestApi.getFileContent('/sum.ts'))).toBe(original);
    });
});
