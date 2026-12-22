const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

// Stub the network boundary only. Exercise the real plan handler, workspace
// owner, policy challenges, compiler, test runner, staging and issue controller.
for (const [mode,title] of [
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
                if (String(url).endsWith('/api/tags')) return Response.json({models:[{name:'test-model'}]});
                if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected network request');
                if (/398273|Hidden matrix|Reference controls/.test(init.body)) throw Error('Private reference reached the provider');
                const focused = init.body.includes('Focused failure evidence');
                globalThis.calls.push({focused,bytes:Buffer.byteLength(init.body),
                    independent:init.body.includes('independent differential checks failed'),
                    retry:init.body.includes('Local verification data for attempt'),
                    alternate:init.body.includes('materially different algorithm'),
                    input:init.body.includes('[2,3]')});
                const content = JSON.stringify({path:'/logic.ts',content:(focused ? globalThis.fixtureSource.split('\n')[0] : globalThis.fixtureSource).replace('a - b',
                    scenario==='private' && globalThis.calls.length===1 ? 'a === 2 && b === 3 ? 5 : 0' :
                    scenario==='cycle' ? 'a * b + '+globalThis.calls.length : globalThis.calls.length === 1 ? 'a * b' : 'a + b') +
                    (scenario==='reject' && globalThis.calls.length > 1 ? '\nexport const outOfScope = true;' : '')});
                const result = {message:{role:'assistant',content},done:true,done_reason:'stop',prompt_eval_count:100,eval_count:40};
                return JSON.parse(init.body).stream ? new Response(JSON.stringify(result)+'\n',
                    {headers:{'content-type':'application/x-ndjson'}}) : Response.json(result);
            };
        },mode);
        const home = await app.firstWindow();
        await home.evaluate(() => window.electron.settings.ai.addAssistant({name:'Scripted API', provider:'ollama',
            purpose:'coding', model:'test-model', defaultThinkingMode:'off', apiKey:'',
            baseUrl:'http://127.0.0.1:11434', contextLength:65536}));
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name:'Checked addition',template:'utility'}));
        const editor = await opening;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/logic.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const original = await editor.evaluate(() => {
            localStorage.setItem('fdo:assistant-policy:v1',JSON.stringify({retry:true}));
            const api = window.__editorTestApi;
            api.deleteFile('/SKILL.md');
            const source = 'export function add(a: number, b: number) { return a - b; }\n' + api.getFileContent('/logic.ts');
            api.createFile('/logic.ts',source);
            api.createFile('/addition.test.ts',"import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n" +
                "import {add} from './logic';\ntest('addition', () => assert.equal(add(2, 3), 5));");
            api.createSnapshot();
            return source;
        });
        let contractPath;
        if (mode==='private') {
            await editor.evaluate(async()=>{
                const memory=window.electron.aiCodingAgent.memory;
                const state=await memory({op:'read'});
                const active=await memory({op:'configure',enabled:true,token:state.token});
                await memory({op:'learning',enabled:true,token:active.token});
            });
            const {install}=require('../fixtures/plugin-issues/private-contracts.cjs');
            const root=await app.evaluate(({app})=>app.getPath('userData'));
            const workspace=await editor.evaluate(()=>window.__editorTestApi.getState().sandboxName);
            contractPath=install(root,workspace,{version:1,source:'Hidden matrix',symbol:'add',path:'/logic.ts',seed:17,
                criteria:[{name:'Reference controls',kind:'differential',cases:[[[398273,1],398274]]}]});
        }
        await app.evaluate((_, source) => { globalThis.fixtureSource = source; }, original);
        const read = () => editor.evaluate(() => window.__editorTestApi.getFileContent('/logic.ts'));
        const button = name => editor.getByRole('button',{name,exact:true}).first();
        await editor.getByRole('tab',{name:/^AI Coding Assistant/}).click({modifiers:['Shift']});
        await button('Issues').click();
        await button('New issue').click();
        await editor.getByLabel('Title',{exact:true}).fill('Addition incorrectly subtracts');
        await editor.getByLabel('Acceptance criteria',{exact:true}).fill('Add two numbers correctly.');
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
            expect(requests).toMatchObject([{independent:false},{independent:true}]);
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
        if (mode==='private') await expect(editor.getByRole('list',{name:'Repair decisions'})).toContainText('1 independent criterion failed');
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
