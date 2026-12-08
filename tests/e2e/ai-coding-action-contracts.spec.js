const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('explicit modes preserve their target, reply contract and Changes preference in the editor', async ({}, testInfo) => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(({ipcMain}) => {
            globalThis.__actionCalls = [];
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'contracts', name: 'Action fixture', provider: 'openai', model: 'fixture', purpose: 'coding', default: true, apiKey: 'fixture'}]);
            for (const action of ['explain', 'edit', 'fix', 'generate', 'plan']) {
                const channel = `ai-coding-agent:${action}-code`;
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, (event, payload) => {
                    globalThis.__actionCalls.push({action, ...payload});
                    const content = action === 'explain' ? 'The supplied module exports a constant named value.'
                        : action === 'edit' ? 'No changes proposed: the value already matches the requested behavior.'
                            : '```ts\nexport const value = 2;\n```\nAlternative:\n```ts\nexport const value = 3;\n```';
                    // Deliberately return without stream-done: the completed IPC
                    // result must render even when that event was lost.
                    const reply = {success: true, requestId: payload.requestId, content};
                    if (action !== 'explain') return reply;
                    const report = (message, metadata) => event.sender.send('ai-coding-agent:on_off:stream-delta',
                        {requestId: payload.requestId, type: 'status', message, metadata});
                    for (const [message, metadata] of [
                        ['Codex started reasoning.', {phase: 'reasoning'}],
                        ['Finished reading workspace files.', {phase: 'file-read', paths: ['index.ts']}],
                        ['Loading assigned Codex skill instructions.', {phase: 'skill-load', paths: ['review/SKILL.md']}],
                    ]) {
                        report(message, metadata);
                    }
                    for (let index = 1; index <= 20; index++) report(`Processing step ${index}.`, {phase: 'generation'});
                    globalThis.reportCodingActivityStep = step => report(`Processing step ${step}.`, {phase: 'generation'});
                    return new Promise(resolve => {globalThis.finishCodingActivityReply = () => resolve(reply);});
                });
            }
        });
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts'));
        await page.waitForFunction(() => window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.evaluate(() => {
            window.__editorTestApi.createFile('/index.ts', 'export const value = 1;');
            window.__editorTestApi.setEditorPosition(1, 1);
        });
        await page.getByRole('tab', {name: 'AI Coding Agent', exact: true}).click();
        const action = page.locator('#action-select'), input = page.locator('#prompt-input');
        const submit = page.getByRole('button', {name: 'Submit', exact: true});
        await action.selectOption('explain');
        await expect(page.locator('#ai-change-mode')).toBeDisabled();
        await input.fill('Explain how to create /README.md. Focus on the supplied export.');
        await submit.click();
        await expect(page.getByTestId('ai-agent-working-dots')).toBeVisible();
        const status = page.getByRole('dialog', {name: 'AI Coding Agent status'});
        const liveActivity = status.getByRole('list', {name: 'Coding activity'});
        await expect(liveActivity).toContainText('Thinking Codex started reasoning.');
        await expect(liveActivity).toContainText('Reading Finished reading workspace files.');
        await expect(liveActivity.getByText('index.ts', {exact: true})).toBeVisible();
        await expect(liveActivity).toContainText('Skill Loading assigned Codex skill instructions.');
        await expect(liveActivity.getByText('review/SKILL.md', {exact: true})).toBeVisible();
        const distanceFromLatest = () => liveActivity.evaluate(list => list.scrollHeight - list.clientHeight - list.scrollTop);
        await expect(liveActivity).toContainText('Processing step 20.');
        await expect.poll(distanceFromLatest).toBeLessThanOrEqual(1);
        await liveActivity.evaluate(list => {list.scrollTop = 0;});
        const jump = status.getByRole('button', {name: 'Jump to latest'});
        await expect(jump).toBeVisible();
        await app.evaluate(() => globalThis.reportCodingActivityStep(21));
        await expect(liveActivity).toContainText('Processing step 21.');
        await expect.poll(() => liveActivity.evaluate(list => list.scrollTop)).toBe(0);
        await jump.click();
        await app.evaluate(() => globalThis.reportCodingActivityStep(22));
        await expect(liveActivity).toContainText('Processing step 22.');
        await expect.poll(distanceFromLatest).toBeLessThanOrEqual(1);
        await status.getByRole('button', {name: 'Close AI Coding Agent status'}).click();
        await app.evaluate(() => globalThis.finishCodingActivityReply());
        await expect(page.getByText('Explanation Ready', {exact: true})).toBeVisible();
        await expect(page.getByTestId('ai-agent-working-dots')).toHaveCount(0);
        await expect(page.getByText(/^Last request activity/)).toBeVisible();
        await expect(page.getByTestId('ai-coding-response')).toContainText('exports a constant');
        await expect(page.getByRole('button', {name: 'Apply proposed changes'})).toHaveCount(0);
        await action.selectOption('edit');
        await expect(page.locator('#ai-change-mode')).toHaveValue('apply');
        await expect(page.getByTestId('ai-action-contract')).toContainText('Open file /index.ts');
        await input.fill('Keep the exported value equal to one.');
        await submit.click();
        await expect(page.locator('#code-editor').getByText('No Changes Proposed', {exact: true})).toBeVisible();
        await status.getByRole('button', {name: 'Close AI Coding Agent status'}).click();
        await action.selectOption('generate');
        await input.fill('Generate an exported value.');
        await submit.click();
        await expect(page.locator('#code-editor').getByText('Clarify the Proposal', {exact: true})).toBeVisible();
        await status.getByRole('button', {name: 'Close AI Coding Agent status'}).click();
        await expect(page.getByRole('button', {name: 'Apply proposed changes'})).toHaveCount(0);
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'))).toBe('export const value = 1;');
        const calls = await app.evaluate(() => globalThis.__actionCalls);
        expect(calls.map(call => call.action)).toEqual(['explain', 'edit', 'generate']);
        expect(calls[0]).toMatchObject({targetFilePath: '/index.ts', code: 'export const value = 1;'});
        expect(calls[0].prompt).toContain('Focus on the supplied export');
        expect(calls[1]).toMatchObject({targetFilePath: '/index.ts', code: 'export const value = 1;'});
        await page.getByTestId('ai-action-contract').scrollIntoViewIfNeeded();
        await page.screenshot({path: testInfo.outputPath('action-contracts.png')});
    } finally {await closeElectronApp(app);}
});
