const {test, expect, _electron: electron} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('restart preserves the first file and requires an explicit resume for the remaining scope', async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-issue-restart-'));
    let app;
    async function open(interrupt) {
        app = await launchElectronApp(electron, {
            isolatedUserDataDir: true,
            env: {FDO_E2E_USER_DATA_DIR: profile, FDO_E2E_LIVE_AI: '0'},
        });
        await app.evaluate(({ipcMain}, interrupt) => {
            globalThis.scopes = [];
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [
                {
                    id: 'fixture',
                    name: 'Test assistant',
                    provider: 'openai',
                    model: 'gpt-4o',
                    purpose: 'coding',
                    default: true,
                },
            ]);
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                globalThis.scopes.push(request.repairPaths);
                if (interrupt && globalThis.scopes.length === 2) return new Promise(() => {});
                const source = request.workspaceFiles.find((file) => file.path === request.repairPaths[0]);
                return {success: true, files: [{...source, content: source.content + '\n// Reviewed change'}]};
            });
        }, interrupt);
        const home = await app.firstWindow();
        const opening = app.waitForEvent('window');
        await home.evaluate(
            (create) =>
                window.electron.system.openEditorWindow({
                    name: 'Rose Calculator',
                    ...(create && {template: 'utility'}),
                }),
            interrupt,
        );
        const page = await opening;
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'));
        await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        return page;
    }
    try {
        let page = await open(true);
        const button = (name) => page.getByRole('button', {name, exact: true}).first();
        const issue = () =>
            page.evaluate(async () => (await window.electron.aiCodingAgent.pluginIssues({op: 'list'})).issues[0]);
        await button('Issues').click();
        await button('New issue').click();
        await page.getByLabel('Title', {exact: true}).fill('Decimal addition');
        await page.getByLabel('Acceptance criteria', {exact: true}).fill('Preserve integer sums.');
        await page.getByLabel('File paths', {exact: true}).fill('logic.ts\nindex.ts');
        await button('Save issue').click();
        await button('Open issue').click();
        await button('Ask AI to fix').click();
        await button('Review brief').click();
        await button('Confirm linked task').click();
        const scopes = () => app.evaluate(() => globalThis.scopes);
        await expect.poll(scopes).toHaveLength(2);
        await expect(page.getByTestId('ai-agent-status-trigger').locator('time')).toHaveText(/[1-9]\d*s/);
        const activity = page.getByTestId('ai-agent-status-popover');
        if (!await activity.isVisible()) await page.getByTestId('ai-agent-status-trigger').click();
        await expect(activity).toContainText(/[1-9]\d*s elapsed/);
        const pending = (await scopes())[1];
        expect(pending).toHaveLength(1);
        const first = await issue();
        await closeElectronApp(app);
        app = null;
        page = await open(false);
        expect((await issue())?.id).toBe(first.id);
        const repair = page.getByRole('button', {name: /Repair #1/}).first();
        await expect(repair).toContainText('Unfinished');
        await repair.click();
        await expect(button('Resume')).toBeVisible();
        expect(await scopes()).toEqual([]);
        await button('Resume').click();
        await expect.poll(async () => (await issue()).status).toBe('needs_review');
        expect(await scopes()).toEqual([pending]);
        expect((await issue()).attempts.map((item) => item.id)).toEqual([first.attempts[0].id]);
    } finally {
        await closeElectronApp(app);
        fs.rmSync(profile, {recursive: true, force: true});
    }
});
