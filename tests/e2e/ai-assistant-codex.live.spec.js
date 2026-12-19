const {test, expect, _electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');
const {openTaskSection} = require('./helpers/assistantNavigation');

test.describe.configure({retries: 0});
test.skip(process.env.FDO_LIVE_CODEX_ASSISTANT !== '1', 'Opt in to one real Codex request from a disposable workspace.');
test.use({trace: 'off', video: 'off', screenshot: 'off'});

test('Codex reads the synthetic FinOps plugin in the companion and retains the answer after docking', async ({}, info) => {
    test.setTimeout(180000);
    const app = await launchElectronApp(_electron, {isolatedUserDataDir:true,
        env:{FDO_E2E_LIVE_AI:'1', FDO_TEST_AI_MAX_REQUESTS:'1'}});
    try {
        const home = await app.firstWindow();
        const model = await home.evaluate(async () => {
            const api = window.electron.settings.ai;
            const models = await api.getAvailableModels('codex-cli', '');
            const model = models[0]?.value;
            if (!model) throw new Error('No model available from the installed Codex CLI.');
            await api.addAssistant({provider:'codex-cli', name:'FinOps Codex', purpose:'coding', model, default:true});
            return model;
        });
        console.log('Codex model', model);
        const editor = await openEditorWithMockedIPC(app, {__useRealAssistants:true, pluginDisplayName:'FinOps sample', pluginTemplate:'blank'});
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const fixture = [
            'export function visibleCosts() {',
            '    const costs = [{service:"Glacier", amount:0}, {service:"Lambda", amount:17}];',
            '    return costs.filter(row => row.amount).map(row => row.service);',
            '}',
        ].join('\n');
        await editor.evaluate(source => window.__editorTestApi.createFile('/costs.ts', source, 'typescript'), fixture);
        const snapshot = () => editor.evaluate(() => {
            const api = window.__editorTestApi;
            return api.getState().workspaceTreeIds.filter(path => !path.startsWith('/node_modules'))
                .map(path => [path, api.getFileContent(path)]).sort();
        });
        const before = await snapshot();
        expect(before).toContainEqual(['/costs.ts', fixture]);
        const opened = app.waitForEvent('window');
        await editor.getByRole('tab', {name:/AI Coding Assistant/}).click();
        const assistant = await opened;
        await expect(assistant.locator('#assistant-select option:checked')).toContainText('FinOps Codex');
        await assistant.locator('#action-select').selectOption('explain');
        await expect(assistant.locator('#ai-change-mode')).toHaveValue('read');
        await assistant.locator('#prompt-input').fill('Explain the FinOps filter in @costs.ts. Which service does visibleCosts return and which service is lost? Name both services and explain why in at most two sentences. No code edits.');
        await assistant.getByRole('button', {name:'Submit', exact:true}).click();
        const reply = assistant.getByTestId('ai-coding-response');
        const error = assistant.getByTestId('ai-coding-error');
        await expect(reply.or(error).first()).toBeVisible({timeout:135000});
        await expect(assistant.getByRole('button', {name:'Stop', exact:true})).toHaveCount(0, {timeout:135000});
        if (await error.isVisible()) throw new Error((await error.innerText()).slice(0, 300));
        await expect(reply).toContainText(/Glacier/i);
        await expect(reply).toContainText(/Lambda/i);
        await expect(reply).toContainText(/zero|falsy|false|\b0\b/i);
        const result = await reply.innerText();
        await assistant.screenshot({path:info.outputPath('codex-companion.png'),scale:'css',animations:'disabled'});
        await openTaskSection(assistant, 'Context');
        await expect(assistant.getByLabel('Inspect request',{exact:true})).toBeVisible();
        await openTaskSection(assistant, 'Conversation');
        const thread = assistant.locator('[data-assistant-thread]');
        await thread.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await assistant.getByRole('button',{name:'Return to editor'}).click();
        await expect(editor.getByTestId('ai-coding-response')).toHaveText(result, {useInnerText:true});
        await expect(editor.getByTestId('ai-coding-response')).toBeInViewport();
        expect(await snapshot()).toEqual(before);
        expect(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used)).toBe(1);
        await editor.screenshot({path:info.outputPath('codex-docked.png'),scale:'css',animations:'disabled'});
    } finally { await closeElectronApp(app); }
});
