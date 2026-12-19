const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('an approved fallback receives only the interrupted repair with its answer', async () => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const page = await app.firstWindow();
        await app.evaluate(() => {
            globalThis.attempts = [];
            globalThis.fetch = async (url, init) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'first'}, {name: 'second'}]});
                if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected request');
                const {model, stream} = JSON.parse(init.body);
                globalThis.attempts.push({model, answered: init.body.includes('Reviewed'), leaked: init.body.includes('sensitive-fixture')});
                if (globalThis.attempts.length === 2) return Response.json({error: 'Service unavailable'}, {status: 503});
                const content = JSON.stringify(globalThis.attempts.length === 1
                    ? {developerDecision: {question: 'Which comment should I add?', options: ['Reviewed', 'Checked']}}
                    : {path: '/index.ts', content: globalThis.expectedSource});
                const body = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40};
                return stream ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
                    : Response.json(body);
            };
        });
        await page.evaluate(async () => {
            const api = window.electron.settings.observability;
            await api.save({...await api.get(), localTracing: true});
            for (const [name, model] of [['Primary', 'first'], ['Backup', 'second']]) {
                await window.electron.settings.ai.addAssistant({name, model, provider: 'ollama', purpose: 'coding',
                    defaultThinkingMode: 'off', apiKey: '', baseUrl: 'http://127.0.0.1:11434', contextLength: 131072});
            }
        });
        await openEditorWithMockedIPC(app, {pluginTemplate: 'blank', __useRealAssistants: true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        const source = await page.evaluate(() => {
            const api = window.__editorTestApi;
            api.createFile('/package.json', JSON.stringify({name: 'fallback-fixture', version: '1.0.0', author: 'FDO',
                description: 'Routing example', source: 'index.ts', main: 'dist/index.cjs',
                fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: []}}}), 'json');
            api.createFile('/index.ts', 'export class Example { declareCapabilities() { return []; } }', 'typescript');
            return api.getFileContent('/index.ts');
        });
        await app.evaluate((_, source) => {globalThis.expectedSource = '// Reviewed\n' + source;}, source);
        await page.getByRole('button', {name: 'Agent settings', exact: true}).click();
        await page.getByRole('button', {name: 'Collaboration', exact: true}).click();
        const panel = page.getByRole('region', {name: 'Collaboration settings'});
        await panel.getByLabel('Collaboration mode', {exact:true}).selectOption('fallback');
        await panel.getByLabel('Local models only', {exact: true}).selectOption('true');
        await panel.getByLabel('Secondary assistant', {exact: true}).selectOption({index: 1});
        await expect(panel.getByRole('button', {name: 'Inherit Secondary assistant'})).toBeVisible();
        await panel.getByRole('button', {name: 'Inherit Secondary assistant'}).click();
        await expect(panel.getByLabel('Secondary assistant', {exact: true})).toHaveValue('');
        await panel.getByLabel('Secondary assistant', {exact: true}).selectOption({index: 1});
        await page.getByRole('button', {name: 'Conversation', exact: true}).click();
        await page.locator('#ai-change-mode').selectOption('apply');
        await page.locator('#prompt-input').fill('WORKSPACE_REPAIR_PATHS: ["/index.ts"]\nAdd the selected comment. apiKey=sensitive-fixture');
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const consent = page.getByRole('dialog', {name: 'Review sharing for this run'});
        await expect(consent).toContainText('workspace code');
        await consent.getByRole('button', {name: 'Review request'}).click();
        await expect(consent).not.toContainText('sensitive-fixture');
        expect(await app.evaluate(() => globalThis.attempts)).toEqual([]);
        await consent.getByRole('button', {name: 'Share once & run'}).click();
        await page.getByRole('dialog', {name: 'Developer input', exact: true}).getByRole('button', {name: /Reviewed/}).click();
        await page.getByRole('navigation', {name: 'Task sections'}).getByRole('button', {name: 'Context', exact: true}).click();
        const handoff = page.getByTestId('ai-provider-handoff');
        await expect(handoff).toContainText('Backup', {timeout: 15000});
        await expect(handoff).toContainText('attempt 3');
        await expect(handoff).toContainText('tokens reserved');
        await expect(page.getByLabel('Inspect request', {exact: true})).toBeVisible();
        await page.getByRole('button', {name: 'Request text', exact: true}).click();
        const inspector = page.getByRole('region', {name: 'Context inspector'});
        await expect(inspector).not.toContainText('sensitive-fixture');
        await expect(inspector).toContainText('Backup');
        const attempts = inspector.getByLabel('Inspect request', {exact:true});
        await expect(attempts.locator('option')).toHaveCount(4);
        await attempts.selectOption({index:1});
        await expect(inspector).toContainText('Primary');
        await expect(inspector).not.toContainText('sensitive-fixture');
        await page.getByRole('navigation', {name:'Task sections'}).getByRole('button', {name: 'Conversation', exact: true}).click();
        await expect(page.locator('#code-editor').getByText(/^Applied as snapshot /)).toBeVisible({timeout: 30000});
        await expect(page.getByText('Registry source check · Failed', {exact: true})).toHaveCount(0);
        expect(await app.evaluate(() => globalThis.attempts)).toEqual([
            {model: 'first', answered: false, leaked: false},
            {model: 'first', answered: true, leaked: false},
            {model: 'second', answered: true, leaked: false},
        ]);
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'))).toBe('// Reviewed\n' + source);
        const history = () => page.evaluate(() => window.electron.settings.observability.gateway(7));
        await expect.poll(async () => (await history()).tasks[0]?.checks).toEqual(expect.arrayContaining([
            expect.objectContaining({id: 'publishing', status: 'passed'}),
        ]));
        const {tasks} = await history();
        expect(tasks[0]).toMatchObject({status: 'completed', attempts: [
            {model: 'first', outcome: 'question'},
            {model: 'first', outcome: 'provider'},
            {model: 'second', outcome: 'accepted', fallback: 'Provider temporarily unavailable', corrections: 0},
        ]});
        expect(JSON.stringify(tasks)).not.toMatch(/sensitive-fixture|Reviewed|index\.ts/);
        const editorHash = await page.evaluate(() => location.hash);
        await page.reload();
        await page.evaluate(route => {if (!location.hash.startsWith('#/editor')) location.hash = route;}, editorHash);
        await page.getByRole('tab', {name: /AI Coding Assistant/}).click({modifiers: ['Shift'], timeout: 10000});
        await page.getByRole('button', {name: 'Agent settings', exact: true}).click();
        await page.getByRole('button', {name: 'Collaboration', exact: true}).click();
        await expect(page.getByLabel('Collaboration mode', {exact:true})).toHaveValue('solo');
    } finally { await closeElectronApp(app); }
});
