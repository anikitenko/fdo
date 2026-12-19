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
        const initial = await app.evaluate(async ({ dialog }, filename) => {
            const { confirmDesktopAction } = process.mainModule.require(filename);
            const original = dialog.showMessageBox;
            try {
                const replies = [];
                for (const response of [0, 1, 2]) {
                    dialog.showMessageBox = async () => ({ response });
                    replies.push(await confirmDesktopAction({ signal: new AbortController().signal }));
                }
                return replies;
            } finally {
                dialog.showMessageBox = original;
            }
        }, fixture);
        expect(initial).toEqual([false, true, 'session']);
        for (const [tool, action, key] of [
            ['Click', 'allow'],
            ['App', 'session'],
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
                            scope: 'Allows future requests and actions in this app.',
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
            await expect(panel.locator('button')).toHaveCount(3);
            await expect(
                panel.getByRole('button', { name: 'Always allow for this session' }),
            ).toBeInViewport();
            await expect(panel.locator('#scope')).toContainText('future requests');
            await expect(panel.locator('#keys')).toContainText('without moving the pointer');
            if (action === 'shortcut') {
                await expect(panel.locator('#keys')).toContainText(key + ' to allow once');
                await app.evaluate(
                    (_, k) => globalThis.approvalKeys.get('CommandOrControl+Shift+' + k)(),
                    key,
                );
            } else if (action === 'abort') await app.evaluate(() => globalThis.stopApproval());
            else {
                // A decision destroys the panel immediately, sometimes before
                // Playwright receives the mouse-up acknowledgement on Linux.
                await Promise.all([
                    panel.waitForEvent('close'),
                    panel.locator('#' + action).click().catch(error => {
                        if (!error.message.includes('Target page, context or browser has been closed')) throw error;
                    }),
                ]);
            }
            expect(await app.evaluate(() => globalThis.approvalResult)).toEqual({
                approved: ['shortcut', 'session'].includes(action) ? action : action === 'allow',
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
