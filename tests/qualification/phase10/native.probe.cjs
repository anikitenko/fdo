// Appended by native.cjs to the pinned test helpers. Only record host calls,
// never replace a decision, inspection result, scanner or storage operation.
async function installMocks(app, ...args) {
    await baseMocks(app, ...args);
    await app.evaluate(({ipcMain}) => {
        const stats = globalThis.p10 = {checks:[], scans:0, inspections:0, roots:[], writes:[], worker:[]};
        const {Worker} = process.getBuiltinModule('node:worker_threads');
        const post = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (message, ...args) {
            if (stats.monitor && message?.value?.scope) stats.worker.push(message.operation);
            return post.call(this, message, ...args);
        };
        const channel = 'ai-coding-agent:memory';
        const invoke = ipcMain._invokeHandlers.get(channel);
        ipcMain._invokeHandlers.set(channel, async (event, command) => {
            const start = performance.now();
            const result = await invoke(event, command);
            if (command.op === 'improvementRelease')
                stats.checks.push({action:command.action, changed:result.changed, ms:performance.now()-start});
            if (command.op === 'memoryEvolution') stats.inspections++;
            if (command.op === 'accepted') stats.roots.push(result.id);
            if (stats.monitor && !['read','memoryEvolution','captureState','issueLearning'].includes(command.op))
                stats.writes.push(command.op);
            return result;
        });
        process.getBuiltinModule('node:diagnostics_channel').channel('tracing:child_process.spawn:start')
            .subscribe(({options:{args}}) => {
                if (args.includes('--permission') && args.includes('--input-type=commonjs')) stats.scans++;
            });
    });
}
async function recordChecks(app) {
    const {checks,scans} = await app.evaluate(() => globalThis.p10);
    expect(scans).toBe(2);
    expect(checks).toMatchObject([{action:'link',changed:true},{action:'check',changed:true}]);
    console.log('P10_CHECKS', JSON.stringify(checks));
}

test('P10 release timing (same assertions as releaseScenario)', async () => releaseScenario());

test('P10 inspect in both windows and preserve a confirmed creation on forget', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'p10-')));
    const {file,store,rows,cli} = localTools(root);
    const clock = () => performance.now();
    const result = {version:1, samples:[]};
    const start = clock();
    const app = await open(root,store);
    result.launch = clock()-start;
    try {
        await installMocks(app,file);
        const marker = 'private-719@example.test';
        const first = await workspace(app, null, [
            {path:'/timer.ts',content:'window.clearTimeout(0)'},
            {path:'/README.md',content:'# Only a qualified local marker ' + marker},
        ]);
        const {editor,memory} = first;
        const {report,files} = await seed(app,first,store);
        result.setup = clock()-start-result.launch;
        expect(JSON.stringify(files)).toContain(marker);
        expect(JSON.parse(fs.readFileSync(file,'utf8'))).toEqual(report);
        expect(JSON.stringify(report)).not.toContain(marker);
        const initial = await audit(app);
        expect(initial).toEqual({chat:3,picker:1,browser:0,unknown:0,posts:[],gets:[]});
        const getStats = () => app.evaluate(() => globalThis.p10);
        const source = () => editor.evaluate(() => ['/timer.ts','/README.md'].map(path => window.__editorTestApi.getFileContent(path)));
        const digest = path => createHash('sha256').update(fs.readFileSync(path)).digest('hex');
        const snapshot = async () => ({
            source:await source(), ledger:rows(), audit:await audit(app), token:(await memory({op:'read'})).token,
            feedback:digest(path.join(store,'feedback.sqlite')), portable:digest(file),scans:(await getStats()).scans,
        });
        const read = () => memory({op:'read'});
        let view = await read();
        const {roots} = await getStats();
        expect(new Set(roots).size).toBe(3);
        expect(view.entries.map(e=>e.id).sort()).toEqual([...roots].sort());
        for (const slots of [3,32]) {
            while (view.count < slots) {
                const before = view.count;
                view = await memory({op:'create',kind:'decision',text:'Synthetic decision ' + before,evidence:'Synthetic local example',token:view.token});
                expect(view.count).toBe(before+1);
            }
            expect(view.count).toBe(slots);
            const original = await snapshot();
            await app.evaluate(() => {globalThis.p10.monitor=true;});
            for (const surface of ['editor','companion']) {
                const page = surface === 'editor' ? editor : await detach(app,editor);
                if (surface === 'editor') await button(page,'Reload memory').click();
                const status = page.getByText(/3 of 3 roots/);
                await expect(status).toBeVisible();
                const count = (await getStats()).inspections;
                const times = [];
                for (let i=0;i<11;i++) {
                    const old = await status.elementHandle();
                    const elapsed = await button(page,'Reload memory').evaluate((reload,prior) => {
                        const doc = reload.ownerDocument;
                        const win = doc.defaultView;
                        return new Promise(resolve => {
                            const observer = new win.MutationObserver(() => {
                                if (prior.isConnected || !doc.body.innerText.includes('3 of 3 roots')) return;
                                observer.disconnect();
                                resolve(win.performance.now()-begin);
                            });
                            observer.observe(doc.body,{childList:true,subtree:true});
                            const begin = win.performance.now();
                            reload.click();
                        });
                    },old);
                    await old.dispose();
                    times.push(elapsed);
                    await expect(status).toBeVisible();
                }
                expect((await getStats()).inspections-count).toBe(11);
                result.samples.push({slots,surface,times});
                expect(await snapshot()).toEqual(original);
                if (surface==='companion') await redock(editor,page);
            }
            await expect(editor.getByText(/3 of 3 roots/)).toBeVisible();
            expect(await snapshot()).toEqual(original);
            await app.evaluate(() => {globalThis.p10.monitor=false;});
        }
        expect((await getStats()).writes).toEqual([]);
        const {inspections,worker} = await getStats();
        expect(new Set(worker)).toEqual(new Set(['read','captureState']));
        result.worker = {read:worker.filter(x=>x==='read').length,captureState:worker.filter(x=>x==='captureState').length};
        result.inspections = inspections;
        console.log('P10_UI', JSON.stringify(result));

        // Create through the reviewed product action. The transport returns
        // a deterministic synthetic 201 without handing off to an HTTP client.
        await button(editor,'Review evidence').click();
        await editor.getByLabel('Report ID',{exact:true}).fill(report.id);
        await inspect(editor,'Reported');
        await expect(button(editor,'Prepare preview')).toHaveCount(0);
        cli('review',report.id,'confirmed','--evidence','synthetic-timer');
        await inspect(editor,'Confirmed');
        const send = await prepare(editor,'submit','Create GitHub issue');
        const payload = JSON.parse(await editor.getByLabel('GitHub issue JSON').innerText());
        expect(JSON.stringify(payload)).not.toContain(marker);
        await app.evaluate(() => {
            const endpoint = 'https://api.github.com/repos/anikitenko/fdo';
            globalThis.fetch = async (url,opts={}) => {
                const audit = globalThis.publicationAudit;
                if (String(url)!==endpoint+'/issues' || opts.method!=='POST') {
                    audit.unknown++;
                    return Response.error();
                }
                audit.posts.push(opts.body);
                const {title,body,labels} = JSON.parse(opts.body);
                return Response.json({title,body,labels:labels.map(name=>({name})),number:9810,
                    url:endpoint+'/issues/9810',repository_url:endpoint,html_url:'https://github.com/anikitenko/fdo/issues/9810'},
                    {status:201});
            };
        });
        await send.click();
        await expect(editor.locator('code').filter({hasText:'issues/9810'}).first()).toBeVisible();
        const confirmed = rows();
        expect(confirmed.submissions).toMatchObject([{state:'submitted',reportId:report.id}]);
        const gone = await memory({op:'forget',token:view.token,id:roots[0]});
        expect(gone.count).toBe(31);
        await button(editor,'Reload memory').click();
        await expect(editor.getByText(/2 of 3 roots/)).toBeVisible();
        expect(rows()).toEqual(confirmed);
        expect(await audit(app)).toEqual({...initial,posts:[JSON.stringify(payload)]});
        expect((await getStats()).scans).toBe(0);
        console.log('P10_HISTORY 3 -> 2; retained submitted; one exact mock POST; zero GETs');
    } finally {
        await closeElectronApp(app);
        fs.rmSync(root,{recursive:true,force:true});
    }
});
