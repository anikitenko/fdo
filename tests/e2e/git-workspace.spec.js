const { test, expect, _electron } = require('@playwright/test');
const { launchElectronApp, closeElectronApp } = require('./helpers/electronApp');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

test('editor-only source attachment shares disk changes and preserves a dirty Monaco model', async () => {
    test.setTimeout(120000);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fdo-e2e-source-'));
    const source = path.join(tmp, 'finops-plugin');
    await fs.mkdir(source);
    const target = path.join(source, 'shared.ts');
    let app;
    try {
        await fs.writeFile(target, 'export const version = 1;');
        app = await launchElectronApp(_electron, { isolatedUserDataDir: true });
        const home = await app.firstWindow();
        expect(
            await home.evaluate(() => window.electron.workspaceGit.request({ action: 'status' })),
        ).toMatchObject({ code: 'DENIED' });
        await app.evaluate(({ dialog }, folder) => {
            dialog.showOpenDialog = () =>
                new Promise((resolve) => {
                    dialog.finishPickingSource = () => resolve({ canceled: false, filePaths: [folder] });
                });
        }, source);
        const nextWindow = app.waitForEvent('window');
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({ name: 'Source Control E2E', template: 'basic' }),
        );
        const win = await nextWindow;
        const panel = win.getByRole('region', { name: 'Source Control', exact: true });
        await panel.screenshot({ animations: 'disabled', path: test.info().outputPath('collapsed.png') });
        await win
            .getByRole('region', { name: 'Source Control', exact: true })
            .getByRole('button', { name: 'Source Control', exact: true })
            .click();
        await panel.screenshot({ animations: 'disabled', path: test.info().outputPath('disconnected.png') });
        await win.getByRole('button', { name: 'Connect source folder…' }).click();
        await expect(panel.getByRole('status')).toContainText('Connecting folder');
        await win.screenshot({ animations: 'disabled', path: test.info().outputPath('connecting.png') });
        await app.evaluate(({ dialog }) => dialog.finishPickingSource());
        await expect(win.getByRole('button', { name: 'Initialize repository' })).toBeVisible();
        await panel.screenshot({ animations: 'disabled', path: test.info().outputPath('non-git.png') });
        await expect
            .poll(() => win.evaluate(() => window.__editorTestApi.getFileContent('/shared.ts')))
            .toBe('export const version = 1;');
        await win.getByRole('button', { name: 'Initialize repository' }).click();
        const stage = win.getByRole('button', { name: 'Stage all', exact: true });
        await expect(stage).toBeEnabled();
        await stage.click();
        const stagedRows = win.getByRole('region', { name: 'Staged changes', exact: true });
        await expect(stagedRows).toContainText('1');
        await stagedRows.getByRole('button', { name: 'Staged changes', exact: true }).click();
        await stagedRows.getByRole('button', { name: 'Diff shared.ts', exact: true }).click();
        await expect(win.locator('.monaco-diff-editor')).toBeVisible();
        await win.keyboard.press('Escape');
        await fs.writeFile(target, 'export const version = 2;');
        await expect
            .poll(() => win.evaluate(() => window.__editorTestApi.getFileContent('/shared.ts')))
            .toBe('export const version = 2;');
        const { execFileSync } = require('node:child_process');
        execFileSync('git', ['branch', '-M', 'feature/cost-forecasting'], { cwd: source });
        execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/finops-plugin.git'], {
            cwd: source,
        });
        await fs.mkdir(path.join(source, 'src', 'components'), { recursive: true });
        await fs.writeFile(
            path.join(source, 'src', 'components', 'Dashboard.tsx'),
            'export const Dashboard = () => null;',
        );
        await expect(win.getByRole('button', { name: 'Pull requests', exact: true })).toBeVisible();
        await win.getByRole('textbox', { name: 'Commit message' }).fill('Update shared plugin source');
        await expect.poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await expect(panel.getByRole('button', { name: 'Commit staged (1)' })).toBeEnabled();
        const grid = panel.locator('xpath=ancestor::*[contains(@class,"grid-container")][1]');
        const gutter = grid.locator(':scope > :nth-child(2)');
        const draft = panel.getByRole('textbox', { name: 'Commit message' });

        for (const width of [240, 280, 320, 400]) {
            const bounds = await gutter.boundingBox();
            const sidebar = await panel.boundingBox();
            await win.mouse.move(bounds.x + 1, bounds.y + 12);
            await win.mouse.down();
            await win.mouse.move(bounds.x + 1 + width - sidebar.width, bounds.y + 12);
            await win.mouse.up();
            await expect
                .poll(async () => Math.abs((await panel.boundingBox()).width - width))
                .toBeLessThan(4);
            const draftBounds = await draft.boundingBox();
            expect((await stagedRows.boundingBox()).y).toBeGreaterThan(draftBounds.y + draftBounds.height);
            if (width === 240)
                await win.screenshot({
                    animations: 'disabled',
                    path: test.info().outputPath('narrow-sidebar.png'),
                });
            expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await panel.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('source-control-sidebar.png'),
        });
        await win.getByRole('button', { name: 'Repository actions' }).click();
        await win.screenshot({ animations: 'disabled', path: test.info().outputPath('repository-menu.png') });
        await win.keyboard.press('Escape');
        await panel.getByRole('button', { name: 'Expand panel' }).click();
        const expanded = panel;
        await expect(panel).toHaveAttribute('data-source-docked', 'true');
        await expect(panel.getByRole('textbox', { name: 'Commit message' })).toHaveValue(
            'Update shared plugin source',
        );
        await expect(expanded).toBeVisible();
        const stagedBounds = await stagedRows.boundingBox();
        expect((await draft.boundingBox()).x).toBeGreaterThanOrEqual(stagedBounds.x + stagedBounds.width);
        await expect(stagedRows.getByRole('button', { name: 'Diff shared.ts' })).toBeVisible();
        await win.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('source-control-expanded.png'),
        });
        await panel.getByRole('button', { name: 'Return to sidebar' }).click();
        await panel.getByRole('button', { name: 'Branch actions' }).click();
        await expect(win.getByLabel('Switch branch')).toBeVisible();
        await win.screenshot({ animations: 'disabled', path: test.info().outputPath('branch-menu.png') });
        await win.keyboard.press('Escape');
        await expect(panel.getByRole('button', { name: 'Branch actions' })).toBeFocused();
        await win.evaluate(() =>
            window.__editorTestApi.createFile('/src/features/billing/components/MonthlyReport.tsx', 'draft'),
        );
        await panel.getByRole('button', { name: 'Unsaved files', exact: true }).click();
        await expect(
            panel.getByRole('button', { name: 'Save src/features/billing/components/MonthlyReport.tsx' }),
        ).toBeVisible();
        await panel
            .getByRole('button', { name: 'Save src/features/billing/components/MonthlyReport.tsx' })
            .scrollIntoViewIfNeeded();
        await win.screenshot({ animations: 'disabled', path: test.info().outputPath('unsaved-files.png') });
        await win.evaluate(() => window.__editorTestApi.createFile('/shared.ts', 'my unsaved edit'));
        await fs.writeFile(target, 'external edit');
        await expect(win.getByText('Editor and disk differ in shared.ts')).toBeVisible();
        expect(await win.evaluate(() => window.__editorTestApi.getFileContent('/shared.ts'))).toBe(
            'my unsaved edit',
        );
        expect(await fs.readFile(target, 'utf8')).toBe('external edit');
        await fs.mkdir(path.join(source, 'batch'));
        await Promise.all(
            Array.from({ length: 100 }, (_, i) =>
                fs.writeFile(path.join(source, 'batch', 'report-' + i + '.ts'), 'export {};'),
            ),
        );
        const last = panel.getByRole('button', { name: 'Stage batch/report-99.ts', exact: true });
        await last.scrollIntoViewIfNeeded();
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await win.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('large-change-list.png'),
        });
        execFileSync('git', ['config', 'user.unsupportedTestSetting', 'true'], { cwd: source });
        await panel.getByRole('button', { name: 'Refresh repository' }).click();
        await expect(panel.getByRole('alert')).toBeVisible();
        await win.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('repository-error.png'),
        });
    } finally {
        if (app) await closeElectronApp(app);
        await fs.rm(tmp, { recursive: true, force: true });
    }
});
