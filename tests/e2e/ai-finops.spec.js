const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

const guide = '# Cost Lens\n\nKeep zero-cost services in AWS spend reports.';
const original = 'export function listCosts(rows: {amount?: number | null}[]) {\n    return rows.filter(row => row.amount);\n}';
const fixed = original.replace('row.amount)', 'row.amount != null)');
const regression = [
    "import {test} from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import {listCosts} from './costs';",
    "test('keeps free services and excludes missing costs', () => {",
    "    assert.deepEqual(listCosts([{amount: 0}, {amount: 1}, {amount: null}, {}]), [{amount: 0}, {amount: 1}]);",
    "});",
].join('\n');

test('AWS FinOps · review, detach, approve a bounded repair, recheck and undo', async ({}, info) => {
    test.setTimeout(150000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        await app.evaluate(({ipcMain}, {fixed, regression, guide}) => {
            // Hold generation at the provider boundary. Files, checks, task state and snapshots are real.
            globalThis.requests = [];
            ipcMain.removeHandler('ai-coding-agent:explain-code');
            ipcMain.handle('ai-coding-agent:explain-code', (_, data) => ({
                success:true, requestId:data.requestId, content:'Zero is a valid cost. Missing values are excluded.',
            }));
            ipcMain.removeHandler('settings:ai_assistants:get-input-capabilities');
            ipcMain.handle('settings:ai_assistants:get-input-capabilities', () => ({text: true, images: false}));
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'finops', name: 'FinOps engineer',
                provider: 'ollama', model: 'fixture', purpose: 'coding', default: true}]);
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (event, data) => {
                const respond = content => ({success: true, requestId: data.requestId, content});
                globalThis.requests.push({prompt: data.prompt, paths: data.repairPaths});
                if (data.workspaceId === 'sandbox_cost-lens') {
                    globalThis.scaffold = data;
                    event.sender.send('ai-coding-agent:on_off:stream-delta', {requestId: data.requestId, type: 'skill-review',
                        content: guide, report: {sdkVersion: 'fixture'}});
                    return new Promise(resolve => {
                        globalThis.approve = text => resolve(respond([
                            '// FILE: /SKILL.md', text,
                            '// FILE: /package.json', JSON.stringify({
                                ...JSON.parse(data.prompt.slice(data.prompt.indexOf('{'))),
                                version: '1.0.0', author: 'FDO', description: 'AWS cost lens',
                            }),
                            '// FILE: /index.ts', "export {listCosts} from './costs';",
                            'export class CostLens { declareCapabilities() { return []; } }',
                            '// FILE: /costs.ts', fixed, '// FILE: /costs.test.ts', regression,
                        ].join('\n')));
                    });
                }
                if (data.repairPaths) return respond('// FILE: /report.ts\nexport const days: number = 30;');
                if (globalThis.requests.length === 2) {
                    event.sender.send('ai-coding-agent:on_off:stream-delta', {requestId: data.requestId, type: 'status',
                        message: 'Checking the billing period default.', metadata: {phase: 'analysis'}});
                    return new Promise(resolve => {
                        globalThis.finishReport = () => resolve(respond('// FILE: /report.ts\nexport const days: number = "30";'));
                    });
                }
                return respond(['// FILE: /costs.ts', fixed, '// FILE: /costs.test.ts', regression].join('\n'));
            });
            ipcMain.removeHandler('ai-coding-agent:ai-coding-review-skill');
            ipcMain.handle('ai-coding-agent:ai-coding-review-skill', (_, data) => {
                if (data.requestId !== globalThis.scaffold.requestId) throw new Error('Unexpected approval target');
                if (!data.checkOnly) globalThis.approve(data.content);
                return {success:true};
            });
        }, {fixed, regression, guide});
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'AWS FinOps', template: 'blank'}));
        const editor = await opening;
        app.context().setDefaultTimeout(8000);
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        await editor.evaluate(original => {
            const api = window.__editorTestApi;
            api.createFile('/package.json', JSON.stringify({name: 'aws-finops', version: '1.0.0', author: 'FDO',
                description: 'AWS cost explorer', source: 'index.ts', main: 'dist/index.cjs',
                fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: []}}}), 'json');
            api.createFile('/index.ts', "export {listCosts} from './costs';\nexport {days} from './report';\nexport class FinOps { declareCapabilities() { return []; } }", 'typescript');
            api.createFile('/costs.ts', original, 'typescript');
            api.createFile('/report.ts', 'export const days: number = 7;', 'typescript');
            api.createFile('/SKILL.md', 'Include free services in the spend report.\n', 'markdown');
            api.createFile('/AGENTS.md', 'Preserve unrelated files.\n', 'markdown');
            api.openTabs([{id: '/costs.ts', active: true}]);
            api.createSnapshot();
        }, original);
        await editor.evaluate(async () => {
            const memory = window.electron.aiCodingAgent.memory;
            const state = await memory({op: 'configure', token: null, enabled: true});
            await memory({op: 'create', token: state.token, kind: 'fact', text: 'Free AWS services must remain visible.',
                evidence: 'A zero amount is a valid line item.'});
        });
        const read = path => editor.evaluate(path => window.__editorTestApi.getFileContent(path), path);
        const runRegression = async () => editor.evaluate(latestContent => window.electron.plugin.runTests({latestContent}), {
            '/costs.ts': await read('/costs.ts'), '/costs.test.ts': regression,
        });
        const failing = await runRegression();
        expect(failing.success).toBe(false);
        expect(failing.results).toContainEqual(expect.objectContaining({file:'/costs.test.ts', passed:false, skipped:false}));
        const requests = () => app.evaluate(() => globalThis.requests);
        let page = editor;
        const button = name => page.getByRole('button', {name, exact: true});
        const click = name => button(name).click({timeout: 8000});
        const search = () => page.getByRole('combobox', {name: 'Find a task or command'});
        const command = async query => {
            await button('Assistant commands').press('Control+k');
            await search().fill(query);
            await search().press('Enter');
        };
        const capture = name => page.screenshot({path: info.outputPath(name + '.png'), scale: 'css', animations: 'disabled'});
        const prompt = () => page.locator('#prompt-input');
        const propose = async () => {
            const count = (await requests()).length;
            await prompt().fill('Keep zero-cost AWS services in /costs.ts and add a regression test in /costs.test.ts.');
            await page.locator('#action-select').selectOption('plan');
            await page.locator('#ai-change-mode').selectOption('review');
            await click(/^(Submit|Continue Thread)$/);
            await expect.poll(requests).toHaveLength(count + 1);
            await command('review changes');
            await expect(button('Check proposal')).toBeEnabled();
        };
        await editor.getByRole('tab', {name: /AI Coding Assistant/}).click({modifiers: ['Shift']});
        await prompt().fill('keep my draft');
        await prompt().evaluate(input => input.dispatchEvent(new KeyboardEvent('keydown', {key:'k', ctrlKey:true, isComposing:true, bubbles:true})));
        await expect(search()).toHaveCount(0);
        await prompt().press('Control+k');
        await expect(search()).toBeFocused();
        const first = await search().getAttribute('aria-activedescendant');
        await search().press('ArrowUp');
        await expect(search()).not.toHaveAttribute('aria-activedescendant', first);
        await search().press('ArrowDown');
        await expect(search()).toHaveAttribute('aria-activedescendant', first);
        await search().fill('no matching assistant action');
        await search().press('Enter');
        await expect(page.getByText('No matching commands')).toBeVisible();
        await expect(search()).toBeFocused();
        await page.screenshot({path: test.info().outputPath('empty-commands.png'), scale:'css'});
        await search().press('Escape');
        await expect(prompt()).toBeFocused();
        await expect(prompt()).toHaveValue('keep my draft');
        await command('retry permissions');
        await expect(page.getByRole('region', {name: 'Autonomy settings'})).toBeVisible();
        await command('consensus provider');
        await expect(page.getByRole('region', {name: 'Collaboration settings'})).toBeVisible();
        await command('theme light');
        await command('conversation');
        await propose();
        await click('/costs.test.ts');
        const opened = app.waitForEvent('window');
        await click('Assistant commands');
        await search().fill('knowledge');
        await capture('command-palette-light');
        await search().fill('detach');
        await search().press('Enter');
        page = await opened;
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').setContentSize(1040, 932);
        });
        await expect(button('/costs.test.ts')).toHaveAttribute('aria-pressed', 'true');
        await command('theme dark');
        await button('Assistant commands').press('Meta+k');
        await expect(search()).toBeFocused();
        await capture('command-palette');
        await search().fill('new task');
        await search().press('Enter');
        await page.getByLabel('Task description').fill('Change the billing period to 30 days in /report.ts.');
        await page.getByLabel('Task scope').selectOption('plan');
        await page.getByLabel('Task permissions').selectOption('apply');
        await click('Generate plan');
        await expect.poll(requests).toHaveLength(2);
        await expect(editor.getByText('Task monitor', {exact:true})).toBeVisible();
        await command('knowledge map');
        await expect(page.getByRole('heading', {name:'Knowledge map'})).toBeVisible();
        await expect(page.getByLabel('Map source')).toContainText('Free AWS services');
        await page.getByRole('group', {name: 'Evidence and outcomes'}).getByRole('button').first().click();
        await capture('finops-knowledge');
        await command('knowledge review inbox');
        await expect(page.getByRole('heading', {name:'Knowledge review inbox'})).toBeVisible();
        await app.evaluate(() => {globalThis.finishReport();});
        await click('Back to task');
        await expect(button('Approve retry')).toBeVisible({timeout: 20000});
        expect(await requests()).toHaveLength(2);
        expect(await read('/report.ts')).toContain('= 7;');
        await capture('finops-retry');
        await command('switch task zero-cost');
        await expect(button('/costs.test.ts')).toHaveAttribute('aria-pressed', 'true');
        await command('switch task billing');
        await click('Approve retry');
        await expect.poll(() => read('/report.ts'), {timeout: 30000}).toContain('= 30;');
        expect((await requests()).map(r => r.paths)).toEqual([undefined, undefined, ['/report.ts']]);
        await expect(page.getByRole('button', {name:/Change the billing period.*Completed/})).toBeVisible({timeout: 15000});
        await button('Assistant commands').press('Alt+j');
        await expect(button('Apply proposed changes')).toBeDisabled();
        await expect(page.getByText(/Workspace files changed. Request/)).toBeVisible();
        await click('Discard proposal');
        await propose();
        await click('Check proposal');
        await expect(page.getByText(/Local checks finished/)).toBeVisible({timeout: 20000});
        await expect(page.getByTestId('workspace-verification-report')).toContainText('Candidate tests: passed');
        const sectionNav = page.getByRole('navigation', {name:'Task sections'});
        await expect(sectionNav.getByRole('button', {name:'Review', exact:true})).toHaveAccessibleDescription('2 files to review');
        await expect(sectionNav.getByRole('button', {name:'Checks', exact:true})).toHaveAccessibleDescription(/checks passed.*not run/);
        await expect(page.getByText('Answer Ready')).toHaveCount(0);
        expect(await read('/costs.ts')).toBe(original);
        await capture('finops-review');
        const section = name => page.getByRole('navigation', {name:'Task sections'}).getByRole('button', {name,exact:true}).click();
        await section('Conversation');
        await expect(button('Review 2 files')).toBeVisible();
        await expect(button('Apply proposed changes')).toHaveCount(0);
        await capture('finops-conversation');
        await click('Review 2 files');
        await click('Apply proposed changes');
        await expect(button('Undo')).toBeVisible({timeout: 30000});
        expect(await read('/costs.ts')).toContain('row.amount != null');
        expect(await read('/costs.test.ts')).toContain('keeps free services');
        const passing = await runRegression();
        expect(passing.success, passing.output).toBe(true);
        expect(passing.results).toContainEqual(expect.objectContaining({file:'/costs.test.ts', passed:true, skipped:false}));
        await section('Agent execution');
        await expect(page.getByRole('heading',{name:'Ready for review'})).toHaveCount(0);
        await capture('finops-completed');
        await section('Review');
        await click('Undo');
        await click('Cancel');
        expect(await read('/costs.ts')).toContain('row.amount != null');
        const report = await read('/report.ts');
        const editReport = text => editor.evaluate(text => window.__editorTestApi.createFile('/report.ts', text, 'typescript'), text);
        await click('Undo');
        await editReport(report + '\n// another edit');
        await click('Confirm undo');
        await expect(page.getByText(/workspace changed after this edit/)).toBeVisible();
        expect(await read('/report.ts')).toContain('// another edit');
        await editReport(report);
        await click('Undo');
        await click('Confirm undo');
        await expect.poll(() => read('/costs.ts')).toBe(original);
        expect(await read('/report.ts')).toContain('= 30;');
        expect(await editor.evaluate(() => window.__editorTestApi.getState().workspaceTreeIds)).not.toContain('/costs.test.ts');

        await section('Conversation');
        await prompt().fill('Explain how to distinguish missing costs from zero.');
        await page.locator('#action-select').selectOption('explain');
        await expect(page.locator('#ai-change-mode')).toMatchAriaSnapshot(`
          - combobox "Changes" [disabled]:
            - option "Read only" [selected]
        `);
        await click(/^(Submit|Continue Thread)$/);
        await expect(page.getByTestId('ai-coding-response')).toContainText('Zero is a valid cost.');
        await expect(page.getByRole('button',{name:/checks? passed/})).toHaveCount(0);
        await capture('finops-read-only');

        // An open-ended brief, with no category or implicit access to the current workspace.
        await command('create plugin');
        await page.getByLabel('Plugin name').fill('Cost Lens');
        await page.getByLabel('What should it do?').fill('Filter AWS spend records for reporting.');
        await page.getByLabel(/How will you verify/).fill('Keep zero amounts and exclude missing values.');
        await click('Preview guide');
        await click('Generate SKILL.md');
        await expect(page.getByLabel('Plugin guide', {exact: true})).toHaveValue(guide);
        expect(await app.evaluate(() => globalThis.scaffold)).toMatchObject({workspaceFiles: [], context: '', workspaceId:'sandbox_cost-lens'});
        await click('Approve guide & run');
        const draft = () => editor.evaluate(() => localStorage.getItem('sandbox_cost-lens'));
        await expect(page.getByRole('heading', {name: 'Review plugin files'})).toBeVisible({timeout: 20000});
        expect(await draft()).toBeNull();
        await capture('finops-create');
        await click('Create workspace');
        await expect(page.getByRole('heading', {name: 'Workspace created'})).toBeVisible();
        expect(await draft()).toBeTruthy();
        const creating = app.waitForEvent('window');
        await click('Open workspace');
        const created = await creating;
        await expect.poll(() => created.evaluate(() => window.__editorTestApi?.getFileContent('/costs.ts')),
            {timeout: 15000}).toContain('row.amount != null');
        expect(await created.evaluate(() => window.__editorTestApi.getFileContent('/SKILL.md'))).toContain('zero-cost services');
        expect(await read('/costs.ts')).toBe(original);
        expect(await read('/report.ts')).toContain('= 30;');
    } finally {await closeElectronApp(app);}
});
