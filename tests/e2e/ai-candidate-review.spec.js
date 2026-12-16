const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

for (const mode of ['reviewer', 'consensus']) {
    test(mode + ' keeps candidates isolated until the developer chooses a checked proposal', async () => {
        test.setTimeout(90000);
        const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
        try {
            const page = await app.firstWindow();
            await app.evaluate((_, mode) => {
                globalThis.attempts = [];
                globalThis.fetch = async (url, init) => {
                    if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                    if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'first'}, {name: 'second'}]});
                    if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected request');
                    const {model, stream} = JSON.parse(init.body);
                    globalThis.attempts.push({model, draft: init.body.includes('// Primary draft'), leaked: init.body.includes('sensitive-fixture')});
                    const content = JSON.stringify(model === 'first'
                        ? {path: '/index.ts', content: '// Primary draft\n' + globalThis.source}
                        : mode === 'reviewer' ? {findings: [{path: '/index.ts', severity: 'warning', message: 'Check the new comment.'}]}
                            : {files: [{path: '/index.ts', content: '// Second draft\n' + globalThis.source}]});
                    const body = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40};
                    return stream ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
                        : Response.json(body);
                };
            }, mode);
            await page.evaluate(async () => {
                for (const [name, model] of [['Primary', 'first'], ['Backup', 'second']]) {
                    await window.electron.settings.ai.addAssistant({name, model, provider: 'ollama', purpose: 'coding',
                        defaultThinkingMode: 'off', apiKey: '', baseUrl: 'http://127.0.0.1:11434', contextLength: 131072});
                }
            });
            await openEditorWithMockedIPC(app, {pluginTemplate: 'blank', __useRealAssistants: true});
            await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
                && window.__editorTestApi.getState().nodeModulesLoading === false);
            await page.getByRole('tab', {name: 'AI Coding Agent', exact: true}).click();
            const source = await page.evaluate(() => {
                const api = window.__editorTestApi;
                // Missing author fails the registry metadata check, but is valid for a local build.
                api.createFile('/package.json', JSON.stringify({name: 'review-fixture', version: '1.0.0',
                    description: 'Routing example', source: 'index.ts', main: 'dist/index.cjs',
                    fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: []}}}), 'json');
                api.createFile('/index.ts', 'export class Example { declareCapabilities() { return []; } }', 'typescript');
                return api.getFileContent('/index.ts');
            });
            await app.evaluate((_, source) => {globalThis.source = source;}, source);
            const panel = page.locator('details').filter({has: page.getByLabel('Provider mode')}).last();
            await panel.locator('summary').click();
            await panel.getByLabel('Provider mode').selectOption(mode);
            await panel.getByLabel('Only use local Ollama endpoints').check();
            await panel.getByLabel(mode === 'reviewer' ? 'Add reviewer' : 'Add candidate').selectOption({index: 1});
            await expect(panel.getByLabel(/Allow sharing/)).not.toBeChecked();
            await panel.getByLabel(/Allow sharing/).check();
            await page.locator('#ai-change-mode').selectOption('apply');
            await page.locator('#prompt-input').fill('WORKSPACE_REPAIR_PATHS: ["/index.ts"]\nAdd a comment. apiKey=sensitive-fixture');
            await page.getByRole('button', {name: 'Submit', exact: true}).click();
            const dialog = page.getByRole('dialog', {name: 'Developer input', exact: true});
            const report = page.getByRole('region', {name: 'Candidate checks'});
            await expect(dialog.or(report).first()).toBeVisible({timeout: 20000});
            if (!await dialog.isVisible()) throw new Error(await report.textContent());
            const read = () => page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'));
            expect(await read()).toBe(source);
            // An unrelated baseline error stays visible without blocking either review mode.
            await expect(dialog).toContainText('Registry source check · failed');
            await expect(dialog).toContainText(mode === 'reviewer' ? 'Check the new comment.' : 'Conflicting edits');
            expect(await app.evaluate(() => globalThis.attempts)).toEqual([
                {model: 'first', draft: false, leaked: false},
                {model: 'second', draft: mode === 'reviewer', leaked: false},
            ]);
            await dialog.getByRole('button', {name: mode === 'reviewer' ? /Use Primary/ : /Use Candidate 2/}).click();
            await expect(page.locator('#code-editor').getByText(/^Applied as snapshot /)).toBeVisible({timeout: 30000});
            expect(await read()).toBe((mode === 'reviewer' ? '// Primary draft\n' : '// Second draft\n') + source);
        } finally { await closeElectronApp(app); }
    });
}
