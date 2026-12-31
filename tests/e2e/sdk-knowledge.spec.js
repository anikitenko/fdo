const {test,expect,_electron:electron} = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

const dom = 'Use DOMText to render a paragraph and a span.';
const retry = 'Retry JSON storage after a failed flush by saving the same value again.';
const helpers = 'Use createPText and createSpanText.';
const domId = 'dom-text:ca124c8808d4ce86';
const storageId = 'storage:c9699cc6933e9b96';

test('native coding admission selects complete installed knowledge and withholds stale guidance', async () => {
    test.setTimeout(150000);
    const app = await launchElectronApp(electron,{isolatedUserDataDir:true,offlineRegistry:true});
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'knowledge-ipc-')));
    try {
        const page = await app.firstWindow();
        const {packaged,root} = await app.evaluate(({app}) => {
            globalThis.posts = [];
            globalThis.fetch = async (url, init = {}) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities:['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models:[{name:'fixture'}]});
                if (String(url) !== 'http://127.0.0.1:11434/api/chat' || init.method !== 'POST')
                    throw new Error('Unexpected provider request');
                const {messages,stream,options} = JSON.parse(init.body);
                globalThis.posts.push({text:messages.map(m => m.content).join('\n'), options,
                    input:Math.ceil(Buffer.byteLength(init.body)/3)});
                const content = JSON.stringify({path:'/index.ts',lines:['export const text = "updated";']});
                const reply = {message:{role:'assistant',content},done:true,done_reason:'stop',prompt_eval_count:100,eval_count:20};
                return stream ? new Response(JSON.stringify(reply)+'\n',{headers:{'content-type':'application/x-ndjson'}})
                    : Response.json(reply);
            };
            return {packaged:app.isPackaged,root:app.isPackaged ? process.resourcesPath+'/app.asar.unpacked' : app.getAppPath()};
        });
        const modules = path.join(root,'dist/main/node_modules');
        const sdk = '@anikitenko/fdo-sdk';
        expect(JSON.parse(fs.readFileSync(path.join(modules,sdk,'package.json'))).version).toBe('1.17.0');
        const assistants = await page.evaluate(async () => {
            const api = window.electron.settings.ai;
            for (const contextLength of [32768,21600]) await api.addAssistant({name:'Guide '+contextLength,
                provider:'ollama',model:'fixture',purpose:'coding',baseUrl:'http://127.0.0.1:11434',
                defaultThinkingMode:'off',apiKey:'',contextLength});
            return (await api.getAssistants()).map(({id,name})=>({id,name}));
        });
        let sequence = 0;
        const send = async (prompt,label,context=32768) => {
            const requestId = 'knowledge-'+ ++sequence;
            const assistantId = assistants.find(a=>a.name==='Guide '+context).id;
            const result = await page.evaluate(data=>window.electron.aiCodingAgent.planCode(data),
                {requestId,assistantId,prompt,repairPaths:['/index.ts'],
                    workspaceFiles:[{path:'/index.ts',content:'export const text = "sample";'}]});
            expect(result.error).toBeFalsy();
            const {posts,estimate} = await app.evaluate((_,id)=>({
                posts:globalThis.posts.splice(0),
                estimate:globalThis.__FDO_E2E_CODING_LIFECYCLE__.find(e=>e.event==='sdk-evidence-selection' &&
                    e.requestId===id)?.afterEstimatedInputTokens,
            }),requestId);
            expect(posts).toHaveLength(1);
            const [{text,input,options}] = posts;
            expect(options.num_predict).toBe(6144);
            expect(estimate + options.num_predict).toBeLessThanOrEqual(context);
            expect(input+options.num_predict).toBeLessThanOrEqual(context);
            const groups = text.match(/SDK KNOWLEDGE BEGIN:[\s\S]*?SDK KNOWLEDGE END: [\w:-]+/g) || [];
            console.log('SDK evidence', {packaged,label,posts:posts.length,input,estimate,
                groups:groups.map(group=>createHash('sha256').update(group).digest('hex'))});
            return text;
        };
        const paragraph = await send(dom,'paragraph');
        expect(paragraph).toContain(domId);
        expect(paragraph).toContain('sym:.:DOMText');
        expect(paragraph).toContain('createPText(content: string');
        expect(paragraph).toContain('createSpanText(content: string');
        expect(paragraph).toContain('ev-5308515007630ff950edf0b0');
        expect(paragraph.split('SDK KNOWLEDGE BEGIN: ')[1].split('SDK KNOWLEDGE END:')[0]).not.toMatch(/outcome=|Ordered recipe/);
        const checkHelpers = (text, guided) => {
            expect(text).toContain('SDK CONTRACT BEGIN: sym:.:DOMText');
            for (const method of ['createPText','createSpanText'])
                expect(text).toContain(method+'(content: string, options?: Partial<DOMOptions>, id?: string): string;');
            expect(text.includes(domId)).toBe(guided);
            const ids = [...new Set(text.match(/ev-[a-f0-9]{24}/g))].sort();
            expect(ids).toEqual(guided ? ['ev-00d116de9cc7c280a0a10291','ev-5308515007630ff950edf0b0',
                'ev-63e790bd437574c0fe72af6d','ev-8aa5b66e32ae0e7dc5adc83e'] : []);
        };
        checkHelpers(await send(helpers,'helpers'),true);
        checkHelpers(await send(helpers,'helpers tight',21600),false);
        expect(await send('Render a paragraph and an inline span','plain')).not.toMatch(/SDK KNOWLEDGE BEGIN|sym:\.:DOMText/);
        const storage = await send(retry,'retry');
        expect(storage).toContain(storageId);
        expect(storage).toContain('sym:.:StoreWithLifecycle importKind: type-only');
        expect(storage).toContain('StoreWithLifecycle = StoreType & StoreLifecycle');
        expect(storage).toContain('ev-f450dd5136003c5060a5926e');
        expect(storage).toContain('set<T = unknown>(key: string, value: T): void');
        expect(storage).toContain('flush?: () => Promise<void>');
        expect(storage).toMatch(/storage:pf072656191bb56e[\s\S]*instance\.flush[^\n]+rejects[\s\S]*instance\.set[^\n]+queues-new-write[\s\S]*instance\.flush[^\n]+resolves-after-write/);
        expect(await send('Fix the color of this heading','unrelated')).not.toContain('SDK KNOWLEDGE BEGIN');
        const tight = await send(dom,'tight',21600);
        expect(tight).toContain('createPText(content: string');
        expect(tight).not.toMatch(/SDK KNOWLEDGE|ev-5308515007630ff950edf0b0/);
        if (packaged) return;

        // Redirect only this disposable Electron process's app path. Leave
        // both real installations and their signed package bytes untouched.
        const copy = path.join(dir,'dist/main/node_modules');
        fs.cpSync(path.join(modules,sdk),path.join(copy,sdk),{recursive:true});
        for (const name of ['typescript','@typescript','@types','undici-types','esbuild','@esbuild'])
            fs.symlinkSync(path.join(modules,name),path.join(copy,name),'junction');
        await app.evaluate(({app},fixture)=>{app.getAppPath=()=>fixture;},dir);
        const guide = path.join(copy,sdk,'dist/knowledge.json');
        const original = fs.readFileSync(guide,'utf8');
        expect(await send(dom,'warm')).toContain(domId);
        for (const [label,contents] of [
            ['same size',original.replace(domId,domId.slice(0,-1)+'7')],
            ['removed',null],['invalid','{'],['stale',JSON.stringify({...JSON.parse(original),status:'stale'})],
            ['unsupported',JSON.stringify({...JSON.parse(original),schemaVersion:'9.0.0'})],
        ]) {
            if (contents === null) fs.unlinkSync(guide);
            else fs.writeFileSync(guide,contents);
            const body = await send(dom,label);
            expect(body).not.toContain('SDK KNOWLEDGE BEGIN');
            expect(body).toContain('SDK CONTRACT BEGIN: sym:.:DOMText');
            expect(body).toContain('createSpanText(content: string');
            if (contents === null) {
                checkHelpers(await send(helpers,'helpers off'),false);
                expect(await send(retry,'retry off')).not.toContain(storageId);
            }
        }
    } finally {
        await closeElectronApp(app);
        fs.rmSync(dir,{recursive:true,force:true});
    }
});
