const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('manual capture and cancellation stay local', async () => {
    test.setTimeout(90000);
    const electronApp = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await electronApp.firstWindow();
        const opening = electronApp.waitForEvent('window');
        // Plugin issue IPC is bound to a real editor window. The mocked main-window
        // editor fixture cannot save issues and is not a valid capture host.
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({name: 'Rose Calculator', template: 'utility'}),
        );
        const editorWindow = await opening;
        await editorWindow.waitForFunction(() =>
            window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'),
        );

        await editorWindow.evaluate(() => {
            window.__captureProviderCalls = [];
            const agent = window.electron?.aiCodingAgent;
            if (!agent) return;
            for (const name of ['smartMode', 'generateCode', 'editCode', 'explainCode', 'planCode']) {
                if (typeof agent[name] !== 'function') continue;
                const original = agent[name].bind(agent);
                agent[name] = (...args) => {
                    window.__captureProviderCalls.push(name);
                    return original(...args);
                };
            }
        });

        await editorWindow.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        const issues = editorWindow.getByRole('button', {name: 'Issues'});
        await expect(issues.first()).toBeVisible();
        await issues.first().click();
        await editorWindow.getByRole('button', {name: 'New issue'}).first().click();
        await editorWindow.getByLabel('Title').fill('Offline title only');
        await editorWindow.getByRole('button', {name: 'Save issue'}).click();
        await expect(editorWindow.getByRole('heading', {name: 'Issue saved'})).toBeVisible();
        await editorWindow.getByRole('button', {name: 'Open issue'}).click();
        await expect(editorWindow.getByRole('heading', {name: 'Offline title only'})).toBeVisible();
        await editorWindow.getByRole('button', {name: 'New issue'}).first().click();
        await editorWindow.getByLabel('Title').fill('Cancelled draft');
        await editorWindow.getByRole('button', {name: 'Cancel'}).click();
        await expect(editorWindow.getByRole('heading', {name: 'Offline title only'})).toBeVisible();

        const calls = await editorWindow.evaluate(() => window.__captureProviderCalls || []);
        expect(calls).toEqual([]);
    } finally {
        await closeElectronApp(electronApp);
    }
});

for (const source of ['test', 'build', 'preview', 'conversation', 'review']) {
    test('captures only the selected ' + source + ' evidence in a real plugin', async () => {
        test.setTimeout(40000);
        const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
        try {
            await app.evaluate(({ipcMain}) => {
                globalThis.calls = [];
                ipcMain.removeHandler('settings:ai_assistants:get');
                ipcMain.handle('settings:ai_assistants:get', () => [
                    {
                        id: 'test',
                        name: 'Test assistant',
                        provider: 'openai',
                        model: 'gpt-4o',
                        purpose: 'coding',
                        default: true,
                    },
                ]);
                ipcMain.removeHandler('ai-coding-agent:plan-code');
                ipcMain.handle('ai-coding-agent:plan-code', () => {
                    globalThis.calls.push('plan');
                    throw Error('No repair requested');
                });
                ipcMain.removeHandler('ai-coding-agent:smart-mode');
                ipcMain.handle('ai-coding-agent:smart-mode', (_event, {requestId}) => {
                    globalThis.calls.push('review');
                    return {
                        requestId,
                        success: true,
                        usage: {input_tokens: 200000, output_tokens: 100},
                        content: JSON.stringify({
                            status: 'partial',
                            summary: 'Inspection complete',
                            actions: [],
                            limitations: ['Runtime not inspected'],
                            findings: ['Unrelated defect', 'Selected defect'].map((issue) => ({
                                severity: 'error',
                                file: '/logic.ts',
                                issue,
                                evidence: issue + ' evidence',
                                repair: 'Check valid inputs.',
                            })),
                        }),
                    };
                });
            });
            const home = await app.firstWindow();
            const opening = app.waitForEvent('window');
            await home.evaluate(() =>
                window.electron.system.openEditorWindow({name: 'Rose Calculator', template: 'utility'}),
            );
            const page = await opening;
            await page.waitForFunction(() =>
                window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'),
            );
            const button = (name) => page.getByRole('button', {name, exact: true});
            const calls = () => app.evaluate(() => globalThis.calls.length);
            if (source === 'test' || source === 'build') {
                const build = source === 'build';
                await page.evaluate(
                    (build) =>
                        build
                            ? window.__editorTestApi.createFile('/index.ts', 'export const broken = ;')
                            : window.__editorTestApi.createFile(
                                  '/starter.test.ts',
                                  'throw new Error("FAIL_TEST_MARKER")',
                              ),
                    build,
                );
                await button(build ? 'Compile' : 'Run Tests').click();
                await page.getByRole('tab', {name: build ? 'Build' : 'Test', exact: true}).click();
                await button('Save as issue').first().click({timeout: 16000});
            } else if (source === 'preview') {
                const preview = app.waitForEvent('window');
                await button('Live UI editor').click();
                await (await preview).getByRole('button', {name: 'Report issue'}).click();
            } else {
                await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
                if (source === 'review') {
                    await button('Review & repair').click();
                    await expect(button('Convert to issue')).toHaveCount(2, {timeout: 12000});
                    await button('Convert to issue').last().click();
                } else {
                    await page.locator('#prompt-input').fill('Explain my selected input');
                    await button('Submit').click();
                    await button('Create issue from message').first().click({timeout: 12000});
                }
            }
            const form = page.getByRole('form', {name: 'Capture issue'});
            await expect(form).toBeVisible();
            const before = await calls();
            const title = await form.getByLabel('Title', {exact: true}).inputValue();
            expect(title).not.toMatch(/\/private\/|\/Users\/|\/home\//);
            if (source === 'review') {
                expect(title).toBe('Selected defect');
                await expect(form).not.toContainText('Unrelated defect');
            }
            await button('Save issue').first().click();
            await expect(button('Open issue').first()).toBeVisible();
            const rows = await page.evaluate(
                async () => (await window.electron.aiCodingAgent.pluginIssues({op: 'list'})).issues,
            );
            expect(rows).toHaveLength(1);
            expect(rows[0].source).toBe(source);
            expect(rows[0].evidenceRefs).toHaveLength(1);
            expect(await calls()).toBe(before);
        } finally {
            await closeElectronApp(app);
        }
    });
}
