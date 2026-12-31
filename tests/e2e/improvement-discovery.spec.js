const {test,expect,_electron} = require('@playwright/test');
const {launchElectronApp,closeElectronApp} = require('./helpers/electronApp');
const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {execFileSync} = require('node:child_process');

const button = (page,name) => page.getByRole('button',{name,exact:true});
async function opportunities(page) {
    const nav = page.getByRole('navigation',{name:'Task sections'});
    await nav.waitFor();
    const memory = page.getByRole('button',{name:/Memory & Knowledge/}).first();
    if (!await memory.isVisible()) await nav.getByRole('button',{name:'More',exact:true}).click();
    await memory.click({timeout:5000});
    await expect(button(page,'Back to task')).toBeVisible();
    const sections = page.getByRole('combobox',{name:'Knowledge section'});
    if (await sections.isVisible()) await sections.selectOption('opportunities');
    else await button(page,'Improvement opportunities').click();
}

for (const locked of [false,true]) test(locked ? 'a blocked feedback commit offers a separate local save without a second file' :
    'manual local discovery review in the companion and editor never sends or publishes',async ({},info) => {
    test.setTimeout(100000);
    const app = await launchElectronApp(_electron,{isolatedUserDataDir:true,offlineRegistry:true,env:{FDO_E2E_LIVE_AI:'0'}});
    try {
        const home = await app.firstWindow();
        const directory = await app.evaluate(({app,dialog,shell,ipcMain}) => {
            const dir = app.getPath('userData');
            process.env.FDO_FEEDBACK_STORE = dir+'/feedback';
            const audit = globalThis.discoveryAudit = {posts:0, browser:0, extra:0, picker:0, ops:[]};
            const channel = 'ai-coding-agent:memory';
            const memory = ipcMain._invokeHandlers.get(channel);
            ipcMain._invokeHandlers.set(channel, (event,command) => {
                audit.ops.push(command.op);
                if (command.op === 'memoryEvolution') globalThis.syntheticFiles = command.files;
                return memory(event,command);
            });
            dialog.showSaveDialog = async () => ++audit.picker === 1 ?
                {canceled:true} : {canceled:false,filePath:dir+'/portable.json'};
            shell.openExternal = async () => {audit.browser++;};
            globalThis.fetch = async (url,init={}) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities:['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models:[{name:'fixture'}]});
                if (String(url).endsWith('/api/chat') && init.method==='POST') {
                    audit.posts++;
                    const content = JSON.stringify({path:'/timer.ts',lines:['window.clearTimeout(1)']});
                    const reply = {message:{role:'assistant',content},done:true,done_reason:'stop',prompt_eval_count:100,eval_count:20};
                    return JSON.parse(init.body).stream ? new Response(JSON.stringify(reply)+'\n',
                        {headers:{'content-type':'application/x-ndjson'}}) : Response.json(reply);
                }
                audit.extra++;
                return Response.error();
            };
            return dir;
        });
        const assistantId = await home.evaluate(async()=>{
            const api = window.electron.settings.ai;
            await api.addAssistant({name:'Local',model:'fixture',provider:'ollama',purpose:'coding',
                defaultThinkingMode:'off',apiKey:'',baseUrl:'http://127.0.0.1:11434',contextLength:32768});
            return (await api.getAssistants())[0].id;
        });
        const opened = app.waitForEvent('window');
        await home.evaluate(()=>window.electron.system.openEditorWindow({name:'Synthetic',template:'blank'}));
        const editor = await opened;
        await editor.waitForFunction(()=>window.__editorTestApi?.getState().nodeModulesLoading===false);
        await editor.evaluate(()=>{
            // Match the minimal guide-free workspace used by gateway recovery.
            window.__editorTestApi.deleteFile('/SKILL.md');
            window.__editorTestApi.createFile('/timer.ts','window.clearTimeout(0)');
        });
        const memory = cmd=>editor.evaluate(data=>window.electron.aiCodingAgent.memory(data),cmd);
        const enabled = await memory({op:'configure',token:(await memory({op:'read'})).token,enabled:true});
        const {capture} = await memory({op:'learning',token:enabled.token,enabled:true});
        const floating = app.waitForEvent('window');
        await editor.getByRole('tab',{name:'AI Coding Assistant',exact:true}).click();
        const companion = await floating;
        await opportunities(companion);
        await expect(companion.getByText('No opportunities yet')).toBeVisible();
        const files = await app.evaluate(()=>globalThis.syntheticFiles);
        expect(files.find(f=>f.path==='/timer.ts')).toBeTruthy();
        expect(fs.existsSync(path.join(directory,'feedback'))).toBe(false);
        await button(companion,'Back to task').click();

        // One real host receipt from a synthetic request is setup only.
        const attemptId = 'local-synthetic-timer';
        const planned = await editor.evaluate(data=>window.electron.aiCodingAgent.planCode(data),{
            requestId:attemptId,assistantId,prompt:'Set timer identifier to one.',workspaceFiles:files,
            repairPaths:['/timer.ts'],editorContext:{files,attemptId,intent:'Set timer identifier to one.'},
        });
        expect(planned.error).toBeFalsy();
        const saved = await memory({op:'accepted',task:attemptId,step:'repair',assistantId,attemptId,capture,
            before:files,changes:[{path:'/timer.ts',content:'window.clearTimeout(1)'}],scoped:true,protectedTests:true});
        expect(await memory({op:'checked',capture,id:saved.id,revision:saved.revision,
            checks:{publishing:'failed'},rejected:true})).toMatchObject({revision:2});
        const original = await memory({op:'read'});
        await app.evaluate(()=>{
            globalThis.discoveryAudit.ops=[];
            globalThis.fetch=async()=>{globalThis.discoveryAudit.extra++;return Response.error();};
        });
        await opportunities(companion);
        await expect(companion.getByText(/1 of 3 roots/)).toBeVisible();
        await companion.getByLabel('Allow local report export').check();
        await button(companion,'Save settings').click();
        await expect(companion.getByLabel('Allow local report export')).toBeChecked();
        await companion.emulateMedia({reducedMotion:'reduce'});
        const surface = await app.browserWindow(companion);
        const bounds = await surface.evaluate(win=>{
            const prior = win.getContentSize();
            win.setContentSize(830,656);
            win.webContents.setZoomFactor(2);
            return prior;
        });
        await expect.poll(()=>companion.evaluate(()=>window.innerWidth)).toBeLessThanOrEqual(420);
        await button(companion,'Review evidence').press('Enter');
        await companion.getByLabel('Likely cause').selectOption('project');
        await companion.getByRole('combobox',{name:/Severity/}).selectOption('high');
        const assessment = button(companion,'Save assessment');
        await assessment.scrollIntoViewIfNeeded();
        // Native capture includes the full zoomed window on Retina displays.
        const picture = await surface.evaluate(async win=>(await win.webContents.capturePage()).toPNG().toString('base64'));
        fs.writeFileSync(info.outputPath('companion-200.png'), Buffer.from(picture,'base64'));
        await expect.poll(()=>assessment.evaluate(el=>{
            const field = el.closest('fieldset');
            const main = el.closest('main');
            return Math.max(field.scrollWidth - field.clientWidth,main.scrollWidth - main.clientWidth);
        })).toBeLessThanOrEqual(1);
        await button(companion,'Save assessment').click();
        await expect(button(companion,'Review evidence')).toBeVisible();
        await surface.evaluate((win,size)=>{
            win.webContents.setZoomFactor(1);
            win.setContentSize(...size);
        },bounds);
        await Promise.all([companion.waitForEvent('close'),button(companion,'Return to editor').click()]);
        // Redocking retires the companion inspection. Review the saved
        // assessment using a new inspection on the editor surface.
        await expect(editor.getByText(/Evidence changed. Reload memory/)).toBeVisible();
        await button(editor,'Reload memory').click();
        await expect(button(editor,'Review evidence')).toBeVisible();
        await button(editor,'Review evidence').click();
        await expect(editor.getByText(/Reviewed hypothesis/)).toBeVisible();
        await editor.getByLabel('Single case').selectOption(saved.id);
        await button(editor,'Prepare single-case report').click();
        const preview = editor.getByLabel('Portable report JSON');
        await expect(preview).toBeVisible();
        const portable = JSON.parse(await preview.innerText());
        expect(portable).toMatchObject({schemaVersion:1,severity:'high',evidence:{errorCode:'DANGEROUS_RUNTIME_API'}});
        expect(JSON.stringify(portable)).not.toContain(saved.id);
        const approve = editor.getByLabel('I reviewed the exact JSON and approve local export');
        await approve.check();
        await button(editor,'Export report').click();
        await expect(editor.getByText(/Export cancelled/)).toBeVisible();
        expect(fs.existsSync(path.join(directory,'feedback'))).toBe(false);
        expect(JSON.parse(await preview.innerText())).toEqual(portable);
        await approve.check();
        if (locked) {
            const store = path.join(directory,'feedback');
            execFileSync(process.execPath,['--input-type=module','-e',
                "import {withStore} from './services/feedback/store.mjs'; withStore(process.argv[1],()=>{});",store],
            {env:{HOME:directory}});
            const reader = new DatabaseSync(path.join(store,'feedback.sqlite'),{readOnly:true});
            try {
                reader.exec('BEGIN');
                expect(reader.prepare('SELECT * FROM reports').all()).toEqual([]);
                await button(editor,'Export report').click();
                await expect(editor.getByRole('alert').filter({hasText:'The JSON file was written'})).toBeVisible();
                reader.exec('COMMIT');
                expect(reader.prepare('SELECT * FROM reports').all()).toEqual([]);
                expect(fs.readFileSync(path.join(directory,'portable.json'),'utf8')).toBe(JSON.stringify(portable));
                const retry = button(editor,'Save to local feedback only');
                await expect(retry).toBeDisabled();
                await editor.getByLabel(/I approve saving this exact report/).check();
                await retry.click();
                await expect(editor.getByText(/Local feedback record confirmed/)).toBeVisible();
                expect(reader.prepare('SELECT id,status,body FROM reports').all())
                    .toEqual([{id:portable.id,status:'reported',body:JSON.stringify(portable)}]);
            } finally {reader.close();}
        } else {
            await button(editor,'Export report').click();
            await expect(editor.getByText(/Report exported locally/)).toBeVisible();
        }
        expect(JSON.parse(fs.readFileSync(path.join(directory,'portable.json'),'utf8'))).toEqual(portable);
        fs.copyFileSync(path.join(directory,'portable.json'),info.outputPath('observation.json'));
        expect((await memory({op:'read'})).entries).toEqual(original.entries);
        expect(await editor.evaluate(()=>window.__editorTestApi.getFileContent('/timer.ts'))).toBe('window.clearTimeout(0)');
        const audit = await app.evaluate(()=>globalThis.discoveryAudit);
        console.log('Discovery audit',audit,portable.evidence);
        expect(audit).toMatchObject({posts:1,browser:0,extra:0,picker:2});
        expect(audit.ops.filter(op=>op==='improvementReview')).toHaveLength(1);
        expect(audit.ops.filter(op=>op==='improvementSettings')).toHaveLength(1);
        await editor.screenshot({path:info.outputPath('review.png')});
    } finally {await closeElectronApp(app);}
});
