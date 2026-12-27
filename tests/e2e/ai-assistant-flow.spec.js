const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('task setup, execution, guide approval and isolated creation use the selected task', async ({}, info) => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(({ipcMain}) => {
            const mock = (name, handler) => {
                ipcMain.removeHandler(name);
                ipcMain.handle(name, handler);
            };
            mock('settings:ai_assistants:get', () => [{id: 'flow', name: 'Plugin engineer', provider: 'openai', model: 'fixture', purpose: 'coding', default: true}]);
            mock('ai-coding-agent:explain-code', (event, data) => {
                globalThis.__request = data;
                for (const [phase, message] of [['file-read', 'Read the plugin entry point.'], ['analysis', 'Reviewing SDK imports.']]) {
                    event.sender.send('ai-coding-agent:on_off:stream-delta', {requestId: data.requestId, type: 'status', message, metadata: {phase}});
                }
                return new Promise(resolve => {globalThis.__finishRead = () => resolve({success: true, requestId: data.requestId,
                    content: 'I checked `index.ts`. The entry point exports a constant. No SDK imports were found.\n\n**Next step**\n\nCheck that the SDK registration runs when the plugin loads, then exercise it in a startup test.\n\n```typescript\nconst cost = 0; // valid amount\n```'});});
            });
            mock('ai-coding-agent:plan-code', (event, data) => {
                if (data.repairPaths) {
                    globalThis.__repairs.push(data.repairPaths);
                    return {success: true, requestId: data.requestId, content: '// FILE: /index.ts\nexport const dollars = 0;'};
                }
                globalThis.__repairs = [];
                globalThis.__scaffold = data;
                event.sender.send('ai-coding-agent:on_off:stream-delta', {requestId: data.requestId, type: 'skill-review',
                    content: '# Cost Lens\n\nSummarize spend by service. Include zero-cost services.', report: {sdkVersion: 'fixture'}});
                return new Promise(resolve => {globalThis.__approve = guide => resolve({success: true, requestId: data.requestId,
                    content: ['// FILE: /SKILL.md', guide, '// FILE: /index.ts', 'export const dollars = missing;',
                        '// FILE: /render.test.ts', 'test("includes zero", () => expect(0).toBe(0));'].join('\n')});});
            });
            mock('ai-coding-agent:ai-coding-review-skill', (_, data) => {
                if (data.requestId !== globalThis.__scaffold.requestId) throw new Error('Unexpected approval target');
                if (!data.checkOnly) globalThis.__approve(data.content);
                return {success: true};
            });
            mock('plugin:plugin-check-publishing', () => ({valid: true, errors: []}));
            mock('plugin:plugin-typecheck', (_, data) => data.latestContent['/index.ts']?.includes('missing') ?
                {success:false, diagnostics:[{path:'/index.ts', line:1, column:24, code:2304, message:'Unknown value.'}]} : {success:true});
            for (const name of ['plugin:build', 'plugin:run-tests']) mock(name, () => ({success: true, results: [{passed: true, name: 'includes zero', file: '/render.test.ts'}]}));
        });
        // The initiating editor owns the separate scaffold checkpoint.
        const home = await app.firstWindow();
        const openingEditor = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'AWS Cost Explorer', template: 'basic'}));
        const editor = await openingEditor;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const source = () => editor.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'));
        const before = await source();
        const opened = app.waitForEvent('window');
        await editor.getByRole('tab', {name: /AI Coding Assistant/}).click();
        const page = await opened;
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').setContentSize(1020, 780);
        });
        const click = name => page.getByRole('button', {name, exact: true}).click({timeout: 6000});
        const capture = name => page.screenshot({path: info.outputPath(name + '.png'), scale: 'css', animations:'disabled'});
        const nav = page.getByRole('navigation', {name: 'Task sections'});
        await page.getByLabel('AI Coding Assistant appearance').selectOption('dark');
        await click('New task');
        const input = page.getByLabel('Task description');
        await input.fill('Review startup and SDK imports');
        await page.getByRole('group', {name: 'Task starters'}).getByRole('button', {name: 'Review'}).click();
        await expect(input).toHaveValue('Review startup and SDK imports');
        await page.locator('[data-fdo-trigger]').filter({hasText: 'Context'}).click();
        await page.getByRole('checkbox', {name: 'index.ts', exact: true}).check();
        await expect(input).toHaveValue(/@index.ts/);
        await capture('new-task');
        await click('Inspect context');
        await click('Back to task');
        await click('Start review');
        await expect(page.getByText('Reviewing SDK imports.', {exact: true}).first()).toBeVisible();
        expect(await app.evaluate(() => globalThis.__request.prompt)).toContain('Review startup and SDK imports');
        await capture('agent-execution');
        await app.evaluate(() => {globalThis.__finishRead();});
        await expect(page.getByRole('heading', {name: 'Explanation Ready'})).toBeVisible();
        await nav.getByRole('button', {name: 'Conversation'}).click();
        await expect(page.getByTestId('ai-coding-response')).toContainText('No SDK imports');
        const replyColors = () => page.getByTestId('ai-coding-response').evaluate(element =>
            ['p', 'code', 'strong'].map(selector => getComputedStyle(element.querySelector(selector)).color));
        await expect.poll(replyColors).toEqual(Array(3).fill('rgb(236, 240, 246)'));
        const code = page.getByTestId('ai-coding-response').locator('code.hljs');
        const colors = () => code.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el.querySelector('.hljs-keyword')).color]);
        await expect.poll(colors).toEqual(['rgb(16, 19, 24)', 'rgb(182, 154, 249)']);
        await capture('conversation');
        await page.getByLabel('AI Coding Assistant appearance').selectOption('light');
        await expect.poll(replyColors).toEqual(Array(3).fill('rgb(24, 34, 46)'));
        await expect.poll(colors).toEqual(['rgb(249, 250, 252)', 'rgb(113, 80, 191)']);
        await expect.poll(() => page.evaluate(() => document.getAnimations().filter(a => a instanceof CSSTransition).length)).toBe(0);
        await capture('conversation-light');
        await page.getByLabel('AI Coding Assistant appearance').selectOption('dark');
        await click('Create plugin');
        await page.getByLabel('Plugin name').fill('Cost Lens');
        await page.getByLabel('What should it do?').fill('Show monthly AWS spend by service and region.');
        await page.getByLabel(/How will you verify/).fill('Include free services in the CSV export.');
        await capture('create-plugin');
        await click('Agent settings');
        await click('Autonomy');
        await page.getByLabel('Apply autonomy profile').selectOption('Independent');
        await nav.getByRole('button', {name:'Create plugin setup'}).click();
        await click('Preview guide');
        await expect(page.getByRole('heading', {name: 'Review the plugin brief'})).toBeVisible();
        await click('Generate SKILL.md');
        const guide = page.getByLabel('Plugin guide', {exact: true});
        await expect(guide).toBeVisible();
        const request = await app.evaluate(() => globalThis.__scaffold);
        expect(request).toMatchObject({newPlugin: true, workspaceId: 'sandbox_cost-lens',
            workspaceFiles: [], reviewWorkspace: [], context: ''});
        await guide.fill('# Cost Lens\n\nInclude zero-cost services in CSV.');
        const check = page.getByRole('button', {name: 'Check compatibility'});
        await check.press('Enter');
        await expect(page.getByText(/Compatibility check passed/)).toBeVisible();
        await expect(check).toBeFocused();
        await expect(page.getByLabel('Run settings')).toContainText('Independent');
        await expect(page.getByLabel('Run settings')).toContainText('Plugin engineer');
        await expect(page.getByLabel('Run settings')).toContainText('Solo');
        const approval = page.getByRole('group', {name:'Plugin guide approval'});
        await expect(approval.getByRole('button', {name:'Approve guide & run'}))
            .toHaveAccessibleDescription(/Compatibility check passed. Approval is still required/);
        await expect(approval.getByText(/Only the new workspace/)).toBeInViewport();
        await expect(approval.getByRole('button', {name:'Approve guide & run'})).toBeInViewport();
        await capture('plugin-guide');
        const draft = () => editor.evaluate(() => localStorage.getItem('sandbox_cost-lens'));
        expect(await draft()).toBeNull();
        expect(await source()).toBe(before);
        expect(await app.evaluate(() => globalThis.__repairs)).toEqual([]);
        await click('Approve guide & run');
        await expect(page.getByRole('heading', {name: 'Review plugin files'})).toBeVisible();
        await expect(page.locator('pre')).toContainText('zero-cost services in CSV');
        expect(await app.evaluate(() => globalThis.__repairs)).toEqual([['/index.ts']]);
        await capture('plugin-review');
        expect(await draft()).toBeNull();
        await nav.getByRole('button', {name: 'Checks', exact: true}).click();
        const checks = page.getByRole('region', {name:'Verification checks'});
        const candidate = checks.getByRole('listitem').filter({hasText:'Candidate tests'});
        await expect(candidate.getByText('Passed', {exact:true})).toBeVisible();
        await expect(checks.getByRole('listitem').filter({hasText:'Approved acceptance tests'}))
            .toHaveAttribute('data-status', 'not-run');
        const candidateCheck = checks.getByRole('button', {name:'Verification details'});
        await candidateCheck.press('Enter');
        await expect(candidateCheck).toHaveAttribute('aria-expanded', 'true');
        await expect(checks.getByText(/No approved acceptance criteria/)).toBeVisible();
        await capture('verification-checks');
        await nav.getByRole('button', {name: 'Review', exact: true}).click();
        await click('Create workspace');
        await expect(page.getByRole('heading', {name: 'Workspace created'})).toBeVisible();
        await nav.getByRole('button', {name: 'Agent execution', exact: true}).click();
        await expect(page.getByRole('heading', {name: 'Workspace created'})).toBeVisible();
        // The earlier review step stays in the timeline, never as the current action.
        await expect(page.getByRole('heading', {name:'Ready for review'})).toHaveCount(0);
        await expect(page.getByRole('button', {name:'View files', exact:true})).toBeVisible();
        await expect(page.getByRole('button', {name:'Review changes', exact:true})).toHaveCount(0);
        await nav.getByRole('button', {name: 'Review', exact: true}).click();
        expect(await draft()).toBeTruthy();
        expect(await source()).toBe(before);
        await page.context().addInitScript(() => {window.__E2E__ = true;});
        const opening = app.waitForEvent('window', {timeout: 10000});
        await click('Open workspace');
        const created = await opening;
        await expect.poll(() => created.evaluate(() => window.__editorTestApi?.getFileContent('/index.ts')),
            {timeout: 15000}).toContain('export const dollars = 0;');
        expect(await created.evaluate(() => window.__editorTestApi.getFileContent('/SKILL.md'))).toContain('zero-cost services in CSV');
        expect(await source()).toBe(before);
        await page.bringToFront();
        await click('Create plugin');
        await page.getByLabel('Plugin name').fill('Cost Lens');
        await page.getByLabel('What should it do?').fill('Another plugin');
        await click('Preview guide');
        await expect(page.getByRole('alert')).toContainText('saved workspace');
    } finally {await closeElectronApp(app);}
});
