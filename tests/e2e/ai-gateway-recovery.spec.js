const {repairCheckpoint,candidateId} = require('./helpers/repairCheckpoint');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

// Stub the network boundary only. Exercise the real plan handler, workspace
// owner, policy challenges, compiler, test runner, staging and issue controller.
for (const [mode,title] of [
    ['measured','measured retry survives redock and reload and requires explicit Resume and Apply'],
    ['measured-denied','measured retry stops on denied authorization'],
    ['measured-budget','measured retry stops on exhausted allowance'],
    ['measured-stale','measured retry stops on stale workspace'],
    ['pause-confirm','intentional Pause requires fresh confirmation to retry an uncertain POST'],
    ['pause-lost','intentional Pause preserves an uncertain POST and shows the exhausted allowance on Resume'],
    ['pause','intentional Pause retains each settled draft across detached Resume and editor reload'],
    ['lesson-drift','skill revision changed during generation cannot receive credit for a verified lesson'],
    ['lesson-steady','unchanged skill revision binds the dispatched response to the measured lesson'],
    ['lesson-accept','skill revision changed before acceptance cannot receive credit for a verified lesson'],
    ['questions','two linked decisions survive detaching before a single submission'],
    ['questions-pause','intentional Pause during a decision requires the outstanding scope answer on Resume'],
    ['questions-reload','a partial linked decision waits for explicit resume after renderer reload'],
    ['solo-diagnosis','solo diagnosis uses measured evidence and still requires Apply'],
    ['peer-diagnosis','independent diagnosis agrees and reviews the checked repair'],
    ['disagree-diagnosis','conflicting diagnosis pauses without editing the workspace'],
    ['lesson','verified normalization requires review, subscription and permission before transfer'],
    ['denied','a denied retry preserves the original and explains the required permission'],
    ['restore','a regressing retry restores a stronger candidate before review'],
    ['private','a weak visible pass still needs independent verification before Apply'],
    ['correct','one linked repair corrects a failing test before the developer applies it'],
    ['first-shape','a rejected first proposal earns one focused correction before review'],
    ['reject','a rejected correction preserves measured evidence without a proposal or another request'],
    ['cycle','changing wrong answers earn one distinct approach, then stop without writes'],
]) test(title, async () => {
    test.setTimeout(100000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir:true});
    try {
        await app.evaluate((_, scenario) => {
            globalThis.calls = [];
            globalThis.fetch = async (url,init) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities:['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models:[{name:'test-model'},{name:'local-peer'}]});
                if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected network request');
                if (/398273|Hidden matrix|Reference controls/.test(init.body)) throw Error('Private reference reached the provider');
                const focused = init.body.includes('Focused failure evidence');
                const diagnostic=init.body.includes('READ-ONLY REPAIR DIAGNOSIS');
                const review=init.body.includes('READ-ONLY REVIEW.');
                const advice=init.body.includes('Unverified hypothesis');
                const model=JSON.parse(init.body).model;
                if (diagnostic && /logic\.ts|export function|SKILL\.md|Addition incorrectly subtracts/.test(init.body))
                    throw Error('Extra workspace context reached diagnosis');
                globalThis.calls.push({focused,diagnostic,review,advice,model,bytes:Buffer.byteLength(init.body),
                    lesson:init.body.includes('String normalization. Trim outer whitespace'),
                    publicControl:init.body.includes('publicBaselineCheck'),
                    discarded:init.body.includes('discarded implementation'),
                    independent:init.body.includes('independent differential checks failed'),
                    shapeHint:init.body.includes('Return exactly two keys, path and lines'),
                    leaked:init.body.includes('never-replay-this-rejected-value'),
                    retry:init.body.includes('Local verification data for attempt'),
                    alternate:init.body.includes('materially different algorithm'),
                    input:init.body.includes('[2,3]')});
                if (scenario==='pause' || (['correct','lesson-drift','pause-confirm','pause-lost'].includes(scenario) && globalThis.calls.length===1)) {
                    await new Promise(resolve=>{globalThis.releaseFirstDraft=resolve;});
                }
                if (['pause-confirm','pause-lost'].includes(scenario) && globalThis.calls.length===1) throw new TypeError('Connection ended before headers');
                const content = scenario.startsWith('lesson') ? JSON.stringify({path:'/logic.ts',
                    content:(focused ? globalThis.fixtureSource.split('\n')[0] : globalThis.fixtureSource).replace('return value;', 'return value.trim().toLowerCase();')}) : diagnostic ? JSON.stringify({
                    causes:[{cause:'wrong operation',supports:['E1'],contradicts:[]}],uncertainty:'medium',
                    alternative:scenario==='disagree-diagnosis' && model==='local-peer' ? 'preserve inputs' : 'correct branch',
                    verify:{observation:'E1',expect:'pass',preserve:'all'},
                }) : review ? '{"findings":[]}' : JSON.stringify({path:'/logic.ts',content:(focused ? globalThis.fixtureSource.split('\n')[0] : globalThis.fixtureSource).replace('a - b',
                    scenario==='restore' ? ['b === 3 ? a + b : a - b','a * b','a + b'][globalThis.calls.length-1] :
                    scenario==='private' && globalThis.calls.length===1 ? 'a === 2 && b === 3 ? 5 : 0' :
                    scenario==='cycle' || (scenario.endsWith('diagnosis') && !advice) ? 'a * b + '+globalThis.calls.length : globalThis.calls.length === 1 ? 'a * b' : 'a + b') +
                    (scenario==='reject' && globalThis.calls.length > 1 ? '\nexport const outOfScope = true;' : '')});
                const reply=scenario.startsWith('measured') ? JSON.stringify({path:'/logic.ts',
                    content:(focused ? globalThis.fixtureSource.split('\n')[0] : globalThis.fixtureSource)
                        .replace('a <= 9','a <= '+(globalThis.calls.length===1 ? 13 : 16))}) :
                    scenario.startsWith('questions') && globalThis.calls.length===1 ?
                    JSON.stringify({developerDecisions:[
                        {question:'Which warning should the user see?',options:['Short','Detailed']},
                        {question:'Should we also update /render.tsx?',options:['Yes','No'],repairPathsByOption:[['/render.tsx'],[]]},
                    ]}) : scenario==='first-shape' && globalThis.calls.length===1
                    ? JSON.stringify({path:'/logic.ts',unexpected:'never-replay-this-rejected-value'})
                    : diagnostic && scenario==='solo-diagnosis' ? '\x60\x60\x60json\n'+content+'\n\x60\x60\x60' : content;
                const result = {model:'observed-local',message:{role:'assistant',content:reply},done:true,done_reason:'stop',prompt_eval_count:100,eval_count:40};
                return JSON.parse(init.body).stream ? new Response(JSON.stringify(result)+'\n',
                    {headers:{'content-type':'application/x-ndjson'}}) : Response.json(result);
            };
        },mode);
        const home = await app.firstWindow();
        await home.evaluate(() => window.electron.settings.ai.addAssistant({name:'Scripted API', provider:'ollama',
            purpose:'coding', model:'test-model', defaultThinkingMode:'off', apiKey:'',
            baseUrl:'http://127.0.0.1:11434', contextLength:65536}));
        const diagnosis=mode.endsWith('diagnosis');
        const peer=diagnosis && mode!=='solo-diagnosis';
        const policy=peer ? await home.evaluate(async()=>{
            const api=window.electron.settings.ai;
            await api.addAssistant({name:'Independent reviewer',provider:'ollama',purpose:'coding',model:'local-peer',
                defaultThinkingMode:'off',apiKey:'',baseUrl:'http://127.0.0.1:11434',contextLength:65536});
            const profiles=await api.getAssistants();
            return {mode:'reviewer',primary:profiles.find(a=>a.model==='test-model').id,
                secondary:profiles.find(a=>a.model==='local-peer').id};
        }) : {};
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name:'Checked addition',template:'utility'}));
        const editor = await opening;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/logic.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const lesson=mode.startsWith('lesson');
        const measured=mode.startsWith('measured');
        let assign,limit;
        if (measured || mode.startsWith('lesson-') || ['pause-lost','pause-confirm'].includes(mode)) {
            const Conf=require('node:module').createRequire(require.resolve('electron-store'))('conf').default;
            const settings=new Conf({cwd:await app.evaluate(({app})=>app.getPath('userData')),
                configName:'settings',encryptionKey:'FDO-APPLICATION'});
            const id=await home.evaluate(async()=>(await window.electron.settings.ai.getAssistants()).find(a=>a.name==='Scripted API').id);
            assign=revision=>settings.set('ai.codexSkills',[{id:'fixture',name:'normalize',
                description:'Synthetic guidance',enabled:true,assistantIds:[id],
                content:'---\nname: normalize\ndescription: Synthetic guidance\n---\nRevision '+revision}]);
            limit=maxRequests=>settings.set('ai.codingRecoveryLimits',{maxRequests});
            if (measured) limit(2);
            else if (lesson) assign('A');
            else settings.set('ai.codingRecoveryLimits',{maxRequests:mode==='pause-confirm' ? 2 : 1});
        }
        if (mode==='denied') policy.retry=false;
        const original = await editor.evaluate(({policy,diagnosis,lesson,restore,measured}) => {
            localStorage.setItem('fdo:assistant-policy:v1',JSON.stringify({retry:true,...policy}));
            const api = window.__editorTestApi;
            api.deleteFile('/SKILL.md');
            if (measured) {
                const source='export function add(a: number, b: number) { return a <= 9 ? a + b : 0; }\n'+api.getFileContent('/logic.ts');
                api.createFile('/logic.ts',source);
                api.createFile('/starter.test.ts',"import test from 'node:test';\nimport assert from 'node:assert/strict';\n"+
                    "import {add} from './logic';\n"+Array.from({length:16},(_,i)=>
                        "test('case "+i+"',()=>{const actual=add("+(i+1)+",1);assert.equal(actual,"+(i+2)+");});").join('\n'));
                api.createSnapshot();
                return source;
            }
            if (lesson) {
                const source='export function normalize(value: string) { return value; }\n'+api.getFileContent('/logic.ts');
                api.createFile('/logic.ts',source);
                api.createFile('/normalize.test.ts',"import test from 'node:test';\nimport assert from 'node:assert/strict';\n" +
                    "import {normalize} from './logic';\ntest('labels', () => assert.equal(normalize(' Hi '), 'hi'));");
                api.createSnapshot();
                return source;
            }
            const source = 'export function add(a: number, b: number) { return a - b; }\n' + api.getFileContent('/logic.ts');
            api.createFile('/logic.ts',source);
            api.createFile('/addition.test.ts',"import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n" +
                "import {add} from './logic';\ntest('addition', () => assert.equal(add(2, 3), 5));" +
                (restore ? "\ntest('other',()=>assert.equal(add(3, 2), 5));" : '') +
                (diagnosis || restore ? "\ntest('control', () => assert.equal(add(7, 0), 7));" : ''));
            api.createSnapshot();
            return source;
        },{policy,diagnosis,lesson,measured,restore:mode==='restore'});
        let contractPath;
        if (mode==='private' || lesson) {
            await editor.evaluate(async()=>{
                const memory=window.electron.aiCodingAgent.memory;
                const state=await memory({op:'read'});
                const active=await memory({op:'configure',enabled:true,token:state.token});
                await memory({op:'learning',enabled:true,token:active.token});
            });
            const {install}=require('../fixtures/plugin-issues/private-contracts.cjs');
            const root=await app.evaluate(({app})=>app.getPath('userData'));
            const workspace=await editor.evaluate(()=>window.__editorTestApi.getState().sandboxName);
            contractPath=install(root,workspace,lesson ? {version:1,source:'Hidden matrix',symbol:'normalize',path:'/logic.ts',seed:17,
                criteria:[{name:'Reference controls',kind:'differential',cases:[[["    TeST   ABC "],"test   abc"],[["   "],""]]}]} :
                {version:1,source:'Hidden matrix',symbol:'add',path:'/logic.ts',seed:17,
                criteria:[{name:'Reference controls',kind:'differential',cases:[[[398273,1],398274]]}]});
        }
        await app.evaluate((_, source) => { globalThis.fixtureSource = source; }, original);
        const read = () => editor.evaluate(() => window.__editorTestApi.getFileContent('/logic.ts'));
        const button = name => editor.getByRole('button',{name,exact:true}).first();
        await editor.getByRole('tab',{name:/^AI Coding Assistant/}).click({modifiers:['Shift']});
        if (measured || mode==='cycle' || mode==='restore' || mode==='questions-reload') {
            await editor.getByLabel('AI Coding Assistant appearance').selectOption(mode==='cycle'||mode==='measured'?'dark':'light');
        }
        await button('Issues').click();
        await button('New issue').click();
        await editor.getByLabel('Title',{exact:true}).fill(lesson ? 'Normalize labels' : 'Addition incorrectly subtracts');
        await editor.getByLabel('Acceptance criteria',{exact:true}).fill(lesson ? 'Trim outer spaces and lowercase labels.' : 'Add two numbers correctly.');
        const paths = editor.getByLabel('File paths',{exact:true});
        await paths.fill('logi');
        await editor.getByRole('option',{name:'logic.ts',exact:true}).click();
        await button('Save issue').click();
        await button('Open issue').click();
        await button('Ask AI to fix').click();
        await button('Review brief').click();
        const version=()=>editor.evaluate(()=>window.__editorTestApi.getFileVersion('/logic.ts'));
        let initial=await version();
        if (mode.startsWith('questions')) await editor.evaluate(()=>{
            window.electron.aiCodingAgent.on.streamDelta(message=>{
                if (message.type==='developer-decision') window.__questionBatch=message;
            });
        });
        // Act on the actual retry challenge before the editor answers it.
        if (measured) await editor.evaluate(()=>{
            const off=window.electron.aiCodingAgent.on.streamDelta(message=>{
                if (message.type!=='repair-guard' || message.action!=='retry') return;
                off();
                Array.from(document.querySelectorAll('[aria-label="Linked repair"] button'))
                    .find(node=>node.offsetWidth && node.textContent.trim()==='Pause').click();
            });
        });
        await button('Confirm linked task').click();
        if (mode==='correct') {
            // Hold the first response so the running repair cannot disappear
            // between measuring its action row and testing pointer access.
            await expect.poll(()=>app.evaluate(()=>typeof globalThis.releaseFirstDraft),{timeout:20000}).toBe('function');
            try {
                const card=editor.getByRole('region',{name:'Linked repair'});
                await expect(card.getByRole('button',{name:'Pause'})).toBeVisible();
                await expect(card).toContainText('Workspace unchanged');
                await expect(card).not.toContainText('Applied · verification pending');
                await expect(button('Jump to latest')).toHaveCount(0);
                await expect(editor.getByRole('status',{name:'Agent working'})).toHaveCount(0);
                for (const name of ['View execution','Pause','Stop','Back to issue #1']) {
                    await card.getByRole('button',{name,exact:true}).click({trial:true});
                }
                const expand=editor.locator('[data-assistant-layout]').first().getByRole('button',{name:'Expand',exact:true});
                if (await expand.isVisible()) await expand.click();
                await expect(card).toBeInViewport({ratio:0.99});
                await expect(button('Jump to latest')).toHaveCount(0);
                await card.screenshot({path:test.info().outputPath('running-repair.png'),scale:'css',animations:'disabled'});
            } finally {
                await app.evaluate(()=>globalThis.releaseFirstDraft());
            }
        }
        const issue = () => editor.evaluate(async () => (await window.electron.aiCodingAgent.pluginIssues({op:'list'})).issues[0]);
        if (mode==='lesson-drift') {
            await expect.poll(()=>app.evaluate(()=>typeof globalThis.releaseFirstDraft),{timeout:20000}).toBe('function');
            assign('B');
            await app.evaluate(()=>globalThis.releaseFirstDraft());
        }
        if (measured) {
            const card=page=>page.getByRole('region',{name:'Linked repair'});
            const posts=()=>app.evaluate(()=>globalThis.calls.length);
            const noReview=async()=>{
                await expect(button('Review changes')).toHaveCount(0);
                await expect(button('Apply proposed changes')).toHaveCount(0);
            };
            await expect.poll(async()=>(await issue()).status,{timeout:25000}).toBe('paused');
            const first=await repairCheckpoint(app);
            const {repair}=first;
            expect(repair.flow).toMatchObject({phase:'paused',remaining:3,pendingCorrection:repair.flow.presented.revision});
            expect(repair.history.total).toBe(1);
            expect(repair.usage.requests).toBe(1);
            expect(repair.history.best.files[0].content).toBe(original.replace('a <= 9','a <= 13'));
            await expect(card(editor)).toContainText('13 of 16 tests passing');
            expect(await read()).toBe(original);
            expect(await version()).toBe(initial);
            await noReview();
            if (mode==='measured') {
                const opened=app.waitForEvent('window');
                await button('Open assistant window').click();
                const companion=await opened;
                const win=await app.browserWindow(companion);
                await win.evaluate(window=>{
                    window.setContentSize(720,800);
                    window.webContents.setZoomFactor(2);
                });
                await expect.poll(()=>companion.evaluate(()=>window.innerWidth)).toBe(360);
                await expect(card(companion)).toContainText('13 of 16 tests passing');
                await expect(card(companion).getByRole('button',{name:'Resume'})).toBeEnabled();
                expect(await card(companion).evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
                await companion.getByRole('button',{name:'Return to editor'}).click();
                await editor.reload();
                await editor.waitForFunction(()=>window.__editorTestApi?.getState().nodeModulesLoading===false);
                await editor.getByRole('tab',{name:/^AI Coding Assistant/}).click({modifiers:['Shift']});
                await editor.getByRole('button',{name:/Repair #1/}).first().click();
                await expect(card(editor)).toContainText('13 of 16 tests passing');
            }
            if (mode==='measured-budget') limit(1);
            if (mode==='measured-denied') await editor.evaluate(()=>{
                const agent=window.electron.aiCodingAgent;
                agent.on.streamDelta(({type,action,requestId,nonce})=>{
                    if (type==='repair-guard' && action==='retry')
                        agent.gatewayTask({op:'confirmRepairStep',requestId,nonce,valid:false});
                });
            });
            const current=mode==='measured-stale' ? original+' ' : original;
            if (current!==original) await editor.evaluate(source=>window.__editorTestApi.createFile('/logic.ts',source),current);
            await noReview();
            expect(await repairCheckpoint(app)).toEqual(first);
            expect(await posts()).toBe(1);
            initial=await version();
            await card(editor).getByRole('button',{name:'Resume'}).press('Enter');
            if (mode==='measured') {
                await expect.poll(async()=>(await issue()).status,{timeout:25000}).toBe('needs_review');
                if (!await button('Apply proposed changes').isVisible()) await button('Review changes').click();
                await expect(button('Apply proposed changes')).toBeEnabled();
            } else {
                await expect(card(editor)).toContainText(/fresh brief/i,{timeout:20000});
                await expect(button('Resume')).toHaveCount(0);
                await noReview();
            }
            const final=await repairCheckpoint(app);
            expect(final.id).toBe(first.id);
            expect(final.repair.history.attempts[0]).toEqual(repair.history.attempts[0]);
            expect(final.repair.usage.requests).toBe(mode==='measured'?2:1);
            expect(await posts()).toBe(final.repair.usage.requests);
            expect(await version()).toBe(initial);
            expect(await read()).toBe(current);
            if (mode==='measured') {
                expect(final.repair.flow.phase).toBe('ready');
                expect(final.repair.history.attempts.map(row=>row.response.id)).toEqual(
                    [repair,final.repair].map(state=>state.usage.dispatch.id));
                await button('Apply proposed changes').click();
                await expect.poll(read,{timeout:20000}).toBe(original.replace('a <= 9','a <= 16'));
                expect(await version()).toBe(initial+1);
            } else if (mode==='measured-stale') expect(final).toEqual(first);
            else expect(final.repair.flow.reason).toBe(mode==='measured-budget'?'budget':'permission');
            const passed=final.repair.history.attempts.map(row=>row.executed.filter(([,ok])=>ok).length);
            expect(passed).toEqual(mode==='measured'?[13,16]:[13]);
            console.log('Measured retry',JSON.stringify({mode,id:first.id,sequence:[first.sequence,final.sequence],
                revisions:[repair,final.repair].map(state=>state.flow.presented.revision),phase:final.repair.flow.phase,
                reason:final.repair.flow.reason,passed,posts:await posts(),writes:(await version())-initial}));
            return;
        }
        if (mode.startsWith('pause')) {
            const card=page=>page.getByRole('region',{name:'Linked repair'});
            const pause=async (page,number)=>{
                await expect.poll(()=>app.evaluate(()=>typeof globalThis.releaseFirstDraft),{timeout:20000}).toBe('function');
                try { await card(page).getByRole('button',{name:'Pause',exact:true}).click(); }
                finally { await app.evaluate(()=>{globalThis.releaseFirstDraft();delete globalThis.releaseFirstDraft;}); }
                await expect.poll(async()=>(await issue()).status,{timeout:15000}).toBe('paused');
                const saved=await repairCheckpoint(app);
                const {repair}=saved;
                console.log('Settled pause',JSON.stringify({id:saved.id,attempt:repair.issueAttempt,
                    status:(await issue()).attempts.at(-1).status,requests:repair.usage.requests,
                    limit:repair.usage.maxRequests,dispatch:repair.usage.dispatch.id,outcome:repair.usage.dispatch.outcome,
                    staged:repair.flow.stagedRevision,history:repair.history?.total || 0,reason:repair.flow.reason}));
                expect((await issue()).attempts.at(-1).status).toBe('paused');
                if (mode!=='pause') {
                    expect(repair.flow).toMatchObject({phase:'paused',reason:'intentional'});
                    expect(repair.usage.dispatch).toMatchObject({number:1,status:'uncertain'});
                    return saved;
                }
                expect(repair.usage.dispatch).toMatchObject({status:'completed',outcome:'response',number});
                expect(repair.flow.response.id).toBe(repair.usage.dispatch.id);
                expect(repair.flow.staged).toHaveLength(1);
                expect(await app.evaluate(()=>globalThis.calls.length)).toBe(number);
                expect(await read()).toBe(original);
                await expect(card(page)).toContainText('Draft saved for validation');
                await card(page).getByRole('button',{name:'Resume'}).click({trial:true});
                const expand=page.locator('[data-assistant-layout]').first().getByRole('button',{name:'Expand',exact:true});
                if (page===editor && await expand.isVisible()) await expand.click();
                await expect(card(page)).toBeInViewport({ratio:0.99});
                await card(page).screenshot({path:test.info().outputPath('paused-'+number+'.png'),scale:'css',animations:'disabled'});
                return saved;
            };
            const first=await pause(editor,1);
            if (mode!=='pause') {
                await app.evaluate(({dialog})=>{
                    globalThis.confirmations=[];
                    dialog.showMessageBox=async (...args)=>{
                        globalThis.confirmations.push(args.at(-1).buttons);
                        return {response:globalThis.confirmations.length===1 ? 0 : 1};
                    };
                });
                const resume=()=>card(editor).getByRole('button',{name:'Resume'}).click();
                await resume();
                await expect(card(editor)).toContainText(mode==='pause-lost' ?
                    'No authorized retry budget remains' : 'Resume and confirm before sending another request');
                await expect.poll(async()=>(await issue()).attempts.at(-1).status).toBe('paused');
                const saved=await repairCheckpoint(app);
                expect(saved.id).toBe(first.id);
                expect(saved.repair.usage.dispatch).toEqual(first.repair.usage.dispatch);
                expect(saved.repair.usage.requests).toBe(1);
                expect(await app.evaluate(()=>globalThis.calls.length)).toBe(1);
                const buttons=['Keep paused','Send a new request'];
                expect(await app.evaluate(()=>globalThis.confirmations)).toEqual(mode==='pause-lost' ? [] : [buttons]);
                if (mode==='pause-confirm') {
                    await resume();
                    await expect.poll(async()=>(await issue()).status,{timeout:20000}).toBe('needs_review');
                    const final=await repairCheckpoint(app);
                    expect(final.id).toBe(first.id);
                    expect(final.repair.usage).toMatchObject({requests:2,maxRequests:2,dispatch:{number:2,outcome:'response'}});
                    expect(final.repair.usage.dispatch.id).not.toBe(first.repair.usage.dispatch.id);
                    expect(final.repair.history.total).toBe(1);
                    expect(await app.evaluate(()=>globalThis.calls.length)).toBe(2);
                    expect(await app.evaluate(()=>globalThis.confirmations)).toEqual([buttons,buttons]);
                    console.log('Confirmed retry',JSON.stringify({id:final.id,dispatch:final.repair.usage.dispatch.id,
                        candidate:final.repair.history.best.candidate,requests:final.repair.usage.requests}));
                }
                expect(await version()).toBe(initial);
                expect(await read()).toBe(original);
                return;
            }
            const opening=app.waitForEvent('window');
            await button('Open assistant window').click();
            const companion=await opening;
            await card(companion).getByRole('button',{name:'Resume'}).press('Enter');
            const second=await pause(companion,2);
            expect(second.id).toBe(first.id);
            expect(second.repair.history.total).toBe(1);
            expect(await version()).toBe(initial);
            await companion.getByRole('button',{name:'Return to editor'}).click();
            await editor.reload();
            await editor.waitForFunction(()=>window.__editorTestApi?.getState().nodeModulesLoading===false);
            await editor.getByRole('tab',{name:/^AI Coding Assistant/}).click({modifiers:['Shift']});
            await editor.getByRole('button',{name:/Repair #1/}).first().click();
            await expect(card(editor)).toContainText('Repair paused');
            expect(await repairCheckpoint(app)).toEqual(second);
            initial=await version();
            await card(editor).getByRole('button',{name:'Resume'}).click();
            await expect.poll(async()=>(await issue()).status,{timeout:25000}).toBe('needs_review');
            const final=await repairCheckpoint(app);
            expect(final.id).toBe(first.id);
            expect(final.repair.history.total).toBe(2);
            expect(final.repair.history.attempts.map(row=>row.response.id)).toEqual(
                [first,second].map(row=>row.repair.usage.dispatch.id));
            expect(final.repair.usage.requests).toBe(2);
            expect(await app.evaluate(()=>globalThis.calls.length)).toBe(2);
            expect(await version()).toBe(initial);
            expect(await read()).toBe(original);
            console.log('Resumed review',JSON.stringify({task:(await issue()).attempts.at(-1).taskId,
                candidate:final.repair.history.best.candidate,revision:final.repair.flow.presented.revision}));
            return;
        }
        if (mode.startsWith('questions')) {
            const first=editor.getByRole('group',{name:'Repair decision'});
            await expect(first).toContainText('Question 1 of 2');
            await first.getByRole('button',{name:'Detailed'}).click();
            await first.getByRole('button',{name:'Next question'}).click();
            await expect(first).toContainText('Question 2 of 2');
            const rejected=await editor.evaluate(async()=>{
                const {requestId,decisionId,questionIds}=window.__questionBatch;
                const product={id:questionIds[0],option:1,answer:'Detailed',paths:[]};
                const permission={id:questionIds[1],option:0,answer:'Yes',paths:['/render.tsx']};
                const submit=selections=>window.electron.aiCodingAgent.answerDecision({
                    requestId,decisionId,answers:selections.map(item=>item.answer),selections});
                return Promise.all([submit([product]),submit([permission,product]),
                    submit([product,{...permission,paths:[]}]),submit([product,{...permission,option:1}])]);
            });
            expect(rejected.every(result=>!result.success)).toBe(true);
            const saved=await repairCheckpoint(app);
            expect(saved.answers).toEqual([]);
            expect(saved.repair.questions).toHaveLength(2);
            expect(saved.repair.usage.requests).toBe(1);
            if (mode==='questions-pause') {
                await editor.getByRole('region',{name:'Linked repair'}).getByRole('button',{name:'Pause',exact:true}).click();
                await expect.poll(async()=>(await issue()).attempts.at(-1).status).toBe('paused');
                const paused=await repairCheckpoint(app);
                expect(paused.id).toBe(saved.id);
                expect(paused.repair.flow).toMatchObject({phase:'paused',reason:'intentional'});
                expect(paused.repair.questions).toEqual(saved.repair.questions);
                expect(paused.repair.usage.dispatch).toEqual(saved.repair.usage.dispatch);
                await button('Resume').click();
                await expect(first).toContainText('Question 2 of 2');
                await expect(first).toContainText('Detailed');
            }
            if (mode==='questions-reload') {
                await editor.reload();
                await editor.waitForFunction(()=>window.__editorTestApi?.getState().nodeModulesLoading===false);
                await editor.getByRole('tab',{name:/^AI Coding Assistant/}).click({modifiers:['Shift']});
                await editor.getByRole('button',{name:/Repair #1/}).first().click();
                expect(await read()).toBe(original);
                initial=await version();
                expect(await app.evaluate(()=>globalThis.calls.length)).toBe(1);
                await button('Resume').click();
                await expect(first).toContainText('Question 2 of 2',{timeout:12000});
                await expect(first).toContainText('Detailed');
            }
            const opened=app.waitForEvent('window');
            await button('Open assistant window').click();
            const companion=await opened;
            const second=companion.getByRole('group',{name:'Repair decision'});
            await expect(second).toContainText('Question 2 of 2');
            if (mode==='questions-reload') {
                const win=await app.browserWindow(companion);
                await win.evaluate(window=>{
                    window.setContentSize(720,800);
                    window.webContents.setZoomFactor(2);
                });
                await expect.poll(()=>companion.evaluate(()=>window.innerWidth)).toBe(360);
            }
            await second.getByRole('button',{name:'Yes',exact:true}).press('Enter');
            await expect(second.getByRole('checkbox')).toHaveAccessibleName('Also allow repairs to /render.tsx');
            await expect(second.getByRole('button',{name:'Submit answers'})).toBeDisabled();
            expect(await second.evaluate(node=>{
                const bounds=node.getBoundingClientRect();
                return bounds.left>=0 && bounds.right<=innerWidth+1 && node.scrollWidth<=node.clientWidth+1;
            })).toBe(true);
            await companion.screenshot({path:test.info().outputPath('pending-scope.png')});
            await second.getByRole('button',{name:'No',exact:true}).press('Space');
            expect(await app.evaluate(()=>globalThis.calls.length)).toBe(1);
            await second.getByRole('button',{name:'Submit answers'}).press('Enter');
            await expect.poll(async () => (await issue()).status,{timeout:30000}).toBe('needs_review');
            const completed=await repairCheckpoint(app);
            const linked=(await issue()).attempts.at(-1);
            expect(linked.id).toBe(completed.repair.issueAttempt);
            console.log('Linked decisions',JSON.stringify({task:linked.taskId,attempt:completed.repair.issueAttempt,id:completed.id,
                answers:completed.answers.map(entry=>entry.answer),candidate:completed.repair.history.best.candidate,
                requests:completed.repair.usage.requests,paths:completed.repair.paths}));
            expect(completed.id).toBe(saved.id);
            expect(completed.answers).toEqual([{question:saved.repair.questions[0].question,answer:'Detailed'},
                {question:saved.repair.questions[1].question,answer:'No'}]);
            expect(completed.repair.paths).toEqual(['/logic.ts']);
            expect(completed.repair.usage.requests).toBe(2);
            expect(await app.evaluate(()=>globalThis.calls.length)).toBe(2);
            expect(await version()).toBe(initial);
            return;
        }
        const noDraft = {'disagree-diagnosis':'diagnosis',denied:'checks',reject:'rejected',cycle:'repeat'}[mode];
        await expect.poll(async () => (await issue()).status,{timeout:40000}).toBe(noDraft ? 'paused' : 'needs_review');
        if (noDraft) {
            const {repair}=await repairCheckpoint(app);
            const attempts=repair.history.attempts;
            expect(repair).toMatchObject({completed:[],applying:false,history:{best:null,reference:null},
                flow:{phase:diagnosis?'paused':'blocked',reason:noDraft,rolledBack:true,
                    rejected:{candidate:attempts.at(-1).candidate}}});
            expect(repair.flow.presented).toBeUndefined();
            const expressions=diagnosis ? ['a * b + 1','a * b + 2'] :
                mode==='cycle' ? ['a * b + 1','a * b + 2','a * b + 3'] : ['a * b'];
            expect(attempts.map(row=>row.candidate)).toEqual(expressions.map(expression=>
                candidateId('/logic.ts',original.replace('a - b',expression))));
            expect(repair.usage.requests).toBe((await app.evaluate(()=>globalThis.calls)).length);
            expect(attempts.map(row=>[row.verdict,row.executed.filter(([,ok])=>ok).length,row.executed.length]))
                .toEqual(Array(mode==='cycle'?3:diagnosis?2:1).fill(diagnosis?['regressed',3,5]:['unchanged',3,4]));
            expect((await issue()).attempts.at(-1)).toMatchObject({status:'failed'});
            expect(await read()).toBe(original);
            expect(await version()).toBe(initial);
            await expect(button('Resume')).toHaveCount(0);
            await expect(button('Review changes')).toHaveCount(0);
            await expect(button('Apply proposed changes')).toHaveCount(0);
        } else if (!await button('Apply proposed changes').isVisible()) await button('Review changes').click();
        const capture=async (element,name)=>{
            const surface=editor.locator('[data-assistant-layout]').first();
            const expand=surface.getByRole('button',{name:'Expand',exact:true});
            if (await expand.isVisible()) await expand.click();
            await expect(element).toBeVisible();
            await expect(surface).toHaveAttribute('data-assistant-layout','expanded');
            const attempt=name==='changed-strategy' ? 'Attempt 2 · Change approach' :
                name==='restored-candidate' ? 'Return to saved draft' : null;
            if (attempt) {
                const step=element.getByText(attempt).locator('..');
                await step.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
                await expect(step).toBeInViewport({ratio:0.9});
            } else await element.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
            const workspace=surface.locator('..');
            await expect.poll(async()=> (await workspace.boundingBox()).height).toBeGreaterThan(300);
            await workspace.screenshot({path:test.info().outputPath(name+'.png'),scale:'css',animations:'disabled'});
        };
        const execution=async()=>{
            await button('Conversation').click();
            const card=editor.getByRole('region',{name:'Linked repair'});
            await expect(card).toHaveCount(1);
            const open=card.getByRole('button',{name:'View execution'});
            await open.focus();
            await open.press('Enter');
            await expect(button('Back to conversation')).toBeFocused();
            const timeline=editor.getByRole('region',{name:'Agent execution'});
            await expect(timeline.getByRole('list',{name:'Repair decisions'})).toBeVisible();
            await expect(timeline).toContainText('Responding model · observed-local');
            return timeline;
        };
        if (noDraft) {
            const timeline=await execution();
            await expect(timeline).toContainText('Original workspace retained');
            await expect(timeline).toContainText('Discarded draft');
            await expect(button('Apply proposed changes')).toHaveCount(0);
        }
        if (mode==='denied' || mode==='restore') {
            const denied=mode==='denied';
            if (!denied) await expect(button('Apply proposed changes')).toBeEnabled();
            else await expect(editor.getByRole('region',{name:'Agent execution'})).toContainText('Retry permission was not granted');
            const timeline=denied ? editor.getByRole('region',{name:'Agent execution'}) : await execution();
            await expect(timeline).toContainText(denied ? 'Automatic recovery is unavailable' : 'Discarded draft');
            if (!denied) await expect(timeline).toContainText('Return to saved draft');
            await capture(timeline,denied ? 'denied-permission' : 'restored-candidate');
            await button('Back to conversation').press('Enter');
            await expect(button('View execution')).toBeFocused();
            expect(await read()).toBe(original);
            if (denied) {
                await editor.evaluate(async()=>{
                    const memory=window.electron.aiCodingAgent.memory;
                    const state=await memory({op:'read'});
                    const result=await memory({op:'configure',enabled:true,token:state.token});
                    await memory({op:'learning',enabled:false,token:result.token});
                });
                await button('Memory & Knowledge').click();
                const section=editor.getByLabel('Knowledge section',{exact:true});
                if (await section.isVisible()) await section.selectOption('analytics');
                else await button('Learning analytics').click();
                await capture(editor.getByText('Repair learning is off',{exact:true}),'disabled-learning');
            } else {
                await button('View execution').press('Enter');
                await button('Back to issue #1').press('Enter');
                await expect(editor.locator('[aria-label="Issue 1"][tabindex="-1"]')).toBeFocused();
            }
            expect(await app.evaluate(()=>globalThis.calls.length)).toBe(denied ? 1 : 3);
            return;
        }
        if (lesson) {
            const generated=await repairCheckpoint(app);
            if (mode==='lesson-accept') assign('B');
            expect(await version()).toBe(initial);
            await expect(button('Apply proposed changes')).toBeEnabled();
            await button('Apply proposed changes').click();
            await expect.poll(read,{timeout:20000}).toBe(original.replace('return value;', 'return value.trim().toLowerCase();'));
            const checks=editor.getByLabel(/Manual check for/);
            await expect(checks.first()).toBeEnabled();
            for (let i=0;i<await checks.count();i++) {
                await checks.nth(i).fill('Confirmed normalized labels.');
                await editor.getByRole('button',{name:'Record manual check',exact:true}).nth(i).click();
            }
            await button('Confirm expected behavior').click();
            await expect(button('Verify and close')).toBeEnabled();
            await button('Verify and close').click();
            await expect(button('Reopen issue')).toBeVisible();
            if (assign) {
                const entries=await editor.evaluate(async()=>(await window.electron.aiCodingAgent.memory({op:'read'})).entries);
                const outcome=entries.map(item=>item.history.at(-1).outcome).find(o=>o?.issue);
                expect(outcome.issue.attempt).toBe((await issue()).attempts.at(-1).id);
                const {history,usage,flow}=generated.repair;
                const digest=value=>require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
                const skills=usage.dispatch.generation.skills;
                console.log('Generated lesson',JSON.stringify({mode,id:generated.id,attempt:outcome.issue.attempt,
                    dispatch:usage.dispatch.id,candidate:history.best.candidate,skills,accepted:digest(outcome.dependencies.skills),
                    proof:!!outcome.verifiedRepair,writes:(await version())-initial,requests:usage.requests}));
                expect(await version()).toBe(initial+1);
                expect(flow.presented.response.generation.skills).toBe(skills);
                if (mode==='lesson-steady') {
                    expect(outcome.verifiedRepair.generation).toEqual({skills,dispatch:usage.dispatch.id,
                        candidate:history.best.candidate,review:flow.presented.revision});
                    expect(digest(outcome.dependencies.skills)).toBe(skills);
                    // Same policy and current editor files as the issue projection.
                    // The independent receipt expires when its issue reopens.
                    const {resolveSettings}=require('../../src/components/editor/utils/assistantPolicy');
                    const repairPolicy=[resolveSettings([{retry:true},{},{}])];
                    const inspect=()=>editor.evaluate(repairPolicy=>{
                        const api=window.__editorTestApi;
                        const files=api.getState().filesKeys.filter(p=>p.startsWith('/') && !/^\/(node_modules|dist)\//.test(p))
                            .map(path=>({path,content:api.getFileContent(path)})).filter(f=>typeof f.content==='string');
                        return window.electron.aiCodingAgent.memory({op:'memoryEvolution',files,repairPolicy});
                    },repairPolicy);
                    expect(digest(repairPolicy)).toBe(outcome.verifiedRepair.policy);
                    const current=await inspect();
                    expect(current).toMatchObject({version:1,evaluations:[{revalidation:'confirmed'}],
                        candidates:[{operation:'normalization',included:false,threshold:3,cases:[{id:entries[0].id}]}]});
                    expect(outcome.lineage).toMatchObject({complete:true,edges:[]});
                    expect(current.candidates[0].versions).toMatchObject([{sdk:outcome.sdk,
                        sdkVersion:expect.stringMatching(/^\d+\.\d+\.\d+/),model:null}]);
                    expect(current.candidates[0].roots).toEqual(current.candidates[0].cases);
                    expect(current.candidates[0].validations).toHaveLength(1);
                    expect(JSON.stringify(current)).not.toMatch(/Hidden matrix|Reference controls|logic\.ts|normalize\.test\.ts/);
                    await button('Reopen issue').click();
                    await expect.poll(async()=>(await issue()).status).toBe('open');
                    expect(await inspect()).toMatchObject({evaluations:[{revalidation:'unresolved'}],
                        candidates:[{id:current.candidates[0].id,included:false,roots:[],validations:[]}]});
                    expect(await version()).toBe(initial+1);
                } else {
                    expect(digest(outcome.dependencies.skills)).not.toBe(skills);
                    expect(outcome.verifiedRepair).toBeUndefined();
                }
                expect(await app.evaluate(()=>globalThis.calls.length)).toBe(1);
                return;
            }
            await button('Memory & Knowledge').click();
            const section=editor.getByLabel('Knowledge section',{exact:true});
            if (await section.isVisible()) await section.selectOption('inbox');
            else await editor.getByRole('button',{name:/^Review inbox/}).click();
            const evidence=editor.getByRole('region',{name:'Plugin repair evidence'});
            await expect(evidence).toContainText('1 engineering lesson awaiting review');
            await evidence.getByRole('button',{name:/Issue #1 · Verified repair/}).click();
            const panel=editor.getByRole('region',{name:'Verified engineering lesson'});
            await expect(panel).toContainText('String normalization');
            await expect(panel).not.toContainText('Hidden matrix');
            await panel.evaluate(node=>node.scrollIntoView({block:'start'}));
            await editor.screenshot({path:test.info().outputPath('verified-lesson.png'),scale:'css'});
            await button('Approve locally').click();
            await expect(button('Review broader reuse')).toBeVisible();
            await button('Review broader reuse').click();
            const audience=panel.getByRole('combobox',{name:'Audience'});
            await expect(audience).toHaveValue('Private');
            await audience.selectOption('FinOps');
            await button('Preview exact guidance').click();
            await button('Approve sharing').click();
            const shared=editor.getByRole('button',{name:/Shared on this device/});
            await expect(shared).toBeVisible();
            await shared.click();
            await expect(button('Withdraw sharing')).toBeVisible();
            // A different workspace subscribes to this domain. Match the exact
            // public source, tests and independent suite, then ask before send.
            const second=app.waitForEvent('window');
            await home.evaluate(()=>window.electron.system.openEditorWindow({name:'Label formatting',template:'utility'}));
            const target=await second;
            await target.waitForFunction(()=>window.__editorTestApi?.getState().workspaceTreeIds.includes('/logic.ts') &&
                window.__editorTestApi.getState().nodeModulesLoading===false);
            const testSource=await editor.evaluate(()=>window.__editorTestApi.getFileContent('/normalize.test.ts'));
            const guide=await editor.evaluate(()=>window.__editorTestApi.getFileContent('/AGENTS.md'));
            const targetName=await target.evaluate(async({original,testSource,guide})=>{
                const api=window.__editorTestApi;
                api.deleteFile('/SKILL.md');
                api.createFile('/AGENTS.md',guide);
                api.createFile('/logic.ts',original);
                api.createFile('/normalize.test.ts',testSource);
                api.createSnapshot();
                const memory=window.electron.aiCodingAgent.memory;
                for (const command of [{op:'configure',enabled:true},{op:'learning',enabled:true},{op:'subscribe',audiences:['FinOps']}]) {
                    const result=await memory({...command,token:(await memory({op:'read'})).token});
                    if (result.error) throw Error(result.error);
                }
                return api.getState().sandboxName;
            },{original,testSource,guide});
            const {install}=require('../fixtures/plugin-issues/private-contracts.cjs');
            install(await app.evaluate(({app})=>app.getPath('userData')),targetName,
                JSON.parse(require('node:fs').readFileSync(contractPath,'utf8')));
            const choose=name=>target.getByRole('button',{name,exact:true}).first().click();
            await target.getByRole('tab',{name:/^AI Coding Assistant/}).click({modifiers:['Shift']});
            await choose('Issues');
            await choose('New issue');
            await target.getByLabel('Title',{exact:true}).fill('Normalize new labels');
            await target.getByLabel('Acceptance criteria',{exact:true}).fill('Lowercase and trim labels.');
            await target.getByLabel('File paths',{exact:true}).fill('logic.ts');
            for (const name of ['Save issue','Open issue','Ask AI to fix','Review brief','Confirm linked task']) await choose(name);
            const consent=target.getByRole('dialog',{name:'Share a library lesson?'});
            const preview=consent.getByRole('region',{name:'Reference preview'});
            await expect(preview).toContainText('String normalization',{timeout:10000});
            await expect(preview).not.toContainText('Hidden matrix');
            await expect(preview).not.toContainText('normalize.test.ts');
            await expect.poll(()=>preview.evaluate(node=>node.nextElementSibling.getBoundingClientRect().top-
                node.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(8);
            await expect(target.getByTestId('ai-agent-status-popover')).toBeHidden();
            await expect(target.getByTestId('ai-agent-status-trigger')).toBeDisabled();
            await target.screenshot({path:test.info().outputPath('lesson-consent.png'),scale:'css'});
            expect(await app.evaluate(()=>globalThis.calls.map(row=>row.lesson))).toEqual([false]);
            await consent.getByRole('button',{name:/Share this reference/}).click();
            await expect.poll(()=>app.evaluate(()=>globalThis.calls.map(row=>row.lesson))).toEqual([false,true]);
            await expect.poll(async()=>target.evaluate(async()=>
                (await window.electron.aiCodingAgent.pluginIssues({op:'list'})).issues[0].status),
                {timeout:20000}).toBe('needs_review');
            const apply=target.getByRole('button',{name:'Apply proposed changes',exact:true}).first();
            if (!await apply.isVisible()) await choose('Review changes');
            await expect(apply).toBeEnabled();
            expect(await target.evaluate(()=>window.__editorTestApi.getFileContent('/logic.ts'))).toBe(original);
            await editor.bringToFront();
            await button('Withdraw sharing').click();
            await expect(button('Review broader reuse')).toBeVisible();
            expect(await app.evaluate(()=>globalThis.calls)).toHaveLength(2);
            return;
        }
        if (diagnosis) {
            const blocked=mode==='disagree-diagnosis';
            if (!blocked) await editor.getByText('Validated proposal · ready for review').click();
            const detail=button('Targeted diagnosis');
            if (await detail.getAttribute('aria-expanded')!=='true') await detail.click();
            const receipt=editor.getByRole('list',{name:'Diagnostic requests'});
            await expect(receipt).toContainText('Primary · ollama · test-model');
            await expect(receipt).toContainText('Request 3');
            if (peer) await expect(receipt).toContainText('Reviewer · ollama · local-peer');
            const requests=await app.evaluate(()=>globalThis.calls);
            expect(requests.filter(r=>r.diagnostic).map(r=>r.model)).toEqual(peer ? ['test-model','local-peer'] : ['test-model']);
            expect(requests).toHaveLength(blocked ? 4 : peer ? 6 : 4);
            expect(await read()).toBe(original);
            if (blocked) {
                await expect(editor.getByText(/assistants disagreed.*Clarify the expected behavior/)).toBeVisible();
                await expect(button('Request changes')).toHaveCount(0);
                await capture(editor.getByRole('region',{name:'Agent execution'}),'paused-retry');
                await button('Back to issue #1').click();
                await button('Start fresh brief').click();
                await expect(button('Review brief')).toBeVisible();
                expect(await version()).toBe(initial);
                expect(await app.evaluate(()=>globalThis.calls.length)).toBe(4);
            } else {
                expect(requests.find(r=>!r.review && r.advice)?.model).toBe('test-model');
                if (peer) expect(requests.at(-1)).toMatchObject({review:true,model:'local-peer'});
                await expect(button('Apply proposed changes')).toBeEnabled();
            }
            return;
        }
        if (mode==='cycle') {
            const history = editor.getByRole('list',{name:'Repair decisions'});
            await expect(history).toContainText('Attempt 2 · Change approach');
            await expect(history).toContainText('Attempt 3 · Stop recovery');
            await expect(history).toContainText('The same checks still fail');
            await capture(editor.getByRole('region',{name:'Agent execution'}),'changed-strategy');
            const popout=app.waitForEvent('window');
            await button('Open assistant window').click();
            const companion=await popout;
            const monitor=editor.getByRole('region',{name:'Task monitor'});
            await expect(monitor).toBeVisible();
            await monitor.screenshot({path:test.info().outputPath('repair-monitor.png'),scale:'css'});
            await expect(companion.getByRole('list',{name:'Repair decisions'})).toContainText('Change approach');
            await companion.getByRole('button',{name:'Back to conversation'}).click();
            const card=companion.getByRole('region',{name:'Linked repair'});
            await expect(card).toHaveCount(1);
            await expect(card.getByRole('button',{name:'View execution'})).toBeFocused();
            await expect(companion.locator('#prompt-input')).toHaveValue('');
            await expect(companion.getByText('Ready for review',{exact:true})).toHaveCount(0);
            await expect(companion.getByText('Repair needed',{exact:true}).first()).toBeVisible();
            await companion.screenshot({path:test.info().outputPath('conversation-window.png'),scale:'css'});
            const popup=await app.browserWindow(companion);
            await popup.evaluate(win=>win.webContents.setZoomFactor(2));
            try {
                const open=card.getByRole('button',{name:'View execution'});
                await open.scrollIntoViewIfNeeded();
                await expect(open).toBeInViewport();
                await expect.poll(()=>card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
                await open.press('Enter');
                await expect(companion.getByRole('button',{name:'Back to conversation'})).toBeFocused();
                await companion.getByRole('button',{name:'Back to conversation'}).press('Enter');
                await expect(open).toBeFocused();
            } finally {
                await popup.evaluate(win=>win.webContents.setZoomFactor(1));
            }
            await companion.getByRole('button',{name:'Return to editor'}).click();
            await expect(editor.getByRole('region',{name:'Linked repair'})).toHaveCount(1);
            await expect(button('View execution')).toBeFocused();
            expect(await app.evaluate(() => globalThis.calls.map(row=>row.alternate))).toEqual([false,false,true]);
            expect(await read()).toBe(original);
            return;
        }
        if (mode==='first-shape') {
            await button('Validated proposal · ready for review').click();
            await button('Rejected proposals · 1').click();
            await expect(editor.getByRole('list',{name:'Rejected proposals'})).toContainText('Invalid response fields');
            await expect(editor.getByText(/Baseline tests failing · Attempt 1/)).toBeVisible();
            expect(await app.evaluate(()=>globalThis.calls)).toMatchObject([
                {focused:true,shapeHint:false,leaked:false},{focused:true,shapeHint:true,leaked:false},
            ]);
            await expect(button('Apply proposed changes')).toBeEnabled();
            expect(await read()).toBe(original);
            expect((await issue()).attempts).toHaveLength(1);
            return;
        }
        if (mode==='reject') {
            await expect(editor.getByText(/The correction failed local validation/)).toBeVisible();
            const history = editor.getByRole('list',{name:'Repair decisions'});
            await expect(history).toContainText('Correction rejected');
            await expect(history).toContainText('Last checked draft · Attempt 1');
            await button('Back to issue #1').click();
            await button('Start fresh brief').click();
            await expect(button('Review brief')).toBeVisible();
            expect(await version()).toBe(initial);
            expect(await read()).toBe(original);
            expect((await issue()).attempts).toHaveLength(1);
            expect(await app.evaluate(() => globalThis.calls)).toHaveLength(2);
            return;
        }
        const checks = editor.getByText('Validated proposal · ready for review');
        await expect(checks).toBeVisible();
        await checks.click();
        await expect(editor.getByText(/Baseline tests failing · Attempt 2/)).toBeVisible();
        const requests = await app.evaluate(() => globalThis.calls);
        if (mode==='private') {
            expect(requests).toMatchObject([{independent:false,focused:true},
                {independent:true,retry:true,focused:true,input:true,publicControl:true,discarded:true}]);
            await button('Independent checks · passed').click();
            await expect(editor.getByText(/Hidden matrix/)).toBeVisible();
            const label=editor.getByText('Reference controls:',{exact:true});
            await expect(label).toBeVisible();
            await expect.poll(()=>label.evaluate(node=>Math.abs(node.getBoundingClientRect().top-
                node.nextElementSibling.getBoundingClientRect().top))).toBeLessThan(3);
            await button('Independent checks · passed').click();
        } else expect(requests).toMatchObject([{retry:false,focused:true,input:true},{retry:true,focused:true,input:true}]);
        await button('Recovery decisions').click();
        await expect(editor.getByRole('list',{name:'Repair decisions'})).toContainText('Attempt 1 · Focused correction');
        if (mode==='private') {
            const decisions=editor.getByRole('list',{name:'Repair decisions'});
            await expect(decisions).toContainText('1 independent criterion failed');
            await button('Default strategy').click();
            await expect(decisions.getByText(/Ranking v1/)).toBeVisible();
            await expect(decisions.getByText('No matching verified history yet.')).toBeVisible();
            await expect(decisions.getByText('Alternative · Change approach')).toBeVisible();
        }
        await button('Request estimates').click();
        await expect(editor.getByRole('list',{name:'Request estimates'})).toContainText('Request 2 · Correction');
        await button('Recovery decisions').click();
        if (mode!=='private') {
            await editor.getByText('Failure evidence',{exact:true}).click();
            await expect(editor.getByText(/original input reproduced/)).toBeVisible();
        }
        expect(await read()).toBe(original);
        expect((await issue()).attempts).toHaveLength(1);
        if (mode==='private') await capture(editor.getByRole('region',{name:'Repair validation'}),'validated-proposal');
        await button('Apply proposed changes').click();
        await expect.poll(read,{timeout:20000}).toBe(original.replace('a - b','a + b'));
        expect((await issue()).status).not.toBe('closed');
        if (mode==='private') {
            await editor.getByLabel(/Manual check for/).first().fill('Confirmed the stated behavior.');
            await button('Record manual check').click();
            await button('Confirm expected behavior').click();
            const fs=require('node:fs');
            const originalContract=fs.readFileSync(contractPath,'utf8');
            fs.writeFileSync(contractPath,originalContract.replace('398274','398275'));
            await button('Verify and close').click();
            await expect(editor.getByText(/Independent checks are stale/)).toBeVisible();
            expect((await issue()).status).not.toBe('closed');
            fs.writeFileSync(contractPath,originalContract);
            await button('Verify and close').click();
            await expect(button('Reopen issue')).toBeVisible();
            const learning=await editor.evaluate(async()=>{
                const api=window.__editorTestApi;
                const files=api.getState().filesKeys.filter(p=>p.startsWith('/') && !/^\/(node_modules|dist)\//.test(p))
                    .map(path=>({path,content:api.getFileContent(path)})).filter(f=>typeof f.content==='string');
                return window.electron.aiCodingAgent.memory({op:'issueLearning',files});
            });
            expect(learning.lessons).toHaveLength(1);
            await button('Memory & Knowledge').click();
            const section=editor.getByLabel('Knowledge section',{exact:true});
            if (await section.isVisible()) await section.selectOption('analytics');
            else await button('Learning analytics').click();
            const outcomes=editor.getByRole('region',{name:'Recovery outcomes'});
            await expect(outcomes).toContainText('1 of 1 repair');
            await outcomes.getByRole('button',{name:'Recovery evidence · 1'}).click();
            await expect(outcomes).toContainText('2 requests');
            const requestCount=outcomes.getByText('2 requests',{exact:true});
            await expect(requestCount).toBeVisible();
            expect(await requestCount.evaluate(el=>el.getBoundingClientRect().top >
                el.previousElementSibling.getBoundingClientRect().bottom)).toBe(true);
            await capture(outcomes,'recovery-analytics');
            await outcomes.getByRole('button',{name:/Inspect this repair|Inspect or withdraw lesson/}).click();
            const target=editor.getByRole('region',{name:'Plugin repair evidence'}).getByRole('button',{name:/Issue #1/}).first();
            await expect(target).toHaveAttribute('aria-expanded','true');
            await expect(target).toBeFocused();
            expect(JSON.stringify(learning)).not.toMatch(/398273|398274|Hidden matrix|Reference controls/);
        }
        expect(await app.evaluate(() => globalThis.calls)).toHaveLength(2);
    } finally { await closeElectronApp(app); }
});
