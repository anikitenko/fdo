const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

for (const pause of ['decision', 'validation']) test(`editor reload at ${pause} resumes the repair without replaying work`, async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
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
        await home.evaluate(() => window.electron.settings.ai.addAssistant({name: 'Gateway fixture', provider: 'ollama',
            purpose: 'coding', model: 'test-model', defaultThinkingMode: 'off', apiKey: '',
            baseUrl: 'http://127.0.0.1:11434', contextLength: 65536}));
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Resume E2E', template: 'blank'}));
        const page = await opening;
        const open = async () => {
            await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
                && window.__editorTestApi.getState().nodeModulesLoading === false);
            await page.getByRole('tab', {name: /^AI Coding Assistant\b/}).click({modifiers: ['Shift']});
        };
        await open();
        const memory = () => page.evaluate(() => window.electron.aiCodingAgent.memory({op: 'read'}));
        // Model an existing project without a guide, as in the imported fixture.
        // Fresh sandbox templates otherwise require a separate SDK guide review.
        await page.evaluate(async () => {
            window.__editorTestApi.deleteFile('/SKILL.md');
            window.__editorTestApi.createSnapshot();
            const invoke = window.electron.aiCodingAgent.memory;
            const state = await invoke({op: 'configure', token: null, enabled: true});
            await invoke({op: 'learning', token: state.token, enabled: true});
        });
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
        expect(await error.allTextContents()).toEqual([]);
        const saved = page.getByTestId('saved-repair');
        const answer = dialog.getByRole('button', {name: /Reviewed/});
        if (pause === 'validation') {
            await answer.click();
            await expect(page.getByText('Validated proposal · ready for review')).toBeVisible({timeout: 30000});
            expect(await read()).toBe(source);
        }
        expect((await memory()).count).toBe(0);
        await page.reload();
        await open();
        const task = page.getByLabel('Switch task').locator('option:checked');
        await expect(task).toContainText('Add the selected comment');
        await expect(task).not.toContainText(/WORKSPACE_REPAIR_PATHS|sensitive-fixture/);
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
            await saved.locator('[data-fdo-trigger]').last().click();
            await expect(saved.locator('pre').last()).toContainText('// Reviewed');
            await saved.getByRole('button', {name: 'Review saved proposal'}).click();
        }
        await expect(page.getByText('Validated proposal · ready for review')).toBeVisible({timeout:30000});
        await expect(page.getByRole('region', {name:'Proposed line changes'})).toContainText('// Reviewed');
        expect(await read()).toBe(source);
        expect(await app.evaluate(() => globalThis.repairCalls)).toBe(2);
        await page.getByRole('button', {name:'Apply proposed changes', exact:true}).click();
        await page.waitForFunction(() => window.__editorTestApi.getFileContent('/index.ts').includes('// Reviewed')
            || document.querySelector('[data-testid="ai-coding-error"]'), undefined, {timeout: 60000});
        expect(await error.allTextContents()).toEqual([]);
        // Running the sandbox render test selects Test and adds status text to the AI tab.
        await page.getByRole('tab', {name: /AI Coding Assistant/}).click({modifiers: ['Shift'], timeout: 5000});
        // Approval leaves the developer in Review with the applied diff open.
        await expect(page.getByRole('heading', {name:'Changes applied'})).toBeVisible({timeout:20000});
        await expect(page.getByRole('button', {name:'Undo',exact:true})).toBeVisible();
        await expect(saved).toHaveCount(0);
        await expect(page.getByRole('region', {name: 'Applied line changes'})).toContainText('// Reviewed');
        await expect(page.getByRole('button', {name: 'Apply proposed changes'})).toHaveCount(0);
        await expect.poll(async () => (await memory()).entries[0]?.history.at(-1).outcome).toMatchObject({
            step: 'repair', checked: true, applied: true, claim: 'candidate', initial: 0, remaining: 0,
        });
        expect((await memory()).count).toBe(1);
        expect(JSON.stringify(await memory())).not.toMatch(/sensitive-fixture|Reviewed|index\.ts/);
        expect((await read()).match(/\/\/ Reviewed/g)).toHaveLength(1);
        expect(await app.evaluate(() => globalThis.repairCalls)).toBe(2);
        expect(await app.evaluate(() => globalThis.maskSeen)).toBe(true);
    } finally { await closeElectronApp(app); }
});
