const {test, expect, _electron: electron} = require('@playwright/test');
const {zipSync, strToU8} = require('fflate');
const {launchElectronApp, closeElectronApp, openEditorWithMockedIPC} = require('./helpers/electronApp');
const button = (page,name) => page.getByRole('button',{name,exact:true});

function samplePDF() {
    const commands = 'BT /F1 16 Tf 10 45 Td (PDF fixture 87241) Tj ET\n';
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 210 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length '+commands.length+' >>\nstream\n'+commands+'endstream'];
    let text = '%PDF-1.4\n', table = 'xref\n0 6\n0000000000 65535 f \n';
    objects.forEach((obj,i) => {
        table += String(text.length).padStart(10,'0')+' 00000 n \n';
        text += (i+1)+' 0 obj\n'+obj+'\nendobj\n';
    });
    return Buffer.from(text+table+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+text.length+'\n%%EOF\n');
}
async function editor(app, small = false) {
    await app.evaluate((_, small) => {
        globalThis.sent = [];
        globalThis.fetch = async (url, init) => {
            const path = String(url);
            if (path.endsWith('/auth/key')) return Response.json({data:{}});
            if (path.endsWith('/models')) return Response.json({data:[
                ['openrouter/free',200000,true],['sample/small:free',small ? 4096 : 65536,true],
                ['sample/vision:free',65536,true],['sample/text:free',32768,false],
            ].map(([id,context_length,image])=>({id,context_length,pricing:{prompt:'0',completion:'0'},
                architecture:{input_modalities:image?['text','image']:['text']}}))});
            if (!path.endsWith('/chat/completions')) throw Error('Unexpected network');
            const body = JSON.parse(init.body);
            globalThis.sent.push(body);
            const event = {model:body.model,choices:[{delta:{content:'Completed attachment test'},finish_reason:'stop'}]};
            return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
        };
    }, small);
    await (await app.firstWindow()).evaluate(()=>window.electron.settings.ai.addAssistant({
        provider:'openrouter',default:true,name:'Free router',purpose:'coding',model:'openrouter/free',apiKey:'fixture'}));
    const page = await openEditorWithMockedIPC(app,{__useRealAssistants:true});
    page.setDefaultTimeout(8000);
    page.rendererErrors = [];
    page.on('pageerror',error=>page.rendererErrors.push(error.message));
    await page.waitForFunction(()=>window.__editorTestApi?.getState().initWorkspace);
    await page.getByRole('tab',{name:'AI Coding Assistant'}).click({modifiers:['Shift']});
    await page.getByLabel('Action',{exact:true}).selectOption('explain');
    await page.locator('#prompt-input').fill('Explain the provided evidence.');
    return page;
}

test('prepare documents and captions locally, preview and send text only', async ({},info) => {
    const app = await launchElectronApp(electron,{isolatedUserDataDir:true,env:{FDO_E2E_CODING_MAX_OUTPUT_TOKENS:'8192'}});
    try {
        const page = await editor(app);
        const files = page.getByLabel('Choose message attachments');
        await files.setInputFiles([{name:'receipt.pdf',mimeType:'application/pdf',buffer:samplePDF()},
            {name:'review.docx',mimeType:'application/zip',buffer:Buffer.from(zipSync({
                'word/document.xml':strToU8('<w:document xmlns:w="urn:word"><w:p><w:r><w:t>Office 39471</w:t></w:r></w:p></w:document>'),
                'private.txt':strToU8('EXCLUDED') }))},
            {name:'notes.odt',mimeType:'application/vnd.oasis.opendocument.text',buffer:Buffer.from(zipSync({
                'content.xml':strToU8('<doc xmlns:text="urn:text"><text:p>ODT fixture 1492</text:p></doc>')}))},
            {name:'brief.wav',mimeType:'audio/wav',buffer:Buffer.from('EXCLUDED RAW AUDIO')},
            {name:'brief.vtt',mimeType:'text/vtt',buffer:Buffer.from('WEBVTT\n\n00:01.000 --> 00:02.000\nCaption 7854')}]);
        await expect(button(page,'Extract text')).toHaveAttribute('aria-pressed','true');
        await button(page,'Add to draft').click();
        expect(page.rendererErrors).toEqual([]);
        await expect(button(page,'Remove receipt.pdf.txt')).toBeVisible({timeout:12000});
        expect(page.rendererErrors).toEqual([]);
        await button(page,'Preview request').click();
        const preview = page.getByRole('region',{name:'Request preview'});
        await expect(preview).toContainText('PDF fixture 87241');
        await expect(preview).toContainText('Office 39471');
        await expect(preview).toContainText('Caption 7854');
        await expect(preview).toContainText('Variable capacity');
        await page.screenshot({path:info.outputPath('local-preview.png'),scale:'css'});
        await button(page,'Back to draft').click();
        await button(page,'Submit').click();
        await expect(page.getByTestId('ai-coding-response')).toHaveText('Completed attachment test');
        const wire = await app.evaluate(()=>JSON.stringify(globalThis.sent));
        for (const value of ['PDF fixture 87241','Office 39471','ODT fixture 1492','Caption 7854']) expect(wire).toContain(value);
        expect(wire).not.toMatch(/EXCLUDED|base64,|input_file|audio_url/);
        await expect(page.getByRole('group',{name:'Message references',exact:true})).toHaveCount(0);
        expect(page.rendererErrors).toEqual([]);
    } finally {await closeElectronApp(app);}
});

test('a task-only free vision choice filters candidates and preserves a rendered page across docking', async ({},info) => {
    const app = await launchElectronApp(electron,{isolatedUserDataDir:true,env:{FDO_E2E_CODING_MAX_OUTPUT_TOKENS:'8192'}});
    try {
        const page = await editor(app,true);
        const saved = await page.evaluate(async () => (await window.electron.settings.ai.getAssistants())[0]);
        const checked = await page.evaluate(({id, model, provider}) =>
            window.electron.settings.ai.getInputCapabilities({id, model, provider}), saved);
        expect(checked).toMatchObject({provider:'openrouter', imageSupport:'supported', routerCeiling:200000});
        expect(checked).not.toHaveProperty('apiKey');
        await expect(page.evaluate(({id, provider}) =>
            window.electron.settings.ai.getInputCapabilities({id, provider, model:'changed'}), saved)).rejects.toThrow(/Assistant changed/);
        await page.getByLabel('Choose message attachments').setInputFiles(
            {name:'sample.pdf',mimeType:'application/pdf',buffer:samplePDF()});
        await button(page,'Page image').click();
        await button(page,'Add to draft').click();
        expect(page.rendererErrors).toEqual([]);
        await expect(button(page,'Remove sample.pdf · Page 1')).toBeVisible({timeout:12000});
        expect(page.rendererErrors).toEqual([]);
        const opened = app.waitForEvent('window');
        await button(page,'Open assistant window').click();
        const win = await opened;
        win.on('pageerror', error=>page.rendererErrors.push(error.message));
        await button(win,'Preview request').click();
        await button(win,'Review compatible models').click();
        const list = win.getByLabel('Task destination',{exact:true});
        await expect(list).toContainText('sample/vision:free');
        await expect(list).not.toContainText('sample/text:free');
        await expect(list).not.toContainText('sample/small:free');
        await list.selectOption({index:1});
        await expect(button(win,'Use for this task')).toBeInViewport();
        await win.screenshot({path:info.outputPath('models.png'),scale:'css'});
        await button(win,'Use for this task').click();
        await expect(button(win,'Remove sample.pdf · Page 1')).toBeVisible();
        expect(await app.evaluate(()=>globalThis.sent)).toHaveLength(0);
        await button(win,'Return to editor').click();
        await button(page,'Submit').click();
        await expect(page.getByTestId('ai-coding-response')).toHaveText('Completed attachment test');
        const sent = await app.evaluate(()=>globalThis.sent);
        expect(sent).toHaveLength(1);
        expect(sent[0].model).toBe('sample/vision:free');
        expect(page.rendererErrors).toEqual([]);
        expect(JSON.stringify(sent)).toContain('data:image/png;base64,');
        expect((await page.evaluate(()=>window.electron.settings.ai.getAssistants()))[0].model).toBe('openrouter/free');
    } finally {await closeElectronApp(app);}
});

test('unsupported audio fails locally and video contributes only the selected still', async ({},info) => {
    const app = await launchElectronApp(electron,{isolatedUserDataDir:true,env:{FDO_E2E_CODING_MAX_OUTPUT_TOKENS:'8192'}});
    try {
        const page = await editor(app);
        const files = page.getByLabel('Choose message attachments');
        await files.setInputFiles({name:'clip.mp3',mimeType:'audio/mpeg',buffer:Buffer.from('AUDIO_BYTES')});
        await expect(page.getByText(/Audio stays on this device/)).toBeVisible();
        await expect(button(page,'Submit')).toBeDisabled();
        await button(page,'Dismiss attachment error').click();
        expect(await app.evaluate(()=>globalThis.sent)).toHaveLength(0);
        const video = await page.evaluate(async () => {
            const canvas = document.createElement('canvas');
            canvas.width = 120;
            canvas.height = 90;
            const context = canvas.getContext('2d');
            const stream = canvas.captureStream(20);
            const recorder = new MediaRecorder(stream,{mimeType:'video/webm'});
            const bytes = [];
            recorder.ondataavailable = event => bytes.push(event.data);
            const done = new Promise(resolve => {recorder.onstop = resolve;});
            recorder.start();
            for (let i=0;i<12;i++) {
                context.fillStyle = i<4 ? '#ffffff' : '#008080';
                context.fillRect(0,0,120,90);
                context.fillStyle = '#110011';
                context.fillText('Frame '+i,12,24);
                await new Promise(resolve => setTimeout(resolve,50));
            }
            recorder.stop();
            await done;
            stream.getTracks().forEach(track=>track.stop());
            return Array.from(new Uint8Array(await new Blob(bytes).arrayBuffer()));
        });
        await files.setInputFiles({name:'clip.webm',mimeType:'video/webm',buffer:Buffer.from(video)});
        await page.getByLabel('Time in seconds').fill('0.3');
        await button(page,'Add to draft').click();
        await expect(button(page,'Remove clip.webm · 0.3s')).toBeVisible({timeout:18000});
        await button(page,'Submit').click();
        await expect(page.getByTestId('ai-coding-response')).toHaveText('Completed attachment test');
        const wire = await app.evaluate(()=>JSON.stringify(globalThis.sent));
        expect(wire).toContain('data:image/png;base64,');
        expect(wire).not.toMatch(/video\/webm|AUDIO_BYTES|blob:/);
        expect(page.rendererErrors).toEqual([]);
    } finally {await closeElectronApp(app);}
});
