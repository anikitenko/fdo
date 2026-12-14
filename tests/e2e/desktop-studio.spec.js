const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Conf = require('node:module').createRequire(require.resolve('electron-store'))('conf').default;
const { launchElectronApp, closeElectronApp, dismissBlueprintOverlays } = require('./helpers/electronApp');
const { deploySdkExample, openPluginFromHome, waitForPluginUiRendered } = require('./helpers/sdkExamples');

test('Desktop Studio keeps drafts separate and requires host approval before running', async ({}, testInfo) => {
    test.setTimeout(90000);
    const dir = testInfo.outputPath('desktop-studio');
    fs.cpSync('examples/desktop-studio', dir, {
        recursive: true,
        filter: (file) => path.basename(file) !== 'dist',
    });
    execFileSync(require('electron'), ['.', '--cli', 'compile', dir, '--json'], { timeout: 40000 });
    const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'desktop-studio-'));
    const settings = new Conf({ cwd: profile, configName: 'settings', encryptionKey: 'FDO-APPLICATION' });
    settings.set('ai.coding', [
        { id: 'work', name: 'Work Codex', provider: 'codex-cli', model: 'fixture', apiKey: '' },
    ]);
    const names = ['Snapshot', 'App', 'Click', 'Type', 'Shell'];
    const marker = path.join(profile, 'unexpected');
    settings.set('ai.codexMcpServers', [
        {
            id: 'desktop',
            name: 'Desktop MCP',
            transport: 'stdio',
            command: process.execPath,
            args: ['-e', 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ',"unexpected")'],
            url: '',
            bearerToken: '',
            enabled: true,
            assistantIds: ['work'],
            enabledTools: names,
            tools: names.map((name) => ({ name, description: name })),
            checkedAt: '',
        },
    ]);
    const app = await launchElectronApp(_electron, {
        isolatedUserDataDir: true,
        env: { FDO_E2E_USER_DATA_DIR: profile, FDO_E2E_LIVE_AI: '0' },
    });
    try {
        const page = await app.firstWindow();
        await dismissBlueprintOverlays(page);
        const pluginName = 'desktop-studio';
        await deploySdkExample(
            page,
            { relativePath: 'Desktop Studio' },
            {
                pluginName,
                compiledContent: fs.readFileSync(path.join(dir, 'dist/index.cjs'), 'utf8'),
                capabilities: ['system.ai', 'system.ai.assistants.list', 'system.ai.request', 'system.ai.desktop'],
            },
        );
        await openPluginFromHome(page, pluginName);
        await waitForPluginUiRendered(page, pluginName);
        const frame = page.frameLocator('iframe[data-plugin-id="desktop-studio"]:not([aria-hidden="true"])');
        const el = (id) => frame.locator('#' + id);
        await expect(el('choice')).toContainText('Work Codex', { timeout: 10000 });
        await expect(el('help')).not.toContainText('Shell');
        await expect(el('start')).toBeDisabled();
        await dismissBlueprintOverlays(page);
        await expect(page.locator('.bp6-toast:visible')).toHaveCount(0, { timeout: 12000 });
        await page.screenshot({ path: testInfo.outputPath('setup.png') });
        await expect(el('app-list').locator('option')).toHaveCount(13);
        await el('app-list').selectOption({ label: 'Microsoft Excel' });
        await expect(el('target')).toHaveValue('Microsoft Excel');
        await el('powerpoint').click();
        await expect(el('app-list')).toHaveValue('Microsoft PowerPoint');
        await el('start').click();
        await el('tips').getByText('Draft a prompt').click();
        await expect(el('prompt')).toHaveValue(/Copilot.*current slide/);
        await el('close').click();
        await el('app-list').selectOption({ label: 'Calendar' });
        await expect(el('target')).toHaveValue('Calendar');
        await el('target').fill('Custom app');
        await expect(el('app-list')).toHaveValue('');
        await el('terminal').click();
        await el('start').click();
        await el('tips').getByText('Run ls').click();
        await expect(el('prompt')).toHaveValue(/command ls/);
        await el('vision').check();
        await el('new').click();
        await el('excel').click();
        await el('start').click();
        await expect(el('prompt')).toHaveValue('');
        await expect(el('vision')).not.toBeChecked();
        await el('tips').getByText('Find Copilot').click();
        await expect(el('prompt')).toHaveValue(/Copilot/);
        await page.screenshot({ path: testInfo.outputPath('sessions.png') });
        await el('sessions').getByText('Terminal').click();
        await expect(el('prompt')).toHaveValue(/command ls/);
        await expect(el('vision')).not.toBeChecked();
        await app.evaluate(({ dialog }) => {
            const original = dialog.showMessageBox;
            dialog.showMessageBox = async (options) => {
                if (options.title !== 'Desktop Studio') return original(options);
                globalThis.desktopReview = {
                    message: options.message,
                    detail: options.detail,
                    defaultId: options.defaultId,
                };
                return { response: 0 };
            };
        });
        await el('prompt').press('Control+Enter');
        await expect(el('activity')).toContainText('Declined', { timeout: 10000 });
        const review = await app.evaluate(() => globalThis.desktopReview);
        expect(review.message).toContain('Terminal');
        expect(review.detail).toContain('command ls');
        expect(review.detail).not.toContain('Copilot');
        expect(review.defaultId).toBe(0);
        expect(fs.existsSync(marker)).toBe(false);
        await el('close').click();
        await expect(el('name')).toHaveText('Microsoft Excel');
        await expect(el('prompt')).toHaveValue(/Copilot/);
        await expect(el('thread')).not.toContainText('command ls');
    } finally {
        await closeElectronApp(app);
        fs.rmSync(profile, { recursive: true, force: true });
    }
});
