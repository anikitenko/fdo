const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');
const {repairCheckpoint} = require('./helpers/repairCheckpoint');
test('SDK recovery identifies an unsent request and resumes the same linked attempt', async () => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_LIVE_AI: '0'}});
    try {
        await app.evaluate(() => {
            globalThis.__generationCalls = [];
            globalThis.fetch = async (url, options = {}) => {
                const address = String(url?.url || url);
                if (address.endsWith('/models/fixture-model')) return Response.json({id: 'fixture-model'});
                if (address.endsWith('/models')) return Response.json({data: [{id: 'fixture-model'}]});
                const body = String(options.body || '');
                globalThis.__generationCalls.push({
                    reviewed: body.includes('decimal-fixture'),
                    leaked: /PRIVATE_FIXTURE|REMOVED_FIXTURE|\/home\/fixture/.test(body),
                });
                throw Error('offline audit transport');
            };
        });
        const home = await app.firstWindow();
        await home.evaluate(() =>
            window.electron.settings.ai.addAssistant({
                name: 'Audit fixture',
                provider: 'openai',
                model: 'fixture-model',
                purpose: 'coding',
                apiKey: 'fixture',
            }),
        );
        const opened = app.waitForEvent('window');
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({name: 'Rose Calculator', template: 'utility'}),
        );
        const page = await opened;
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'));
        const btn = (name) => page.getByRole('button', {name, exact: true}).first();
        await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        await btn('Issues').click();
        await btn('New issue').click();
        await page.getByLabel('Title', {exact: true}).fill('Decimal addition');
        await page.getByLabel('Acceptance criteria', {exact: true}).fill('0.1 + 0.2 should display 0.3');
        await page.getByLabel('File paths', {exact: true}).fill('logic.ts');
        await btn('Save issue').click();
        await btn('Open issue').click();
        await btn('Ask AI to fix').click();
        const attach = async (name, text) => {
            await btn('Add context').click();
            await btn('Attachments').click();
            const picker = page.waitForEvent('filechooser');
            await page.getByRole('option', {name: 'Choose from device…'}).click();
            return (await picker).setFiles(text ? {name, mimeType: 'text/plain', buffer: Buffer.from(text)} : []);
        };
        await attach(null, null);
        await attach('removed.txt', 'REMOVED_FIXTURE');
        await btn('Remove removed.txt').click();
        await attach('note.txt', 'decimal-fixture token=PRIVATE_FIXTURE /home/fixture/secret');
        await expect(btn('Remove note.txt')).toBeVisible();
        await btn('Review brief').click();
        const confirm = btn('Confirm linked task');
        await confirm.click();
        const recovery = btn('Review SKILL.md and resume');
        await expect(recovery).toBeVisible({timeout: 15000});
        await expect(page.getByText(/No provider request was sent/).first()).toBeVisible();
        expect(await app.evaluate(() => globalThis.__generationCalls)).toEqual([]);
        const attempt = async () =>
            page.evaluate(
                async () => (await window.electron.aiCodingAgent.pluginIssues({op: 'list'})).issues[0].attempts,
            );
        const first = await attempt();
        const saved = await repairCheckpoint(app);
        expect(saved.repair.usage.requests).toBe(0);
        expect(saved.repair.issueAttempt).toBe(first[0].id);
        expect(saved.repair.guidePreflight).toBe(true);
        await recovery.click();
        const approval = page.getByTestId('approve-plugin-guide');
        await expect(approval).toBeVisible({timeout: 12000});
        expect((await repairCheckpoint(app)).id).toBe(saved.id);
        expect(await app.evaluate(() => globalThis.__generationCalls)).toEqual([]);
        await approval.click();
        await expect.poll(() => app.evaluate(() => globalThis.__generationCalls.length)).toBeGreaterThan(0);
        const calls = await app.evaluate(() => globalThis.__generationCalls);
        expect(calls.some(call => call.reviewed)).toBe(true);
        expect(calls.every(call => !call.leaked)).toBe(true);
        expect((await attempt()).map((row) => row.id)).toEqual([first[0].id]);
    } finally {
        await closeElectronApp(app);
    }
});
