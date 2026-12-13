const {test, expect, _electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, dismissBlueprintOverlays} = require('./helpers/electronApp');
const {deploySdkExample} = require('./helpers/sdkExamples');

const prerequisites = ['system.process.exec', 'system.process.start', 'system.process.start.elevated'];
const reuse = 'system.process.session.elevated';

for (const state of ['undeclared', 'ungranted', 'supported']) {
    test(`scope approval reuse with a real SDK worker — ${state}`, async ({}, testInfo) => {
        const app = await launchElectronApp(_electron, {isolatedUserDataDir: true});
        try {
            const page = await app.firstWindow();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await dismissBlueprintOverlays(page);
            const declared = state === 'undeclared' ? prerequisites : [...prerequisites, reuse];
            const capabilities = state === 'supported' ? declared : prerequisites;
            const pluginName = 'approval-review';
            await deploySdkExample(page, {relativePath: 'Approval review'}, {
                pluginName, capabilities,
                compiledContent: `const {FDO_SDK} = require('@anikitenko/fdo-sdk');
                    class Review extends FDO_SDK {
                        get metadata() { return {name:'Approval review', author:'E2E', version:'1.0.0', description:'Review test', icon:'cog'}; }
                        declareCapabilities() { return ${JSON.stringify(declared)}; }
                        init() {}
                        render() { return '<div>Review</div>'; }
                    }
                    new Review();`,
            });
            await page.reload();
            await dismissBlueprintOverlays(page);
            await page.getByRole('button', {name: /Plugins Activated:/i}).click();
            await page.getByRole('button', {name: 'Manage plugins'}).click();
            await page.getByRole('button', {name: 'Add Plugin Scope'}).click();
            const box = page.getByLabel('Reuse administrator approval for this connection');
            await expect(box).not.toBeChecked();
            if (process.platform === 'win32') {
                await expect(box).toBeDisabled();
                await expect(box).toHaveAccessibleDescription(/separate UAC prompt/);
            } else if (state === 'supported') {
                await expect(box).toBeEnabled();
                await box.locator('..').click();
                await expect(box).toBeChecked();
            } else {
                await expect(box).toBeDisabled();
                await expect(box).toHaveAccessibleDescription(
                    state === 'undeclared' ? /does not declare approval reuse/ : /Save Capabilities/
                );
            }
            await box.locator('..').scrollIntoViewIfNeeded();
            await page.screenshot({path: testInfo.outputPath('scope-approval.png')});
            expect(errors).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    });
}
