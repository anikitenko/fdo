const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('skill completions require explicit selection and preserve dollar variables in the native editor', async ({}, testInfo) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_LIVE_AI: '0'}});
    try {
        await app.evaluate(({ipcMain}) => {
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'codex-test', name: 'Codex test', provider: 'codex-cli', model: 'test-model', purpose: 'coding', default: true,
                inputCapabilities: {provider: 'codex-cli', model: 'test-model', imageSupport: 'unsupported', source: 'integration', reason: 'Text only'}}]);
            ipcMain.removeHandler('settings:ai_assistants:get-ai-extensions');
            ipcMain.handle('settings:ai_assistants:get-ai-extensions', () => ({skills: [
                {name: 'fdo-skill-smoke-test', description: 'Keep $HOME literal.', enabled: true, assistantIds: ['codex-test']},
                {name: 'team-other', description: 'Other assistant', enabled: true, assistantIds: ['other']},
            ], assistants: []}));
        });
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        const input = page.locator('#prompt-input');
        await expect(input).toBeVisible();
        await input.fill('Keep $HOME and ${NAME}; use $fd');
        const menu = page.getByRole('listbox', {name: 'Codex skill suggestions'});
        await expect(menu).toBeVisible();
        await expect(menu.getByRole('option', {name: '$fdo-skill-smoke-test'})).toBeVisible();
        await expect(menu.getByText('Keep $HOME literal.')).toBeVisible();
        await expect(menu.getByRole('option', {name: '$team-other'})).toHaveCount(0);
        const suggestion = menu.getByRole('option', {name: '$fdo-skill-smoke-test'});
        expect(await suggestion.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await expect(input).toHaveAttribute('aria-controls', await menu.getAttribute('id'));
        await expect(input).toHaveAttribute('aria-activedescendant', await suggestion.getAttribute('id'));
        const menuBox = await menu.boundingBox();
        const changesBox = await page.getByRole('combobox', {name: 'Changes'}).boundingBox();
        expect(changesBox.y).toBeGreaterThanOrEqual(menuBox.y + menuBox.height);
        await menu.screenshot({path: testInfo.outputPath('skill-suggestions.png')});
        await input.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(input).toHaveValue('Keep $HOME and ${NAME}; use $fd');
        await input.fill('Keep $HOME and ${NAME}; use $fd');
        await input.press('End');
        await input.press('Enter');
        await expect(input).toHaveValue('Keep $HOME and ${NAME}; use $fd\n');
        await expect(menu).toHaveCount(0);
        await input.fill('Keep $HOME and ${NAME}; use $fdo');
        await expect(menu).toBeVisible();
        await input.press('Tab');
        await expect(input).toHaveValue('Keep $HOME and ${NAME}; use $fdo-skill-smoke-test ');
        await expect(menu).toHaveCount(0);
        await input.fill('Follow up: preserve $someVariable and `$fdo-skill-smoke-test`');
        await expect(menu).toHaveCount(0);

        await page.evaluate(() => {
            for (let i = 10; i < 18; i++) {
                window.__editorTestApi.createFile('/cost' + i + '.ts', 'export const cost' + i + ' = 0;');
            }
        });
        await input.fill('Use @');
        await expect(page.getByRole('option', {name: '$fdo-skill-smoke-test'})).toBeInViewport();
        await page.screenshot({path:testInfo.outputPath('context-skills.png'),scale:'css'});
        await input.fill('Use @fdo');
        await expect(page.getByRole('option', {name: '$fdo-skill-smoke-test'})).toBeVisible();
        await input.press('Enter');
        await expect(input).toHaveValue('Use ');
        await expect(page.getByRole('button', {name: 'Remove fdo-skill-smoke-test'})).toBeVisible();
        await page.getByRole('button', {name:'Add attachment'}).click();
        const picker = page.getByRole('region', {name: 'Add context'});
        const upload = picker.getByRole('option', {name: 'Choose from device…'});
        await expect(upload).toBeVisible();
        await expect(upload).toContainText('Text, documents and transcripts · Text only');
        await expect(picker.getByRole('button', {name: 'Review compatible models'})).toBeVisible();
        await input.press('Escape');
        await page.getByRole('button', {name: 'Remove fdo-skill-smoke-test'}).click();
        await input.fill('Use @fdo');
        await input.press('Tab');
        await expect(input).toHaveValue('Use ');
        await page.getByRole('button', {name:'Remove fdo-skill-smoke-test'}).click();
        await input.fill('Check @cost');
        const files = page.getByRole('listbox', {name: 'Workspace file suggestions'});
        await expect(files.getByRole('option')).toHaveCount(8);
        await input.press('ArrowUp');
        const last = files.getByRole('option').last();
        await expect(last).toHaveAttribute('aria-selected', 'true');
        await expect(input).toBeFocused();
        await expect(input).toHaveAttribute('aria-activedescendant', await last.getAttribute('id'));
        await expect.poll(() => last.evaluate(option => {
            const list = option.parentElement;
            const clip = list.getBoundingClientRect();
            const rect = option.getBoundingClientRect();
            return list.scrollTop > 0 && rect.top >= clip.top - 1 && rect.bottom <= clip.bottom + 1;
        })).toBe(true);
        await input.press('Tab');
        await expect(input).toHaveValue('Check @cost17.ts ');
        await expect(files).toHaveCount(0);
        await expect(input).not.toHaveAttribute('aria-activedescendant');
    } finally {await closeElectronApp(app);}
});
