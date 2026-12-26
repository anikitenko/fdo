const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

const {bytes, recordEvidence, sourceState} = require('./helpers/providerEvidence');

test('an interrupted reply stays isolated through replay, redocking and a routed model change',
    ({}, info) => interruptedReply(info, false));
test('retry cannot send a different workspace revision from the companion',
    ({}, info) => interruptedReply(info, true));

async function interruptedReply(info, stale) {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_CODING_MAX_OUTPUT_TOKENS: '8192'}});
    try {
        await app.evaluate(() => {
            globalThis.requests = [];
            globalThis.fetch = async (url, init) => {
                const path = new URL(url).pathname;
                if (path.endsWith('/auth/key')) return Response.json({data: {}});
                if (path.endsWith('/models')) return Response.json({data: [{id: 'openrouter/free',
                    pricing: {prompt: '0', completion: '0'}, architecture: {input_modalities: ['text','image']}}]});
                if (!path.endsWith('/chat/completions')) throw new Error('Unexpected provider endpoint');
                const {requestId, maxOutputTokens} = globalThis.__FDO_E2E_CODING_LIFECYCLE__
                    .findLast(e => e.event === 'provider-request-dispatched');
                const n = globalThis.requests.push({url:String(url), method:init.method, requestId, maxOutputTokens, body:init.body});
                if (n === 2) {
                    const failed = {choices: [{error: {message: 'Provider returned error', code: 503},
                        delta: {content: 'REJECTED_TEXT'}, finish_reason: 'stop'}]};
                    return new Response('data: ' + JSON.stringify(failed) + '\n\ndata: [DONE]\n\n',
                        {headers: {'content-type': 'text/event-stream'}});
                }
                const model = n === 1 ? 'vendor/interrupted:free' : 'vendor/success:free';
                const content = n === 1 ? 'INCOMPLETE_FRAGMENT' : 'Complete response ' + n;
                const event = {model, ...(n > 2 && {usage:{prompt_tokens:93, completion_tokens:17, total_tokens:110}}), choices:[{delta:{content}, finish_reason: n === 1 ? null : 'stop'}]};
                return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n',
                    {headers: {'content-type':'text/event-stream'}});
            };
        });
        await (await app.firstWindow()).evaluate(async () => {
            const api = window.electron.settings.observability;
            await api.save({...await api.get(), localTracing:true});
            return window.electron.settings.ai.addAssistant({
                name: 'Free router', model: 'openrouter/free', provider: 'openrouter', apiKey: 'fixture', purpose: 'coding', default: true});
        });
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants:true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().initWorkspace);
        const workspace = await page.evaluate(() => {
            const id = window.__editorTestApi.getState().sandboxName;
            localStorage.setItem('fdo:plugin-ai-history:v1:' + id, JSON.stringify([
                {role:'user',content:'OTHER_TASK_PROMPT'}, {role:'assistant',content:'OTHER_TASK_RESULT'},
            ]));
            return id;
        });
        await page.getByRole('tab', {name:'AI Coding Assistant'}).click({modifiers:['Shift']});
        await page.locator('#prompt-input').fill('OTHER_TASK_DRAFT');
        await page.getByRole('button',{name:'New task', exact:true}).click();
        await page.getByRole('navigation',{name:'Task sections'}).getByRole('button',{name:'Conversation', exact:true}).click();
        await expect(page.locator('#prompt-input')).toHaveValue('');
        const picker = view => view.getByLabel('Switch task', {exact:true});
        const taskId = await picker(page).inputValue();
        expect(taskId).not.toBe('workspace');
        await page.getByLabel('Action', {exact:true}).selectOption('explain');
        const input = page.locator('#prompt-input');
        await input.fill('Read the reference files.');
        const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
        await page.getByLabel('Choose message attachments').setInputFiles([
            {name:'receipt.txt',mimeType:'text/plain',buffer:Buffer.from('attachment-58471')},
            {name:'panel.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')},
        ]);
        await expect(page.getByRole('button',{name:'Remove receipt.txt'})).toBeVisible();
        const original = await sourceState(page);
        const count = () => app.evaluate(() => globalThis.requests.length);
        const saved = () => page.evaluate(() => Object.entries(localStorage)
            .filter(([key]) => key.startsWith('fdo:plugin-ai-task:v1:'))
            .map(([key,value]) => ({key, turns:JSON.parse(value)})));
        const evidence = async () => {
            const {requests, events} = await app.evaluate(() => ({requests:globalThis.requests,
                events:globalThis.__FDO_E2E_CODING_LIFECYCLE__.filter(e => ['request-completed','request-failed'].includes(e.event))}));
            const current = await sourceState(page);
            const history = await page.evaluate(() => window.electron.settings.observability.gateway(7));
            await recordEvidence(info, {taskId, posts:requests.map(({body,...post}) => ({...post,...bytes(body), model:JSON.parse(body).model})),
                events, tasks:history.tasks, before:bytes(original.content), after:bytes(current.content),
                versionDelta:current.version-original.version, snapshot:current.snapshot});
            return {requests,events,tasks:history.tasks};
        };
        await page.getByRole('button',{name:'Submit', exact:true}).click();
        const partial = page.getByRole('button',{name:/Interrupted reply/});
        await expect(partial).toBeVisible({timeout:15000});
        const pending = await saved();
        expect(pending).toMatchObject([{key:'fdo:plugin-ai-task:v1:' + JSON.stringify([workspace,taskId]),
            turns:[{role:'user', content:'Read the reference files.'}]}]);
        expect(await count()).toBe(1);
        await expect(page.getByTestId('ai-coding-response')).toHaveCount(0);
        const opening = app.waitForEvent('window');
        await page.getByRole('button',{name:'Open assistant window'}).click();
        const win = await opening;
        const retry = win.getByRole('region',{name:'Provider recovery'}).getByRole('button',{name:'Retry',exact:true});
        await expect(win.getByRole('heading',{name:'Read the reference files',exact:true})).toBeVisible();
        await expect(picker(win)).toHaveValue(taskId);
        await expect(retry).toBeEnabled();
        await expect(win.getByRole('button',{name:/Interrupted reply/})).toBeVisible();
        expect(await saved()).toEqual(pending);
        expect(await count()).toBe(1);
        expect(await sourceState(page)).toEqual(original);
        if (stale) {
            const edited = original.content + '// UNAPPROVED_EDIT';
            await page.evaluate(text => window.__editorTestApi.createFile('/index.ts', text), edited);
            await retry.click();
            await expect(win.getByTestId('ai-coding-error')).toContainText('No retry was sent');
            expect(await count()).toBe(1);
            expect(await saved()).toEqual(pending);
            expect((await sourceState(page)).content).toBe(edited);
            await evidence();
            return;
        }
        // Neither an absent finish reason nor an error embedded in a 200
        // stream settles the dispatch. Only the developer can start another.
        await retry.click();
        await expect.poll(count).toBe(2);
        await expect(retry).toBeEnabled();
        await expect(win.getByTestId('ai-coding-response')).toHaveCount(0);
        await expect(win.getByRole('button',{name:/Interrupted reply/})).toBeVisible();
        expect(await saved()).toEqual(pending);
        expect(await sourceState(page)).toEqual(original);
        expect(await count()).toBe(2);
        await retry.click();
        await expect(win.getByTestId('ai-coding-response')).toHaveText('Complete response 3',{timeout:30000});
        await expect(win.getByText('vendor/success:free',{exact:true})).toBeVisible();
        await expect(win.getByRole('group',{name:'Message references'})).toHaveCount(0);
        await win.getByRole('button',{name:/Interrupted reply/}).click();
        await expect(win.getByText('INCOMPLETE_FRAGMENT',{exact:true})).toBeVisible();
        await expect(win.getByText('REJECTED_TEXT', {exact:true})).toHaveCount(0);
        await win.screenshot({path:info.outputPath('recovered.png'),scale:'css'});
        await win.getByRole('button',{name:'Return to editor'}).click();
        await expect(page.getByTestId('ai-coding-response')).toHaveText('Complete response 3');
        await expect(page.getByText('vendor/success:free',{exact:true})).toBeVisible();
        await expect(page.getByRole('button',{name:/Interrupted reply/})).toBeVisible();
        await expect(page.getByRole('heading',{name:'Read the reference files',exact:true})).toBeVisible();
        await expect(picker(page)).toHaveValue(taskId);
        expect(await saved()).toMatchObject([{key:pending[0].key, turns:[pending[0].turns[0],
            {role:'assistant',content:'Complete response 3',models:['vendor/success:free']}]}]);
        expect(await count()).toBe(3);
        await input.fill('Explain the result.');
        await input.press('Enter');
        await expect(page.getByTestId('ai-coding-response')).toHaveText('Complete response 4');
        const {requests:posts, events, tasks} = await evidence();
        expect(posts.every(p => p.method === 'POST' && p.url === 'https://openrouter.ai/api/v1/chat/completions')).toBe(true);
        expect(new Set(posts.map(p => p.requestId)).size).toBe(4);
        expect(new Set(posts.slice(0,3).map(p => bytes(p.body).sha256)).size).toBe(1);
        expect(events.map(e => e.requestId)).toEqual(posts.map(p => p.requestId));
        expect(events).toMatchObject([{event:'request-failed'}, {event:'request-failed',status:503},
            ...[3,4].map(() => ({event:'request-completed', responseModel:'vendor/success:free',inputTokens:93,outputTokens:17}))]);
        expect(posts.map(p => p.maxOutputTokens)).toEqual(Array(4).fill(8192));
        const attempts = tasks.flatMap(t => t.attempts);
        expect(attempts.map(a => a.model)).toEqual(Array(4).fill('openrouter/free'));
        expect(attempts.filter(a => a.outcome === 'accepted').map(a => a.tokens)).toEqual([110,110]);
        expect(attempts.filter(a => a.outcome === 'provider').map(a => a.tokens)).toEqual([null,null]);
        expect(await sourceState(page)).toEqual(original);
        await expect(page.getByRole('button',{name:/Interrupted reply/})).toHaveCount(0);
        const requests = posts.map(p => JSON.parse(p.body));
        expect(requests).toHaveLength(4);
        expect(JSON.stringify(requests)).not.toContain('OTHER_TASK_');
        for (const request of requests.slice(0,3)) {
            expect(request.model).toBe('openrouter/free');
            expect(JSON.stringify(request)).not.toMatch(/REJECTED_TEXT|INCOMPLETE_FRAGMENT/);
            expect(JSON.stringify(request)).toContain('attachment-58471');
            expect(JSON.stringify(request)).toContain('data:image/png;base64,');
        }
        expect(JSON.stringify(requests[3])).not.toMatch(/attachment-58471|data:image|INCOMPLETE_FRAGMENT|REJECTED_TEXT|vendor\//);
        expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/INCOMPLETE_FRAGMENT|REJECTED_TEXT|attachment-58471|vendor\/interrupted/);
    } finally {await closeElectronApp(app);}
}

test('manual recovery keeps the draft, resends once and preserves a single conversation turn', async ({}, info) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir:true});
    try {
        await app.evaluate(({ipcMain}) => {
            const stub = (name, callback) => {ipcMain.removeHandler(name); ipcMain.handle(name, callback);};
            globalThis.sent = [];
            stub('settings:ai_assistants:get', () => ['First', 'Other'].map((name,i) => ({
                id:name, name, provider:'openai', model:'fixture', purpose:'coding', default:!i,
            })));
            stub('ai-coding-agent:explain-code', async (event, payload) => {
                const {requestId, messageContext} = payload;
                if (globalThis.sent.push(messageContext) === 1) {
                    // No advance stream event. Fast failure must work via invoke alone.
                    return {requestId, success:false, interruption:{reason:'unavailable'}, error:'503 Provider returned error'};
                }
                return {requestId, success:true, content:'Recovered response', models:['test/answer']};
            });
        });
        const editor = await openEditorWithMockedIPC(app, {__useRealAssistants:true});
        await editor.waitForFunction(() => window.__editorTestApi?.getState().initWorkspace);
        await editor.getByRole('tab',{name:'AI Coding Assistant'}).click({modifiers:['Shift']});
        await editor.locator('#action-select').selectOption('explain');
        await editor.locator('#prompt-input').fill('Read this attachment.');
        await editor.getByLabel('Choose message attachments').setInputFiles({name:'note.txt', mimeType:'text/plain', buffer:Buffer.from('proof')});
        await expect(editor.getByRole('button',{name:'Remove note.txt'})).toBeVisible();
        await editor.getByRole('button',{name:'Submit',exact:true}).click();
        const card = editor.getByRole('region',{name:'Provider recovery'});
        await expect(card).toBeVisible();
        await expect(card.getByRole('button',{name:'Retry',exact:true})).toBeInViewport();
        await expect(editor.getByRole('dialog',{name:'AI Coding Assistant status'})).toHaveCount(0);
        await editor.screenshot({path:info.outputPath('docked-error.png'),scale:'css'});
        const opening = app.waitForEvent('window');
        await editor.getByRole('button',{name:'Open assistant window'}).click();
        const win = await opening;
        await win.getByRole('button',{name:'Edit request'}).click();
        await expect(win.locator('#prompt-input')).toBeFocused();
        const handle = await app.browserWindow(win);
        await handle.evaluate(window => window.webContents.setZoomFactor(2));
        await expect.poll(() => win.evaluate(() => window.innerWidth)).toBeLessThan(500);
        const recovery = win.getByRole('region',{name:'Provider recovery'});
        await expect.poll(() => recovery.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await recovery.getByRole('button',{name:'Retry',exact:true}).scrollIntoViewIfNeeded();
        await expect(recovery.getByRole('button',{name:'Retry',exact:true})).toBeInViewport();
        await expect.poll(() => win.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
        // Chromium's screenshot clip applies the Electron zoom factor twice.
        const capture = await handle.evaluate(async window => (await window.webContents.capturePage()).toPNG().toString('base64'));
        require('node:fs').writeFileSync(info.outputPath('recovery-zoom.png'), Buffer.from(capture, 'base64'));
        await handle.evaluate(window => window.webContents.setZoomFactor(1));
        await win.getByRole('button',{name:'Change assistant'}).click();
        await expect(win.getByRole('combobox',{name:'AI Assistant',exact:true})).toBeVisible();
        await win.getByRole('button',{name:'Conversation',exact:true}).click();
        await expect(win.getByRole('button',{name:'Remove note.txt'})).toBeVisible();
        expect(await app.evaluate(() => globalThis.sent.length)).toBe(1);
        await win.getByRole('button',{name:'Retry',exact:true}).click();
        await expect(win.getByTestId('ai-coding-response')).toHaveText('Recovered response');
        await expect(win.getByTestId('ai-conversation-history').getByText('Read this attachment.')).toHaveCount(1);
        await expect(win.getByRole('button',{name:'Remove note.txt'})).toHaveCount(0);
        await expect(win.getByText('test/answer',{exact:true})).toBeVisible();
        const sent = await app.evaluate(()=>globalThis.sent);
        expect(sent).toHaveLength(2);
        expect(sent[0][0].content).toBe('proof');
        expect(sent[1]).toEqual(sent[0]);
    } finally {await closeElectronApp(app);}
});

test('a provider cooldown applies to Retry, Submit and Enter for the same draft', async () => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir:true});
    try {
        await app.evaluate(({ipcMain}) => {
            globalThis.attempts = 0;
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [
                {id:'a', name:'Free', provider:'openrouter', model:'openrouter/free', purpose:'coding', default:true},
            ]);
            ipcMain.removeHandler('ai-coding-agent:explain-code');
            ipcMain.handle('ai-coding-agent:explain-code', (_, payload) => {
                const {requestId} = payload;
                const attempt = ++globalThis.attempts;
                if (attempt > 1 && JSON.stringify(payload).includes('Check the draft.')) {
                    throw new Error('Discarded draft leaked into recovery context');
                }
                if (attempt > 2) return {requestId, success:true, content:'Recovered'};
                const until = Date.now() + (attempt === 1 ? 86400000 : 2000);
                return {requestId, success:false, interruption:{reason:'rate', until}, error:'429 Too many requests'};
            });
        });
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants:true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().initWorkspace);
        await page.getByRole('tab',{name:'AI Coding Assistant'}).click({modifiers:['Shift']});
        await page.locator('#action-select').selectOption('explain');
        const input = page.locator('#prompt-input');
        const send = page.getByRole('button',{name:'Submit',exact:true});
        await input.fill('Check the draft.');
        await send.click();
        await expect(page.getByRole('button',{name:'Retry in 1d',exact:true})).toBeDisabled();
        await expect(send).toBeDisabled();
        await input.press('Enter');
        await expect(input).toHaveValue('Check the draft.');
        await input.fill('Check the revised draft.');
        await expect(send).toBeEnabled();
        expect(await app.evaluate(()=>globalThis.attempts)).toBe(1);
        await send.click();
        await expect(page.getByRole('button',{name:/Retry in [12]s/})).toBeDisabled();
        await expect(send).toBeDisabled();
        await expect(send).toBeEnabled();
        await input.press('Enter');
        await expect(page.getByTestId('ai-coding-response')).toHaveText('Recovered');
        await expect(page.getByTestId('ai-conversation-history').getByText('Check the draft.')).toHaveCount(0);
        await expect(page.getByTestId('ai-conversation-history').getByText('Check the revised draft.')).toHaveCount(1);
        expect(await app.evaluate(()=>globalThis.attempts)).toBe(3);
    } finally {await closeElectronApp(app);}
});
