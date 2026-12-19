const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('scoped repair validates a newly required SDK feature with the real registry and compiler', async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(({ipcMain}) => {
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'fixture', name: 'Test assistant',
                provider: 'openai', model: 'fixture', purpose: 'coding', default: true}]);
        });
        const page = await openEditorWithMockedIPC(app, {pluginTemplate: 'blank', __useRealAssistants: true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.evaluate(() => {
            const api = window.__editorTestApi;
            api.createFile('/package.json', JSON.stringify({name: 'desktop-choices', version: '1.0.0', author: 'FDO',
                description: 'Local choices', source: 'index.ts', main: 'dist/index.cjs',
                fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: ['pluginDoctorReport']}}}), 'json');
            api.createFile('/index.ts', "export {availableDesktops} from './view';\nexport class Choices { declareCapabilities() { return []; } }", 'typescript');
            api.createFile('/view.ts', 'export function availableDesktops() { return []; }', 'typescript');
        });
        const read = () => page.evaluate(() => ({
            source: window.__editorTestApi.getFileContent('/view.ts'),
            package: window.__editorTestApi.getFileContent('/package.json'),
        }));
        const baseline = await read();
        const source = "import {listAIDesktopChoices} from '@anikitenko/fdo-sdk';\n" +
            'export function availableDesktops() { return listAIDesktopChoices(); }';
        // Only simulate the model reply. Keep publishing, SDK checks, compilation,
        // test execution and the actual editor write on the normal Electron path.
        await app.evaluate(({ipcMain}, source) => {
            globalThis.manifestRequests = [];
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                globalThis.manifestRequests.push(request.repairPaths);
                return {success: true, requestId: request.requestId,
                    content: '### File: /view.ts\n```typescript\n' + source + '\n```'};
            });
        }, source);
        await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        await page.locator('#ai-change-mode').selectOption('apply');
        await page.locator('#prompt-input').fill('WORKSPACE_REPAIR_PATHS: ["/view.ts"]\nAdd availableDesktops to list the desktop choices.');
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const approve = page.getByRole('button', {name: 'Include /package.json'});
        await expect(approve.or(page.getByTestId('ai-coding-error'))).toBeVisible({timeout: 20000});
        await expect(page.getByTestId('ai-coding-error')).toHaveCount(0);
        expect(await read()).toEqual(baseline);
        await approve.click();
        await page.waitForFunction(() => window.__editorTestApi.getFileContent('/package.json').includes('aiDesktopSessions')
            || document.querySelector('[data-testid="ai-coding-error"]'), undefined, {timeout: 60000});
        await expect(page.getByTestId('ai-coding-error')).toHaveCount(0);
        const applied = await read();
        expect(applied.source.trim()).toEqual(source.trim());
        const expected = JSON.parse(baseline.package);
        expected.fdo.compatibility.features.push('aiDesktopSessions');
        expect(JSON.parse(applied.package)).toEqual(expected);
        expect(await app.evaluate(() => globalThis.manifestRequests)).toEqual([['/view.ts']]);
    } finally {
        await closeElectronApp(app);
    }
});
