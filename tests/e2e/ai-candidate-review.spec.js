const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

// Compare computed foreground and opaque background in the rendered Blueprint portal.
async function contrast(control) {
    return control.evaluate(element => {
        const luminance = rgb => {
            const [r, g, b] = rgb.match(/\d+/g).map(Number).map(channel => {
                const s = channel / 255;
                return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return .2126 * r + .7152 * g + .0722 * b;
        };
        const style = getComputedStyle(element);
        const a = luminance(style.color), b = luminance(style.backgroundColor);
        return (Math.max(a,b) + .05) / (Math.min(a,b) + .05);
    });
}

for (const [mode, recover] of [['reviewer', false], ['consensus', false], ['reviewer', true]]) {
    const title = recover ? 'decision gate respects retry denial before consulting the reviewer'
        : mode + ' keeps candidates isolated until the developer chooses a checked proposal';
    test(title, async () => {
        test.setTimeout(90000);
        const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
        try {
            const page = await app.firstWindow();
            await app.evaluate((_, {mode, recover}) => {
                globalThis.attempts = [];
                globalThis.fetch = async (url, init) => {
                    if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                    if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'first'}, {name: 'second'}]});
                    if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected request');
                    const {model, stream} = JSON.parse(init.body);
                    globalThis.attempts.push({model, draft: init.body.includes('// Primary draft'), leaked: init.body.includes('sensitive-fixture')});
                    const draft = model === 'first'
                        ? '// Primary draft\n' + globalThis.source.replace('if (!amount)', 'if (amount == null)')
                        : '// Second draft\n' + globalThis.source.replace('if (!amount)', 'if (typeof amount !== "number")');
                    const content = recover && globalThis.attempts.length === 1
                        ? JSON.stringify({developerDecisions: [{question: 'Which helper algorithm should format the UI message?', options: []}]})
                        : globalThis.explainOnly ? 'A zero amount is still a valid AWS cost.' : JSON.stringify(model === 'first'
                        ? {path: '/index.ts', content: draft}
                        : mode === 'reviewer' ? {findings: [{path: '/index.ts', severity: 'warning', message: 'Check the new comment.'}]}
                            : {files: [{path: '/index.ts', content: draft}]});
                    const body = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40};
                    return stream ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
                        : Response.json(body);
                };
            }, {mode, recover});
            await page.evaluate(async () => {
                for (const [name, model] of [['Primary', 'first'], ['Backup', 'second']]) {
                    await window.electron.settings.ai.addAssistant({name, model, provider: 'ollama', purpose: 'coding',
                        defaultThinkingMode: 'off', apiKey: '', baseUrl: 'http://127.0.0.1:11434', contextLength: 131072});
                }
            });
            await openEditorWithMockedIPC(app, {pluginDisplayName: 'AWS FinOps', pluginTemplate: 'blank', __useRealAssistants: true});
            await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
                && window.__editorTestApi.getState().nodeModulesLoading === false);
            await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
            const source = await page.evaluate(() => {
                const api = window.__editorTestApi;
                // Missing author fails the registry metadata check, but is valid for a local build.
                api.createFile('/package.json', JSON.stringify({name: 'review-fixture', version: '1.0.0',
                    description: 'Routing example', source: 'index.ts', main: 'dist/index.cjs',
                    fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: []}}}), 'json');
                api.createFile('/index.ts', 'export class Example { declareCapabilities() { return []; } }\n' +
                    'export function costLabel(amount?: number) { if (!amount) return "Missing"; return "$" + amount; }', 'typescript');
                return api.getFileContent('/index.ts');
            });
            await app.evaluate((_, source) => {globalThis.source = source;}, source);
            await page.getByLabel('AI Coding Assistant appearance').selectOption(mode === 'reviewer' ? 'light' : 'dark');
            await page.getByRole('button', {name: 'Agent settings', exact: true}).click();
            await page.getByRole('button', {name: 'Collaboration', exact: true}).click();
            const panel = page.getByRole('region', {name: 'Collaboration settings'});
            await panel.getByLabel('Collaboration mode', {exact:true}).selectOption(mode);
            await panel.getByLabel('Local models only', {exact: true}).selectOption('true');
            await panel.getByLabel('Secondary assistant', {exact: true}).selectOption({index: 1});
            await expect(panel.getByRole('button', {name: 'Inherit Secondary assistant'})).toBeVisible();
            await panel.getByRole('button', {name: 'Inherit Secondary assistant'}).click();
            await expect(panel.getByLabel('Secondary assistant', {exact: true})).toHaveValue('');
            await panel.getByLabel('Secondary assistant', {exact: true}).selectOption({index: 1});
            await page.getByRole('button', {name: 'Conversation', exact: true}).click();
            await page.locator('#ai-change-mode').selectOption('apply');
            await page.locator('#prompt-input').fill('WORKSPACE_REPAIR_PATHS: ["/index.ts"]\nKeep zero-cost AWS services visible. apiKey=sensitive-fixture');
            const title = 'Keep zero-cost AWS services visible';
            await expect(page.getByLabel('Switch task').locator('option:checked')).toContainText(title);
            await expect(page.getByLabel('Switch task').locator('option:checked')).not.toContainText(/WORKSPACE_REPAIR_PATHS|sensitive-fixture/);
            await page.getByRole('button', {name: 'Submit', exact: true}).click();
            const consent = page.getByRole('dialog', {name: 'Review sharing for this run'});
            await expect(consent).toContainText('workspace code');
            await consent.getByRole('button', {name: 'Review request'}).click();
            await expect(consent).not.toContainText('sensitive-fixture');
            expect(await app.evaluate(() => globalThis.attempts)).toEqual([]);
            await consent.getByRole('button', {name: 'Share once & run'}).click();
            if (recover) {
                await expect(page.getByText(/Automatic recovery stopped at the permission limit/).first()).toBeVisible({timeout: 20000});
                expect(await app.evaluate(() => globalThis.attempts.map(a => a.model))).toEqual(['first']);
                expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'))).toBe(source);
                return;
            }
            const dialog = page.getByRole('dialog', {name: mode === 'reviewer' ? 'Reviewer feedback' : 'Compare candidates', exact: true});
            const report = page.getByRole('region', {name: 'Candidate checks'});
            await expect(dialog.or(report).first()).toBeVisible({timeout: 20000});
            if (!await dialog.isVisible()) throw new Error(await report.textContent());
            const read = () => page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'));
            expect(await read()).toBe(source);
            // An unrelated baseline error stays visible without blocking either review mode.
            await expect(dialog).toContainText('Registry source check · failed');
            await expect(dialog).toContainText(mode === 'reviewer' ? 'Check the new comment.' : 'Conflicting edits');
            expect(await app.evaluate(() => globalThis.attempts)).toEqual([
                {model: 'first', draft: false, leaked: false},
                {model: 'second', draft: mode === 'reviewer', leaked: false},
            ]);
            const cards = dialog.getByRole('article');
            const conditions = mode === 'reviewer' ? ['amount == null'] : ['amount == null', 'typeof amount !== "number"'];
            await expect(cards).toHaveCount(conditions.length);
            await expect(dialog.getByRole('button', {name:'Recheck proposal'})).toBeDisabled();
            for (const [index, condition] of conditions.entries()) {
                const candidate = cards.nth(index);
                await expect(candidate.locator('pre')).toContainText(condition);
                await expect(candidate.locator('pre')).toBeVisible();
                await candidate.getByRole('button', {name:/Select /}).click();
                await expect(candidate.getByRole('button', {name:/Select /})).toHaveAttribute('aria-pressed', 'true');
                await expect(dialog.locator('button[aria-pressed=true]')).toHaveCount(1);
                expect(await read()).toBe(source);
            }
            await dialog.getByRole('button', {name:'Keep workspace unchanged'}).press('1');
            await expect(dialog).toBeVisible();
            await expect.poll(() => dialog.evaluate(el => el.getAnimations({subtree:true}).length)).toBe(0);
            const confirm = dialog.getByRole('button', {name: mode === 'reviewer' ? 'Recheck & use A' : 'Recheck & use B'});
            await expect(confirm).toBeInViewport();
            expect(await contrast(confirm)).toBeGreaterThanOrEqual(4.5);
            expect(await contrast(dialog)).toBeGreaterThanOrEqual(4.5);
            await dialog.screenshot({path: test.info().outputPath(mode === 'reviewer' ? 'reviewer-feedback.png' : 'finops-compare.png'), scale:'css'});
            await confirm.click();
            await expect(page.locator('#code-editor').getByText(/^Applied as snapshot /)).toBeVisible({timeout: 30000});
            const heading = page.locator('h1[title="Keep zero-cost AWS services visible"]');
            await expect(heading).toHaveText(title);
            const history = page.getByTestId('ai-conversation-history');
            await expect(history).not.toContainText('WORKSPACE_REPAIR_PATHS');
            await history.getByRole('button', {name:'Repair scope · 1 file'}).click();
            await expect(history.getByText('/index.ts', {exact:true})).toBeVisible();
            if (await heading.isVisible()) await heading.locator('..').screenshot({
                path:test.info().outputPath('scoped-task-title.png'), scale:'css'});
            expect(await read()).toBe(mode === 'reviewer'
                ? '// Primary draft\n' + source.replace('if (!amount)', 'if (amount == null)')
                : '// Second draft\n' + source.replace('if (!amount)', 'if (typeof amount !== "number")'));
            if (mode === 'consensus') {
                // The grant covered only that comparison. Decline the next handoff, then ask the primary alone.
                const applied = await read();
                await app.evaluate(() => {globalThis.explainOnly = true;});
                await page.locator('#prompt-input').fill('Explain how a zero amount is handled in the AWS spend report.');
                await expect(heading).toHaveText(title);
                await page.locator('#action-select').selectOption('explain');
                const submit = page.getByRole('button', {name: 'Submit', exact: true});
                await submit.click();
                await consent.getByRole('button', {name: 'Cancel'}).click({timeout:5000});
                await expect(consent).toBeHidden();
                expect(await app.evaluate(() => globalThis.attempts)).toHaveLength(2);
                await submit.click();
                await consent.getByRole('button', {name: 'Run solo'}).click({timeout:5000});
                await expect(page.getByTestId('ai-coding-response')).toContainText('still a valid AWS cost');
                expect(await app.evaluate(() => globalThis.attempts.map(a => a.model))).toEqual(['first','second','first']);
                expect(await read()).toBe(applied);
            }
        } finally { await closeElectronApp(app); }
    });
}
