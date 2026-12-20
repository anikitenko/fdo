const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');

test('developer questions wait for explicit submission and support editing and cancellation', async ({}, testInfo) => {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir:true});
    const page = await app.firstWindow();
    try {
        await app.evaluate(({ipcMain}) => {
            const handle = (channel, handler) => {
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, handler);
            };
            globalThis.submissions = [];
            handle('settings:ai_assistants:get', () => [{id:'test',name:'Decision fixture',provider:'openai',
                model:'fixture',purpose:'coding',default:true,apiKey:'fixture'}]);
            handle('ai-coding-agent:explain-code', (event,{requestId}) => new Promise(resolve => {
                globalThis.finishDecision = resolve;
                globalThis.reportGeneration = () => event.sender.send('ai-coding-agent:on_off:stream-delta', {
                    requestId, type:'stage', label:'Generating file 2 of 2: /connection.ts',
                    estimate:{path:'/connection.ts', index:2, total:2}, content:'',
                });
                if (!globalThis.submissions.length) globalThis.reportGeneration();
                globalThis.beginRepair = () => {
                    event.sender.send('ai-coding-agent:on_off:stream-delta', {
                        requestId, type:'estimate-complete', path:'/connection.ts',
                    });
                    event.sender.send('ai-coding-agent:on_off:stream-delta', {
                        requestId, type:'stage', label:'Generating file 1 of 1: /connection.ts',
                        estimate:{path:'/connection.ts', index:1, total:1, repair:true}, content:'',
                    });
                };
                globalThis.completeGeneration = () => {
                    event.sender.send('ai-coding-agent:on_off:stream-delta', {
                        requestId, type:'estimate-complete', path:'/connection.ts',
                    });
                    resolve({success:true,requestId,content:'Answers received.'});
                };
                event.sender.send('ai-coding-agent:on_off:stream-delta', {
                    requestId, decisionId:'batch', type:'developer-decision', questions:[
                        {question:'When should the connection start?',options:['On demand','At startup','On a schedule']},
                        {question:'How long should it stay connected?',options:['Until disconnected','One hour','Eight hours']},
                    ],
                });
            }));
            handle('ai-coding-agent:answer-decision', (_event, data) => {
                globalThis.submissions.push(data.answers);
                if (globalThis.submissions.length === 2) {
                    globalThis.finishDecision({success:false,requestId:data.requestId,error:'Validation failed. '.repeat(180)});
                }
                return {success:true};
            });
            handle('ai-coding-agent:cancel-request', () => {
                globalThis.finishDecision({success:false,cancelled:true});
                return {success:true};
            });
        });
        await openEditorWithMockedIPC(app,{__useRealAssistants:true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts'));
        await page.waitForFunction(() => window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.evaluate(() => {
            window.__editorTestApi.createFile('/index.ts', 'export const value = 1;');
            window.__editorTestApi.setEditorPosition(1, 1);
        });
        await page.getByRole('tab',{name:'AI Coding Assistant',exact:true}).click({modifiers: ['Shift']});
        await page.locator('#action-select').selectOption('explain');
        const appearance = page.getByLabel('AI Coding Assistant appearance');
        const editorTheme = await page.evaluate(() => document.body.className);
        await appearance.selectOption('dark');
        const ask = async () => {
            await page.locator('#prompt-input').fill('Explain the connection behavior.');
            await page.getByRole('button',{name:'Submit',exact:true}).click();
            await expect(page.getByText('Question 1 of 2')).toBeVisible({timeout:10000});
        };
        await ask();
        const dialog = page.getByRole('dialog').filter({hasText:'When should the connection start?'});
        // The provider supplied choices without a recommendation.
        await expect(dialog.getByText('Recommended', {exact: true})).toHaveCount(0);
        for (const option of ['On demand', 'At startup', 'On a schedule']) {
            await expect(dialog.getByRole('button', {name: new RegExp(option)})).toBeEnabled();
        }
        await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuetext','1 of 2 files complete, 1 remaining');
        await dialog.screenshot({path:testInfo.outputPath('question.png')});
        await page.keyboard.press('2');
        await expect(page.getByText('Question 2 of 2')).toBeVisible();
        await page.keyboard.press('4');
        const input = page.getByPlaceholder('Your answer...');
        await expect(input).toBeVisible();
        expect(await input.evaluate(field => {
            const style = getComputedStyle(field);
            return Math.min(parseFloat(style.paddingInlineStart), parseFloat(style.paddingInlineEnd)) >= 10 &&
                Math.min(parseFloat(style.paddingBlockStart), parseFloat(style.paddingBlockEnd)) >= 8;
        })).toBe(true);
        await expect(input).toBeFocused();
        await page.keyboard.type('24 hours');
        await page.keyboard.press('Enter');
        await expect(dialog.getByText('At startup',{exact:true})).toBeVisible();
        await expect(dialog.getByText('24 hours',{exact:true})).toBeVisible();
        await dialog.getByText('Edit',{exact:true}).first().click();
        await dialog.getByRole('button',{name:/On demand/}).click();
        await expect(dialog.getByText('On demand',{exact:true})).toBeVisible();
        const review = dialog.getByLabel('Answer summary');
        await expect(review.locator('[data-speaker=assistant]')).toHaveCount(2);
        await expect(review.locator('[data-speaker=user]')).toHaveCount(2);
        await expect(review.locator('[data-fdo-trigger]')).toHaveCount(0);
        await dialog.screenshot({path:testInfo.outputPath('summary.png')});
        expect(await app.evaluate(() => globalThis.submissions)).toEqual([]);
        await dialog.getByRole('button',{name:'Submit answers'}).click();
        await expect(dialog).toBeHidden();
        const activity = page.getByTestId('ai-agent-status-popover');
        const trigger = page.getByTestId('ai-agent-status-trigger');
        await expect(trigger).toBeEnabled();
        expect(await trigger.evaluate(button => button.closest('[role=tablist]') === null)).toBe(true);
        if (!(await activity.isVisible())) await trigger.click();
        const palette = async (theme, background, ink) => {
            await expect(activity).toHaveAttribute('data-bp-color-scheme', theme);
            await expect.poll(() => activity.evaluate(el => {
                const style = getComputedStyle(el);
                return [style.backgroundColor, style.color];
            })).toEqual([background, ink]);
            await expect.poll(() => activity.getByRole('list', {name:'Coding activity'}).evaluate(list =>
                getComputedStyle(list.querySelector('[data-fdo-trigger] [data-speaker=assistant]')).color)).toBe(ink);
            const exchange = activity.locator('[data-fdo-disclosure=message][data-expanded=true]').first();
            await expect(exchange.locator('[data-speaker=user]')).toBeVisible();
            const tones = await exchange.locator('[data-speaker] strong').evaluateAll(labels =>
                labels.map(label => getComputedStyle(label).color));
            expect(tones).toEqual(theme === 'dark'
                ? ['rgb(97, 228, 196)', 'rgb(182, 154, 249)']
                : ['rgb(0, 110, 97)', 'rgb(113, 80, 191)']);
            expect(await page.evaluate(() => document.body.className)).toBe(editorTheme);
            expect(await activity.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        };
        const history = page.getByTestId('ai-conversation-history');
        await expect(history.locator('[data-speaker=assistant]').filter({hasText:'When should'})).toHaveCount(1);
        await expect(history.locator('[data-speaker=user]').filter({hasText:'24 hours'})).toHaveCount(1);
        await expect(activity.getByText('Live activity', {exact:true})).toBeVisible();
        await expect(activity.getByText('Running', {exact:true})).toBeVisible();
        await expect(history.getByText('Explain the connection behavior.', {exact:true})).toBeVisible();
        const taskHeading = page.getByRole('heading', {name:'Explain the connection behavior', exact:true});
        await expect(activity.getByText(await taskHeading.innerText(), {exact:true})).toBeVisible();
        const meter = activity.getByRole('progressbar', {name:'File generation progress'});
        await expect(meter).toHaveAttribute('aria-valuetext','1 of 2 files complete, 1 remaining');
        // React remounts effects in development. A leaked stream listener
        // would record every question a second time in the activity panel.
        const firstQuestion = activity.locator('[data-fdo-trigger]').filter({hasText:'When should'});
        await expect(firstQuestion).toHaveCount(1);
        await expect(activity.locator('details, summary')).toHaveCount(0);
        await expect(firstQuestion).toHaveAttribute('aria-expanded', 'false');
        await firstQuestion.press('Enter');
        await expect(activity.getByText('On demand', {exact:true})).toBeVisible();
        await firstQuestion.press('Space');
        await expect(activity.getByText('On demand', {exact:true})).toBeHidden();
        await firstQuestion.click();
        await palette('dark', 'rgb(23, 26, 31)', 'rgb(236, 240, 246)');
        await expect(activity.locator('[data-fdo-disclosure=message][data-expanded=true]').filter({hasText:'On demand'})).toBeVisible();
        await expect(activity.getByText(/On demand/)).toBeInViewport({ratio:0.95});
        await activity.screenshot({path:testInfo.outputPath('live-progress.png'),animations:'disabled'});
        await app.evaluate(() => globalThis.beginRepair());
        await expect(activity.getByText('Repairing file 1 of 1',{exact:true})).toBeVisible();
        await expect(meter).toHaveAttribute('aria-valuetext','2 of 2 files complete, 0 remaining');
        await app.evaluate(() => globalThis.completeGeneration());
        await expect(activity.getByText('Last request activity')).toBeVisible();
        await activity.getByRole('button',{name:'Close AI Coding Assistant status'}).click();
        await expect(activity).toBeHidden();
        await page.getByRole('button',{name:'Reopen Live activity'}).press('Enter');
        await expect(activity.getByRole('button',{name:'Close AI Coding Assistant status'})).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(activity).toBeHidden();
        await expect(trigger).toBeFocused();
        await trigger.click();
        await expect(meter).toHaveAttribute('aria-valuetext','2 of 2 files complete, 0 remaining');
        await activity.locator('[data-fdo-trigger]').filter({hasText:'How long'}).click();
        await expect(activity.getByText(/24 hours/)).toBeVisible();
        await expect(activity.locator('input, textarea, [contenteditable=true]')).toHaveCount(0);
        await expect(activity.getByText(/24 hours/)).toBeInViewport({ratio:0.95});
        await appearance.selectOption('light');
        await palette('light', 'rgb(255, 255, 255)', 'rgb(24, 34, 46)');
        await expect(activity.locator('[data-fdo-disclosure=message][data-expanded=true]').filter({hasText:'24 hours'})).toBeVisible();
        await activity.screenshot({path:testInfo.outputPath('history.png'),animations:'disabled'});
        await appearance.selectOption('system');
        const isDark = await app.evaluate(({nativeTheme}) => nativeTheme.shouldUseDarkColors);
        await expect(activity).toHaveAttribute('data-bp-color-scheme', isDark ? 'dark' : 'light');
        await appearance.selectOption('dark');
        await activity.getByRole('button',{name:'Close AI Coding Assistant status'}).click();
        await ask();
        await page.keyboard.press('1');
        await expect(page.getByText('Question 2 of 2')).toBeVisible();
        await page.keyboard.press('3');
        await expect(dialog.getByText('Eight hours',{exact:true})).toBeVisible();
        await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
        await expect(dialog).toBeHidden();
        await page.getByRole('button',{name:'Reopen Live activity'}).click();
        await expect(activity.getByText('Unanswered')).toHaveCount(2);
        await expect(activity.getByText(/24 hours/)).toHaveCount(0);
        await expect(meter).toHaveCount(0);
        expect(await app.evaluate(() => globalThis.submissions)).toEqual([['On demand','24 hours']]);
        await activity.getByRole('button',{name:'Close AI Coding Assistant status'}).click();
        await ask();
        await page.keyboard.press('2');
        await page.keyboard.press('1');
        await dialog.getByRole('button',{name:'Submit answers'}).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByRole('button',{name:'Reopen Live activity'})).toBeEnabled();
        if (!(await activity.isVisible())) await trigger.click();
        await expect(activity.getByText(/Validation failed/).first()).toBeVisible();
        await activity.locator('[data-fdo-trigger]').filter({hasText:'When should'}).click();
        await expect(activity.getByText(/At startup/)).toBeInViewport({ratio:0.95});
        await expect(activity.getByText('Needs attention', {exact:true}).first()).toBeVisible();
        await expect(activity.getByRole('button', {name:'Close AI Coding Assistant status'})).toBeInViewport();
        await activity.screenshot({path:testInfo.outputPath('long-error.png'),animations:'disabled'});
        const errors = (await page.consoleMessages()).filter(message => message.type() === 'error');
        expect((await page.pageErrors()).map(error => error.stack || error.message)).toEqual([]);
        // The third request deliberately returned one long validation failure.
        expect(errors.map(message => message.text())).toEqual([
            expect.stringMatching(/^\[AI Coding Agent\] Error in result (Validation failed\.\s*)+$/),
        ]);
    } finally {
        for (const error of await page.pageErrors()) console.error(error);
        await closeElectronApp(app);
    }
});

test('a delayed question leaves Monaco typing alone until the assistant is visible, then one answer continues the task', async () => {
    const app = await launchElectronApp(electron, {isolatedUserDataDir:true});
    const page = await app.firstWindow();
    try {
        await app.evaluate(({ipcMain}) => {
            function handle(channel, fn) {
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, fn);
            }
            globalThis.singleAnswers = [];
            handle('settings:ai_assistants:get', () => [{id:'test',name:'Fixture',provider:'openai',
                model:'fixture',purpose:'coding',default:true,apiKey:'fixture'}]);
            handle('ai-coding-agent:explain-code', (event,{requestId}) => new Promise(resolve => {
                globalThis.finishSingle = resolve;
                globalThis.askSingle = () => event.sender.send('ai-coding-agent:on_off:stream-delta', {
                    requestId,decisionId:'single',type:'developer-decision',
                    questions:[{question:'How should I explain this?',options:['Briefly','In detail','Show a diagram']}],
                });
            }));
            handle('ai-coding-agent:answer-decision', (_event, data) => {
                globalThis.singleAnswers.push(data.answers);
                globalThis.finishSingle({success:true,requestId:data.requestId,content:'Completed.'});
                return {success:true};
            });
        });
        await openEditorWithMockedIPC(app,{__useRealAssistants:true});
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts'));
        await page.waitForFunction(() => window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.evaluate(() => {
            window.__editorTestApi.createFile('/index.ts','export const value = 1;');
            window.__editorTestApi.setEditorPosition(1, 1);
        });
        await page.getByRole('tab',{name:'AI Coding Assistant',exact:true}).click({modifiers: ['Shift']});
        await page.locator('#action-select').selectOption('explain');
        await page.locator('#prompt-input').fill('Explain this code.');
        await page.getByRole('button',{name:'Submit',exact:true}).click();
        await expect.poll(() => app.evaluate(() => typeof globalThis.askSingle)).toBe('function');
        const problems = page.getByRole('tab', {name: /Problems/});
        await problems.press('Enter');
        await expect(problems).toHaveAttribute('aria-selected', 'true');
        await page.evaluate(() => window.__editorTestApi.setEditorPosition(1, 'export const value = '.length + 1));
        const inMonaco = () => page.evaluate(() => !!document.activeElement?.closest('.monaco-editor'));
        await expect.poll(inMonaco).toBe(true);
        await app.evaluate(() => globalThis.askSingle());
        const assistant = page.getByRole('tab', {name: /AI Coding Assistant/});
        await expect(assistant).toContainText('Needs you (1)');
        const dialog = page.getByRole('dialog').filter({hasText:'How should I explain this?'});
        await expect(dialog).toHaveCount(0);
        await expect(problems).toHaveAttribute('aria-selected', 'true');
        expect(await inMonaco()).toBe(true);
        await page.keyboard.press('1');
        await expect.poll(() => page.evaluate(() => window.__editorTestApi.getFileContent('/index.ts')))
            .toBe('export const value = 11;');
        expect(await app.evaluate(() => globalThis.singleAnswers)).toEqual([]);
        await assistant.click({modifiers: ['Shift']});
        await expect(dialog.getByRole('heading', {name: 'How should I explain this?'})).toBeFocused();
        await page.keyboard.press('2');
        await expect(page.getByRole('button',{name:'Submit answers'})).toHaveCount(0);
        await expect(dialog).toBeHidden();
        expect(await app.evaluate(() => globalThis.singleAnswers)).toEqual([['In detail']]);
    } finally { await closeElectronApp(app); }
});
