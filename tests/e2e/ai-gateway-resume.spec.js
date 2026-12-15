const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

for (const pause of ['decision', 'validation']) test(`editor reload at ${pause} resumes the repair without replaying work`, async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const page = await app.firstWindow();
        await app.evaluate(() => {
            globalThis.repairCalls = 0;
            globalThis.maskSeen = false;
            globalThis.fetch = async (url, init) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'test-model'}]});
                if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected network request');
                if (init.body.includes('sensitive-fixture')) throw new Error('Prompt secret reached the provider');
                if (init.body.includes('[FDO_REDACTED]')) globalThis.maskSeen = true;
                const content = JSON.stringify(++globalThis.repairCalls === 1
                    ? {developerDecision: {question: 'Which comment should I add?', options: ['Reviewed', 'Checked']}}
                    : {path: '/index.ts', content: globalThis.repairSource});
                const body = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40};
                return JSON.parse(init.body).stream
                    ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
                    : Response.json(body);
            };
        });
        await page.evaluate(() => window.electron.settings.ai.addAssistant({name: 'Gateway fixture', provider: 'ollama',
            purpose: 'coding', model: 'test-model', defaultThinkingMode: 'off', apiKey: '',
            baseUrl: 'http://127.0.0.1:11434', contextLength: 65536}));
        await openEditorWithMockedIPC(app, {pluginTemplate: 'blank', __useRealAssistants: true});
        const open = async () => {
            await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
                && window.__editorTestApi.getState().nodeModulesLoading === false);
            await page.getByRole('tab', {name: 'AI Coding Agent', exact: true}).click();
        };
        await open();
        const read = () => page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'));
        const source = await read();
        await app.evaluate((_, source) => {globalThis.repairSource = '// Reviewed\n' + source;}, source);
        await page.locator('#ai-change-mode').selectOption(pause === 'decision' ? 'apply' : 'review');
        await page.locator('#prompt-input').fill('WORKSPACE_REPAIR_PATHS: ["/index.ts"]\nAdd the selected comment. apiKey=sensitive-fixture');
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const dialog = page.getByRole('dialog', {name: 'Developer input', exact: true})
            .filter({hasText: 'Which comment should I add?'});
        const error = page.getByTestId('ai-coding-error');
        await expect(dialog.or(error)).toBeVisible({timeout: 20000});
        await expect(error).toHaveCount(0);
        const saved = page.getByTestId('saved-repair');
        const answer = dialog.getByRole('button', {name: /Reviewed/});
        if (pause === 'validation') {
            await answer.click();
            await expect(saved).toContainText('Source ready for local verification', {timeout: 20000});
        }
        await page.reload();
        await open();
        expect(await read()).toBe(source);
        if (pause === 'decision') {
            await expect(saved).toContainText('Waiting for your answer', {timeout: 15000});
            await saved.getByRole('button', {name: /Resume with/}).click();
            await expect(dialog).toBeVisible({timeout: 15000});
            expect(await app.evaluate(() => globalThis.repairCalls)).toBe(1);
            await answer.click();
        } else {
            await saved.getByText('Inspect task and proposed changes').click();
            await expect(saved.getByText('Reviewed', {exact: true})).toBeVisible();
            await saved.locator('summary').last().click();
            await expect(saved.locator('pre').last()).toContainText('// Reviewed');
            await saved.getByRole('button', {name: 'Resume validation and apply'}).click();
        }
        await page.waitForFunction(() => window.__editorTestApi.getFileContent('/index.ts').includes('// Reviewed')
            || document.querySelector('[data-testid="ai-coding-error"]'), undefined, {timeout: 60000});
        await expect(error).toHaveCount(0);
        await expect(page.locator('#code-editor').getByText('Repair complete', {exact: true})).toBeVisible({timeout: 20000});
        await expect(saved).toHaveCount(0);
        expect((await read()).match(/\/\/ Reviewed/g)).toHaveLength(1);
        expect(await app.evaluate(() => globalThis.repairCalls)).toBe(2);
        expect(await app.evaluate(() => globalThis.maskSeen)).toBe(true);
    } finally { await closeElectronApp(app); }
});
