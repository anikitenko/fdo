const {calloutContrast}=require('../helpers/calloutContrast.cjs');
const {writeFile} = require('node:fs/promises');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('assistant settings inherit per field and grants cover a single immutable request', async ({}, info) => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(({ipcMain}) => {
            globalThis.__runs = [];
            ipcMain.removeHandler('settings:ai_assistants:get-input-capabilities');
            ipcMain.handle('settings:ai_assistants:get-input-capabilities', () => ({text: true, images: false}));
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => ['Plugin engineer', 'SDK reviewer'].map((name,i) => ({
                id:'local-'+i, default:!i, purpose:'coding', provider:'ollama', name, model:i ? 'qwen' : 'codellama',
                baseUrl:'http://127.0.0.1:11434',
            })));
            ipcMain.removeHandler('ai-coding-agent:explain-code');
            ipcMain.handle('ai-coding-agent:explain-code', (event, data) => {
                globalThis.__runs.push(data.routing);
                return new Promise(resolve => {globalThis.__finish = () => resolve({success:true, requestId:data.requestId, content:'Review complete.'});});
            });
        });
        const editor = await openEditorWithMockedIPC(app, {__useRealAssistants:true, pluginDisplayName:'AWS FinOps'});
        await editor.waitForFunction(() => typeof window.__editorTestApi?.getState === 'function');
        const opened = app.waitForEvent('window');
        await editor.getByRole('tab', {name:/AI Coding Assistant/}).click();
        const page = await opened;
        await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').setContentSize(1060,980));
        const button = name => page.getByRole('button', {name,exact:true});
        const click = async name => (name === 'Conversation' ? page.getByRole('navigation', {name:'Task sections'}).getByRole('button', {name,exact:true}) : button(name)).click({timeout:7000});
        const field = name => page.getByLabel(name, {exact:true});
        const capture = name => page.screenshot({path:info.outputPath(name+'.png'), scale:'css'});
        const runs = () => app.evaluate(() => globalThis.__runs);
        await field('AI Coding Assistant appearance').selectOption('dark');
        const actionStyle = control => control.evaluate(element => {
            const style = getComputedStyle(element);
            return [style.backgroundColor, style.color, style.borderRadius, style.fontWeight];
        });
        const newTask = button('New task');
        await expect.poll(() => actionStyle(newTask)).toEqual(['rgb(102, 223, 192)', 'rgb(9, 41, 33)', '7px', '650']);
        const primaryStyle = await actionStyle(newTask);
        await click('New task');
        await field('Task description').fill('Review the monthly cost export');
        await click('Agent settings');
        const sections = page.getByRole('group', {name:'Agent settings sections'});
        await sections.getByRole('button',{name:'General'}).click();
        const guidance=button('Agent guidance');
        if (await guidance.getAttribute('aria-expanded')!=='true') await guidance.click();
        const note=page.getByRole('note',{name:'Smart Mode preview'});
        await expect(note).toBeVisible();
        for (const scheme of ['light','dark']) {
            await field('AI Coding Assistant appearance').selectOption(scheme);
            await expect(note).toHaveCSS('color-scheme',scheme);
            const [reading]=await note.evaluateAll(calloutContrast);
            expect(reading.fields).toHaveLength(6);
            expect(Math.min(reading.heading,...reading.fields)).toBeGreaterThanOrEqual(4.5);
            expect(reading.icon).toBeGreaterThanOrEqual(3);
            await note.screenshot({path:info.outputPath('smart-mode-'+scheme+'.png'),scale:'css'});
        }
        await sections.getByRole('button', {name:'Autonomy'}).press('Space');
        await expect(sections.getByRole('button', {pressed:true})).toHaveText('Autonomy');
        await click('Global');
        await field('Apply autonomy profile').selectOption('Guided');
        await click('Workspace');
        await field('Draft files').selectOption('false');
        await click('Task');
        await click('Pin Read project context');
        await field('Retry a failed check').selectOption('true');
        await page.getByText('Compare with new tasks').click();
        await capture('autonomy');
        await click('Inherit Read project context');
        await click('Collaboration');
        await click('Workspace');
        await field('Collaboration mode').selectOption('fallback');
        await field('Secondary assistant').selectOption('local-1');
        await click('Task');
        await field('Collaboration mode').selectOption('reviewer');
        await capture('collaboration');
        await click('New task');
        await field('Task description').fill('Review the SDK imports in @index.ts');
        await field('Task scope').selectOption('explain');
        await click('Inspect context');
        const inspector = page.getByRole('region', {name:'Context inspector'});
        await inspector.getByText('/index.ts',{exact:true}).click();
        await capture('context-inspector');
        await inspector.getByRole('button', {name:'Kept out',exact:false}).click();
        await expect(inspector).toContainText('Repair history');
        await inspector.getByRole('button', {name:'Request text'}).click();
        await expect(inspector).toContainText('Review the SDK imports');
        await click('Back to task');
        await click('Agent settings');
        await click('Autonomy');
        await expect(field('Retry a failed check')).toHaveValue('false');
        await expect(field('Draft files')).toHaveValue('false');
        await click('Collaboration');
        await expect(field('Collaboration mode')).toHaveValue('fallback');
        await expect(field('Secondary assistant')).toHaveValue('local-1');
        await page.getByRole('navigation', {name:'Task sections'}).getByRole('button', {name:'New task setup'}).click();
        await click('Start review');
        const grant = page.getByRole('dialog',{name:'Review sharing for this run'});
        await expect(grant).toContainText('SDK reviewer');
        await expect.poll(() => grant.evaluate(el => el.getAnimations({subtree:true}).length)).toBe(0);
        await capture('sharing-approval');
        await page.emulateMedia({reducedMotion:'reduce'});
        const zoom = value => app.evaluate(({BrowserWindow}, value) =>
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').webContents.setZoomFactor(value), value);
        await zoom(2);
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(600);
        const share = grant.getByRole('button', {name:'Share once & run'});
        await expect.poll(() => actionStyle(share)).toEqual(primaryStyle);
        const heading = grant.getByText('Review sharing for this run', {exact:true});
        const reviewRequest = grant.getByRole('button', {name:'Review request'});
        await reviewRequest.click();
        await expect(heading).toBeInViewport({ratio:.99});
        await expect(share).toBeInViewport({ratio:.99});
        await reviewRequest.click();
        await expect(heading).toBeInViewport({ratio:.99});
        await expect.poll(() => share.evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s');
        expect(await grant.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        // IntersectionObserver rounds fractional pixels at non-default zoom.
        for (const control of [share, grant.getByRole('button', {name:'Run solo'})]) {
            await expect(control).toBeInViewport({ratio: .99});
            expect(await control.evaluate(el => {
                const bounds = el.getBoundingClientRect();
                const dialog = el.closest('[role=dialog]').getBoundingClientRect();
                return bounds.left >= Math.max(0, dialog.left) && bounds.right <= Math.min(innerWidth, dialog.right) &&
                    bounds.top >= Math.max(0, dialog.top) && bounds.bottom <= Math.min(innerHeight, dialog.bottom);
            })).toBe(true);
        }
        // Electron's native capture preserves the entire viewport at non-default zoom.
        const image = await app.evaluate(async ({BrowserWindow}) => {
            const popup = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank');
            return (await popup.webContents.capturePage()).toPNG().toString('base64');
        });
        await writeFile(info.outputPath('sharing-zoom.png'), Buffer.from(image, 'base64'));
        await zoom(1);
        await page.emulateMedia({reducedMotion:'no-preference'});
        await grant.getByRole('button',{name:'Cancel'}).click();
        expect(await runs()).toEqual([]);
        await click('Conversation');
        await click('Submit');
        await grant.getByRole('button',{name:'Run solo'}).click();
        await expect.poll(runs).toEqual([expect.objectContaining({mode:'solo',enabled:false,chain:[]})]);
        await click('Agent settings');
        await expect(field('Collaboration mode')).toBeDisabled();
        await app.evaluate(() => {globalThis.__finish();});
        await expect(field('Collaboration mode')).toBeEnabled();
        await expect(field('Collaboration mode')).toHaveValue('fallback');
        await click('Conversation');
        await page.locator('#prompt-input').fill('Review another file');
        await click('Submit');
        await expect(grant).toBeVisible();
        await grant.getByRole('button',{name:'Share once & run'}).click();
        await expect.poll(runs).toHaveLength(2);
        expect((await runs())[1]).toMatchObject({mode:'fallback',enabled:true,chain:[expect.stringContaining('local-1')]});
        await app.evaluate(() => {globalThis.__finish();});
        await expect(page.getByTestId('ai-coding-response')).toContainText('Review complete.');
        await click('Agent settings');
        await click('Workspace');
        await click('Reset workspace');
        await expect(field('Collaboration mode')).toHaveValue('solo');
        await click('Autonomy');
        await expect(field('Draft files')).toHaveValue('false');
    } finally {await closeElectronApp(app);}
});
