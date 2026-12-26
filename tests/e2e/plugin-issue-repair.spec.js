const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

const fs = require('node:fs');
const decimalTests = require('../fixtures/plugin-issues/decimal-regression.cjs');

async function repair({learning = false, compilerError = false, regression = false, invalid = false, detached = false, attach = false, revise = false, next = false}, check) {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true, env: {FDO_E2E_LIVE_AI: '0'}});
    let page;
    try {
        await app.evaluate(({ipcMain}, {broken, regression, compilerError}) => {
            globalThis.requests = [];
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                const {repairPaths, routing, messageContext, image, prompt} = request;
                globalThis.requests.push({regressionSelection:request.regressionSelection, repairPaths, routing, messageContext, image, prompt});
                const source = request.workspaceFiles.find((f) => f.path === '/logic.ts');
                return {
                    success: true,
                    files: [
                        {
                            ...source,
                            content: compilerError
                                ? source.content + '\nexport function sum(a: BigInt, b: BigInt) { return a + b; }'
                                : broken ? 'export const invalid = ;' : regression
                                ? source.content.replace('return a + b;', 'return Number((a + b).toFixed(10));')
                                : source.content + '\n// Reviewed change',
                        },
                    ],
                };
            });
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [
                {
                    id: 'fixture',
                    name: 'Test assistant',
                    provider: 'openai',
                    model: 'gpt-4o',
                    purpose: 'coding',
                    default: true,
                },
            ]);
        }, {broken: invalid, regression, compilerError});
        const home = await app.firstWindow();
        const opening = app.waitForEvent('window');
        await home.evaluate(() =>
            window.electron.system.openEditorWindow({name: 'Rose Calculator', template: 'utility'}),
        );
        const editor = await opening;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/render.tsx'));
        if (learning) {
            const enabled = await editor.evaluate(async () => {
                const memory = window.electron.aiCodingAgent.memory;
                const state = await memory({op:'read'});
                const next = await memory({op:'configure', enabled:true, token:state.token});
                await memory({op:'learning', enabled:true, token:next.token});
                return !!(await memory({op:'captureState'})).capture;
            });
            expect(enabled).toBe(true);
        }
        const content = () => editor.evaluate(() => window.__editorTestApi.getFileContent('/logic.ts'));
        if (regression) await editor.evaluate(tests => {
            const api = window.__editorTestApi;
            api.createFile('/logic.ts', 'export function add(a: number, b: number) { return a + b; }\n' + api.getFileContent('/logic.ts'));
            api.createFile('/decimal.test.ts', tests);
        }, decimalTests);
        const before = await content();
        const issue = () =>
            editor.evaluate(async () => (await window.electron.aiCodingAgent.pluginIssues({op: 'list'})).issues[0]);
        await editor.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        page = editor;
        const button = (name) => page.getByRole('button', {name, exact: true}).first();
        if (detached) {
            const popout = app.waitForEvent('window');
            await button('Open assistant window').click();
            page = await popout;
        }
        await button('Issues').click();
        await button('New issue').click();
        await page.getByLabel('Title', {exact: true}).fill('Decimal addition');
        await page.getByLabel('Acceptance criteria', {exact: true}).fill('Show the expected sum.');
        const filePaths = page.getByLabel('File paths', {exact: true});
        await filePaths.fill('logi');
        await page.getByRole('option', {name: 'logic.ts', exact: true}).click();
        await expect(filePaths).toHaveValue('logic.ts');
        if (attach) {
            const buffer = await page.screenshot({clip: {x: 0, y: 0, width: 16, height: 16}});
            await page.getByLabel('Select screenshot').setInputFiles({name: 'sum.png', mimeType: 'image/png', buffer});
            await button('Use screenshot').click();
        }
        await button('Save issue').click();
        await button('Open issue').click();
        await button('Ask AI to fix').click();
        if (attach) {
            await button('Include evidence').click();
            await button('Add context').click();
            await button('Attachments').click();
            const picker = page.waitForEvent('filechooser');
            await page.getByRole('option', {name: 'Choose from device…'}).click();
            await (
                await picker
            ).setFiles({
                name: 'note.txt',
                mimeType: 'text/plain',
                buffer: Buffer.from('selected note token=PRIVATE_FIXTURE'),
            });
            await expect(button('Remove note.txt')).toBeVisible();
        }
        await button('Review brief').click();
        await button('Confirm linked task').click();
        await expect.poll(async () => (await issue()).status).toBe('needs_review');
        const requests = await app.evaluate(() => globalThis.requests);
        expect(requests).toHaveLength(1);
        expect(requests[0].repairPaths).toEqual(['/logic.ts']);
        expect(requests[0].routing.primary).toBeTruthy();
        if (attach) {
            expect(requests[0].image).toMatch(/^data:image\/png;base64,/);
            expect(requests[0].messageContext[0].content).toContain('selected note');
            expect(JSON.stringify(requests)).not.toContain('PRIVATE_FIXTURE');
        }
        if (!(await button('Apply proposed changes').isVisible())) await button('Review changes').click();
        await expect(button('Record manual check')).toHaveCount(0);
        if (next) return await check({button, page, content, before, app});
        if (revise) {
            const first = (await issue()).attempts[0];
            await page.getByLabel('Request changes feedback').fill('Keep integer sums unchanged.');
            await button('Request changes').click();
            await expect.poll(async () => (await issue()).status).toBe('in_progress');
            await button('Back to issue #1').click();
            await button('Ask AI to fix').click();
            await expect(page.getByLabel('Repair brief', {exact: true}).filter({visible: true}).last()).toHaveValue(
                /Keep integer sums unchanged/,
            );
            await button('Review brief').click();
            await button('Confirm linked task').click();
            await expect.poll(async () => (await issue()).status).toBe('needs_review');
            const attempts = (await issue()).attempts;
            expect(attempts).toHaveLength(2);
            expect(attempts[1].id).not.toBe(first.id);
            expect(await app.evaluate(() => globalThis.requests.length)).toBe(2);
            await button('Review changes').click();
        }
        await button('Apply proposed changes').click();
        const approve = page
            .getByRole('button', {name: /^Approve$|^Allow once$|^Apply and continue$|^Continue$/})
            .first();
        if (await approve.isVisible()) await approve.click();
        await check({button, page, editor, before, content, issue, app});
    } finally {
        await closeElectronApp(app);
    }
}

test('compiler rejection keeps Apply blocked and drafts scoped advice for developer review', async () => {
    await repair({compilerError: true, detached: true}, async ({button, page, content, before, issue, app}) => {
        const include = button('Add failed checks to feedback');
        await expect(include).toBeVisible({timeout:20000});
        expect(await content()).toBe(before);
        expect((await issue()).status).toBe('needs_review');
        await expect(button('Verify and close')).toBeDisabled();
        const feedback = page.getByLabel('Request changes feedback');
        await expect(feedback).toHaveValue('');
        await include.click();
        await expect(feedback).toHaveValue(/\/logic\.ts:\d+:\d+: TS2365[\s\S]*bigint for values/);
        await expect(feedback).not.toHaveValue(/export function sum/);
        await button('Request changes').click();
        await expect.poll(async () => (await issue()).status).toBe('in_progress');
        await button('Back to issue #1').click();
        await button('Ask AI to fix').click();
        await expect(page.getByLabel('Repair brief', {exact:true}).filter({visible:true}).last())
            .toHaveValue(/TS2365[\s\S]*bigint for values/);
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(1);
    });
});

test('invalid proposal stays unapplied and cannot be verified', async () => {
    await repair({invalid: true}, async ({button, page, content, before, issue}) => {
        await expect(page.getByText(/Expression expected|TS1109|invalid = ;.*error|syntax error/i).first()).toBeVisible(
            {timeout: 20000},
        );
        expect(await content()).toBe(before);
        expect((await issue()).status).toBe('needs_review');
        await expect(button('Verify and close')).toBeDisabled();
    });
});

for (const edit of [false, true])
    test(
        edit
            ? 'intervening edits invalidate closure and undo'
            : 'detached review with screenshot, file, verification and reopen',
        async () => {
            test.setTimeout(60000);
            await repair({detached: !edit, attach: !edit}, async ({button, page, editor, issue, content, app}) => {
                await expect(button('Record manual check')).toBeVisible({timeout: 22000});
                expect(await content()).toContain('Reviewed change');
                await expect(button('Verify and close')).toBeDisabled();
                await page
                    .getByLabel(/Manual check for/)
                    .first()
                    .fill('Checked the displayed sum.');
                await button('Record manual check').click();
                await button('Confirm expected behavior').click();
                await expect(button('Verify and close')).toBeEnabled();
                if (edit) {
                    await editor.evaluate(() =>
                        window.__editorTestApi.createFile('/logic.ts', 'export const intervening = 1;'),
                    );
                    if (await button('Verify and close').isEnabled()) await button('Verify and close').click();
                    await expect(button('Verify and close')).toBeDisabled();
                    await button('Undo').click();
                    await expect(page.getByText(/Undo unavailable/)).toBeVisible();
                    expect(await content()).toContain('intervening');
                    expect((await issue()).status).toBe('needs_review');
                } else {
                    await button('Verify and close').press('Enter');
                    await expect(button('Reopen issue')).toBeVisible();
                    const title = page.getByRole('heading',{name:'Decimal addition',exact:true});
                    await expect(title).toBeFocused();
                    await expect(title).toHaveAccessibleDescription(/closed/i);
                    expect((await issue()).status).toBe('closed');
                    const region = page.getByRole('region', {name: 'Review issue 1'});
                    const win = await app.browserWindow(page);
                    await win.evaluate(window => {
                        window.setContentSize(720, 860);
                        window.webContents.setZoomFactor(2);
                    });
                    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(360);
                    const evidence = async (state, scheme) => {
                        // Electron's nativeTheme belongs to this isolated test process.
                        await app.evaluate(({nativeTheme}, value) => {nativeTheme.themeSource = value;}, scheme);
                        await expect(region).toHaveCSS('color-scheme', scheme);
                        await expect(region.locator('button[data-variant="primary"]:visible')).toHaveCount(1);
                        expect(await region.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
                        // Wait for Blueprint color transitions and the Electron compositor.
                        await page.evaluate(async () => {
                            await Promise.allSettled(document.getAnimations()
                                .filter(animation => animation instanceof CSSTransition)
                                .map(animation => animation.finished));
                            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        });
                        // CDP screenshots crop the viewport at non-default Electron zoom.
                        const capture = await win.evaluate(async window => (await window.capturePage()).toPNG().toString('base64'));
                        fs.writeFileSync(test.info().outputPath(state + '-360-' + scheme + '.png'),Buffer.from(capture,'base64'));
                    };
                    await button('Reopen issue').scrollIntoViewIfNeeded();
                    await evidence('closed', 'dark');
                    await button('Reopen issue').press('Enter');
                    await expect(title).toBeFocused();
                    await expect(title).toHaveAccessibleDescription(/historical/i);
                    await expect(button('Verify and close')).toBeDisabled();
                    await region.getByText(/Previous verification is historical/).last().scrollIntoViewIfNeeded();
                    await evidence('reopened', 'light');
                    expect((await issue()).status).toBe('open');
                }
            });
        },
    );

for (const detached of [false, true]) test('request changes carries feedback to a fresh attempt and Undo restores the original file · ' + (detached ? 'window' : 'editor'), async () => {
    test.setTimeout(45000);
    await repair({revise: true, detached}, async ({button, page, content, before, issue}) => {
        await expect(button('Record manual check')).toBeVisible({timeout: 15000});
        expect(await content()).toContain('Reviewed change');
        await button('Undo').click();
        await expect(page.getByText('Proposal state: Restored', {exact: true})).toBeVisible();
        expect(await content()).toBe(before);
        expect((await issue()).status).toBe('needs_review');
        await expect(button('Verify and close')).toBeDisabled();
    });
});

test('Review next switches to the other staged proposal without applying either repair', async () => {
    await repair({next: true}, async ({button, page, before, content, app}) => {
        await button('Back to issue #1').click();
        await button('New issue').click();
        await page.getByLabel('Title', {exact: true}).fill('Whole number addition');
        await page.getByLabel('Acceptance criteria', {exact: true}).fill('Show 2 for 1 + 1.');
        await page.getByLabel('File paths', {exact: true}).fill('logic.ts');
        await button('Save issue').click();
        await button('Open issue').click();
        await button('Ask AI to fix').click();
        await button('Review brief').click();
        await button('Confirm linked task').click();
        await button('Review changes').click();
        await expect(page.getByRole('heading', {name: 'Whole number addition', exact: true})).toBeVisible();
        await button('Review next · #1').click();
        await expect(page.getByRole('heading', {name: 'Decimal addition', exact: true})).toBeVisible();
        await expect(button('Back to issue #1')).toBeVisible();
        expect(await content()).toBe(before);
        expect(await app.evaluate(() => globalThis.requests.length)).toBe(2);
    });
});

for (const detached of [false, true]) {
    test('precision regression blocks Apply and carries reviewed evidence into the brief · ' + (detached ? 'window' : 'editor'), async () => {
        test.setTimeout(60000);
        await repair({regression: true, detached}, async ({button, page, editor, before, content, issue, app}) => {
            const include = button('Add failed checks to feedback');
            await expect(include).toBeVisible({timeout: 20000});
            expect(await content()).toBe(before);
            const request = await app.evaluate(() => globalThis.requests.at(-1));
            expect(request.regressionSelection).toEqual([{path:'/decimal.test.ts'}, {path:'/starter.test.ts'}]);
            expect(request.repairPaths).toEqual(['/logic.ts']);
            expect(request.messageContext || []).toHaveLength(0);
            expect(await editor.evaluate(() => window.__editorTestApi.getFileContent('/decimal.test.ts'))).toBe(decimalTests);
            await expect(button('Verify and close')).toBeDisabled();
            expect((await issue()).status).toBe('needs_review');
            const feedback = page.getByLabel('Request changes feedback');
            await expect(feedback).toHaveValue('');
            await feedback.fill('Retain the decimal fix.');
            await include.click();
            await expect(include).toBeDisabled();
            await expect(feedback).toHaveValue(/Retain the decimal fix\.[\s\S]*Preserve 1\.00000000001 \+ 0/);
            await expect(feedback).toHaveValue(/expected 1\.00000000001, received 1\b/);
            await expect(feedback).toHaveValue(/Check scale and precision/);
            await button('Request changes').click();
            await expect.poll(async () => (await issue()).status).toBe('in_progress');
            await button('Back to issue #1').click();
            await button('Ask AI to fix').click();
            await expect(page.getByLabel('Repair brief', {exact: true}).filter({visible: true}).last())
                .toHaveValue(/expected 1\.00000000001, received 1\b/);
            const tests = page.getByRole('region', {name:'Regression tests'});
            await tests.getByRole('button', {name:'Manage test context'}).click();
            await expect(tests.getByText(/Failed recently/)).toBeVisible();
            expect(await app.evaluate(() => globalThis.requests.length)).toBe(1);
        });
    });
}

test('Review at 200% keeps one primary decision, an explained gate and a return path', async () => {
    await repair({next: true, detached: true}, async ({button, page, app, before, content}) => {
        const win = await app.browserWindow(page);
        await win.evaluate(window => window.webContents.setZoomFactor(2));
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(500);
        const region = page.getByRole('region', {name: 'Review issue 1'});
        const apply = button('Apply proposed changes');
        await apply.scrollIntoViewIfNeeded();
        await expect(apply).toBeInViewport();
        await expect(region.locator('button[data-variant="primary"]:visible')).toHaveCount(1);
        await expect(button('Verify and close')).toBeDisabled();
        await expect(button('Verify and close')).toHaveAccessibleDescription(/.+/);
        expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await button('Back to issue #1').click();
        await expect(button('Review proposal')).toBeVisible();
        expect(await content()).toBe(before);
    });
});

test('a verified lesson follows its source issue and loses eligibility on reopen', async () => {
    test.setTimeout(60000);
    await repair({learning:true}, async ({button, page, editor, issue}) => {
        await expect(button('Record manual check')).toBeVisible({timeout:22000});
        const inspect = () => editor.evaluate(async () => {
            const files = window.__editorTestApi.getState().filesKeys
                .filter(path => path.startsWith('/') && !/^\/(node_modules|dist)\//.test(path))
                .map(path => ({path,content:window.__editorTestApi.getFileContent(path)}))
                .filter(file => typeof file.content === 'string');
            const report = await window.electron.aiCodingAgent.memory({op:'issueLearning',files});
            return report.lessons?.map(row => row.reason || 'verified') || report.error;
        });
        await expect.poll(inspect).toEqual(['Awaiting developer verification']);
        await page.getByLabel(/Manual check for/).first().fill('Checked the displayed sum.');
        await button('Record manual check').click();
        await button('Confirm expected behavior').click();
        await button('Verify and close').click();
        await expect(button('Reopen issue')).toBeVisible();
        await expect(page.getByText(/Verified repair · Local test guidance/)).toBeVisible();
        await expect.poll(inspect).toEqual(['verified']);
        await button('Reopen issue').click();
        await expect.poll(inspect).toEqual(['Reopened · previous evidence is historical']);
        expect((await issue()).status).toBe('open');
        await button('Memory & Knowledge').click();
        const section = page.getByLabel('Knowledge section', {exact:true});
        if (await section.isVisible()) await section.selectOption('analytics');
        else await button('Learning analytics').click();
        const evidence = page.getByRole('region',{name:'Plugin repair evidence'});
        await expect(evidence).toContainText('Issues with current verified lessons · 0 of 1');
        await button('Inspect repair evidence').click();
        await evidence.getByRole('button',{name:/Issue #1 · Reopened/}).click();
        await expect(evidence).toContainText('1 related test file passed');
        await evidence.getByRole('button',{name:/Issue #1 · Reopened/}).evaluate(node => node.scrollIntoView({block:'start'}));
        await page.screenshot({path:test.info().outputPath('historical-evidence.png'),scale:'css'});
        await button('Open issue #1').click();
        await expect(page.getByRole('heading',{name:'Decimal addition',exact:true})).toBeVisible();
    });
});
