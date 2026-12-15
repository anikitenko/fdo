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
        await el('target').fill('exc');
        await expect(el('app-matches').getByRole('option')).toHaveText('Microsoft Excel');
        await el('target').press('ArrowDown');
        await el('target').press('Enter');
        await expect(el('target')).toHaveValue('Microsoft Excel');
        await expect(el('app-list')).toHaveValue('Microsoft Excel');
        await expect(el('excel')).toHaveAttribute('aria-pressed', 'true');
        await el('target').fill('writer');
        await el('app-matches').getByRole('option', { name: 'LibreOffice Writer' }).click();
        await expect(el('target')).toHaveValue('LibreOffice Writer');
        await el('target').fill('Micro');
        await el('target').press('Escape');
        await expect(el('app-matches')).toBeHidden();
        await expect(el('target')).toHaveValue('Micro');
        await el('target').fill('notep');
        await el('target').press('Tab');
        await expect(el('target')).toHaveValue('Notepad');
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
                    buttons: options.buttons,
                };
                return new Promise((resolve) => {
                    globalThis.declineDesktop = () => resolve({ response: 0 });
                });
            };
        });
        await el('prompt').press('Control+Enter');
        await expect(el('step-label')).toContainText('Waiting for permission');
        await expect(el('step-number')).toHaveText('Step 1');
        await expect(el('step-time')).toHaveText(/[1-9]s on step/);
        await el('progress-toggle').click();
        await expect(el('steps').locator('li')).toHaveCount(1);
        await expect(el('steps')).not.toContainText('command ls');
        await expect(el('cancel')).toBeVisible();
        await expect.poll(() => app.evaluate(() => typeof globalThis.declineDesktop)).toBe('function');
        await page.screenshot({ path: testInfo.outputPath('progress.png') });
        await app.evaluate(() => globalThis.declineDesktop());
        await expect(el('activity')).toContainText('Declined', { timeout: 10000 });
        await expect(el('step-label')).toContainText('Stopped');
        await expect(el('step-time')).not.toContainText('on step');
        await expect(el('cancel')).toBeHidden();
        const review = await app.evaluate(() => globalThis.desktopReview);
        expect(review.message).toContain('Terminal');
        expect(review.detail).toContain('command ls');
        expect(review.detail).not.toContain('Copilot');
        expect(review.defaultId).toBe(0);
        expect(review.buttons).toEqual(['Cancel', 'Continue', 'Always allow for this session']);
        expect(review.detail).toContain('future requests');
        expect(fs.existsSync(marker)).toBe(false);
        // Replay a status change faster than the poll interval. No live model,
        // approval or desktop server is used for this UI-only sequence.
        await el('prompt').evaluate(() => {
            const original = window.createBackendReq;
            const at = Date.now() - 24000;
            const steps = [
                { label: 'Waiting for permission to share desktop context', at },
                { label: 'Preparing Codex', at: at + 2000 },
                { label: 'Connecting to the desktop server', at: at + 3000 },
                { label: 'Waiting for Codex', at: at + 6000 },
                { label: 'Inspecting the active window', at: at + 14000 },
                { label: 'Waiting for Codex', at: at + 19000 },
            ];
            let cancelled = false;
            window.createBackendReq = async (type, payload) => {
                const action = payload?.content?.action;
                if (payload?.handler === 'desktop.session') {
                    if (action === 'send') return { phase: 'awaiting-approval', steps: steps.slice(0, 1) };
                    if (action === 'cancel') {
                        cancelled = true;
                        return { phase: 'cancelled' };
                    }
                    if (action === 'status') {
                        if (cancelled) {
                            window.createBackendReq = original;
                            return { phase: 'cancelled', steps, endedAt: Date.now() };
                        }
                        return { phase: 'generating', steps, actions: 0, snapshots: 1 };
                    }
                }
                return original(type, payload);
            };
        });
        await el('tips').getByText('Inspect').click();
        await el('send').click();
        await expect(el('step-number')).toHaveText('Step 6');
        await expect(el('step-label')).toHaveText('Waiting for Codex');
        await el('progress-toggle').click();
        await expect(el('steps').locator('li')).toHaveCount(6);
        await expect(el('steps').locator('li').nth(4)).toContainText('Inspecting the active window');
        await expect(el('steps').locator('li small').nth(4)).toHaveText('5s');
        await expect(el('cancel')).toBeInViewport();
        await expect(el('prompt')).toBeHidden();
        await page.screenshot({ path: testInfo.outputPath('step-history.png') });
        await el('cancel').click();
        await expect(el('step-label')).toHaveText('Request cancelled');
        await expect(el('step-time')).not.toContainText('on step');
        await el('sessions').getByText('Microsoft Excel').click();
        await expect(el('progress')).toBeHidden();
        await el('sessions').getByText('Terminal').click();
        await expect(el('step-label')).toHaveText('Request cancelled');
        expect(fs.existsSync(marker)).toBe(false);
        await el('close').click();
        await expect(el('name')).toHaveText('Microsoft Excel');
        await expect(el('progress')).toBeHidden();
        await expect(el('prompt')).toHaveValue(/Copilot/);
        await expect(el('thread')).not.toContainText('command ls');
        const task =
            '1. відкрий Excel\n\n2. створи новий документ "тестова автоматизація"\n3. відкрий Copilot подвійним кліком';
        await el('prompt').fill(task);
        await el('send').click();
        await expect(el('thread')).toContainText('тестова автоматизація');
        await expect(el('thread')).not.toContainText('Use a starter');
        await expect.poll(() => app.evaluate(() => globalThis.desktopReview?.detail)).toContain(task);
        await app.evaluate(() => globalThis.declineDesktop());
        await expect(el('activity')).toContainText('Declined');
        // Replay host status without authorizing any real desktop requests.
        await el('prompt').evaluate(() => {
            const original = window.createBackendReq;
            const steps = [{ label: 'Session approval active', at: Date.now() }];
            window.createBackendReq = async (type, payload) => {
                const action = payload?.content?.action;
                if (payload?.handler === 'desktop.session') {
                    if (action === 'send') return { phase: 'awaiting-approval', steps };
                    if (action === 'status')
                        return {
                            phase: 'completed',
                            steps,
                            endedAt: Date.now(),
                            actions: 2,
                            snapshots: 1,
                            answer: [
                                '## Результат',
                                'Заповнив **A7:A25** формулою `=DATE(2024;SEQUENCE(19)+6;5)`.',
                                '- *Перевірено*',
                                '| Клітинка | Дата |',
                                '| --- | --- |',
                                '| A7 | 05.07.2024 |',
                                '```javascript',
                                'const count = 19;',
                                '```',
                                '<img src="https://example.invalid" onerror="alert(1)">',
                            ].join('\n'),
                        };
                    if (action === 'cancel') {
                        window.createBackendReq = original;
                        return { phase: 'cancelling' };
                    }
                }
                return original(type, payload);
            };
        });
        await el('prompt').fill('Another request');
        await el('send').click();
        await expect(el('approval-state')).toHaveText('Session approval active');
        const reply = el('thread').locator('article[data-role="Codex"]').last();
        await expect(reply.getByRole('heading')).toHaveText('Результат');
        await expect(reply.locator('p strong')).toHaveText('A7:A25');
        await expect(reply.locator('p code')).toHaveText('=DATE(2024;SEQUENCE(19)+6;5)');
        await expect(reply.getByRole('columnheader').last()).toHaveText('Дата');
        await expect(reply.getByRole('cell').last()).toHaveText('05.07.2024');
        await expect(reply.locator('li em')).toHaveText('Перевірено');
        await expect(reply.locator('pre code')).toHaveText('const count = 19;');
        await expect(reply.locator('pre .hljs-keyword')).toHaveText('const');
        await expect(reply.locator('img')).toHaveCount(0);
        await expect(reply).toContainText('<img src=');
        await expect(reply).toContainText('No screenshot returned');
        await el('reset-approval').click();
        await expect(el('status')).toHaveText('Approval reset');
        await expect(el('reset-approval')).toBeHidden();
        await expect(el('thread')).toContainText('Another request');
        // Serve only our isolated window fixture through the same capture store.
        const png = (await page.screenshot()).toString('base64');
        const url = await app.evaluate((_, data) => globalThis.__FDO_E2E_CAPTURE__(data), png);
        await el('prompt').evaluate((_, url) => {
            const original = window.createBackendReq;
            const steps = [{label:'Screenshot attached',at:Date.now()}];
            window.createBackendReq = async (type,payload) => {
                const {action,vision} = payload.content || {};
                if (action === 'send' && vision) return {phase:'awaiting-approval',steps};
                if (action === 'status') {
                    window.createBackendReq = original;
                    return {phase:'completed',actions:0,snapshots:1,steps,endedAt:Date.now(),
                        answer:'Готово\n\n![Desktop screenshot](' + url + ')'};
                }
                return original(type,payload);
            };
        }, url);
        await el('prompt').fill('Open Excel and take a screenshot');
        await expect(el('vision')).toBeChecked();
        await el('vision').uncheck();
        await el('prompt').press('End');
        await el('prompt').press('Space');
        await expect(el('vision')).not.toBeChecked();
        await el('prompt').fill('');
        await el('prompt').fill('Відкрий Copilot і зроби скріншот');
        await expect(el('vision')).toBeChecked();
        await el('send').click();
        const thumb = el('thread').getByRole('button', {name:'Enlarge desktop screenshot'});
        await expect(thumb).toBeVisible();
        await expect(thumb.locator('img')).toHaveJSProperty('complete', true);
        expect(await thumb.locator('img').evaluate(img=>img.naturalWidth)).toBeGreaterThan(100);
        await expect(el('thread')).not.toContainText('static://');
        await thumb.click();
        const viewer = frame.getByRole('dialog', { name:'Enlarged desktop screenshot' });
        await expect(viewer).toBeVisible();
        await viewer.getByText('Actual size').click();
        await expect(viewer.getByText('Fit to window')).toBeVisible();
        await viewer.getByText('Fit to window').click();
        await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0);
        await expect(thumb).toBeFocused();
        await thumb.click();
        await viewer.getByText('Close').click();
        await expect(viewer).toHaveCount(0);
        await expect(el('vision')).not.toBeChecked();
        expect(fs.existsSync(marker)).toBe(false);
    } finally {
        await closeElectronApp(app);
        fs.rmSync(profile, { recursive: true, force: true });
    }
});
