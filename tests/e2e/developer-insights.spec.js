const { test, expect, _electron: electron } = require('@playwright/test');
const { launchElectronApp, closeElectronApp, dismissBlueprintOverlays } = require('./helpers/electronApp');
const { deploySdkExample, selectPluginOpen, waitForPluginUiRendered } = require('./helpers/sdkExamples');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path');

test('GitHub feedback loads on demand, opens discussions and hands the draft to its template', async ({}, info) => {
    test.setTimeout(90000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'insights-github-'));
    let app;
    try {
        fs.cpSync('examples/developer-insights', dir, { recursive: true });
        execFileSync(process.execPath, ['dist/cli/fdo.cjs', '--json', 'compile', dir]);
        app = await launchElectronApp(electron, { isolatedUserDataDir: true });
        const window = await app.firstWindow(),
            pluginName = 'developer-insights';
        await deploySdkExample(
            window,
            { relativePath: 'developer-insights/index.ts' },
            {
                pluginName,
                compiledContent: fs.readFileSync(path.join(dir, 'dist/index.cjs'), 'utf8'),
                capabilities: [],
            },
        );
        await selectPluginOpen(window, pluginName);
        await waitForPluginUiRendered(window, pluginName);
        const frame = window.frameLocator('iframe[data-plugin-id="developer-insights"]');
        await expect(frame.locator('#list-status')).toContainText('Load the latest');
        await expect(frame.getByRole('combobox')).toHaveCount(0);
        await frame.getByRole('button', { name: 'Load issues' }).click();
        await expect(frame.locator('#list-status')).toContainText('Secure Public Web Scope');
        await expect(window.locator('.bp6-toast.bp6-intent-danger')).toHaveCount(0);

        // Exercise the renderer deterministically. The HTTP projection is covered separately in plugin tests.
        await frame.locator('main').evaluate((main) => {
            const w = main.ownerDocument.defaultView;
            w.fixtureCalls = [];
            w.createBackendReq = async (_, req) => {
                w.fixtureCalls.push(req.handler);
                if (req.handler === 'issueComments')
                    return {
                        kind: 'success',
                        data: {
                            comments: [{ author: 'reviewer', body: '<b>Plain text comment</b>' }],
                            more: false,
                        },
                    };
                return {
                    kind: 'success',
                    data: {
                        issues: [
                            {
                                title: 'Improve manifest diagnostics',
                                number: 42,
                                state: 'open',
                                comments: 1,
                                description: '<b>Example observation</b>',
                            },
                        ],
                        total: 1,
                        more: false,
                        partial: false,
                    },
                };
            };
        });
        await frame.getByRole('button', { name: 'Load issues' }).click();
        await expect(frame.locator('#list-status')).toHaveText('1 issue · Page 1');
        const issue = frame.getByRole('button', { name: 'Improve manifest diagnostics' });
        await issue.click();
        const dialog = frame.getByRole('dialog', { name: 'Improve manifest diagnostics' });
        await expect(dialog).toContainText('<b>Example observation</b>');
        await expect(dialog).toContainText('<b>Plain text comment</b>');
        await expect(dialog.locator('b')).toHaveCount(0);
        await window.screenshot({ path: info.outputPath('feedback-discussion.png') });
        await dialog.getByRole('button', { name: 'Close' }).press('Escape');
        await expect(dialog).not.toBeVisible();
        await expect(issue).toBeFocused();

        await app.evaluate(({ shell }) => {
            shell.openExternal = async (url) => {
                globalThis.testFeedbackUrl = url;
                globalThis.feedbackOpens = (globalThis.feedbackOpens || 0) + 1;
            };
        });
        await frame.getByRole('button', { name: 'New feedback' }).click();
        const draft = frame.getByRole('dialog', { name: 'New developer feedback' });
        const values = {
            title: 'Review & improve?',
            observation: 'One line\nSecond & third',
            expected: 'Expected value',
            environment: 'SDK 1.9.2',
            reproduction: 'Steps #1–2',
            suggestion: 'A + B',
        };
        for (const [name, value] of Object.entries(values))
            await draft.locator('[name="' + name + '"]').fill(value);
        await window.screenshot({ path: info.outputPath('feedback-draft.png') });
        await draft.getByRole('link', { name: 'Continue on GitHub' }).click();
        await expect
            .poll(() => app.evaluate(() => globalThis.testFeedbackUrl))
            .toContain('/anikitenko/fdo/issues/new?');
        const link = new URL(await app.evaluate(() => globalThis.testFeedbackUrl));
        expect(link.origin).toBe('https://github.com');
        expect(Object.fromEntries(link.searchParams)).toEqual({
            template: 'developer_feedback.yml',
            ...values,
        });
        await draft.getByRole('button', { name: 'Close' }).click();
        expect(await app.evaluate(() => globalThis.feedbackOpens)).toBe(1);
        await window.setViewportSize({ width: 660, height: 650 });
        await window.emulateMedia({ colorScheme: 'dark' });
        expect(await frame.locator('main').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
            'rgb(239, 245, 250)',
        );
        expect(await frame.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await window.screenshot({ path: info.outputPath('feedback-issues.png') });
        expect(
            await frame.locator('main').evaluate((el) => el.ownerDocument.defaultView.fixtureCalls),
        ).toEqual(['listIssues', 'issueComments']);
        await dismissBlueprintOverlays(window);
        await window.getByRole('button', { name: /Plugins Activated:/i }).click();
        await window.getByRole('button', { name: 'Manage plugins' }).click();
        await window.getByRole('tab').filter({ hasText: pluginName }).click();
        const toggle = window.getByRole('button', { name: 'Show details', exact: true });
        expect(
            await toggle.getByText('Show details', { exact: true }).evaluate((node) => {
                const range = document.createRange();
                range.selectNodeContents(node);
                return range.getClientRects().length === 1;
            }),
        ).toBe(true);
        await toggle.click();
        const missing = window.getByRole('region', { name: 'Missing for full feature set' });
        await expect(missing.getByRole('listitem')).toHaveCount(3);
        await expect(missing).toContainText('system.network.scope.public-web-secure');
        await expect(missing).not.toContainText('plugins.shared');
    } finally {
        if (app) await closeElectronApp(app);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('signed plugin can load labeled public issues with only the HTTPS grants', async () => {
    test.skip(process.env.FDO_TEST_PUBLIC_GITHUB !== '1', 'Opt in to the public GitHub API smoke test.');
    test.setTimeout(90000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'insights-https-'));
    let app;
    try {
        fs.cpSync('examples/developer-insights', dir, { recursive: true });
        execFileSync(process.execPath, ['dist/cli/fdo.cjs', '--json', 'compile', dir]);
        app = await launchElectronApp(electron, { isolatedUserDataDir: true });
        const page = await app.firstWindow();
        const pluginName = 'developer-insights';
        await deploySdkExample(
            page,
            { relativePath: 'developer-insights/index.ts' },
            {
                pluginName,
                compiledContent: fs.readFileSync(path.join(dir, 'dist/index.cjs'), 'utf8'),
                capabilities: [
                    'system.network',
                    'system.network.https',
                    'system.network.scope.public-web-secure',
                ],
            },
        );
        await selectPluginOpen(page, pluginName);
        await waitForPluginUiRendered(page, pluginName);
        const frame = page.frameLocator('iframe[data-plugin-id="developer-insights"]');
        await expect(frame.locator('#list-status')).toContainText('Load the latest');
        await frame.getByRole('button', { name: 'Load issues' }).click();
        await expect(frame.locator('#list-status')).toHaveText(
            /^(No issues labeled dev-feedback\.|\d+ issues? · Page 1)/,
            { timeout: 15000 },
        );
    } finally {
        if (app) await closeElectronApp(app);
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
