const {writeFileSync} = require('node:fs');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('prompt references survive docking and reach the provider only on the selected message', async ({}, info) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(() => {
            globalThis.__messages = [];
            globalThis.fetch = async (url, init) => {
                if (String(url).endsWith('/models')) return Response.json({data: [{id: 'vision-fixture'}]});
                if (String(url).endsWith('/models/vision-fixture')) return Response.json({id: 'vision-fixture', modalities: ['text', 'image']});
                if (!String(url).endsWith('/responses')) throw new Error('Unexpected network request');
                globalThis.__messages.push(JSON.parse(init.body));
                const text = 'Response received ' + globalThis.__messages.length;
                const events = [{type: 'response.output_text.delta', delta: text}, {type: 'response.completed', response: {
                    status: 'completed', output: [{type: 'message', content: [{type: 'output_text', text}]}],
                    usage: {input_tokens: 20, output_tokens: 5, total_tokens: 25},
                }}];
                return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''),
                    {headers: {'content-type': 'text/event-stream'}});
            };
        });
        await (await app.firstWindow()).evaluate(() => window.electron.settings.ai.addAssistant({
            name: 'Plugin engineer', model: 'vision-fixture', provider: 'openai', apiKey: 'fixture', purpose: 'coding', default: true}));
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().initWorkspace);
        await page.evaluate(() => window.__editorTestApi.createFile('/testPrices.ts', 'export const price = 412;'));
        await page.getByRole('tab', {name: 'AI Coding Assistant'}).click({modifiers: ['Shift']});
        const input = page.locator('#prompt-input');
        await page.getByLabel('Action', {exact:true}).selectOption('explain');
        await input.fill('Explain the discrepancy. @testPri');
        await expect(page.getByRole('option', {name: 'testPrices.ts'})).toBeVisible();
        await page.screenshot({path: info.outputPath('context-picker-docked.png'), scale: 'css'});
        await input.press('Enter');
        await expect(page.getByRole('button', {name: 'Remove /testPrices.ts'})).toBeVisible();
        await expect(input).toHaveValue('Explain the discrepancy. ');
        const opened = app.waitForEvent('window');
        await page.getByRole('button', {name: 'Open assistant window'}).click();
        const win = await opened;
        await expect(win.getByRole('button', {name: 'Remove /testPrices.ts'})).toBeVisible();
        await win.getByRole('button', {name: 'Add context', exact:true}).click();
        await expect(win.getByRole('group', {name:'Context types'})).toBeVisible();
        await win.screenshot({path: info.outputPath('context-picker.png'), scale: 'css'});
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').setContentSize(360, 500);
        });
        await expect(win.getByRole('option', {name:/Choose from device/})).toBeInViewport();
        await win.screenshot({path: info.outputPath('context-picker-narrow.png'), scale:'css'});
        await win.getByRole('button', {name: 'Attachments', exact:true}).click();
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'about:blank').setContentSize(920, 720);
        });
        const chooser = win.waitForEvent('filechooser');
        await win.getByRole('option', {name: /Choose from device/}).click();
        const png = await win.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 8;
            canvas.getContext('2d').fillRect(0, 0, 6, 6);
            return canvas.toDataURL().split(',')[1];
        });
        await (await chooser).setFiles([
            {name: 'ledger.txt', mimeType:'text/plain', buffer:Buffer.from('Ledger marker 3951. Δ\npassword=private-fixture-value')},
            {name: 'removed.txt', mimeType:'text/plain', buffer:Buffer.from('removed marker 2718')},
            {name: 'theme.png', mimeType:'image/png', buffer:Buffer.from(png, 'base64')},
        ]);
        await win.getByRole('button', {name: 'Remove removed.txt'}).click();
        await win.getByRole('button', {name: 'Preview request'}).click();
        const preview = win.getByRole('region', {name:'Request preview'});
        await expect(preview).toContainText('Ledger marker 3951. Δ');
        await expect(preview).toContainText('[FDO_REDACTED]');
        await expect(preview).toContainText('price = 412');
        await expect(preview.getByRole('img')).toBeVisible();
        await win.screenshot({path: info.outputPath('context-preview.png'), scale: 'css'});
        await win.getByRole('button', {name: 'Back to draft'}).click();
        await win.getByRole('button', {name: 'Return to editor'}).click();
        await expect(page.getByRole('button', {name: 'Remove theme.png'})).toBeVisible();
        await page.screenshot({path: info.outputPath('context-dock.png'), scale:'css'});
        await page.getByRole('button', {name:'Preview request'}).click();
        await expect(page.getByRole('region', {name:'Request preview'})).toBeInViewport();
        await page.getByRole('button', {name:'Back to draft'}).click();
        await page.getByRole('button', {name:'Submit', exact:true}).click();
        await expect(page.getByTestId('ai-coding-response')).toContainText('Response received 1');
        const requests = () => app.evaluate(() => globalThis.__messages);
        const first = await requests();
        expect(first).toHaveLength(1);
        const body = JSON.stringify(first[0]);
        expect(body).toContain('Ledger marker 3951. Δ');
        expect(body).toContain('price = 412');
        expect(body).toContain('MESSAGE REFERENCES');
        expect(body).toContain('data:image/png;base64,');
        expect(body).not.toMatch(/private-fixture-value|removed marker|removed.txt/);
        await expect(page.getByRole('group', {name:'Message references'})).toHaveCount(0);
        await input.fill('Explain the result.');
        await input.press('Enter');
        await expect(page.getByTestId('ai-coding-response')).toContainText('Response received 2');
        expect(JSON.stringify((await requests())[1])).not.toMatch(/MESSAGE REFERENCES|Ledger marker|base64,|ledger.txt/);
        await page.getByLabel('Choose message attachments').setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from([0,255])});
        await expect(page.getByRole('alert').filter({hasText:'UTF-8'})).toBeVisible();
        expect(await requests()).toHaveLength(2);
    } finally {await closeElectronApp(app);}
});

test('composer action gets its own full row in compact editor and companion layouts', async ({}, info) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(() => {
            globalThis.fetch = async url => {
                if (String(url).endsWith('/models')) return Response.json({data: [{id: 'fixture-model'}]});
                if (String(url).endsWith('/models/fixture-model')) return Response.json({id:'fixture-model'});
                throw new Error('Unexpected request during layout testing');
            };
        });
        await (await app.firstWindow()).evaluate(() => window.electron.settings.ai.addAssistant({
            name:'Rose validation', model:'fixture-model', provider:'openai', apiKey:'fixture', purpose:'coding', default:true}));
        const editor = await openEditorWithMockedIPC(app, {__useRealAssistants:true});
        await (await app.browserWindow(editor)).evaluate(win => win.setContentSize(1060, 820));
        await editor.waitForFunction(() => window.__editorTestApi?.getState().initWorkspace);
        await editor.getByRole('tab', {name:'AI Coding Assistant'}).click({modifiers:['Shift']});
        await expect(editor.locator('#prompt-input')).toBeVisible();
        await editor.locator('#prompt-input').fill('Review the calculator and explain the precision loss.');
        const measure = async (page, name, compact, zoom = 1) => {
            const composer = page.locator('footer[data-context-controls]');
            const action = composer.getByRole('button', {name:'Submit', exact:true});
            await expect(action).toBeInViewport({ratio:1});
            await expect(action).toBeEnabled();
            await expect.poll(() => action.evaluate(button => {
                const row = button.closest('footer').querySelector('button[aria-label="Preview request"]');
                const tools = button.parentElement;
                const rect = button.getBoundingClientRect();
                const preview = row.getBoundingClientRect();
                const context = tools.querySelector('[aria-label="Add context"]').getBoundingClientRect();
                if (Math.abs(preview.y - context.y) > 4 && tools.clientWidth > 300) return 'orphan preview';
                if (tools.scrollWidth > tools.clientWidth + 1) return 'overflow';
                if (rect.y > preview.bottom && Math.abs(rect.width - tools.clientWidth) < 1 && rect.height >= 36)
                    return 'full';
                if (Math.abs(rect.y - preview.y) < 3 && rect.width < 40) return 'inline';
                return 'misaligned';
            })).toBe(compact ? 'full' : 'inline');
            if (compact) await expect(action.getByText('Submit')).toBeVisible();
            else await expect(action.getByText('Submit')).toBeHidden();
            const path = info.outputPath(name + '.png');
            if (zoom !== 1) {
                // Playwright crops Electron screenshots at non-default zoom.
                const handle = await app.browserWindow(page);
                const capture = await handle.evaluate(async win => (await win.capturePage()).toPNG().toString('base64'));
                writeFileSync(path, Buffer.from(capture, 'base64'));
            } else await composer.screenshot({path, scale:'css'});
        };
        await measure(editor, 'composer-editor', true);
        const opened = app.waitForEvent('window');
        await editor.getByRole('button', {name:'Open assistant window'}).click();
        const assistant = await opened;
        for (const [width, zoom] of [[688, 1], [480, 1], [720, 2], [1080, 1]]) {
            await (await app.browserWindow(assistant)).evaluate((win, {width, zoom}) => {
                win.setContentSize(width, 700);
                win.webContents.setZoomFactor(zoom);
            }, {width, zoom});
            const cssWidth = width / zoom;
            await expect.poll(() => assistant.evaluate(() => innerWidth)).toBe(cssWidth);
            await measure(assistant, 'composer-' + cssWidth, cssWidth < 1080, zoom);
        }
    } finally {
        await closeElectronApp(app);
    }
});
