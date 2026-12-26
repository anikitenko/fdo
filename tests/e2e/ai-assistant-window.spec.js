const {openTaskSection} = require('./helpers/assistantNavigation');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('floating assistant preserves its draft, shares the IDE session, and redocks on window close', async ({}, testInfo) => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        await app.evaluate(() => {
            globalThis.fetch = async url => {
                const address = String(url);
                if (address.endsWith('/models/fixture-model')) return Response.json({id: 'fixture-model'});
                if (address.endsWith('/models')) return Response.json({data: [{id: 'fixture-model'}]});
                throw new Error('Unexpected network request in window-lifecycle fixture.');
            };
        });
        await (await app.firstWindow()).evaluate(() => window.electron.settings.ai.addAssistant({name: 'Plugin engineer', provider: 'openai', model: 'fixture-model', purpose: 'coding', apiKey: 'fixture'}));
        const editor = await openEditorWithMockedIPC(app, {__useRealAssistants: true});
        const errors = [];
        editor.on('pageerror', error => errors.push(error.message));
        await editor.waitForFunction(() => typeof window.__editorTestApi?.getState === 'function');
        const tab = editor.getByRole('tab', {name: /AI Coding Assistant/});
        const opened = app.waitForEvent('window');
        await tab.click();
        const initialWindow = await opened;
        initialWindow.on('pageerror', error => errors.push(error.message));
        const taskMonitor = editor.getByRole('region', {name: 'Task monitor'});
        await expect(taskMonitor).toBeVisible();
        await expect(initialWindow.locator('#prompt-input')).toBeVisible();
        await expect(editor.locator('#prompt-input')).toHaveCount(0);
        const windowHandle = await app.browserWindow(initialWindow);
        const originalSize = await windowHandle.evaluate(win => {
            const size = win.getContentSize();
            win.setContentSize(830, 656);
            win.webContents.setZoomFactor(2);
            return size;
        });
        const strip = initialWindow.getByRole('navigation', {name:'Task sections'});
        const more = strip.getByRole('button', {name:'More', exact:true});
        const conversation = strip.getByRole('button', {name:'Conversation', exact:true});
        await expect(more).toBeVisible();
        await conversation.click();
        await expect(conversation).toHaveCSS('outline-style', 'none');
        expect(await strip.evaluate(nav => {
            const row = Array.from(nav.querySelectorAll(':scope > button'));
            return new Set(row.map(b => b.offsetTop)).size === 1 && row.every(b =>
                b.textContent.trim() && b.offsetHeight >= 32 && parseFloat(getComputedStyle(b).paddingInline) >= 8);
        })).toBe(true);
        await more.press('Enter');
        const settings = strip.getByRole('button', {name:'Agent settings'});
        await initialWindow.keyboard.press('End');
        await expect(settings).toBeFocused();
        await expect(settings).toBeInViewport();
        await initialWindow.keyboard.press('Escape');
        await expect(more).toBeFocused();
        await more.click();
        await strip.getByRole('button', {name:'Memory & Knowledge'}).click();
        const knowledge = initialWindow.getByLabel('Knowledge section', {exact:true});
        await knowledge.focus();
        await knowledge.selectOption('analytics');
        await expect(knowledge).toBeFocused();
        await knowledge.selectOption('map');
        await expect(knowledge).toBeFocused();
        await initialWindow.getByRole('button', {name:'Back to task'}).click();
        await expect(conversation).toHaveAttribute('aria-current','page');
        await windowHandle.evaluate((win, size) => {
            win.webContents.setZoomFactor(1);
            win.setContentSize(...size);
        }, originalSize);
        const stripGeometry = () => tab.evaluate(element => {
            const list = element.closest('[role="tablist"]');
            const row = list.getBoundingClientRect();
            return [...list.querySelectorAll('[role="tab"]')].map(tab => {
                const {x, y, width, height} = tab.getBoundingClientRect();
                return [x, y, width, height, y - row.y];
            });
        });
        const baseline = await stripGeometry();
        for (const name of [/^Problems/, /^Test$/, /^Build$/]) {
            const target = editor.getByRole('tab', {name});
            await target.click();
            await expect(taskMonitor).toHaveCount(0);
            await expect(target).toHaveCSS('outline-style', 'none');
            expect(await stripGeometry()).toEqual(baseline);
        }
        await tab.click();
        await expect(taskMonitor).toBeVisible();
        expect(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().filter(w => w.webContents.getURL() === 'about:blank').length)).toBe(1);
        // Going back from Knowledge creates the prompt in the companion's
        // realm. Monaco tracks its focus in the editor after docking.
        await initialWindow.locator('#prompt-input').fill('Check the cost filter');
        await initialWindow.locator('#prompt-input').evaluate(input => input.setSelectionRange(10, 14));
        await initialWindow.getByRole('button', {name: 'Return to editor'}).click();
        const prompt = editor.locator('#prompt-input');
        await expect(prompt).toBeVisible();
        await expect(prompt).toHaveValue('Check the cost filter');
        expect(await prompt.evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([10, 14]);
        const editorHandle = await app.browserWindow(editor);
        const saved = await editorHandle.evaluate(win => {
            const state = {size: win.getContentSize(), zoom: win.webContents.getZoomFactor()};
            win.setContentSize(1024, 768);
            win.webContents.setZoomFactor(2);
            return state;
        });
        try {
            await expect.poll(() => editor.evaluate(() => innerWidth)).toBe(512);
            await expect(prompt).toBeInViewport({ratio: 0.99});
        } finally {
            await editorHandle.evaluate((win, state) => {
                win.webContents.setZoomFactor(state.zoom);
                win.setContentSize(...state.size);
            }, saved);
        }
        await prompt.focus();
        await expect(prompt).toBeFocused();
        await prompt.fill('');
        expect(errors).toEqual([]);
        const codeHeight = () => editor.locator('#code-editor > :first-child').evaluate(element => element.getBoundingClientRect().height);
        await expect(prompt).toBeInViewport();
        expect(await codeHeight()).toBeGreaterThan(0);
        await editor.locator('[data-assistant-layout]').getByRole('button', {name: 'Expand', exact: true}).click();
        await expect.poll(codeHeight).toBe(0);
        await expect(prompt).toBeInViewport();
        await editor.getByRole('button', {name: 'Show code', exact: true}).click();
        await expect.poll(codeHeight).toBeGreaterThan(0);
        const appearance = 'AI Coding Assistant appearance';
        const nativeSource = () => app.evaluate(({nativeTheme}) => nativeTheme.themeSource);
        expect(await nativeSource()).toBe('system');
        const system = await app.evaluate(({nativeTheme}) => nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
        expect(await editor.evaluate(() => window.electron.aiCodingAgent.getNativeTheme())).toBe(system);
        await expect(editor.getByLabel(appearance)).toHaveValue('system');
        const surfaceTheme = page => page.locator('#prompt-input').evaluate(input =>
            input.closest('[data-bp-color-scheme]').dataset.bpColorScheme);
        await expect.poll(() => surfaceTheme(editor)).toBe(system);
        const other = system === 'light' ? 'dark' : 'light';
        await editor.getByLabel(appearance).selectOption(other);
        await expect.poll(() => surfaceTheme(editor)).toBe(other);
        expect(await nativeSource()).toBe('system');
        await editor.screenshot({path: testInfo.outputPath('task-editor.png'), scale: 'css'});
        await prompt.fill('Trace the plugin startup flow');
        const switchTask = async (page, id) => {
            const picker = page.getByLabel('Switch task');
            if (!await picker.isVisible()) await page.getByRole('button', {name: 'Hide tasks'}).click();
            await picker.selectOption(id);
        };
        await editor.getByRole('button', {name: 'New task', exact: true}).click();
        await expect(prompt).toHaveValue('');
        await prompt.fill('Review SDK imports');
        const secondId = await editor.locator('select[aria-label="Switch task"]').inputValue();
        await openTaskSection(editor, 'Context');
        await expect(prompt).toBeHidden();
        await switchTask(editor, 'workspace');
        await expect(prompt).toHaveValue('Trace the plugin startup flow');
        const ownerId = await app.evaluate(({BrowserWindow}, url) =>
            BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url)?.id, editor.url());
        await app.evaluate(({BrowserWindow}) => {
            globalThis.__assistantPreloadErrors = [];
            for (const owner of BrowserWindow.getAllWindows()) owner.webContents.on('did-create-window', child => {
                child.webContents.on('preload-error', (_event, _path, error) => globalThis.__assistantPreloadErrors.push(error.message));
            });
        });
        const newWindow = app.waitForEvent('window');
        await editor.getByRole('button', {name: 'Open assistant window'}).click();
        const assistant = await newWindow;
        await expect(assistant.getByRole('button', {name: 'Return to editor'})).toBeVisible();
        await expect(assistant.getByLabel(appearance)).toHaveValue(other);
        await assistant.getByLabel(appearance).selectOption('system');
        await expect.poll(() => surfaceTheme(assistant)).toBe(system);
        // Drive a real updated event in this isolated Electron test process only.
        try {
            await app.evaluate(({nativeTheme}, theme) => {nativeTheme.themeSource = theme;}, other);
            await expect.poll(() => surfaceTheme(assistant)).toBe(other);
        } finally {
            await app.evaluate(({nativeTheme}) => {nativeTheme.themeSource = 'system';});
        }
        await expect.poll(() => surfaceTheme(assistant)).toBe(system);
        await expect(assistant.getByRole('button', {name: 'Review workspace', exact: true})).toBeVisible();
        await expect(assistant.getByRole('button', {name: 'Review & repair', exact: true})).toBeVisible();
        expect(await assistant.evaluate(() => typeof window.electron)).toBe('undefined');
        await app.evaluate(({app}) => app.focus());
        await assistant.bringToFront();
        // A background macOS test process can have no key window even after app.focus().
        // In that case observe the actual native focus calls, forwarding each one.
        const background = await app.evaluate(({BrowserWindow}) => {
            if (process.platform !== 'darwin' || BrowserWindow.getFocusedWindow()) return false;
            for (const win of BrowserWindow.getAllWindows()) {
                const focus = win.focus.bind(win);
                win.focus = () => {
                    globalThis.__requestedFocus = win.id;
                    return focus();
                };
            }
            return true;
        });
        const expectWindow = async id => {
            await expect.poll(() => app.evaluate(({BrowserWindow}, {id, background}) => {
                const win = BrowserWindow.fromId(id);
                const focused = BrowserWindow.getFocusedWindow()?.id;
                return win?.isVisible() && !win.isMinimized() &&
                    (focused === id || (background && focused == null && globalThis.__requestedFocus === id));
            }, {id, background})).toBe(true);
        };
        await assistant.getByRole('button', {name: 'Show IDE'}).click();
        await expectWindow(ownerId);
        expect(await app.evaluate(() => globalThis.__assistantPreloadErrors)).toEqual([]);
        const minimizeIsSupported = process.platform !== 'linux' || process.env.CI !== 'true';
        const companionId = await app.evaluate(({BrowserWindow}, minimize) => {
            const companion = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'about:blank');
            if (companion.getParentWindow()) throw new Error('The assistant must be an independent window');
            if (minimize) companion.minimize();
            return companion.id;
        }, minimizeIsSupported);
        // Linux CI runs under Xvfb without a window manager; unit coverage
        // verifies the minimized-window restore path independently.
        if (minimizeIsSupported) {
            await expect.poll(() => app.evaluate(({BrowserWindow}, id) => BrowserWindow.fromId(id)?.isMinimized(), companionId)).toBe(true);
        }
        await editor.getByRole('button', {name: 'Show assistant window'}).click();
        await expectWindow(companionId);
        await expect(assistant.locator('#prompt-input')).toHaveValue('Trace the plugin startup flow');
        await switchTask(assistant, secondId);
        await expect(assistant.getByRole('button', {name: 'Context', exact: true})).toHaveAttribute('aria-current', 'page');
        await assistant.getByRole('button', {name: 'Conversation', exact: true}).click();
        await expect(assistant.locator('#prompt-input')).toHaveValue('Review SDK imports');
        await assistant.locator('#prompt-input').press('Control+k');
        const search = assistant.getByRole('combobox', {name: 'Find a task or command'});
        await search.fill('trace the plugin');
        await search.press('Enter');
        await expect(assistant.locator('#prompt-input')).toHaveValue('Trace the plugin startup flow');
        await expect(assistant.getByRole('button', {name: 'Submit', exact: true})).toBeInViewport();
        await expect(assistant.getByText('Agent guidance', {exact: true})).toBeHidden();
        await openTaskSection(assistant, 'Agent settings');
        await expect(assistant.getByText('Agent guidance', {exact: true})).toBeVisible();
        await assistant.getByRole('button', {name: 'Reset workspace conversation'}).click();
        const reset = assistant.getByRole('alertdialog', {name:'Reset workspace conversation?'});
        await expect(reset).toBeVisible();
        await expect(reset.getByRole('button',{name:'Cancel'})).toBeFocused();
        await expect(reset.getByRole('button',{name:'Reset conversation'})).toHaveAttribute('data-variant','danger');
        await expect(reset.locator('[data-fdo-icon="conversationReset"]')).toHaveCount(1);
        await assistant.screenshot({path:testInfo.outputPath('reset-conversation.png'),scale:'css',animations:'disabled'});
        expect(await editor.getByRole('alertdialog').count()).toBe(0);
        await assistant.getByRole('button', {name: 'Cancel', exact: true}).click();
        await expect(reset).toHaveCount(0);
        await assistant.getByRole('button', {name: 'Reset workspace conversation'}).click();
        await reset.getByRole('button', {name:'Cancel'}).press('Escape');
        await expect(reset).toHaveCount(0);
        await assistant.getByRole('button', {name: 'Conversation', exact: true}).click();
        await expect(assistant.locator('#prompt-input')).toHaveValue('Trace the plugin startup flow');
        await assistant.screenshot({path: testInfo.outputPath('assistant-window.png'), scale: 'css'});
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'about:blank').setContentSize(1020, 780);
        });
        await assistant.getByRole('button', {name: 'Show tasks'}).click();
        const sidebar = assistant.getByRole('complementary', {name: 'Assistant tasks'});
        await expect(sidebar.getByRole('button', {name: /Review SDK imports/})).toBeVisible();
        await assistant.getByLabel(appearance).selectOption('dark');
        await assistant.screenshot({path: testInfo.outputPath('task-workspace.png'), scale: 'css'});
        await assistant.getByLabel(appearance).selectOption('system');
        await sidebar.getByRole('button', {name: 'Create plugin'}).click();
        await expect(assistant.getByLabel('Plugin name')).toHaveValue('');
        await expect(assistant.getByLabel('What should it do?')).toHaveValue('');
        await expect(assistant.getByRole('button', {name: 'Preview guide'})).toBeDisabled();
        await sidebar.getByRole('button', {name: /Trace the plugin/}).click();
        const floatingDraft = assistant.locator('#prompt-input');
        await floatingDraft.fill('Edited in the floating window.');
        await floatingDraft.blur();
        await expect(floatingDraft).toHaveValue('Edited in the floating window.');
        // The source editor stays in its existing renderer and does not acquire
        // a second assistant instance or a duplicate prompt field.
        expect(await editor.locator('#prompt-input').count()).toBe(0);
        await expect(editor.getByRole('button', {name: 'Show assistant window'})).toBeVisible();
        await editor.getByRole('button', {name: /Return the assistant to the editor/}).click();
        await expect(prompt).toHaveValue('Edited in the floating window.');
        await prompt.blur();
        const secondWindow = app.waitForEvent('window');
        await editor.getByRole('button', {name: 'Open assistant window'}).click();
        const reopened = await secondWindow;
        await expect(reopened.locator('#prompt-input')).toHaveValue('Edited in the floating window.');
        // Exercise the second redock with a focused draft as well.
        await reopened.locator('#prompt-input').focus();
        await app.evaluate(({BrowserWindow}) => {
            const child = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'about:blank');
            child.close();
        });
        await expect(prompt).toHaveValue('Edited in the floating window.');
        // Keep a real IPC request open while moving the assistant back to its
        // tab. Only HTTP is simulated; the SDK, events and request state are real.
        await app.evaluate(() => {
            globalThis.__assistantWindowRequests = 0;
            globalThis.__taskStreams = [];
            const metadataFetch = globalThis.fetch;
            globalThis.fetch = async (url, init) => {
                if (!String(url).endsWith('/responses')) return metadataFetch(url, init);
                globalThis.__assistantWindowRequests += 1;
                return new Response(new ReadableStream({start(controller) {globalThis.__taskStreams.push(controller);}}),
                    {headers: {'content-type': 'text/event-stream'}});
            };
        });
        const thirdWindow = app.waitForEvent('window');
        await editor.getByRole('button', {name: 'Open assistant window'}).click();
        const working = await thirdWindow;
        await working.getByLabel(appearance).selectOption('dark');
        await working.getByLabel('Action', {exact: true}).selectOption('explain');
        // A short conversation fits above the compact composer. Use a long
        // request here to exercise scrolling underneath the floating monitor.
        await working.locator('#prompt-input').fill('Explain this plugin.\n' +
            Array.from({length: 64}, (_, i) => '- Check exported symbol ' + i).join('\n'));
        async function checkContrast(name) {
            const control = working.getByRole('button', {name, exact:true});
            for (const mode of ['light','dark']) {
                await working.getByLabel(appearance).selectOption(mode);
                await control.hover();
                await expect.poll(() => control.evaluate(element => element.getAnimations()
                    .some(animation => animation.playState === 'running' && 'transitionProperty' in animation))).toBe(false);
                await expect.poll(() => control.evaluate(button => {
                    const luminance = color => {
                        const ctx = document.createElement('canvas').getContext('2d');
                        ctx.fillStyle = color;
                        ctx.fillRect(0,0,1,1);
                        const rgb = Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).map(value => value / 255)
                            .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
                        return rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
                    };
                    const fg = luminance(getComputedStyle(button.querySelector('svg')).color);
                    const bg = luminance(getComputedStyle(button).backgroundColor);
                    return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
                })).toBeGreaterThan(3);
            }
        }
        await checkContrast('Submit');
        await working.getByRole('button', {name: 'Submit', exact: true}).click();
        await checkContrast('Stop');
        await expect.poll(() => app.evaluate(() => globalThis.__assistantWindowRequests)).toBe(1);
        await switchTask(working, secondId);
        await expect(working.locator('#prompt-input')).toHaveValue('Review SDK imports');
        await working.locator('#prompt-input').fill('Independent draft while the first request runs');
        await expect(working.getByRole('button', {name: 'Stop', exact: true})).toHaveCount(0);
        await expect(taskMonitor).toContainText('In progress 1');
        await editor.screenshot({path: testInfo.outputPath('task-monitor.png'), scale: 'css'});
        await taskMonitor.getByRole('button', {name: /Explain this plugin/}).click();
        const execution = working.getByRole('region', {name: 'Agent execution'});
        await expect(execution).toBeVisible();
        await expect(execution.getByRole('button', {name: 'Stop', exact: true})).toBeVisible();
        await working.getByRole('navigation', {name: 'Task sections'}).getByRole('button', {name: 'Conversation'}).click();
        await expect(working.getByTestId('ai-coding-request-progress')).toBeVisible();
        await expect(working.getByTestId('ai-coding-request-progress')).toBeInViewport();
        // Only the conversation scrolls. Detailed logs are available in Agent execution.
        await expect(working.getByTestId('ai-coding-request-progress').getByRole('progressbar')).toBeVisible();
        const monitor = working.getByTestId('ai-coding-request-progress');
        await expect(working.locator('#prompt-input')).toBeHidden();
        await expect(working.getByRole('button', {name: 'View progress'})).toHaveCount(0);
        const bottomGap = () => monitor.evaluate(element => {
            const panel = element.previousElementSibling;
            return panel.scrollHeight - panel.clientHeight - panel.scrollTop;
        });
        await expect.poll(bottomGap).toBeLessThanOrEqual(1);
        const beforeScroll = await monitor.boundingBox();
        const surface = await monitor.evaluate(element => {
            const scroll = element.previousElementSibling;
            scroll.scrollTop = scroll.scrollHeight;
            return {background: getComputedStyle(element).backgroundColor, scrollTop: scroll.scrollTop};
        });
        expect(surface.background).toBe('rgb(29, 33, 40)');
        expect(surface.scrollTop).toBeGreaterThan(0);
        const afterScroll = await monitor.boundingBox();
        expect(afterScroll.y).toBeCloseTo(beforeScroll.y, 0);
        await working.screenshot({path: testInfo.outputPath('execution-monitor-scrolled.png')});
        await working.getByLabel(appearance).selectOption('light');
        expect(await monitor.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(255, 255, 255)');
        await working.screenshot({path: testInfo.outputPath('execution-monitor-light.png')});
        await working.getByLabel(appearance).selectOption('dark');
        expect(await nativeSource()).toBe('system');
        const checkMonitor = async () => {
            await expect(monitor.getByRole('list', {name: 'Coding activity'})).toHaveCount(0);
            expect(await monitor.evaluate(element => [element, ...element.querySelectorAll('*')].every(node =>
                !['scroll', 'auto'].includes(getComputedStyle(node).overflowY) || node.scrollHeight <= node.clientHeight
            ))).toBe(true);
            await expect(working.getByRole('button', {name: 'Stop', exact: true})).toBeInViewport();
        };
        await checkMonitor();
        const checkWorkingHover = async (page, surface) => {
            const control = page.getByRole('button', {name: 'Jump to latest', exact: true});
            const dots = page.getByRole('status', {name: 'Agent working'});
            const arrow = control.locator('svg');
            await page.mouse.move(2, 2);
            await expect(dots).toHaveCSS('opacity', '1');
            await expect(arrow).toHaveCSS('visibility', 'hidden');
            const bounds = await control.boundingBox();
            const panel = page.locator('[data-assistant-thread]:visible');
            const before = await panel.evaluate(el => el.scrollTop);
            // Locator.hover scrolls a sticky target into the panel's 16px scroll
            // padding. Move the pointer directly to exercise real hover alone.
            await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            await expect(arrow).toBeVisible();
            await expect(dots).toHaveCSS('opacity', '0');
            expect(await control.boundingBox()).toEqual(bounds);
            await page.screenshot({path:testInfo.outputPath(surface + '-hover.png'),scale:'css'});
            await page.mouse.move(2, 2);
            await expect(dots).toHaveCSS('opacity', '1');
            await expect(arrow).toHaveCSS('visibility', 'hidden');
            await page.screenshot({path:testInfo.outputPath(surface + '-dots.png'),scale:'css'});
            expect(await panel.evaluate(el => el.scrollTop)).toBe(before);
        };
        const expectCaughtUp = async page => {
            await expect(page.getByRole('button',{name:'Jump to latest',exact:true})).toHaveCount(0);
            await expect(page.getByRole('status',{name:'Agent working'})).toHaveCount(0);
        };
        await expectCaughtUp(working);
        await monitor.evaluate(element => { element.previousElementSibling.scrollTop = 120; });
        await checkWorkingHover(working, 'companion');
        await monitor.getByRole('button', {name: 'View execution details'}).click();
        await expect(execution).toBeVisible();
        await working.getByRole('button', {name: 'Back to conversation', exact: true}).click();
        await expect(monitor).toBeVisible();
        await expect.poll(() => monitor.evaluate(element => element.previousElementSibling.scrollTop)).toBe(120);
        await working.getByRole('button', {name: 'Jump to latest', exact: true}).click();
        await expect.poll(bottomGap).toBeLessThanOrEqual(1);
        await working.mouse.move(2, 2);
        await expectCaughtUp(working);
        await app.evaluate(({BrowserWindow}) => {
            BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'about:blank').setContentSize(360, 500);
        });
        await checkMonitor();
        await working.screenshot({path: testInfo.outputPath('execution-monitor-narrow.png'), scale: 'css'});
        await expect.poll(async () => monitor.evaluate(element => {
            const panel = element.parentElement.getBoundingClientRect();
            const bounds = element.getBoundingClientRect();
            const composer = element.nextElementSibling.getBoundingClientRect();
            const transcript = element.previousElementSibling.getBoundingClientRect();
            return transcript.height > 0 && transcript.bottom <= bounds.top && bounds.right <= panel.right &&
                bounds.bottom <= composer.top && bounds.width <= panel.width && bounds.height <= panel.height;
        })).toBe(true);
        await expect(editor.getByRole('dialog', {name: 'AI Coding Assistant status'})).toHaveCount(0);
        await working.getByRole('button', {name: 'Return to editor'}).click();
        await expect(editor.getByRole('button', {name: 'Stop', exact: true})).toBeVisible();
        await expect(editor.getByRole('dialog', {name: 'AI Coding Assistant status'}).getByRole('list', {name: 'Coding activity'})).toBeVisible();
        const reply = (index, text) => app.evaluate((_, {index, text}) => {
            const events = [{type: 'response.output_text.delta', delta: text}, {type: 'response.completed', response: {
                status: 'completed', output: [{type: 'message', content: [{type: 'output_text', text}]}],
                usage: {input_tokens: 1, output_tokens: 1, total_tokens: 2},
            }}];
            const stream = globalThis.__taskStreams[index];
            stream.enqueue(new TextEncoder().encode(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')));
            stream.close();
        }, {index, text});
        const longReply = Array.from({length: 60}, (_, i) => '- Verified export ' + i).join('\n') + '\n\n';
        await reply(0, longReply + 'Fixture response survived moving the assistant.');
        await expect(editor.getByTestId('ai-coding-response')).toContainText('Fixture response survived moving the assistant.');
        const transcript = editor.locator('[data-assistant-thread]');
        await expect.poll(() => transcript.evaluate(panel => panel.scrollHeight - panel.scrollTop - panel.clientHeight)).toBeLessThanOrEqual(1);
        const hint = editor.getByRole('button', {name: 'Insert suggested message'});
        await expect(hint).toBeVisible();
        await expect(prompt).toHaveValue('');
        const suggestion = await prompt.getAttribute('placeholder');
        const activity = editor.getByRole('dialog', {name: 'AI Coding Assistant status'});
        if (await activity.isVisible()) await activity.getByRole('button', {name: /Close .* status/}).click();
        await expect(activity).toBeHidden();
        const send = editor.getByRole('button', {name:'Submit', exact:true});
        await expect(send).toBeDisabled();
        await expect.poll(async () => {
            const box = await hint.boundingBox();
            return (await send.boundingBox()).y - (box.y + box.height);
        }).toBeGreaterThanOrEqual(6);
        await prompt.focus();
        await prompt.press('Tab');
        await expect(hint).toBeFocused();
        await hint.press('Shift+Tab');
        await expect(prompt).toBeFocused();
        await editor.screenshot({path: testInfo.outputPath('suggested-message.png'), scale: 'css', animations: 'disabled'});
        await prompt.press('Enter');
        await prompt.press('ArrowRight');
        await expect(prompt).toHaveValue(suggestion);
        await expect(hint).toHaveCount(0);
        await switchTask(editor, secondId);
        await expect(prompt).toHaveValue('Independent draft while the first request runs');
        await expect(editor.getByTestId('ai-coding-response')).toHaveCount(0);
        await switchTask(editor, 'workspace');
        expect(await app.evaluate(() => globalThis.__assistantWindowRequests)).toBe(1);
        // Run two independent reads. Stopping the foreground task must leave
        // the background stream and its conversation intact.
        await prompt.fill('Explain the entry point.');
        await editor.getByRole('button', {name: /^(Submit|Continue Thread)$/}).click();
        await expect.poll(() => app.evaluate(() => globalThis.__assistantWindowRequests)).toBe(2);
        await switchTask(editor, secondId);
        await editor.getByLabel('Action', {exact: true}).selectOption('explain');
        await editor.getByRole('button', {name: 'Submit', exact: true}).click();
        await expect.poll(() => app.evaluate(() => globalThis.__assistantWindowRequests)).toBe(3);
        // A short running conversation must leave its action row unobstructed.
        await expectCaughtUp(editor);
        await editor.screenshot({path:testInfo.outputPath('short-running-task.png'),scale:'css'});
        await editor.getByRole('button', {name: 'Stop', exact: true}).click();
        await expect(editor.getByRole('button', {name: 'Stop', exact: true})).toHaveCount(0);
        await switchTask(editor, 'workspace');
        await expect(editor.getByRole('button', {name: 'Stop', exact: true})).toBeVisible();
        await expect.poll(() => transcript.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThanOrEqual(1);
        await expectCaughtUp(editor);
        await transcript.evaluate(panel => { panel.scrollTop = 100; });
        const jump = editor.getByRole('button', {name: 'Jump to latest', exact: true});
        await expect(jump).toBeInViewport();
        await checkWorkingHover(editor, 'editor');
        await editor.screenshot({path:testInfo.outputPath('jump-to-latest.png'),scale:'css'});
        await reply(1, longReply + 'The entry point is intact.');
        await expect(editor.getByTestId('ai-coding-response')).toContainText('The entry point is intact.');
        await expect.poll(() => transcript.evaluate(panel => panel.scrollTop)).toBe(100);
        await expect(jump).toBeInViewport();
        await expect(jump.locator('svg')).toBeVisible();
        await expect(editor.getByRole('status', {name:'Agent working'})).toHaveCount(0);
        await jump.press('Enter');
        await expectCaughtUp(editor);
        await expect(hint).toBeVisible();
        const followUpWindow = app.waitForEvent('window');
        await editor.getByRole('button', {name: 'Open assistant window'}).click();
        const followUp = await followUpWindow;
        const detachedPrompt = followUp.locator('#prompt-input');
        await expect(detachedPrompt).toHaveValue('');
        await expect(followUp.getByRole('button', {name: 'Insert suggested message'})).toBeVisible();
        await followUp.screenshot({path: testInfo.outputPath('suggested-message-window.png'), scale: 'css'});
        await detachedPrompt.press('Escape');
        await expect(followUp.getByRole('button', {name: 'Insert suggested message'})).toHaveCount(0);
        await followUp.getByRole('button', {name: 'Return to editor'}).click();
        await expect(hint).toHaveCount(0);
        await expect(prompt).toHaveValue('');
        expect(await app.evaluate(() => globalThis.__assistantWindowRequests)).toBe(3);
        await expect.poll(() => transcript.evaluate(panel => panel.scrollHeight - panel.scrollTop - panel.clientHeight)).toBeLessThanOrEqual(1);
        await switchTask(editor, secondId);
        await expect(editor.getByTestId('ai-coding-response')).toHaveCount(0);
    } finally {await closeElectronApp(app);}
});
