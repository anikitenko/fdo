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
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
        }, source);
        const nextWindow = app.waitForEvent('window');
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({ name: 'Source Control E2E', template: 'basic' }),
        );
        const win = await nextWindow;
        await win
            .getByRole('region', { name: 'Source Control', exact: true })
            .getByRole('button', { name: 'Source Control', exact: true })
            .click();
        await win.getByRole('button', { name: 'Connect source folder…' }).click();
        await expect(win.getByRole('button', { name: 'Initialize repository' })).toBeVisible();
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
        const panel = win.getByRole('region', { name: 'Source Control', exact: true });
        await win.getByRole('textbox', { name: 'Commit message' }).fill('Update shared plugin source');
        await expect.poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await panel.screenshot({ path: test.info().outputPath('source-control-sidebar.png') });
        await win.getByRole('button', { name: 'Repository actions' }).click();
        await win.getByText('Expand panel', { exact: true }).click();
        const expanded = win.getByRole('dialog', { name: 'Source Control' });
        await expect(expanded).toBeVisible();
        await expanded.screenshot({ path: test.info().outputPath('source-control-expanded.png') });
        await win.keyboard.press('Escape');
        await win.evaluate(() => window.__editorTestApi.createFile('/shared.ts', 'my unsaved edit'));
        await fs.writeFile(target, 'external edit');
        await expect(win.getByText('Editor and disk differ in shared.ts')).toBeVisible();
        expect(await win.evaluate(() => window.__editorTestApi.getFileContent('/shared.ts'))).toBe(
            'my unsaved edit',
        );
        expect(await fs.readFile(target, 'utf8')).toBe('external edit');
    } finally {
        if (app) await closeElectronApp(app);
        await fs.rm(tmp, { recursive: true, force: true });
    }
});
