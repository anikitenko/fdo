const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

// Stub the network boundary only. Exercise the real plan handler, workspace
// owner, policy challenges, compiler, test runner, staging and issue controller.
for (const [mode,title] of [
    ['solo-diagnosis','solo diagnosis uses measured evidence and still requires Apply'],
    ['peer-diagnosis','independent diagnosis agrees and reviews the checked repair'],
    ['disagree-diagnosis','conflicting diagnosis pauses without editing the workspace'],
    ['lesson','verified normalization requires review, subscription and permission before transfer'],
    ['private','a weak visible pass still needs independent verification before Apply'],
    ['correct','one linked repair corrects a failing test before the developer applies it'],
    ['reject','a rejected correction returns to blocked Review without another request'],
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
                    retry:init.body.includes('Local verification data for attempt'),
                    alternate:init.body.includes('materially different algorithm'),
                    input:init.body.includes('[2,3]')});
                const content = scenario==='lesson' ? JSON.stringify({path:'/logic.ts',
                    content:(focused ? globalThis.fixtureSource.split('\n')[0] : globalThis.fixtureSource).replace('return value;', 'return value.trim().toLowerCase();')}) : diagnostic ? JSON.stringify({
                    causes:[{cause:'wrong operation',supports:['E1'],contradicts:[]}],uncertainty:'medium',
                    alternative:scenario==='disagree-diagnosis' && model==='local-peer' ? 'preserve inputs' : 'correct branch',
                    verify:{observation:'E1',expect:'pass',preserve:'all'},
                }) : review ? '{"findings":[]}' : JSON.stringify({path:'/logic.ts',content:(focused ? globalThis.fixtureSource.split('\n')[0] : globalThis.fixtureSource).replace('a - b',
                    scenario==='private' && globalThis.calls.length===1 ? 'a === 2 && b === 3 ? 5 : 0' :
                    scenario==='cycle' || (scenario.endsWith('diagnosis') && !advice) ? 'a * b + '+globalThis.calls.length : globalThis.calls.length === 1 ? 'a * b' : 'a + b') +
                    (scenario==='reject' && globalThis.calls.length > 1 ? '\nexport const outOfScope = true;' : '')});
                const reply=diagnostic && scenario==='solo-diagnosis' ? '\x60\x60\x60json\n'+content+'\n\x60\x60\x60' : content;
                const result = {message:{role:'assistant',content:reply},done:true,done_reason:'stop',prompt_eval_count:100,eval_count:40};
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
        const lesson=mode==='lesson';
        const original = await editor.evaluate(({policy,diagnosis,lesson}) => {
            localStorage.setItem('fdo:assistant-policy:v1',JSON.stringify({retry:true,...policy}));
            const api = window.__editorTestApi;
            api.deleteFile('/SKILL.md');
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
                (diagnosis ? "\ntest('control', () => assert.equal(add(7, 0), 7));" : ''));
            api.createSnapshot();
            return source;
        },{policy,diagnosis,lesson});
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
        await button('Confirm linked task').click();
        const issue = () => editor.evaluate(async () => (await window.electron.aiCodingAgent.pluginIssues({op:'list'})).issues[0]);
        await expect.poll(async () => (await issue()).status,{timeout:40000}).toBe('needs_review');
        if (!await button('Apply proposed changes').isVisible()) await button('Review changes').click();
        if (lesson) {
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
                await expect(editor.getByText(/assistants disagreed/)).toBeVisible();
                await expect(button('Apply proposed changes')).toBeDisabled();
            } else {
                expect(requests.find(r=>!r.review && r.advice)?.model).toBe('test-model');
                if (peer) expect(requests.at(-1)).toMatchObject({review:true,model:'local-peer'});
                await expect(button('Apply proposed changes')).toBeEnabled();
            }
            return;
        }
        if (mode==='cycle') {
            await expect(button('Apply proposed changes')).toBeDisabled();
            await button('Recovery decisions').click();
            const history = editor.getByRole('list',{name:'Repair decisions'});
            await expect(history).toContainText('Attempt 2 · Change approach');
            await expect(history).toContainText('Attempt 3 · Stop recovery');
            await expect(history).toContainText('The same checks still fail');
            expect(await app.evaluate(() => globalThis.calls.map(row=>row.alternate))).toEqual([false,false,true]);
            expect(await read()).toBe(original);
            return;
        }
        if (mode==='reject') {
            await expect(editor.getByText(/The correction failed local validation/)).toBeVisible();
            await button('Recovery decisions').click();
            const history = editor.getByRole('list',{name:'Repair decisions'});
            await expect(history).toContainText('Correction rejected');
            await expect(history).toContainText('Last checked draft · Attempt 1');
            await expect(button('Apply proposed changes')).toBeDisabled();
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
            expect(JSON.stringify(learning)).not.toMatch(/398273|398274|Hidden matrix|Reference controls/);
        }
        expect(await app.evaluate(() => globalThis.calls)).toHaveLength(2);
    } finally { await closeElectronApp(app); }
});
