const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');
const {PluginChannels} = require('../../src/ipc/channels.js');

test('Editor controls stay usable by keyboard when labels collapse', async () => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.firstWindow();
        await app.evaluate(({ipcMain}, channel) => {
            ipcMain.removeHandler(channel);
            ipcMain.handle(channel, () => ({valid: false, errors: ['MISSING_FEATURE: index.ts:1:1: Missing feature.']}));
        }, PluginChannels.CHECK_PUBLISHING);
        const page = await openEditorWithMockedIPC(app);
        const bar = page.getByRole('group', {name: 'Editor controls'});
        const button = name => bar.getByRole('button', {name, exact: true});
        const registry = button('Registry publishing check failed');
        await expect(registry).toBeVisible({timeout: 15000});
        const windowHandle = await app.browserWindow(page);
        for (const width of [1060, 480]) {
            await windowHandle.evaluate((win, size) => {
                win.unmaximize();
                win.setMinimumSize(400, 450);
                win.setContentSize(size, 750);
            }, width);
            await expect.poll(() => bar.evaluate(el => el.clientWidth)).toBe(width);
            await expect(registry).toContainText('1');
            await expect(bar.getByText('Timeline', {exact: true})).toBeVisible({visible: width > 480});
            const fits = await bar.evaluate(el => {
                const bounds = el.getBoundingClientRect();
                let right = bounds.left;
                return [...el.querySelectorAll('button')].every(button => {
                    const rect = button.getBoundingClientRect();
                    const inside = rect.left >= right && rect.right <= bounds.right &&
                        rect.top >= bounds.top && rect.bottom <= bounds.bottom;
                    right = rect.right;
                    return inside && rect.width >= 24 && rect.height >= 24;
                });
            });
            expect(fits).toBe(true);
        }

        await page.bringToFront();
        await registry.press('Enter');
        await expect(page.getByText('Registry source check', {exact: true})).toBeVisible();
        const focusedOverlay = page.locator('.bp6-overlay:focus-within');
        await expect(focusedOverlay.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        // Blueprint restores focus as each overlay leaves. Let it finish
        // before the next keyboard action, including on a busy desktop.
        await expect(page.getByRole('dialog')).toHaveCount(0);
        const palette = button('Open command palette');
        await palette.press('Enter');
        await expect(page.locator('.quick-input-widget').first()).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.quick-input-widget').first()).toBeHidden();
        await palette.press('Tab');
        await expect(button('Snapshot')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(button('Recent')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(focusedOverlay.getByTestId('recent-menu')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('recent-menu')).toHaveCount(0);
        await button('Timeline').press('Enter');
        await expect(page.getByPlaceholder('Search snapshots…')).toBeVisible();
    } finally {
        await closeElectronApp(app);
    }
});
