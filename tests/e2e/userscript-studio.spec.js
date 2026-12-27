const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { launchElectronApp, closeElectronApp, dismissBlueprintOverlays } = require('./helpers/electronApp');
const { deploySdkExample, openPluginFromHome, waitForPluginUiRendered } = require('./helpers/sdkExamples');

const source = `// ==UserScript==
// @name         Highlight table headers
// @version      1.0
// @match        https://example.org/*
// @grant        none
// ==/UserScript==

(() => {
    for (const cell of document.querySelectorAll('th')) {
        cell.style.background = '#a7f3d0';
    }
})();`;

test('Userscript Studio generates, reviews, restores and exports in an isolated profile', async ({}, testInfo) => {
    test.setTimeout(process.env.FDO_TEST_COMPARISON === '1' ? 200000 : 100000);
    const dir = testInfo.outputPath('studio');
    fs.cpSync('examples/userscript-studio', dir, { recursive: true, filter: (file) => path.basename(file) !== 'dist' });
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    expect(manifest.dependencies['@anikitenko/fdo-sdk']).toBe(
        require('../../package.json').dependencies['@anikitenko/fdo-sdk'],
    );
    execFileSync(require('electron'), ['.', '--cli', 'compile', dir, '--json'], { timeout: 40000 });
    const comparison = process.env.FDO_TEST_COMPARISON === '1';
    const working = source.replace(
        '(() => {',
        `(() => {
    document.querySelector("button")?.addEventListener("click", () => {
        document.querySelector("main").setAttribute("data-open", "yes");
    });`,
    );
    const draft = comparison
        ? working.replace(
              '(() => {',
              '(() => {\n    if (navigator.userAgent.includes("Firefox")) throw new TypeError("fixture");',
          )
        : source;
    const requests = [];
    const server = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/show')
            return res.end(
                JSON.stringify({ capabilities: ['completion'], model_info: { 'llama.context_length': 32768 } }),
            );
        if (req.url !== '/api/chat') {
            res.writeHead(404);
            return res.end();
        }
        requests.push(body);
        res.end(
            JSON.stringify({
                model: 'studio',
                message: {
                    role: 'assistant',
                    content: body.includes('website investigation report')
                        ? '## Summary\nReview <script>untrusted</script> safely.'
                        : requests.length === 1
                          ? draft
                          : working.replace('1.0', body.includes('reversible prototype') ? '1.2' : '1.1'),
                },
                done: true,
                done_reason: 'stop',
            }),
        );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    let app;
    try {
        app = await launchElectronApp(_electron, { isolatedUserDataDir: true });
        const page = await app.firstWindow();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await dismissBlueprintOverlays(page);
        await page.evaluate(
            (baseUrl) =>
                window.electron.settings.ai.addAssistant({
                    purpose: 'chat',
                    name: 'Test assistant',
                    provider: 'ollama',
                    model: 'studio',
                    baseUrl,
                    apiKey: '',
                    ollamaOpenAICompatible: false,
                }),
            'http://127.0.0.1:' + server.address().port,
        );
        const pluginName = 'userscript-studio';
        const capabilities = ['system.ai', 'system.ai.assistants.list', 'system.ai.request', 'storage', 'storage.json'];
        if (comparison) capabilities.push('system.ai.browser.inspect', 'system.ai.browser.launch');
        await deploySdkExample(
            page,
            { relativePath: 'Userscript Studio' },
            { pluginName, capabilities, compiledContent: fs.readFileSync(path.join(dir, 'dist/index.cjs'), 'utf8') },
        );
        await openPluginFromHome(page, pluginName);
        await waitForPluginUiRendered(page, pluginName);
        const frame = page.frameLocator('iframe[data-plugin-id="userscript-studio"]:not([aria-hidden="true"])');
        const el = (id) => frame.locator('#' + id);
        await expect(el('assistant')).toContainText('Test assistant', { timeout: 10000 });
        await el('assistant').selectOption({ index: 1 });
        await el('script-mode').click();
        await expect(el('access')).toHaveValue('text');
        await expect(el('tab-picker')).toBeHidden();
        await el('blank').click();
        await expect(el('empty')).toBeHidden();
        await expect(el('studio-editor')).toBeVisible();
        await el('prompt').fill('Highlight table headers on https://example.org in mint green.');
        await el('prompt').press('Control+Enter');
        await expect(el('status')).toContainText('Ready for review', { timeout: 12000 });
        expect(requests).toHaveLength(1);
        await expect(el('diagnostics')).toContainText('Metadata checks passed');
        await el('record').click();
        await expect(el('status')).toContainText('Version saved');
        const dest = testInfo.outputPath('draft.user.js');
        await app.evaluate(({ dialog }, filePath) => {
            dialog.showMessageBox = async (options) => ({
                response: options.buttons?.[1] === 'Run isolated test' ? 1 : 0,
            });
            dialog.showSaveDialog = async () => ({ canceled: false, filePath });
        }, dest);
        await el('test').click();
        await expect(el('test-result')).toContainText('Smoke test finished', { timeout: 9000 });
        await dismissBlueprintOverlays(page);
        await el('assistant').evaluate((node) => node.closest('main').scrollIntoView());
        await page.screenshot({ path: testInfo.outputPath('studio.png'), scale: 'css' });
        await el('file').setInputFiles({
            name: 'updated.user.js',
            mimeType: 'text/javascript',
            buffer: Buffer.from(source.replace('1.0', '2.0')),
        });
        await el('accept').click();
        await frame.locator('#history summary').click();
        await expect(el('preview')).toContainText('2.0');
        await el('restore').click();
        await el('accept').click();
        await expect(el('preview')).toContainText('Identical');
        await el('save').click();
        await expect(el('status')).toContainText('exported');
        expect(fs.readFileSync(dest, 'utf8')).toBe(draft);
        if (comparison) {
            await el('open-lab').click();
            await expect(el('check-firefox')).toBeChecked();
            await el('fixture-file').setInputFiles({
                name: 'offline.html',
                mimeType: 'text/html',
                buffer: Buffer.from(
                    '<style>body{font:26px system-ui;background:#f0f3fa;color:#252c4a;padding:36px}main{padding:28px;background:white;border-radius:18px}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:16px;border-bottom:1px solid #ddd}button{float:right;border:0;background:#333b59;color:white;padding:12px;font:22px system-ui;border-radius:8px}main[data-open] button{background:#21675c}main[data-open] button:after{content:" ✓"}</style><main><button>Expand</button><h2>Private fixture title</h2><table><tr><th>Name</th><th>Status</th></tr><tr><td>Release notes</td><td>Ready</td></tr></table></main>',
                ),
            });
            await expect(el('fixture-name')).toHaveText('offline.html');
            await el('lab-click').fill('button');
            await el('lab-selector').fill('main[data-open]');
            const run = async () => {
                const next = app.waitForEvent('window', { timeout: 10000 });
                await el('run-lab').click();
                const approval = await next;
                await expect(approval.locator('pre')).toContainText('@name');
                return approval;
            };
            const denied = await run();
            await denied.locator('#cancel').click();
            await expect(el('lab-status')).toContainText('Approval cancelled');
            expect(requests).toHaveLength(1);
            const approval = await run();
            await approval.screenshot({ path: testInfo.outputPath('review-run.png'), scale: 'css' });
            await approval.locator('#approve').click();
            await expect(el('lab-results').locator('article')).toHaveCount(3, { timeout: 70000 });
            await expect(el('lab-results').locator('[data-status=passed]')).toHaveCount(2);
            await expect(el('lab-results').locator('[data-status=runtime-error]')).toContainText('Firefox');
            await expect(el('proposal')).toBeVisible({ timeout: 15000 });
            await expect(el('proposal-diff')).toContainText('1.1');
            expect(requests).toHaveLength(2);
            expect(requests[1]).toContain('webkit');
            expect(requests[1]).not.toContain('Private fixture title');
            expect(requests[1].length).toBeLessThan(20000);
            await expect
                .poll(() =>
                    el('lab-results')
                        .locator('img')
                        .evaluateAll((items) => items.every((img) => img.naturalWidth === 960)),
                )
                .toBe(true);
            await el('lab-results').locator('button').first().click();
            await expect(el('lab-results').locator('button').first()).toHaveText('Show after');
            await el('lab-results').locator('button').first().click();
            await el('lab-results').evaluate((node) => node.scrollIntoView({ block: 'start' }));
            await page.screenshot({ path: testInfo.outputPath('comparison.png'), scale: 'css' });
            await el('apply-proposal').click();
            await expect(el('status')).toContainText('Changes applied');
            await el('save').click();
            await expect(el('status')).toContainText('exported');
            expect(fs.readFileSync(dest, 'utf8')).toContain('@version      1.1');
            await el('open-lab').click();
            await el('lab-ai').uncheck();
            const rerun = await run();
            await rerun.locator('#approve').click();
            await expect(el('lab-results').locator('[data-status=passed]')).toHaveCount(3, { timeout: 60000 });
            await expect(el('proposal')).toBeHidden();
            await page.screenshot({ path: testInfo.outputPath('fixed.png'), scale: 'css' });
            expect(requests).toHaveLength(2);
            await el('close-lab').click();
        }
        await el('investigate-mode').click();
        await el('design').click();
        await el('generate').click();
        await expect(el('status')).toContainText('Report ready', { timeout: 12000 });
        expect(requests.at(-1)).not.toContain('Highlight table headers');
        await expect(el('report')).toContainText('<script>untrusted</script>');
        await expect(el('report').locator('script')).toHaveCount(0);
        await expect(el('propose')).toBeDisabled();
        await el('include-draft').check();
        await el('generate').click();
        await expect(el('propose')).toBeEnabled({ timeout: 12000 });
        expect(requests.at(-1)).toContain('Highlight table headers');
        await el('propose').click();
        await expect(el('change-diff')).toContainText('1.2', { timeout: 12000 });
        await el('apply-change').click();
        await expect(el('studio-editor')).toContainText('1.2');
        await el('investigate-mode').click();
        await expect(el('report')).toContainText('Summary');
        await expect(el('include-draft')).not.toBeChecked();
        expect(errors).toEqual([]);
    } finally {
        server.closeAllConnections();
        server.close();
        if (app) await closeElectronApp(app);
    }
});

test('Codex and Playwright MCP select a synthetic Chrome tab before generation', async ({}, testInfo) => {
    const pickerOnly = process.env.FDO_STUDIO_PICKER_TEST === '1';
    test.skip(
        !pickerOnly && process.env.FDO_LIVE_STUDIO !== '1',
        'Requires explicit consent for one live request and disposable Chrome.',
    );
    test.setTimeout(345000);
    const dir = testInfo.outputPath('studio');
    fs.cpSync('examples/userscript-studio', dir, { recursive: true, filter: (file) => path.basename(file) !== 'dist' });
    execFileSync(require('electron'), ['.', '--cli', 'compile', dir, '--json'], { timeout: 40000 });
    const app = await launchElectronApp(_electron, {
        isolatedUserDataDir: true,
        env: { FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: '1' },
    });
    try {
        const page = await app.firstWindow();
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        await dismissBlueprintOverlays(page);
        await page.evaluate(
            async ({ command, fixture }) => {
                const api = window.electron.settings.ai;
                const model = (await api.getAvailableModels('codex-cli', ''))[0]?.value;
                if (!model) throw Error('No available Codex model.');
                await api.addAssistant({ name: 'Codex', provider: 'codex-cli', model, purpose: 'coding' });
                const assistant = (await api.getAssistants()).find((item) => item.name === 'Codex');
                const result = await api.checkCodexMcp({
                    name: 'Playwright fixture',
                    transport: 'stdio',
                    command,
                    args: [fixture, '--extension'],
                });
                const server = result.mcpServers.find((item) => item.name === 'Playwright fixture');
                await api.updateCodexMcp({
                    id: server.id,
                    enabled: true,
                    assistantIds: [assistant.id],
                    enabledTools: ['browser_snapshot'],
                    browserChannel: 'msedge',
                    browserProfile: 'Profile 2',
                    extensionToken: 'synthetic-picker-token',
                });
            },
            { command: process.execPath, fixture: require.resolve('./fixtures/userscript-playwright.cjs') },
        );
        const pluginName = 'userscript-studio';
        const capabilities = [
            'system.ai',
            'system.ai.assistants.list',
            'system.ai.request',
            'system.ai.browser.inspect',
        ];
        await deploySdkExample(
            page,
            { relativePath: 'Userscript Studio' },
            { pluginName, capabilities, compiledContent: fs.readFileSync(path.join(dir, 'dist/index.cjs'), 'utf8') },
        );
        await openPluginFromHome(page, pluginName);
        await waitForPluginUiRendered(page, pluginName);
        await dismissBlueprintOverlays(page);
        const frame = page.frameLocator('iframe[data-plugin-id="userscript-studio"]:not([aria-hidden="true"])');
        const el = (id) => frame.locator('#' + id);
        await expect(el('assistant')).toContainText('Codex');
        await el('assistant').selectOption({ index: 1 });
        await el('script-mode').click();
        await expect(el('access')).toHaveValue('inspect');
        await el('prompt').fill(
            'Make the visible button mint green. Match its exact accessible name and target only this site. Keep the script short.',
        );
        await app.evaluate(({ dialog }) => {
            globalThis.studioPrompts = 0;
            dialog.showMessageBox = async (options) => {
                if (
                    options.title === 'Plugin browser access' &&
                    options.buttons?.[1] === 'Choose tab' &&
                    options.detail.includes('Playwright fixture') &&
                    options.detail.includes('Browser: Microsoft Edge · Profile: Profile 2')
                ) {
                    globalThis.studioPrompts++;
                    return { response: 1 };
                }
                return { response: 0 };
            };
        });
        await expect(el('generate')).toBeDisabled();
        await el('choose-tab').click();
        await expect(el('tab-site')).toHaveText('https://example.org', { timeout: 20000 });
        await expect(el('generate')).toBeEnabled();
        expect(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used || 0)).toBe(0);
        await page
            .locator('.bp6-toast:visible')
            .first()
            .waitFor({ state: 'hidden', timeout: 10000 })
            .catch(() => {});
        await el('assistant').evaluate((node) => node.closest('main').scrollIntoView());
        await page.screenshot({ path: testInfo.outputPath('selected-tab.png'), scale: 'css' });
        await expect(el('connected-hint')).toContainText('until you disconnect');
        if (pickerOnly) {
            await expect(el('assistant')).toBeDisabled();
            await el('clear-tab').click();
            await expect(el('tab-site')).toHaveText('No tab selected');
            await expect(el('generate')).toBeDisabled();
            await expect(el('assistant')).toBeEnabled();
            await el('choose-tab').click();
            await expect(el('tab-site')).toHaveText('https://example.org', { timeout: 20000 });
            expect(await app.evaluate(() => globalThis.studioPrompts)).toBe(2);
            const stopped = await page.evaluate((id) => window.electron.plugin.deactivate(id), pluginName);
            expect(stopped.success).toBe(true);
            await expect
                .poll(async () =>
                    page.evaluate(
                        async (id) =>
                            (await window.electron.plugin.getRuntimeStatus([id])).statuses?.[0]?.loaded === true,
                        pluginName,
                    ),
                )
                .toBe(false);
            expect(errors).toEqual([]);
            return;
        }
        await el('generate').click();
        await expect(el('status')).toContainText(
            /Ready for review|failed|Check |unavailable|declined|could not|timed out|changed|empty/i,
            { timeout: 307000 },
        );
        console.log(
            'Live status',
            await el('status').textContent(),
            'requests',
            await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used),
        );
        await expect(el('status')).toContainText('Ready for review');
        await expect(el('log')).toContainText('verified snapshot');
        await expect(el('tab-site')).toHaveText('https://example.org');
        await expect(el('clear-tab')).toBeVisible();
        await expect(el('diagnostics')).toContainText('Metadata checks passed');
        expect(await app.evaluate(() => globalThis.studioPrompts)).toBe(1);
        expect(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used)).toBe(1);
        const script = await el('studio-editor').evaluate((node) => window.ace.edit(node).getValue());
        expect(script).toContain('https://example.org/');
        expect(script).toContain('Expand');
        expect(script).not.toMatch(/fixture-only|private=|browser_snapshot/);
        await el('assistant').evaluate((node) => node.closest('main').scrollIntoView());
        await page.screenshot({ path: testInfo.outputPath('live-studio.png'), scale: 'css' });
        expect(errors).toEqual([]);
    } finally {
        await closeElectronApp(app);
    }
});

test('Studio launches approved temporary browsers without an extension', async ({}, testInfo) => {
    test.skip(process.env.FDO_TEST_MANAGED_BROWSERS !== '1', 'Requires the Playwright Firefox and WebKit binaries.');
    const live = process.env.FDO_LIVE_INVESTIGATION === '1';
    test.setTimeout(live ? 480000 : 160000);
    const dir = testInfo.outputPath('studio');
    fs.cpSync('examples/userscript-studio', dir, { recursive: true, filter: (file) => path.basename(file) !== 'dist' });
    execFileSync(require('electron'), ['.', '--cli', 'compile', dir, '--json'], { timeout: 40000 });
    const app = await launchElectronApp(_electron, {
        isolatedUserDataDir: true,
        ...(live ? { env: { FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: '1' } } : {}),
    });
    const server = http.createServer((_request, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end(`<!doctype html><html lang="en"><title>Orbit releases</title>
        <style>body{background:#eef1f7;font:20px system-ui;color:#233048;padding:30px}main{padding:32px;background:white;border-radius:20px}h1{margin-top:0}table{width:100%;border-collapse:collapse;text-align:left}td,th{border-bottom:1px solid #ddd;padding:16px}button{float:right;border:0;padding:12px 20px;background:#33295b;color:white;border-radius:8px}</style>
        <main><button>Expand</button><h1>Release dashboard</h1><img width="1" height="1" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><h3>Upcoming changes</h3></main>
        <script>setTimeout(()=>document.querySelector('main').insertAdjacentHTML('beforeend','<table><tr><th>Name</th><th>Status</th><th>Team</th></tr><tr><td>Dashboard</td><td>In review</td><td>Design</td></tr><tr><td>Search</td><td>Ready</td><td>Platform</td></tr></table>'),150)</script></html>`);
    });
    try {
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const origin = 'http://127.0.0.1:' + server.address().port;
        const page = await app.firstWindow();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await dismissBlueprintOverlays(page);
        await page.evaluate(async () => {
            const api = window.electron.settings.ai;
            const model = (await api.getAvailableModels('codex-cli', ''))[0]?.value;
            await api.addAssistant({ name: 'Codex', provider: 'codex-cli', model, purpose: 'coding' });
        });
        const pluginName = 'userscript-studio';
        const capabilities = [
            'system.ai',
            'system.ai.assistants.list',
            'system.ai.request',
            'system.ai.browser.inspect',
            'system.ai.browser.launch',
        ];
        await deploySdkExample(
            page,
            { relativePath: 'Userscript Studio' },
            {
                pluginName,
                capabilities,
                compiledContent: fs.readFileSync(path.join(dir, 'dist/index.cjs'), 'utf8'),
            },
        );
        await openPluginFromHome(page, pluginName);
        await waitForPluginUiRendered(page, pluginName);
        await dismissBlueprintOverlays(page);
        const frame = page.frameLocator('iframe[data-plugin-id="userscript-studio"]:not([aria-hidden="true"])');
        const el = (id) => frame.locator('#' + id);
        await expect(el('assistant')).toContainText('Codex');
        await el('assistant').selectOption({ index: 1 });
        for (const engine of ['firefox', 'webkit']) {
            await expect(el('engine').locator('option[value="' + engine + '"]')).toBeEnabled();
            await el('engine').selectOption(engine);
            await expect(el('access')).toHaveValue('inspect');
            await expect(el('access').locator('option[value="interact"]')).toBeDisabled();
            if (engine === 'webkit') await expect(el('engine-help')).toContainText('Safari');
            const next = app.waitForEvent('window', { timeout: 12000 });
            await el('choose-tab').click();
            const approval = await next;
            await approval.locator('#target').fill('file:///tmp/invalid');
            await expect(approval.locator('#origin')).toContainText('HTTP or HTTPS');
            await approval.locator('#target').fill(origin + '/?private=hidden');
            await approval.screenshot({ path: testInfo.outputPath(engine + '-approval.png') });
            await approval.locator('#approve').click();
            await expect(el('tab-site')).toHaveText(origin, { timeout: 35000 });
            await expect(el('engine')).toBeDisabled();
            await expect(el('state')).toContainText('connected');
            await page.screenshot({ path: testInfo.outputPath(engine + '-studio.png'), scale: 'css' });
            if (engine === 'firefox' && live) {
                await el('seo').click();
                await expect(el('include-draft')).not.toBeChecked();
                await el('generate').click();
                await expect(el('state')).toHaveText(/Report ready|Needs attention/, { timeout: 315000 });
                await el('assistant').evaluate((node) => node.closest('main').scrollIntoView());
                console.log(
                    'Investigation',
                    await el('status').textContent(),
                    'requests',
                    await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used),
                );
                await page.screenshot({ path: testInfo.outputPath('report.png'), scale: 'css' });
                expect(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used)).toBe(1);
                await expect(el('report')).toBeVisible();
                await expect(el('report-meta')).toContainText('verified snapshot');
                fs.writeFileSync(testInfo.outputPath('report.txt'), await el('report').innerText());
                await el('new-report').click();
            }
            if (engine === 'webkit') {
                await el('script-mode').click();
                await el('blank').click();
                await el('studio-editor').evaluate(
                    (node, value) => window.ace.edit(node).setValue(value, -1),
                    source.replace('https://example.org', origin),
                );
                await el('investigate-mode').click();
                await el('include-draft').check();
                const confirmation = app.waitForEvent('window', { timeout: 12000 });
                await el('compare-live').click();
                const preview = await confirmation;
                await expect(preview.locator('#details')).toContainText(origin);
                await preview.screenshot({ path: testInfo.outputPath('draft-approval.png'), scale: 'css' });
                await preview.locator('#approve').click();
                await expect(el('state')).toHaveText('Preview ready', { timeout: 30000 });
                await expect(el('preview-metrics')).toContainText('Visual change');
                await expect
                    .poll(() =>
                        el('shots')
                            .locator('img')
                            .evaluateAll((items) => items.filter((img) => img.naturalWidth === 960).length),
                    )
                    .toBe(2);
                const enlarge = el('shots').locator('button').first();
                await enlarge.click();
                await expect(enlarge).toHaveAttribute('aria-pressed', 'true');
                await enlarge.click();
                await el('handoff').click();
                await expect(el('prompt')).toHaveValue(/source implementation plan/);
                await el('experiment').evaluate((node) => node.scrollIntoView({ block: 'center' }));
                await page.screenshot({ path: testInfo.outputPath('preview.png'), scale: 'css' });
            }
            await el('clear-tab').click();
            await expect(el('engine')).toBeEnabled();
            await expect(el('tab-site')).toHaveText('No tab selected');
        }
        expect(errors).toEqual([]);
    } finally {
        server.closeAllConnections();
        server.close();
        await closeElectronApp(app);
    }
});
