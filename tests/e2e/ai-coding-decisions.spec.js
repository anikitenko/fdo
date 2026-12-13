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
                event.sender.send('ai-coding-agent:on_off:stream-delta', {
                    requestId, decisionId:'batch', type:'developer-decision', questions:[
                        {question:'When should the connection start?',options:['On demand','At startup','On a schedule']},
                        {question:'How long should it stay connected?',options:['Until disconnected','One hour','Eight hours']},
                    ],
                });
            }));
            handle('ai-coding-agent:answer-decision', (_event, data) => {
                globalThis.submissions.push(data.answers);
                globalThis.finishDecision({success:true,requestId:data.requestId,content:'Answers received.'});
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
        await page.getByRole('tab',{name:'AI Coding Agent',exact:true}).click();
        await page.locator('#action-select').selectOption('explain');
        const ask = async () => {
            await page.locator('#prompt-input').fill('Explain the connection behavior.');
            await page.getByRole('button',{name:'Submit',exact:true}).click();
            await expect(page.getByText('Question 1 of 2')).toBeVisible({timeout:10000});
        };
        await ask();
        const dialog = page.getByRole('dialog').filter({hasText:'When should the connection start?'});
        await expect(dialog.getByText('Recommended',{exact:true})).toHaveCount(1);
        await dialog.screenshot({path:testInfo.outputPath('question.png')});
        await page.keyboard.press('2');
        await expect(page.getByText('Question 2 of 2')).toBeVisible();
        await page.keyboard.press('4');
        const input = page.getByPlaceholder('Your answer...');
        await expect(input).toBeFocused();
        await page.keyboard.type('24 hours');
        await page.keyboard.press('Enter');
        await expect(dialog.getByText('At startup',{exact:true})).toBeVisible();
        await expect(dialog.getByText('24 hours',{exact:true})).toBeVisible();
        await dialog.getByText('Edit',{exact:true}).first().click();
        await dialog.getByRole('button',{name:/On demand/}).click();
        await expect(dialog.getByText('On demand',{exact:true})).toBeVisible();
        await dialog.screenshot({path:testInfo.outputPath('summary.png')});
        expect(await app.evaluate(() => globalThis.submissions)).toEqual([]);
        await dialog.getByRole('button',{name:'Submit answers'}).click();
        await expect(dialog).toBeHidden();
        await ask();
        await page.keyboard.press('1');
        await expect(page.getByText('Question 2 of 2')).toBeVisible();
        await page.keyboard.press('3');
        await expect(dialog.getByText('Eight hours',{exact:true})).toBeVisible();
        await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
        await expect(dialog).toBeHidden();
        expect(await app.evaluate(() => globalThis.submissions)).toEqual([['On demand','24 hours']]);
        const errors = (await page.consoleMessages()).filter(message => message.type() === 'error');
        expect((await page.pageErrors()).map(error => error.stack || error.message)).toEqual([]);
        expect(errors.map(message => message.text().slice(0,500))).toEqual([]);
    } finally {
        for (const error of await page.pageErrors()) console.error(error);
        await closeElectronApp(app);
    }
});
