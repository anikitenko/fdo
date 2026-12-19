const {openTaskSection} = require('./helpers/assistantNavigation');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('explicit modes preserve their target, reply contract and Changes preference in the editor', async ({}, testInfo) => {
    test.setTimeout(90000);
    const longPath = `/workspace/${'nested-folder/'.repeat(12)}${'long-filename-'.repeat(4)}module.ts`;
    const longQuery = `needle-${'search-term-'.repeat(18)}`;
    const longStatus = `Processing ${'very-long-status-segment-'.repeat(18)}without dropping information.`;
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(({ipcMain}, {longPath, longQuery, longStatus}) => {
            globalThis.__actionCalls = [];
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'contracts', name: 'Action fixture', provider: 'openai', model: 'fixture', purpose: 'coding', default: true, apiKey: 'fixture'}]);
            for (const action of ['explain', 'edit', 'fix', 'generate', 'plan']) {
                const channel = `ai-coding-agent:${action}-code`;
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, (event, payload) => {
                    globalThis.__actionCalls.push({action, ...payload});
                    const content = action === 'explain' ? 'The supplied module exports a constant named value.'
                        : action === 'edit' ? 'No changes proposed: the value already matches the requested behavior.'
                            : '```ts\nexport const value = 2;\n```\nAlternative:\n```ts\nexport const value = 3;\n```';
                    // Deliberately return without stream-done: the completed IPC
                    // result must render even when that event was lost.
                    const reply = {success: true, requestId: payload.requestId, content};
                    if (action !== 'explain') return reply;
                    const report = (message, metadata) => event.sender.send('ai-coding-agent:on_off:stream-delta',
                        {requestId: payload.requestId, type: 'status', message, metadata});
                    for (const [message, metadata] of [
                        ['Codex started reasoning.', {phase: 'reasoning'}],
                        ['Running readFiles.', {phase: 'investigation-action', tool: 'readFiles', paths: ['/src/components/editor/AiCodingAgentPanel.jsx', '/src/components/editor/utils/aiCodingAgentSingleFileApply.js']}],
                        ['Reading source files.', {phase: 'file-read'}],
                        ['Read AiCodingAgentPanel.jsx', {phase: 'file-read', paths: ['/src/components/editor/AiCodingAgentPanel.jsx', '/src/components/editor/utils/aiCodingAgentSingleFileApply.js']}],
                        ['Running search.', {phase: 'investigation-action', tool: 'search', query: 'SEARCH|search|REPLACE'}],
                        ['Searching for SEARCH blocks.', {phase: 'search'}],
                        ['Searched Found "SEARCH|search|REPLACE"', {phase: 'codex-search'}],
                        ['Read AiCodingAgentPanel.test.jsx', {phase: 'file-read', paths: ['/src/components/editor/utils/aiCodingAgentSingleFileApply.js', '/tests/components/editor/AiCodingAgentPanel.test.jsx']}],
                        ['Loading assigned Codex skill instructions.', {phase: 'skill-load', paths: ['review/SKILL.md']}],
                        ['First answer received.', {phase: 'first-content', elapsedMs: 42000}],
                    ]) {
                        report(message, metadata);
                    }
                    globalThis.reportCodingActivityStep = step => report(`Processing step ${step}.`, {phase: 'generation'});
                    globalThis.reportCodingStage = (label, estimate) => event.sender.send('ai-coding-agent:on_off:stream-delta',
                        {requestId: payload.requestId, type: 'stage', label, estimate, content: ''});
                    globalThis.reportCodingActivityThrough = last => {
                        for (let index = 1; index <= last; index++) globalThis.reportCodingActivityStep(index);
                    };
                    globalThis.reportActiveStatusGroups = () => {
                        for (const [phase, message] of [
                            ['waiting-for-first-content', 'Waiting for a response from Ollama'],
                            ['reasoning', 'The model is producing reasoning; no answer text has arrived yet'],
                        ]) {
                            for (const elapsedSeconds of [10, 20, 30]) {
                                report(`${message} (${elapsedSeconds} seconds elapsed).`, {
                                    phase, elapsedMs: elapsedSeconds * 1000,
                                });
                            }
                        }
                    };
                    globalThis.reportLongCodingActivity = () => {
                        report(`Read ${longPath}`, {phase: 'file-read', paths: [longPath]});
                        report(`Searched for “${longQuery}”.`, {phase: 'codex-search', query: longQuery});
                        report(longStatus, {phase: 'generation'});
                    };
                    return new Promise(resolve => {globalThis.finishCodingActivityReply = () => resolve(reply);});
                });
            }
        }, {longPath, longQuery, longStatus});
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts'));
        await page.waitForFunction(() => window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.evaluate(() => {
            window.__editorTestApi.createFile('/index.ts', 'export const value = 1;');
            window.__editorTestApi.setEditorPosition(1, 1);
        });
        const assistantTab = page.getByRole('tab', {name: 'AI Coding Assistant', exact: true});
        await assistantTab.click({modifiers: ['Shift']});
        await expect(assistantTab).toBeFocused();
        await expect(assistantTab).toHaveCSS('outline-style', 'none');
        await expect.poll(() => assistantTab.evaluate(tab => {
            const bar = tab.closest('[role="tablist"]').querySelector('.bp6-tab-indicator').getBoundingClientRect();
            const title = tab.firstElementChild.getBoundingClientRect();
            return bar.width >= title.width && bar.height > 0 && bar.top >= title.bottom + 2;
        })).toBe(true);
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByRole('tab', {name: 'Test', exact: true})).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(assistantTab).toBeFocused();
        await expect(assistantTab).toHaveCSS('outline-style', 'solid');
        await expect(assistantTab).toHaveCSS('outline-offset', '-2px');
        const action = page.locator('#action-select'), input = page.locator('#prompt-input');
        const submit = page.getByRole('button', {name: 'Submit', exact: true});
        await action.selectOption('explain');
        await expect(page.locator('#ai-change-mode')).toBeDisabled();
        await input.fill('Explain how to create /README.md. Focus on the supplied export.');
        await submit.click();
        await expect(page.getByTestId('ai-agent-working-dots')).toBeVisible();
        const status = page.getByRole('dialog', {name: 'AI Coding Assistant status'});
        const liveActivity = status.getByRole('list', {name: 'Coding activity'});
        await expect(liveActivity).toContainText('Thinking Codex started reasoning.');
        const readSearchGroup = liveActivity.getByTestId('ai-activity-group').filter({hasText: 'Read 3 files, ran 1 search'});
        await expect(readSearchGroup.locator('[data-fdo-trigger]')).toHaveText('Read 3 files, ran 1 search');
        const [timelineWidth, summaryWidth] = await Promise.all([
            liveActivity.evaluate(list => list.clientWidth),
            readSearchGroup.locator('[data-fdo-trigger]').evaluate(summary => summary.getBoundingClientRect().width),
        ]);
        expect(summaryWidth).toBeGreaterThan(timelineWidth * 0.9);
        await expect(readSearchGroup).toHaveAttribute('data-expanded', 'false');
        await readSearchGroup.locator('[data-fdo-trigger]').evaluate(summary => summary.click());
        await expect(readSearchGroup).toContainText('/src/components/editor/AiCodingAgentPanel.jsx');
        await expect(readSearchGroup.locator('code')).toHaveCount(4);
        await expect(readSearchGroup).toContainText('Searched for “SEARCH|search|REPLACE”.');
        await expect(liveActivity).toContainText('Skill Loading assigned Codex skill instructions.');
        await expect(liveActivity.getByText('review/SKILL.md', {exact: true})).toBeVisible();
        await expect(liveActivity.getByText('First answer received.', {exact: true})).toBeVisible();
        await expect(liveActivity.locator('time[aria-label="First response after 42 seconds"]'))
            .toHaveText('42 seconds to first answer');
        await app.evaluate(() => globalThis.reportCodingActivityThrough(20));
        const distanceFromLatest = () => liveActivity.evaluate(list => list.scrollHeight - list.clientHeight - list.scrollTop);
        await expect(liveActivity).toContainText('Processing step 20.');
        await expect(readSearchGroup).toHaveAttribute('data-expanded', 'true');
        await expect(readSearchGroup.locator('code')).toHaveCount(4);
        await expect.poll(distanceFromLatest).toBeLessThanOrEqual(1);
        await liveActivity.evaluate(list => {list.scrollTop = 0;});
        const jump = status.getByRole('button', {name: 'Jump to latest'});
        await expect(jump).toBeVisible();
        await app.evaluate(() => globalThis.reportCodingActivityStep(21));
        await expect(liveActivity).toContainText('Processing step 21.');
        await expect.poll(() => liveActivity.evaluate(list => list.scrollTop)).toBe(0);
        await jump.click();
        await app.evaluate(() => globalThis.reportCodingActivityStep(22));
        await expect(liveActivity).toContainText('Processing step 22.');
        await expect.poll(distanceFromLatest).toBeLessThanOrEqual(1);
        await app.evaluate(() => globalThis.reportLongCodingActivity());
        const longActivityGroup = liveActivity.getByTestId('ai-activity-group').filter({hasText: 'Read 1 file, ran 1 search'});
        await expect(longActivityGroup.locator('[data-fdo-trigger]')).toHaveText('Read 1 file, ran 1 search');
        await longActivityGroup.locator('[data-fdo-trigger]').click();
        await expect(longActivityGroup).toContainText(longPath);
        await expect(longActivityGroup).toContainText(longQuery);
        await expect(status.locator('p[aria-atomic="true"]')).toContainText(longStatus);
        const textOverflow = () => status.evaluate(popover => {
            const elements = [popover, ...popover.querySelectorAll('*')];
            const horizontalOverflow = elements.filter(element => getComputedStyle(element).clip === 'auto' && element.clientWidth > 0
                && element.scrollWidth > element.clientWidth + 1).map(element => ({
                tag: element.tagName,
                className: typeof element.className === 'string' ? element.className : '',
                scrollWidth: element.scrollWidth,
                clientWidth: element.clientWidth,
            }));
            const bounds = popover.getBoundingClientRect();
            const walker = document.createTreeWalker(popover, NodeFilter.SHOW_TEXT);
            const outOfBoundsText = [];
            while (walker.nextNode()) {
                const range = document.createRange();
                range.selectNodeContents(walker.currentNode);
                for (const rect of range.getClientRects()) {
                    if (rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) {
                        outOfBoundsText.push(walker.currentNode.textContent.trim());
                    }
                }
            }
            return {horizontalOverflow, outOfBoundsText};
        });
        expect(await textOverflow()).toEqual({horizontalOverflow: [], outOfBoundsText: []});
        await app.evaluate(() => {
            for (const step of [30, 31, 32, 33]) globalThis.reportCodingActivityStep(step);
            globalThis.reportActiveStatusGroups();
        });
        const waitingStatusGroup = liveActivity.getByTestId('ai-activity-group')
            .filter({hasText: 'Waiting for response 3 updates · 30s elapsed'});
        const reasoningStatusGroup = liveActivity.getByTestId('ai-activity-group')
            .filter({hasText: 'Model reasoning 3 updates · 30s elapsed'});
        await expect(waitingStatusGroup.locator('[data-fdo-trigger]'))
            .toContainText('Waiting for response 3 updates · 30s elapsed');
        await expect(reasoningStatusGroup.locator('[data-fdo-trigger]'))
            .toContainText('Model reasoning 3 updates · 30s elapsed');
        const activeRow = liveActivity.locator('[data-active="true"]');
        await expect(activeRow).toHaveCount(1);
        await expect(activeRow).toContainText('Model reasoning 3 updates · 30s elapsed');
        await expect(activeRow.locator('[aria-label="Working"]')).toHaveCount(0);
        const alignment = await liveActivity.evaluate(list => {
            const rows = [...list.children];
            const heading = row => row.querySelector('[data-fdo-trigger] > span') || row.firstElementChild;
            const columns = row => {
                const [rail, chevron, icon, content] = heading(row).children;
                return [rail, chevron, icon, content].map(element => element.getBoundingClientRect().left);
            };
            return [columns(rows[0]), columns(rows.find(row => row.querySelector('[data-fdo-trigger] > span')))];
        });
        alignment[0].forEach((left, index) => expect(Math.abs(left - alignment[1][index])).toBeLessThan(1));
        const contentLeft = await reasoningStatusGroup.locator('[data-fdo-trigger] > span > span:last-child').evaluate(element => element.getBoundingClientRect().left);
        await reasoningStatusGroup.locator('[data-fdo-trigger]').click();
        const expandedAlignment = await reasoningStatusGroup.evaluate(element => ({
            content: element.querySelector('[data-fdo-trigger] > span > span:last-child').getBoundingClientRect().left,
            details: element.querySelector('ol').getBoundingClientRect().left,
        }));
        expect(Math.abs(expandedAlignment.content - contentLeft)).toBeLessThan(1);
        expect(Math.abs(expandedAlignment.details - contentLeft)).toBeLessThan(1);
        await reasoningStatusGroup.locator('[data-fdo-trigger]').click();
        const animatedStyle = await activeRow.evaluate(element => {
            const heading = element.querySelector('[data-fdo-trigger] > span') || element.firstElementChild;
            const rail = getComputedStyle(heading.children[0], '::after');
            const icon = getComputedStyle(heading.children[2]);
            const label = getComputedStyle(heading.querySelector('strong'));
            const meta = getComputedStyle(heading.querySelector('time'));
            const style = getComputedStyle(element);
            return {name: rail.animationName, icon: icon.animationName, label: label.animationName,
                meta: meta.animationName, railHeight: heading.children[0].getBoundingClientRect().height,
                contentHeight: heading.children[3].getBoundingClientRect().height,
                shadow: style.boxShadow, background: style.backgroundColor};
        });
        expect(animatedStyle.name).not.toBe('none');
        expect(animatedStyle.icon).toBe('none');
        expect(animatedStyle.label).not.toBe('none');
        expect(animatedStyle.meta).toBe('none');
        expect(Math.abs(animatedStyle.railHeight - animatedStyle.contentHeight)).toBeLessThan(1);
        expect(animatedStyle.shadow).toBe('none');
        expect(animatedStyle.background).toBe('rgba(0, 0, 0, 0)');
        await longActivityGroup.locator('[data-fdo-trigger]').click();
        await liveActivity.evaluate(list => { list.scrollTop = list.scrollHeight; });
        await activeRow.scrollIntoViewIfNeeded();
        const appearance = page.getByLabel('AI Coding Assistant appearance');
        const originalTheme = await appearance.inputValue();
        const originalWidth = await liveActivity.evaluate(list => list.style.width);
        // Resolve light-dark() in the real assistant scheme. Custom properties
        // themselves contain CSS expressions, not the rendered RGB colors.
        const palette = async theme => {
            await appearance.selectOption(theme);
            await expect(status).toHaveAttribute('data-bp-color-scheme', theme);
            return liveActivity.evaluate(list => {
                const sample = document.createElement('span');
                list.append(sample);
                const resolve = token => {
                    sample.style.color = 'var(' + token + ')';
                    return getComputedStyle(sample).color;
                };
                const result = {
                    ink: resolve('--activity-text'), highlight: resolve('--activity-text-highlight'),
                    background: getComputedStyle(list.closest('[role=dialog]')).backgroundColor,
                };
                sample.remove();
                return result;
            });
        };
        const dark = await palette('dark');
        await liveActivity.screenshot({path: testInfo.outputPath('activity-dark.png'), animations: 'disabled'});
        const light = await palette('light');
        expect(dark.ink).not.toBe(light.ink);
        const luminance = rgb => {
            const channels = rgb.match(/\d+/g).map(value => Number(value) / 255)
                .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
            return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
        };
        for (const {ink, highlight, background} of [dark, light]) {
            for (const color of [ink, highlight]) {
                const [bright, dim] = [luminance(color), luminance(background)].sort((a,b) => b - a);
                expect((bright + .05) / (dim + .05)).toBeGreaterThanOrEqual(4.5);
            }
        }
        await liveActivity.evaluate(list => { list.style.width = '260px'; });
        await activeRow.scrollIntoViewIfNeeded();
        await liveActivity.screenshot({path: testInfo.outputPath('activity-light-narrow.png'), animations: 'disabled'});
        await liveActivity.evaluate((list, width) => { list.style.width = width; }, originalWidth);
        await appearance.selectOption(originalTheme);
        await page.emulateMedia({reducedMotion: 'reduce'});
        const reducedMotionStyle = await activeRow.evaluate(element => {
            const heading = element.querySelector('[data-fdo-trigger] > span') || element.firstElementChild;
            const rail = getComputedStyle(heading.children[0], '::before');
            const highlight = getComputedStyle(heading.children[0], '::after');
            const label = getComputedStyle(heading.querySelector('strong'));
            return {name: highlight.animationName, label: label.animationName, width: rail.width};
        });
        expect(reducedMotionStyle.name).toBe('none');
        expect(reducedMotionStyle.label).toBe('none');
        expect(reducedMotionStyle.width).toBe('2px');
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await app.evaluate(() => globalThis.reportCodingActivityStep(23));
        await expect(liveActivity.locator('[data-active="true"]')).toHaveCount(1);
        await expect(liveActivity.locator('[data-active="true"]')).toContainText('Processing step 23.');
        await expect(reasoningStatusGroup.locator('..')).not.toHaveAttribute('data-active', 'true');
        expect(await textOverflow()).toEqual({horizontalOverflow: [], outOfBoundsText: []});
        const viewportViolations = () => status.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const close = element.querySelector('button[aria-label="Close AI Coding Assistant status"]').getBoundingClientRect();
            return {
                left: bounds.left < 0,
                top: bounds.top < 0,
                right: bounds.right > window.innerWidth + 1,
                bottom: bounds.bottom > window.innerHeight + 1,
                closeTop: close.top < 0,
                closeBottom: close.bottom > window.innerHeight + 1,
            };
        });
        const withinViewport = {left: false, top: false, right: false, bottom: false, closeTop: false, closeBottom: false};
        await page.setViewportSize({width: 1100, height: 280});
        await page.waitForFunction(() => window.innerHeight <= 280);
        // Floating UI repositions asynchronously after the viewport resize.
        await expect.poll(viewportViolations).toEqual(withinViewport);
        await page.setViewportSize({width: 1100, height: 860});
        await page.waitForFunction(() => window.innerHeight >= 800);
        await expect.poll(viewportViolations).toEqual(withinViewport);
        await page.setViewportSize({width: 540, height: 860});
        await page.waitForFunction(() => window.innerWidth <= 540);
        await expect.poll(viewportViolations).toEqual(withinViewport);
        expect(await textOverflow()).toEqual({horizontalOverflow: [], outOfBoundsText: []});
        await page.setViewportSize({width: 1100, height: 860});
        await page.waitForFunction(() => window.innerWidth >= 1000);
        await app.evaluate(() => globalThis.reportCodingStage('Generating file 2 of 3: /src/index.ts',
            {path: '/src/index.ts', index: 2, total: 3}));
        await expect(status).toContainText('Generating file 2 of 3');
        await expect(status).toContainText('1 of 3 files complete');
        await expect(status.getByRole('progressbar', {name: 'File generation progress'})).toHaveAttribute('value', '1');
        await expect(status.locator('p[aria-atomic="true"]')).toHaveCount(0);
        await expect(status).not.toContainText('Verification confidence');
        await status.screenshot({path: testInfo.outputPath('progress-dark.png'), animations: 'disabled'});
        await status.evaluate(popover => {
            const darkAncestors = [];
            for (let node = popover.parentElement; node; node = node.parentElement) {
                if (node.classList.contains('bp6-dark')) darkAncestors.push(node);
            }
            popover.__progressThemeTest = {darkAncestors, css: popover.getAttribute('style')};
            darkAncestors.forEach(node => node.classList.remove('bp6-dark'));
            popover.style.color = '#1c2733';
            popover.style.backgroundColor = '#fff';
            popover.style.width = '260px';
        });
        expect(await textOverflow()).toEqual({horizontalOverflow: [], outOfBoundsText: []});
        await status.screenshot({path: testInfo.outputPath('progress-light-narrow.png'), animations: 'disabled'});
        await status.evaluate(popover => {
            popover.__progressThemeTest.darkAncestors.forEach(node => node.classList.add('bp6-dark'));
            if (popover.__progressThemeTest.css === null) popover.removeAttribute('style');
            else popover.setAttribute('style', popover.__progressThemeTest.css);
            delete popover.__progressThemeTest;
        });
        await app.evaluate(() => globalThis.reportCodingStage('Generating workspace files', null));
        await expect(status.getByRole('progressbar', {name: 'File generation progress'})).not.toHaveAttribute('aria-valuenow');
        await page.emulateMedia({reducedMotion: 'reduce'});
        expect(await status.getByRole('progressbar').evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none');
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await status.getByRole('button', {name: 'Close AI Coding Assistant status'}).click();
        await app.evaluate(() => globalThis.finishCodingActivityReply());
        await expect(page.getByText('Explanation Ready', {exact: true})).toBeVisible();
        await expect(page.getByTestId('ai-agent-working-dots')).toHaveCount(0);
        const section = name => openTaskSection(page, name);
        await section('Activity');
        await expect(page.getByText(/^Last request activity/)).toBeVisible();
        await section('Conversation');
        await expect(page.getByTestId('ai-coding-response')).toContainText('exports a constant');
        await expect(page.getByRole('button', {name: 'Apply proposed changes'})).toHaveCount(0);
        await action.selectOption('edit');
        await expect(page.locator('#ai-change-mode')).toHaveValue('apply');
        const settings = () => page.getByRole('button', {name: 'Agent settings', exact: true}).click();
        await settings();
        await expect(page.getByTestId('ai-action-contract')).toBeVisible();
        await expect(page.getByTestId('ai-action-contract')).toContainText('Open file /index.ts');
        await section('Conversation');
        await input.fill('Keep the exported value equal to one.');
        await submit.click();
        await expect(page.locator('#code-editor').getByText('No Changes Proposed', {exact: true})).toBeVisible();
        await status.getByRole('button', {name: 'Close AI Coding Assistant status'}).click();
        await action.selectOption('generate');
        await input.fill('Generate an exported value.');
        await submit.click();
        await expect(page.locator('#code-editor').getByText('Clarify the Proposal', {exact: true})).toBeVisible();
        await status.getByRole('button', {name: 'Close AI Coding Assistant status'}).click();
        await expect(page.getByRole('button', {name: 'Apply proposed changes'})).toHaveCount(0);
        expect(await page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts'))).toBe('export const value = 1;');
        const calls = await app.evaluate(() => globalThis.__actionCalls);
        expect(calls.map(call => call.action)).toEqual(['explain', 'edit', 'generate']);
        expect(calls[0]).toMatchObject({targetFilePath: '/index.ts', code: 'export const value = 1;'});
        expect(calls[0].prompt).toContain('Focus on the supplied export');
        expect(calls[1]).toMatchObject({targetFilePath: '/index.ts', code: 'export const value = 1;'});
        await settings();
        await page.getByTestId('ai-action-contract').scrollIntoViewIfNeeded();
        await page.screenshot({path: testInfo.outputPath('action-contracts.png')});
    } finally {await closeElectronApp(app);}
});

test('incomplete module notice fits the panel and resumes the original plan with one click', async ({}, testInfo) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const checkpointId = '12345678-1234-1234-1234-123456789abc';
        const requirements = 'Build a plugin to inspect nested JSON.';
        await app.evaluate(({ipcMain}, checkpointId) => {
            ipcMain.removeHandler('settings:ai_assistants:get');
            ipcMain.handle('settings:ai_assistants:get', () => [{id: 'fixture', name: 'Test assistant',
                provider: 'openai', model: 'fixture', purpose: 'coding', default: true}]);
            globalThis.__missingModuleCalls = [];
            ipcMain.removeHandler('ai-coding-agent:plan-code');
            ipcMain.handle('ai-coding-agent:plan-code', (_event, request) => {
                globalThis.__missingModuleCalls.push(request);
                if (request.recoveryMode === 'resume') return {success: false, requestId: request.requestId, error: 'End of test'};
                return {success: false, requestId: request.requestId,
                    error: 'FDO could not identify a complete module for /index.ts. ' + 'Diagnostic detail. '.repeat(8),
                    failure: {schemaVersion: '1.0.0', code: 'WORKSPACE_SOURCE_MISSING', stage: 'file-generation',
                        path: '/index.ts', workspaceChanged: false, resumable: true, checkpointId,
                        completedFileCount: 4, pendingFileCount: 1, recoveryActions: ['resume', 'smaller-scope']}};
            });
        }, checkpointId);
        const page = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().nodeModulesLoading === false);
        await app.evaluate(({BrowserWindow}, url) => {
            BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url).setContentSize(1100, 900);
        }, page.url());
        const gutter = await page.locator('[class*="gutter-row-editor-terminal"]').boundingBox();
        await page.mouse.move(gutter.x + gutter.width / 2, gutter.y + gutter.height / 2);
        await page.mouse.down();
        await page.mouse.move(gutter.x + gutter.width / 2, 170, {steps: 12});
        await page.mouse.up();
        await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        await page.locator('#action-select').selectOption('plan');
        await page.locator('#prompt-input').fill(requirements);
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const notice = page.getByTestId('ai-coding-error');
        await expect(notice).toContainText('4 validated files');
        await expect(notice.getByRole('button', {name: /smaller scope/i})).toHaveCount(0);
        await page.keyboard.press('Escape');
        await notice.getByText('Incomplete file response').click();
        await page.mouse.move(1, 1);
        await notice.screenshot({path: testInfo.outputPath('incomplete-file.png'), animations: 'disabled'});
        await notice.locator('[data-fdo-trigger]').click();
        await notice.evaluate(el => {el.style.maxWidth = '280px';});
        await notice.scrollIntoViewIfNeeded();
        await page.mouse.move(1, 1);
        const fits = await notice.evaluate(el => [el, el.querySelector('pre'), el.querySelector('[data-fdo-disclosure]')]
            .every(node => node.scrollWidth <= node.clientWidth + 1));
        expect(fits).toBe(true);
        await notice.screenshot({path: testInfo.outputPath('incomplete-file-narrow.png')});
        await notice.getByRole('button', {name: 'Retry /index.ts', exact: true}).click();
        await expect(notice).toContainText('End of test');
        const calls = await app.evaluate(() => globalThis.__missingModuleCalls);
        expect(calls).toHaveLength(2);
        expect(calls[1]).toMatchObject({userRequirements: requirements, checkpointId, recoveryMode: 'resume', recoveryPath: '/index.ts'});
    } finally {await closeElectronApp(app);}
});
