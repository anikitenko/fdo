const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('a conversational queue stays local, frozen and sequential across the monitor and companion', async () => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_LIVE_AI: '0'}});
    try {
        await app.evaluate(({ipcMain}) => {
            globalThis.plans = [];
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [
                {id: 'fixture', name: 'Queue assistant', provider: 'openai', model: 'gpt-4o', purpose: 'coding', default: true},
            ]);
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                globalThis.plans.push({prompt:request.prompt,paths:request.repairPaths});
                const source = request.workspaceFiles.find(file => file.path === '/logic.ts');
                return {success:true, files:[{...source, content:source.content + '\n// First reviewed change'}]};
            });
        });
        const home = await app.firstWindow();
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name:'Rose Calculator',template:'utility'}));
        const editor = await opening;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'));
        const create = async (title, expected, priority = 'high') => {
            const result = await editor.evaluate(fields => window.electron.aiCodingAgent.pluginIssues({
                op:'create',commandId:crypto.randomUUID(),relativePaths:['logic.ts'],...fields,
            }), {title, priority, ...(expected && {expected})});
            expect(result.ok, result.error).toBe(true);
        };
        const snapshot = () => editor.evaluate(() => window.electron.aiCodingAgent.pluginIssues({op:'list'}));
        const plans = () => app.evaluate(() => globalThis.plans);
        await create('First decimal issue','Preserve the sum.');
        await create('Keyboard defect','Keep keyboard shortcuts.');
        await create('Clarify rounding');
        await create('Lower priority marker','Keep this local.', 'low');
        await editor.getByRole('tab',{name:'AI Coding Assistant'}).click({modifiers:['Shift']});
        const popout = app.waitForEvent('window');
        await editor.getByRole('button',{name:'Open assistant window'}).click();
        const page = await popout;
        const button = name => page.getByRole('button',{name,exact:true}).first();
        const prompt = page.getByPlaceholder(/Describe a task or type @/).first();
        await prompt.fill('Address all high-priority issues one by one, save progress and stop when you need me');
        await button('Preview issue queue').click();
        const queue = page.getByRole('region',{name:'Repair queue'});
        const rows = queue.getByRole('listitem');
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(2)).toContainText('Clarification required');
        await expect(queue).toContainText('rose-calculator');
        await page.screenshot({path:test.info().outputPath('queue-preview.png'),scale:'css'});
        await button('Move #3 up').press('Enter');
        await expect(rows.nth(1)).toContainText('Clarify rounding');
        await expect(rows.nth(1).getByRole('button',{name:/Clarify rounding/})).toBeFocused();
        await expect(queue.getByRole('status')).toHaveText('Issue #3 moved to position 2 of 3.');
        await expect(rows.nth(1).getByRole('button',{name:/Position 2 of 3.*Clarify rounding/})).toBeFocused();
        expect(await plans()).toEqual([]);
        await button('Start queue').click();
        await expect(button('Review brief')).toBeVisible();
        await create('Late priority marker','Save this for later.');
        expect((await snapshot()).queue.entries.map(item => item.number)).toEqual([1,3,2]);
        expect(await plans()).toEqual([]);
        await button('Review brief').click();
        await button('Confirm linked task').click();
        await expect.poll(async () => (await snapshot()).issues.find(i => i.number === 1).status).toBe('needs_review');
        const sent = await plans();
        expect(sent).toHaveLength(1);
        expect(sent[0].paths).toEqual(['/logic.ts']);
        expect(sent[0].prompt).not.toMatch(/Keyboard defect|Clarify rounding|Late priority marker|Lower priority marker/);
        if (!await button('Apply proposed changes').isVisible()) await button('Review changes').click();
        await button('Apply proposed changes').click();
        const approve = page.getByRole('button',{name:/^Approve$|^Allow once$|^Apply and continue$|^Continue$/}).first();
        if (await approve.isVisible()) await approve.click();
        await expect(button('Record manual check')).toBeVisible({timeout:22000});
        await page.getByLabel(/Manual check for/).first().fill('Checked the displayed sum.');
        await button('Record manual check').click();
        await button('Confirm expected behavior').click();
        await button('Verify and close').click();
        await expect.poll(async () => (await snapshot()).queue.entries[0].result).toBe('verified');
        const monitor = editor.getByRole('region',{name:'Task monitor'});
        await expect(monitor.getByRole('button',{name:/Queue · 2 of 3/})).toContainText('Clarify outcome');
        const decision = page.getByRole('button',{name:/Queue · 2 of 3.*Clarify outcome/}).first();
        if (await decision.isVisible()) {
            expect(await decision.locator('small').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        }
        await monitor.screenshot({path:test.info().outputPath('monitor.png'),scale:'css'});
        await button('View queue · 2 of 3').click();
        await expect(queue).toContainText('1 verified');
        await expect(rows.nth(1)).toContainText('Clarification required');
        await page.screenshot({path:test.info().outputPath('queue-progress.png'),scale:'css'});
        await button('Resume queue').click();
        await expect(page.getByText(/missing a confirmed expected outcome/)).toBeVisible();
        await monitor.getByRole('button',{name:/Queue · 2 of 3/}).click();
        await button('Pause queue').click();
        await expect(button('Resume queue')).toBeVisible();
        const win = await app.browserWindow(page);
        await win.evaluate(window => {
            window.setContentSize(720, 860);
            window.webContents.setZoomFactor(2);
        });
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(360);
        await button('Resume queue').focus();
        await expect(button('Resume queue')).toBeInViewport({ratio:1});
        expect(await queue.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        const paused = await win.evaluate(async window => (await window.capturePage()).toPNG().toString('base64'));
        require('node:fs').writeFileSync(test.info().outputPath('paused-360.png'), Buffer.from(paused,'base64'));
        await button('Remove #2').press('Enter');
        await expect(rows.last()).toContainText('skipped');
        await button('Stop queue').click();
        await expect(queue.getByText('Queue summary')).toBeVisible();
        expect((await snapshot()).issues).toHaveLength(5);
        expect(await plans()).toHaveLength(1);
    } finally {
        await closeElectronApp(app);
    }
});

test('queue preview preserves the focused row, position and gating when switching windows', async () => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir:true, env:{FDO_E2E_LIVE_AI:'0'}});
    try {
        // The editor reads settings at mount, even while its assistant tab is hidden.
        await app.evaluate(({ipcMain}) => {
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get',() => [
                {id:'fixture',name:'Offline',model:'gpt-4o',provider:'openai',purpose:'coding',default:true},
            ]);
            globalThis.sends = 0;
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code',() => { globalThis.sends++; return {success:false}; });
        });
        const home = await app.firstWindow();
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name:'Rose Calculator',template:'utility'}));
        const editor = await opening;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/logic.ts'));
        for (const title of ['Rose decimal addition','Block a second decimal point']) {
            const result = await editor.evaluate(title => window.electron.aiCodingAgent.pluginIssues({
                op:'create',title,priority:'high',commandId:crypto.randomUUID(),relativePaths:['logic.ts'],
            }), title);
            expect(result.ok).toBe(true);
        }
        const button = (window,name) => window.getByRole('button',{name,exact:true});
        const moved = window => window.getByRole('region',{name:'Repair queue'})
            .getByRole('button',{name:/Position 1 of 2.*Block a second decimal point/});
        await editor.getByRole('tab',{name:'AI Coding Assistant'}).click({modifiers:['Shift']});
        await expect(button(editor,'Open assistant window')).toBeVisible();
        const composer = editor.getByPlaceholder(/Describe a task or type @/).first();
        await expect(composer).toBeEditable();
        await composer.fill('Address all high-priority issues one by one');
        await button(editor,'Preview issue queue').press('Enter');
        await button(editor,'Move #2 up').press('Enter');
        await expect(moved(editor)).toBeFocused();
        const opened = app.waitForEvent('window');
        await button(editor,'Open assistant window').press('Enter');
        const companion = await opened;
        await expect(moved(companion)).toBeFocused();
        await expect(companion.locator('[data-assistant-toolbar]')).toContainText(/rose.calculator/i);
        await expect(companion).toHaveTitle(/AI Coding Assistant · rose.calculator · FDO/i);
        // The native window can close between Enter keydown and keyup.
        const closed = companion.waitForEvent('close');
        await button(companion,'Return to editor').press('Enter').catch(error => {
            if (!companion.isClosed() || !/has been closed/.test(error.message)) throw error;
        });
        await closed;
        await expect(moved(editor)).toBeFocused();
        await button(editor,'Start queue').press('Enter');
        await expect(editor.getByLabel(/Repair brief for issue 2.*Confirm the expected outcome/)).toBeFocused();
        await expect(button(editor,'Confirm linked task')).toBeDisabled();
        expect(await app.evaluate(() => globalThis.sends)).toBe(0);
    } finally {
        await closeElectronApp(app);
    }
});
