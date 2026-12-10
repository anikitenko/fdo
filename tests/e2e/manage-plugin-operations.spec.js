const {test, expect, _electron: electron} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {launchElectronApp, closeElectronApp, dismissBlueprintOverlays} = require('./helpers/electronApp');
const {deploySdkExample} = require('./helpers/sdkExamples');

test('Manage Plugins displays sampled metrics and removes a local plugin after typed confirmation', async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-plugin-operations-'));
    const pluginId = 'operations-fixture';
    const name = 'Operations Fixture';
    const home = path.join(profile, 'plugins', pluginId);
    let app;
    try {
        fs.mkdirSync(path.join(home, 'dist'), {recursive: true});
        fs.writeFileSync(path.join(home, 'package.json'), JSON.stringify({name: pluginId, version: '1.0.0', main: 'dist/index.cjs'}));
        fs.writeFileSync(path.join(home, 'dist/index.cjs'), 'module.exports = {};');
        fs.writeFileSync(path.join(profile, 'plugins.json'), JSON.stringify({plugins: [{
            id: pluginId, home, entry: 'dist/index.cjs', capabilities: [],
            metadata: {name, version: '1.0.0', author: 'FDO', description: 'Operations test fixture', icon: 'code'},
        }]}));
        app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_USER_DATA_DIR: profile}});
        const page = await app.firstWindow();
        await dismissBlueprintOverlays(page);
        await expect(page.getByRole('button', {name: /Plugins Activated:/i})).toBeVisible();
        await app.evaluate(({ipcMain}) => {
            ipcMain.removeHandler('system:get-plugin-metric');
            ipcMain.handle('system:get-plugin-metric', (_event, _id, _from, to) => Array.from({length: 25}, (_, index) => ({
                date: to - (25 - index) * 4000,
                metric: {cpu: {percentCPUUsage: index}, memory: {workingSetSize: 80 * 1024 + index * 1024, peakWorkingSetSize: 128 * 1024}},
            })));
        });

        expect(await page.evaluate(id => window.electron.system.getPluginMetric(id, 0, 300000), pluginId)).toHaveLength(25);
        await page.getByRole('button', {name: /Plugins Activated:/i}).click();
        await page.getByRole('button', {name: 'Manage plugins', exact: true}).click();
        const manager = page.getByRole('dialog', {name: /Manage Plugins/i});
        const metrics = manager.getByRole('region', {name: 'Runtime metrics'});
        await metrics.scrollIntoViewIfNeeded();
        await expect(metrics.getByRole('row', {name: 'CPU usage 24% 23% 24%'})).toBeVisible();
        await metrics.getByLabel('Metric').selectOption('memory');
        await expect(metrics.getByRole('row', {name: 'Working set 104 MiB 103 MiB 104 MiB'})).toBeVisible();
        await expect(metrics.locator('svg.recharts-surface').first()).toBeVisible();
        await metrics.getByRole('button', {name: 'About latest working set'}).hover();
        await expect(page.locator('.bp6-tooltip').getByText(/Physical RAM occupied/)).toBeVisible();
        await metrics.getByRole('button', {name: 'About samples in range'}).hover();
        await expect(page.locator('.bp6-tooltip').getByText(/Number of recorded measurements/)).toBeVisible();

        await page.evaluate(id => localStorage.setItem('sandbox_' + id, 'fixture-snapshot'), pluginId);
        await manager.getByRole('region', {name: 'Danger zone'}).getByRole('button', {name: 'Remove plugin', exact: true}).click();
        const confirmation = page.getByRole('dialog', {name: `Remove ${name}?`});
        const remove = confirmation.getByRole('button', {name: 'Permanently remove plugin'});
        await expect(remove).toBeDisabled();
        await confirmation.getByRole('textbox').fill(name);
        await remove.click();
        await expect(confirmation).toHaveCount(0);
        await expect(manager.getByRole('tab', {name})).toHaveCount(0);
        expect(await page.evaluate(id => localStorage.getItem('sandbox_' + id), pluginId)).toBeNull();
        expect(fs.existsSync(home)).toBe(false);
    } finally {
        if (app) await closeElectronApp(app);
        fs.rmSync(profile, {recursive: true, force: true});
    }
});

test('sidebar actions open export and runtime metrics for the selected plugin', async () => {
    test.setTimeout(120000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const page = await app.firstWindow();
        await dismissBlueprintOverlays(page);
        const fixture = path.resolve(__dirname, '../fixtures/plugin-ui-surfaces.ts');
        await deploySdkExample(page, {absPath: fixture, relativePath: 'first-sidebar-plugin.ts'}, {pluginName: 'sidebar-first'});
        await deploySdkExample(page, {absPath: fixture, relativePath: 'second-sidebar-plugin.ts'}, {pluginName: 'sidebar-second'});
        const sidebar = page.locator('[data-plugin-sidebar-item="sidebar-second"]');
        await expect(sidebar).toBeVisible();
        if (await sidebar.getAttribute('data-plugin-active') !== 'true') await sidebar.locator('button').click();
        await expect(sidebar).toHaveAttribute('data-plugin-active', 'true');

        const frame = page.frameLocator('iframe[data-plugin-id="sidebar-second"]');
        await expect(frame.getByText('Last action: none')).toBeVisible();
        for (let attempt = 0; attempt < 2; attempt++) {
            await sidebar.locator('button').click();
            await expect(page.getByRole('menuitem', {name: 'Runtime Metrics'})).toBeVisible();
            await frame.getByText('Last action: none').click();
            await expect(page.getByRole('menuitem', {name: 'Runtime Metrics'})).not.toBeVisible();
        }

        await page.getByRole('button', {name: /Plugins Activated:/i}).click();
        const popoverFilter = page.getByRole('textbox', {name: 'Filter plugins by name'});
        await popoverFilter.fill('SECOND-SIDEBAR');
        await expect(page.locator('[data-installed-plugin-id="sidebar-second"]')).toBeVisible();
        await expect(page.locator('[data-installed-plugin-id="sidebar-first"]')).toHaveCount(0);
        await popoverFilter.fill('does not exist');
        await expect(page.getByRole('status')).toHaveText('No plugins match the filter.');
        await page.getByRole('button', {name: 'Clear plugin filter'}).click();
        await expect(page.locator('[data-installed-plugin-id="sidebar-first"]')).toBeVisible();
        await popoverFilter.fill('second');
        await page.getByRole('button', {name: /Plugins Activated:/i}).click();
        await page.getByRole('button', {name: /Plugins Activated:/i}).click();
        await expect(popoverFilter).toHaveValue('');
        await page.getByRole('button', {name: 'Manage plugins', exact: true}).click();
        const manager = page.getByRole('dialog', {name: /Manage Plugins/i});
        const managerFilter = manager.getByRole('textbox', {name: 'Filter plugins by name'});
        await managerFilter.fill('FIRST-SIDEBAR');
        await expect(manager.getByRole('tab', {name: /first-sidebar-plugin/})).toHaveAttribute('aria-selected', 'true');
        await expect(manager.getByRole('tab', {name: /second-sidebar-plugin/})).toHaveCount(0);
        await managerFilter.fill('does not exist');
        await expect(manager.getByRole('status')).toHaveText('No plugins match the filter.');
        await managerFilter.press('Escape');
        await expect(managerFilter).toHaveValue('');
        await expect(manager.getByRole('tab', {name: /second-sidebar-plugin/})).toBeVisible();
        await managerFilter.fill('first');
        await manager.locator('.bp6-dialog-close-button').click();
        await expect(manager).not.toBeVisible();

        const openAction = async name => {
            await sidebar.locator('button').click();
            await page.getByRole('menuitem', {name, exact: true}).click();
        };
        await openAction('Export As…');
        const exportDialog = page.getByRole('dialog', {name: 'Export As · SDK Example: second-sidebar-plugin.ts'});
        await expect(exportDialog).toBeVisible();
        await expect(managerFilter).toHaveValue('');
        await expect(manager.getByRole('tab', {name: /second-sidebar-plugin/})).toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('Escape');
        await expect(exportDialog).not.toBeVisible();
        await manager.getByRole('tab', {name: /first-sidebar-plugin/}).click();
        await manager.getByRole('tab', {name: /second-sidebar-plugin/}).click();
        await expect(exportDialog).not.toBeVisible();
        await manager.locator('.bp6-dialog-close-button').click();
        await expect(manager).not.toBeVisible();

        for (let attempt = 0; attempt < 2; attempt++) {
            await openAction('Runtime Metrics');
            await expect(manager.getByRole('tab', {name: /second-sidebar-plugin/})).toHaveAttribute('aria-selected', 'true');
            const metrics = manager.getByRole('region', {name: 'Runtime metrics'});
            await expect(metrics.getByRole('heading', {name: 'Runtime metrics'})).toBeInViewport();
            await expect(page.locator('[tabindex="-1"][aria-label="Runtime metrics"]')).toBeFocused();
            await expect(metrics.getByLabel('Metric')).toHaveValue('cpu');
            await metrics.getByLabel('Metric').selectOption('memory');
            await expect(metrics.getByLabel('Metric')).toHaveValue('memory');
            await manager.locator('.bp6-dialog-close-button').click();
            await expect(manager).not.toBeVisible();
        }

        await openAction('Export As…');
        await expect(exportDialog).toBeVisible();
    } finally {
        await closeElectronApp(app);
    }
});
