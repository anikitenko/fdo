const { test, expect, _electron } = require('@playwright/test');
const { launchElectronApp, closeElectronApp } = require('./helpers/electronApp');

test('allowing desktop input leaves the target focused and removes the panel before dispatch', async () => {
    const app = await launchElectronApp(_electron, { isolatedUserDataDir: true });
    try {
        const target = await app.firstWindow();
        await target.bringToFront();
        const fixture = require.resolve('../../src/utils/plugins/runtime/confirmDesktopAction.cjs');
        // Capture the registered callback in the isolated process. Avoid
        // reserving a real system shortcut or sending global input during CI.
        await app.evaluate(({ globalShortcut }) => {
            const keys = new Map();
            globalShortcut.register = (name, cb) => {
                keys.set(name, cb);
                return true;
            };
            globalShortcut.isRegistered = (name) => keys.has(name);
            globalShortcut.unregister = (name) => keys.delete(name);
            globalThis.approvalKeys = keys;
        });
        for (const [tool, action, key] of [
            ['Click', 'allow'],
            ['Click', 'cancel'],
            ['Click', 'shortcut', 'Y'],
            ['Click', 'abort'],
            ['App', 'shortcut', 'Y'],
            ['Type', 'shortcut', 'K'],
            ['invoke_element_action', 'shortcut', 'Y'],
            ['set_element_value', 'shortcut', 'Y'],
        ]) {
            const opened = app.waitForEvent('window');
            await app.evaluate(
                ({ BrowserWindow, globalShortcut }, { filename, tool, key }) => {
                    if (key === 'K') globalShortcut.register('CommandOrControl+Shift+Y', () => {});
                    const { confirmDesktopAction } = process.mainModule.require(filename);
                    const controller = new AbortController();
                    globalThis.stopApproval = () => controller.abort();
                    const target = BrowserWindow.getFocusedWindow();
                    if (!target) throw Error('No focused target');
                    let blurred = false;
                    const blur = () => {
                        blurred = true;
                    };
                    target.on('blur', blur);
                    globalThis.approvalResult = confirmDesktopAction(
                        {
                            signal: controller.signal,
                            message: 'Allow double-click in Microsoft Excel?',
                            detail: 'Copilot <button>test</button> (321,45)',
                        },
                        tool,
                    ).then((approved) => {
                        target.removeListener('blur', blur);
                        return {
                            approved,
                            blurred,
                            focused: target.isFocused(),
                            closed: !BrowserWindow.getAllWindows().some(
                                (w) => w.getTitle() === 'FDO · Desktop Studio',
                            ),
                        };
                    });
                },
                { filename: fixture, tool, key },
            );
            const panel = await opened;
            await expect(panel.locator('pre')).toHaveText('Copilot <button>test</button> (321,45)');
            await expect(panel.locator('button')).toHaveCount(2);
            await expect(panel.locator('#keys')).toContainText('without moving the pointer');
            if (action === 'shortcut') {
                await expect(panel.locator('#keys')).toContainText(key + ' to allow once');
                await app.evaluate((_, k) => globalThis.approvalKeys.get('CommandOrControl+Shift+' + k)(), key);
            } else if (action === 'abort') await app.evaluate(() => globalThis.stopApproval());
            else await panel.locator('#' + action).click();
            expect(await app.evaluate(() => globalThis.approvalResult)).toEqual({
                approved: action === 'shortcut' ? 'shortcut' : action === 'allow',
                blurred: false,
                focused: true,
                closed: true,
            });
            if (key === 'K') {
                expect(await app.evaluate(() => [...globalThis.approvalKeys.keys()])).toEqual([
                    'CommandOrControl+Shift+Y',
                ]);
                await app.evaluate(() => globalThis.approvalKeys.clear());
            }
            expect(await app.evaluate(() => globalThis.approvalKeys.size)).toBe(0);
        }
    } finally {
        await closeElectronApp(app);
    }
});
