const {test, expect, _electron} = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('local notes stay in the editor, survive reload and can be restored and forgotten', async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        const read = page => page.evaluate(() => window.electron.aiCodingAgent.memory({op: 'read'}));
        expect(await read(home)).toHaveProperty('error');
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Memory E2E', template: 'blank'}));
        const editor = await opening;
        const panel = editor.getByRole('group', {name: 'Workspace memory controls'});
        const button = name => panel.getByRole('button', {name, exact: true});
        const open = async (page = editor) => {
            await page.getByRole('tab', {name: 'AI Coding Agent', exact: true}).click();
            await page.locator('summary').filter({hasText: 'Workspace memory'}).click();
            const controls = page.getByRole('group', {name: 'Workspace memory controls'});
            await expect(controls.getByRole('checkbox')).toBeVisible();
            return controls;
        };
        await open();
        await expect(panel.getByRole('checkbox')).not.toBeChecked();
        await panel.getByRole('checkbox').click();
        await expect(panel.getByRole('checkbox')).toBeChecked();
        await button('Add note').click();
        await panel.getByLabel('Memory type').selectOption('decision');
        await panel.getByRole('textbox', {name: 'Note', exact: true}).fill('Unique shortcut rationale');
        await panel.getByLabel('Evidence (optional)').fill('shortcut-fixture.ts');
        await button('Save note').click();
        await expect(panel).toContainText('Unique shortcut rationale');
        await panel.locator('summary').filter({hasText: 'Unique shortcut rationale'}).click();
        await button('Edit').click();
        await panel.getByRole('textbox', {name: 'Note', exact: true}).fill('Show both labels');
        await button('Save note').click();
        await expect(panel).toContainText('Show both labels');
        const profile = await app.evaluate(({app}) => app.getPath('userData'));
        const bytes = fs.readFileSync(path.join(profile, 'coding-memory.sqlite'));
        for (const value of ['Unique shortcut rationale', 'Show both labels', 'shortcut-fixture.ts']) {
            expect(bytes.includes(value)).toBe(false);
        }
        await editor.reload();
        await open();
        await panel.locator('summary').filter({hasText: 'Show both labels'}).click();
        await panel.getByLabel('Compare with revision').selectOption('1');
        await expect(panel).toContainText('Unique shortcut rationale');
        await button('Restore v1 as a new revision').click();
        await expect(panel).toContainText('Unique shortcut rationale');
        await panel.locator('summary').filter({hasText: 'Unique shortcut rationale'}).click();
        await expect(panel).toContainText('Restored from v1');
        const reopened = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Memory E2E'}));
        const peer = await open(await reopened);
        await expect(peer).toContainText('Unique shortcut rationale');
        await editor.bringToFront();
        await button('Disable entry').click();
        await expect(peer).toContainText('Memory changed in another editor');
        await expect(peer).not.toContainText('Unique shortcut rationale');
        await expect(panel).toContainText('Disabled · Unique shortcut rationale');
        await panel.getByRole('checkbox').click();
        await expect(panel.getByRole('checkbox')).not.toBeChecked();
        await expect(panel).not.toContainText('Unique shortcut rationale');
        await button('Clear workspace memory').click();
        await button('Confirm deletion').click();
        await expect(panel).toContainText('0 of 32');
        expect(await read(editor)).toMatchObject({enabled: false, count: 0, entries: []});
    } finally { await closeElectronApp(app); }
});
