const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launchElectronApp, closeElectronApp } = require('./helpers/electronApp');

// All decisions, checkpoints and issue records are real. Only model selection
// and the plan transport are replaced. Never read the developer's AI settings.
test('Plugin Factory · offline capture, ordered recovery, verification and workspace isolation', async () => {
    test.setTimeout(135000);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-factory-acceptance-'));
    let app, editor, page;
    const button = (name) => page.getByRole('button', { name, exact: true }).first();
    const activate = async (name) => {
        const control = button(name);
        await expect(control).toBeEnabled();
        await control.press('Enter');
    };
    const snapshot = (target = editor) =>
        target.evaluate(() => window.electron.aiCodingAgent.pluginIssues({ op: 'list' }));
    const content = (target = editor) => target.evaluate(() => window.__editorTestApi.getFileContent('/logic.ts'));
    const revisions = () =>
        editor.evaluate(() => {
            const { currentVersion, versions } = window.__editorTestApi.getState();
            return { currentVersion, versions };
        });
    const calls = () => app.evaluate(() => globalThis.requests);
    const capture = async (name) =>
        page.screenshot({ path: test.info().outputPath(name + '.png'), scale: 'css', animations: 'disabled' });
    const openEditor = async (name, create) => {
        const opening = app.waitForEvent('window');
        await (
            await app.firstWindow()
        ).evaluate((options) => window.electron.system.openEditorWindow(options), {
            name,
            ...(create && { template: 'utility' }),
        });
        const target = await opening;
        await target.waitForFunction(
            () =>
                window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx') &&
                !window.__editorTestApi.getState().nodeModulesLoading,
        );
        return target;
    };
    async function start(stage) {
        if (app) await closeElectronApp(app);
        app = await launchElectronApp(electron, {
            isolatedUserDataDir: true,
            env: { FDO_E2E_USER_DATA_DIR: profile, FDO_E2E_LIVE_AI: '0' },
        });
        await app.evaluate(({ ipcMain }, stage) => {
            globalThis.requests = [];
            globalThis.small = stage === 'interrupt';
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [
                {
                    id: 'factory',
                    name: 'Offline assistant',
                    model: 'gpt-4o',
                    provider: 'openai',
                    purpose: 'coding',
                    default: true,
                    ...(globalThis.small && { contextLength: 400 }),
                },
            ]);
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                const file = request.workspaceFiles.find((f) => f.path === request.repairPaths[0]);
                globalThis.requests.push({ path: file.path, prompt: request.prompt, image: !!request.image });
                if (stage === 'interrupt' && globalThis.requests.length === 2) return new Promise(() => {});
                const revision = globalThis.requests.length > 1;
                const change =
                    file.path === '/logic.ts'
                        ? file.content.replace(
                              'return a + b;',
                              revision
                                  ? 'return Number.isInteger(a) && Number.isInteger(b) ? a + b : Number((a + b).toPrecision(15));'
                                  : 'return Number((a + b).toFixed(2));',
                          )
                        : file.content + '\n// Reviewed entry point';
                return { success: true, files: [{ ...file, content: change }] };
            });
        }, stage);
        page = editor = await openEditor('Rose Calculator', stage === 'capture');
    }
    const inline = async (target) =>
        target.getByRole('tab', { name: 'AI Coding Assistant' }).click({ modifiers: ['Shift'] });
    const queue = () => page.getByRole('region', { name: 'Repair queue' });
    const create = async (target, title, expected) => {
        const result = await target.evaluate(
            (data) =>
                window.electron.aiCodingAgent.pluginIssues({
                    op: 'create',
                    commandId: crypto.randomUUID(),
                    priority: 'high',
                    relativePaths: ['logic.ts'],
                    ...data,
                }),
            { title, expected },
        );
        expect(result.ok, result.error).toBe(true);
    };
    const confirm = async () => {
        await activate('Review brief');
        await activate('Confirm linked task');
    };
    try {
        await start('capture');
        const source = 'export function add(a: number, b: number) { return a + b; }\n' + (await content());
        await editor.evaluate((source) => {
            const api = window.__editorTestApi;
            api.createFile('/logic.ts', source);
            api.createFile(
                '/decimal.test.ts',
                "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\n" +
                    "import {add} from './logic';\ntest('Display sum', () => { assert.equal(add(0.1,0.2),0.3); assert.equal(add(700,1),701); });",
            );
            return api.createSnapshot();
        }, source);
        await inline(editor);
        const prompt = page.getByPlaceholder(/Describe a task or type @/).first();
        await prompt.fill('Unsent Rose draft');
        await editor.evaluate(() => window.__editorTestApi.setEditorPosition(2, 2));
        const location = () => editor.evaluate(() => window.__editorTestApi.getEditorLocation());
        const before = await location();
        const preview = app.waitForEvent('window');
        await button('Live UI editor').click();
        const previewWindow = await preview;
        await previewWindow.getByRole('button', { name: 'Report issue' }).click();
        const form = page.getByRole('form', { name: 'Capture issue' });
        await form.getByLabel('Title', { exact: true }).fill('Rose decimal addition');
        await form.getByLabel('Priority').selectOption('high');
        await form.getByLabel('What happened').fill('0.1 + 0.2 displays 0.30000000000000004');
        const paths = form.getByLabel('File paths');
        await paths.fill('logic.ts\nind');
        const indexOption = form.getByRole('option', { name: 'index.ts' });
        await expect(indexOption).toBeVisible();
        await expect(indexOption.locator('img')).toHaveAttribute('src', 'static://assets/icons/files/file_ts.svg');
        await paths.press('Escape');
        await expect(form).toBeVisible();
        await expect(paths).toHaveValue('logic.ts\nind');
        await paths.press('e');
        await paths.press('Enter');
        await expect(paths).toHaveValue('logic.ts\nindex.ts');
        await expect(paths).toBeFocused();
        await form
            .getByLabel('Select screenshot')
            .setInputFiles({
                name: 'rose.png',
                mimeType: 'image/png',
                buffer: await previewWindow.screenshot({ clip: { x: 0, y: 0, width: 120, height: 72 } }),
            });
        await activate('Use screenshot');
        // Align the files and evidence sections in the single scrolling dialog.
        await form.getByRole('region', { name: 'Related files' }).evaluate(node => node.scrollIntoView({ block: 'start' }));
        await expect(form.getByRole('heading', { name: 'Related files' })).toBeInViewport();
        await capture('capture');
        await form.getByRole('button', { name: 'Save issue' }).scrollIntoViewIfNeeded();
        await expect(form.getByRole('button', { name: 'Save issue' })).toBeInViewport({ ratio: 1 });
        await activate('Save issue');
        await expect(button('Open issue')).toBeVisible();
        expect(await location()).toEqual(before);
        await expect(prompt).toHaveValue('Unsent Rose draft');
        await activate('Open issue');
        await activate('Edit issue');
        await page.getByLabel('Acceptance criteria', { exact: true }).fill('Show 0.3 and preserve whole-number sums.');
        await activate('Save changes');
        await create(editor, 'Block a second decimal point', 'Reject duplicate separators.');
        await page
            .getByRole('button', { name: /^Queue/ })
            .first()
            .press('Enter');
        await activate('Add high priority');
        await expect(queue().getByRole('listitem')).toHaveCount(2);
        const saved = await snapshot();
        expect(saved.issues[0].source).toBe('preview');
        expect(saved.issues[0].evidenceRefs).toHaveLength(2);
        expect(saved.queue.entries.map((e) => e.number)).toEqual([1, 2]);
        expect(await content()).toBe(source);
        expect(await calls()).toEqual([]);
        await capture('queued');
        await start('interrupt');
        const restored = await snapshot();
        expect(restored.issues).toEqual(saved.issues);
        expect(restored.queue.entries).toEqual(saved.queue.entries);
        expect(await content()).toBe(source);
        await inline(editor);
        await expect(page.getByRole('region', { name: 'Issue evidence' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Issue evidence' }).getByRole('img').first()).toBeVisible();
        await activate('View queue');
        await activate('Start queue');
        await expect(page.getByText(/Required context does not fit/)).toBeVisible();
        await activate('Review brief');
        await expect(button('Confirm linked task')).toBeDisabled();
        await expect(button('Confirm linked task')).toHaveAccessibleDescription(/Required context does not fit/);
        await expect(page.getByText(/Optional excerpts exceed/)).toHaveCount(0);
        const issueRows = page.getByRole('group', { name: 'Issue list' }).getByRole('button');
        await expect(issueRows).toHaveCount(2);
        expect(
            await issueRows.evaluateAll((rows) => rows.every((row) => row.scrollHeight <= row.clientHeight + 1)),
        ).toBe(true);
        await capture('context');
        expect(await calls()).toEqual([]);
        await app.evaluate(() => {
            globalThis.small = false;
        });
        await activate('View queue');
        await activate('Open current issue');
        await confirm();
        await expect.poll(calls).toHaveLength(2);
        const first = await calls();
        expect(first.map((c) => c.path).sort()).toEqual(['/index.ts', '/logic.ts']);
        expect(first.every((r) => !r.image && !r.prompt.includes('second decimal point'))).toBe(true);
        expect(await content()).toBe(source);
        await start('resume');
        expect((await snapshot()).queue.status).toBe('paused');
        await inline(editor);
        await page
            .getByRole('button', { name: /Repair #1/ })
            .first()
            .press('Enter');
        await expect(page.getByText('What would you like to work on?')).toHaveCount(0);
        await expect(button('Resume')).toBeInViewport({ ratio: 1 });
        const beforeApply = await revisions();
        await capture('paused');
        await editor.evaluate(async () => {
            const memory = window.electron.aiCodingAgent.memory;
            const state = await memory({ op: 'read' });
            const enabled = await memory({ op: 'configure', enabled: true, token: state.token });
            await memory({ op: 'learning', enabled: true, token: enabled.token });
        });
        expect(await calls()).toEqual([]);
        await activate('Resume');
        await expect.poll(async () => (await snapshot()).issues[0].status).toBe('needs_review');
        expect((await calls()).map((c) => c.path)).toEqual([first[1].path]);
        expect(await content()).toBe(source);
        if (!(await button('Apply proposed changes').isVisible())) await activate('Review changes');
        await page
            .getByLabel('Request changes feedback')
            .fill('Keep whole numbers exact and preserve fractional precision.');
        await activate('Request changes');
        await expect.poll(async () => (await snapshot()).issues[0].status).toBe('in_progress');
        await activate('View queue · 1 of 2');
        await activate('Resume queue');
        await activate('Ask AI to fix');
        await expect(page.getByLabel('Repair brief', { exact: true }).filter({ visible: true }).last()).toHaveValue(
            /Keep whole numbers exact/,
        );
        await confirm();
        await expect.poll(async () => (await snapshot()).issues[0].status).toBe('needs_review');
        expect((await snapshot()).issues[0].attempts).toHaveLength(2);
        expect(
            (await calls())
                .slice(1)
                .map((c) => c.path)
                .sort(),
        ).toEqual(['/index.ts', '/logic.ts']);
        expect(await content()).toBe(source);
        if (!(await button('Apply proposed changes').isVisible())) await activate('Review changes');
        expect(await revisions()).toEqual(beforeApply);
        await capture('review');
        await activate('Apply proposed changes');
        const approve = page
            .getByRole('button', { name: /^Approve$|^Allow once$|^Apply and continue$|^Continue$/ })
            .first();
        if (await approve.isVisible()) await approve.click();
        await expect(button('Record manual check')).toBeVisible({ timeout: 20000 });
        await expect(button('Verify and close')).toBeDisabled();
        expect(await content()).toContain('Number.isInteger(a)');
        const results = await editor.evaluate(async () => {
            const api = window.__editorTestApi;
            const latestContent = Object.fromEntries(
                ['/logic.ts', '/decimal.test.ts'].map((p) => [p, api.getFileContent(p)]),
            );
            const test = await window.electron.plugin.runTests({ latestContent });
            return test.results?.map((item) => [item.name, item.passed]);
        });
        expect(results).toContainEqual(['Display sum', true]);
        const criteria = page.getByRole('region', { name: 'Acceptance criteria mapping' }).getByRole('listitem');
        await expect(criteria).toHaveCount(2);
        for (const [index, note] of ['0.1 + 0.2 returned 0.3.', '700 + 1 returned 701.'].entries()) {
            const item = criteria.nth(index);
            await item.getByLabel(/Manual check for/).fill(note);
            await item.getByRole('button', { name: 'Record manual check' }).press('Enter');
            await expect(item).toContainText('Passed');
        }
        await activate('Confirm expected behavior');
        await activate('Verify and close');
        await expect(button('Reopen issue')).toBeVisible();
        await expect(page.getByText(/Verified repair · Local test guidance/)).toBeVisible();
        await capture('closed');
        const closed = await snapshot();
        expect(closed.queue.entries.map((e) => e.result)).toEqual(['verified', 'pending']);
        // One reviewed Apply saves a restore point, then a single result for both files.
        const afterApply = await revisions();
        const added = afterApply.versions.filter(
            (item) => !beforeApply.versions.some((prior) => prior.version === item.version),
        );
        expect(added).toHaveLength(2);
        const result = added.find((item) => item.version === afterApply.currentVersion);
        expect(result).toBeDefined();
        expect(added.find((item) => item.version === result.prev)?.prev).toBe(beforeApply.currentVersion);
        const entry = await editor.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'));
        expect(entry.split('// Reviewed entry point')).toHaveLength(2);
        const applied = await content();
        await editor.evaluate((source) => window.__editorTestApi.createFile('/logic.ts', source), source);
        await expect(page.getByText(/Workspace changed · recheck required/)).toBeVisible();
        await activate('Reopen issue');
        await expect(page.getByText(/Previous verification is historical/).first()).toBeVisible();
        const historical = await snapshot();
        expect(historical.issues[0].status).toBe('open');
        expect(historical.issues[0].attempts).toHaveLength(2);
        expect(historical.issues[0].activity.slice(0, closed.issues[0].activity.length)).toEqual(
            closed.issues[0].activity,
        );
        await capture('reopened');
        await activate('View queue · 2 of 2');
        await expect(queue()).toContainText('1 historical');
        await activate('Resume queue');
        const brief = page.getByLabel('Repair brief', { exact: true }).filter({ visible: true }).last();
        await expect(brief).toHaveValue(/Reject duplicate separators/);
        await expect(brief).not.toHaveValue(/Rose decimal addition|Keep whole numbers exact|Unsent Rose draft/);
        expect((await snapshot()).issues[1].attempts).toHaveLength(0);
        expect(await calls()).toHaveLength(3);
        const rose = await snapshot();
        const aws = await openEditor('AWS FinOps', true);
        page = aws;
        expect((await snapshot(aws)).issues).toHaveLength(0);
        const awsSource = await content(aws);
        expect(awsSource).not.toEqual(applied);
        await inline(aws);
        await activate('Issues');
        await expect(aws.getByText('No issues yet')).toBeVisible();
        await capture('empty-aws');
        await create(aws, 'Missing zero-cost AWS services', 'Keep services with a zero cost.');
        await expect(aws.getByRole('button', { name: /Missing zero-cost AWS services/ })).toBeVisible();
        await aws.getByLabel('Search issues').fill('Rose decimal');
        await expect(aws.getByText('No matching issues')).toBeVisible();
        await aws.getByLabel('Search issues').fill('');
        await aws.getByRole('button', { name: /Missing zero-cost AWS services/ }).press('Enter');
        await activate('Ask AI to fix');
        const awsBrief = aws.getByLabel('Repair brief', { exact: true }).filter({ visible: true }).last();
        await expect(awsBrief).toHaveValue(/Keep services with a zero cost/);
        await expect(awsBrief).not.toHaveValue(/Rose decimal|duplicate separators|Unsent Rose draft/);
        await expect(aws.getByRole('button', { name: /Repair #1/ })).toHaveCount(0);
        expect((await snapshot(aws)).issues[0].attempts).toHaveLength(0);
        expect((await snapshot(aws)).queue).toBeUndefined();
        expect(
            await aws.evaluate(
                async () => (await window.electron.aiCodingAgent.memory({ op: 'read' })).entries?.length,
            ),
        ).toBe(0);
        expect(await content(aws)).toBe(awsSource);
        expect(await snapshot()).toEqual(rose);
        expect(await content()).toBe(source);
        expect(await calls()).toHaveLength(3);
    } finally {
        await closeElectronApp(app);
        fs.rmSync(profile, { recursive: true, force: true });
    }
});
