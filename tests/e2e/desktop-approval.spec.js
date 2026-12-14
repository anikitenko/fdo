const { test, expect, _electron } = require('@playwright/test');
const { launchElectronApp, closeElectronApp } = require('./helpers/electronApp');

test('allowing desktop input leaves the target focused and removes the panel before dispatch', async () => {
    const app = await launchElectronApp(_electron, { isolatedUserDataDir: true });
    try {
        const target = await app.firstWindow();
        await target.bringToFront();
        const fixture = require.resolve('../../src/utils/plugins/runtime/confirmDesktopAction.cjs');
        for (const action of ['allow', 'cancel', 'abort']) {
            const opened = app.waitForEvent('window');
            await app.evaluate(({ BrowserWindow }, filename) => {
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
                    'Click',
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
            }, fixture);
            const panel = await opened;
            await expect(panel.locator('pre')).toHaveText('Copilot <button>test</button> (321,45)');
            await expect(panel.locator('button')).toHaveCount(2);
            if (action === 'abort') await app.evaluate(() => globalThis.stopApproval());
            else await panel.locator('#' + action).click();
            expect(await app.evaluate(() => globalThis.approvalResult)).toEqual({
                approved: action === 'allow',
                blurred: false,
                focused: true,
                closed: true,
            });
        }
    } finally {
        await closeElectronApp(app);
    }
});
