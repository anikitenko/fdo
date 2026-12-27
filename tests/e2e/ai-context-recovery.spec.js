const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('context recovery keeps a narrowed draft across docking and sends only on confirmation', async ({}, info) => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        await app.evaluate(({ipcMain}) => {
            globalThis.attempts = [];
            const stub = (channel, handle) => {
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, handle);
            };
            stub('settings:ai_assistants:get', () => [{id: 'rose', name: 'Calculator engineer',
                provider: 'ollama', model: 'fixture', purpose: 'coding', default: true}]);
            stub('settings:ai_assistants:get-input-capabilities', () => ({text: true, images: false}));
            stub('ai-coding-agent:compress-context', () => new Promise(resolve => {
                globalThis.finishCompression = resolve;
            }));
            stub('ai-coding-agent:explain-code', (event, data) => {
                const count = globalThis.attempts.push(data);
                const {requestId} = data;
                if (count !== 3) return {requestId, success: true, content: count === 4 ? 'Focused answer.' :
                    Array.from({length: 18}, (_, i) => (i + 1) + '. Calculation stage ' + (i + 1) + ' verifies the display.').join('\n')};
                event.sender.send('ai-coding-agent:on_off:stream-delta', {requestId, type: 'coding-context',
                    report: {items: [], destination: 'Calculator engineer · fixture', step: '/index.ts',
                        budget: {requiredBytes: 61000, maxInputBytes: 49152, contextTokens: 32768, responseTokens: 16384}}});
                return {requestId, success: false, error: 'Required coding context and response allowance exceed this assistant’s context limit.'};
            });
        });
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Rose Calculator', template: 'blank'}));
        const editor = await opening;
        await editor.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        const opened = app.waitForEvent('window');
        await editor.getByRole('tab', {name: /AI Coding Assistant/}).click();
        const page = await opened;
        const count = () => app.evaluate(() => globalThis.attempts.length);
        const prompt = page.locator('#prompt-input');
        for (const [index, question] of ['Explain input handling', 'Explain rendering', 'Explain calculator rounding'].entries()) {
            await prompt.fill(question);
            await page.locator('#action-select').selectOption('explain');
            await page.getByRole('button', {name: /^(Submit|Continue Thread)$/}).click();
            await expect.poll(count).toBe(index + 1);
            if (index < 2) await expect(prompt).toHaveValue('');
        }
        const rail = page.getByRole('navigation', {name: 'Conversation threads'});
        await rail.getByRole('button', {name: 'Jump to thread 1'}).click();
        await expect(page.getByTestId('ai-conversation-history').getByText('Explain input handling', {exact: true})).toBeInViewport();
        const later = rail.getByRole('button', {name: 'Jump to thread 2'});
        await later.hover();
        await expect(rail).toContainText('2 / 3');
        await page.screenshot({scale: 'css', animations: 'disabled', path: info.outputPath('thread-navigation.png')});
        const preview = rail.getByRole('group', {name: 'Thread preview'});
        const bookmark = preview.getByRole('button', {name: 'Bookmark thread'});
        await expect(preview).toContainText('Explain rendering');
        await expect(preview).toContainText('Calculation stage 1');
        const before = await page.locator('[data-assistant-thread]').evaluate(el => el.scrollTop);
        // Cross the gap like a pointer user. Locator.click would first scroll
        // this sticky control inside the transcript's scroll padding.
        const box = await bookmark.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {steps: 20});
        await page.mouse.down();
        await page.mouse.up();
        await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
        await expect(later).toHaveAttribute('data-bookmarked', 'true');
        await page.screenshot({scale:'css', path:info.outputPath('bookmarked.png')});
        await bookmark.press('Escape');
        await expect(later).toBeFocused();
        await expect(preview).toBeHidden();
        expect(await page.locator('[data-assistant-thread]').evaluate(el => el.scrollTop)).toBe(before);
        const windowHandle = await app.browserWindow(page);
        await windowHandle.evaluate(win => win.webContents.setZoomFactor(2));
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(500);
        await later.press('ArrowUp', {timeout: 4000});
        await expect(preview).toBeVisible();
        await expect(preview).toBeInViewport({ratio: .99});
        await expect(bookmark).toBeInViewport({ratio: .99});
        const compact = await windowHandle.evaluate(async win => (await win.capturePage()).toPNG().toString('base64'));
        await require('node:fs/promises').writeFile(info.outputPath('preview-zoom.png'), Buffer.from(compact, 'base64'));
        await page.keyboard.press('Escape');
        await windowHandle.evaluate(win => win.webContents.setZoomFactor(1));
        await page.getByRole('button', {name: 'Review context', exact: true}).click();
        const review = page.getByRole('region', {name: 'Context recovery'});
        await expect(review).toContainText('11,848 bytes');
        await review.getByLabel('Revised request').fill('Explain only the display precision');
        await page.screenshot({scale: 'css', animations: 'disabled', path: info.outputPath('context-recovery.png')});
        const handle = await app.browserWindow(page);
        await handle.evaluate(win => win.webContents.setZoomFactor(2));
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(500);
        await expect.poll(() => review.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await review.getByRole('button', {name: /Summarize earlier conversation/}).click();
        const stop = review.getByRole('button', {name: 'Stop summary'});
        await expect(stop).toBeVisible();
        expect(await stop.evaluate(button => {
            const range = document.createRange();
            range.selectNodeContents(button.querySelector('.bp6-button-text') || button);
            const rect = button.getBoundingClientRect();
            return range.getBoundingClientRect().height <= rect.height &&
                button.scrollWidth <= button.clientWidth + 1 && rect.right <= window.innerWidth &&
                rect.height <= 48 && getComputedStyle(button).whiteSpace === 'nowrap';
        })).toBe(true);
        await stop.click();
        await app.evaluate(() => globalThis.finishCompression({success: false}));
        await expect(review).toContainText('Summary stopped');
        // Chromium page screenshots crop a zoomed Electron surface. Capture the
        // complete native content area and check how controls fit the viewport.
        const submit = review.getByRole('button', {name: /Review and send/});
        await submit.focus();
        await expect(submit).toBeInViewport({ratio: 0.98});
        await expect.poll(() => review.evaluate(el => {
            const fields = el.querySelectorAll('button, select, textarea, input');
            return [...fields].every(item => item.getBoundingClientRect().right <= window.innerWidth + 1);
        })).toBe(true);
        const zoom = await handle.evaluate(async win => (await win.capturePage()).toPNG().toString('base64'));
        await require('node:fs/promises').writeFile(info.outputPath('context-recovery-zoom.png'), Buffer.from(zoom, 'base64'));
        await handle.evaluate(win => win.webContents.setZoomFactor(1));
        await page.getByRole('button', {name: 'Return to editor'}).click();
        await expect(editor.getByLabel('Revised request')).toHaveValue('Explain only the display precision');
        expect(await count()).toBe(3);
        await editor.getByRole('button', {name: 'Review and send to Calculator engineer'}).click();
        await expect(editor.getByTestId('ai-coding-response')).toContainText('Focused answer.');
        const activity = editor.getByRole('dialog', {name: 'AI Coding Assistant status'});
        if (await activity.isVisible()) await activity.getByRole('button', {name: /Close .* status/}).click();
        await editor.getByLabel('AI Coding Assistant appearance').selectOption('dark');
        const docked = editor.getByRole('navigation', {name:'Conversation threads'});
        const saved = docked.getByRole('button', {name:'Jump to thread 2'});
        await expect(saved).toHaveAttribute('data-bookmarked','true');
        await saved.focus();
        await saved.press('Tab');
        const remove = docked.getByRole('button', {name:'Bookmark thread'});
        await expect(remove).toBeFocused();
        await editor.screenshot({scale:'css', path:info.outputPath('docked-preview.png')});
        await remove.press('Space');
        await expect(remove).toHaveAttribute('aria-pressed','false');
        await remove.press('Escape');
        expect(await count()).toBe(4);
        expect(await app.evaluate(() => globalThis.attempts.at(-1).context || '')).not.toContain('Explain input handling');
    } finally {
        await closeElectronApp(app);
    }
});

test('long conversations keep distinct left markers and keyboard access beyond the rail', async ({}, info) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        await app.evaluate(({ipcMain}) => {
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'rose', name: 'Calculator engineer',
                provider: 'ollama', model: 'fixture', purpose: 'coding', default: true}]);
        });
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name:'Rose Calculator', template:'blank'}));
        const editor = await opening;
        const ready = () => editor.waitForFunction(() => window.__editorTestApi?.getState().sandboxName &&
            !window.__editorTestApi.getState().nodeModulesLoading);
        await ready();
        await editor.evaluate(() => {
            const rows = Array.from({length:30}, (_, i) => [
                {role:'user', content:'Review calculation ' + (i + 1), bookmarked:i===14},
                {role:'assistant', content:'Checked decimal addition and verified that whole numbers are unchanged.'},
            ]).flat();
            localStorage.setItem('fdo:plugin-ai-history:v1:' + window.__editorTestApi.getState().sandboxName, JSON.stringify(rows));
        });
        await editor.reload();
        await ready();
        const openingAssistant = app.waitForEvent('window');
        await editor.getByRole('tab', {name:/^AI Coding Assistant/}).click();
        const page = await openingAssistant;
        const list = page.getByRole('navigation', {name:'Conversation threads'});
        const turns = list.getByRole('button', {name:/^Jump to thread /});
        await expect(turns).toHaveCount(30);
        await expect(turns.first()).toHaveCSS('height', '12px');
        const offsets = await turns.evaluateAll(items => items.map(item => item.firstElementChild.getBoundingClientRect().top));
        expect(offsets.slice(1).every((y, i) => y - offsets[i] === 12)).toBe(true);
        await turns.last().press('Home');
        await expect(turns.first()).toBeInViewport();
        await turns.first().press('End');
        await expect(turns.last()).toBeInViewport();
        await turns.nth(14).hover();
        await expect(list.getByRole('group', {name:'Thread preview'})).toContainText('Review calculation 15');
        await page.screenshot({scale:'css', animations:'disabled', path:info.outputPath('long-conversation.png')});
    } finally { await closeElectronApp(app); }
});
