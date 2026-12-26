const {openTaskSection} = require('./helpers/assistantNavigation');
const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

const {repairCheckpoint, candidateId} = require('./helpers/repairCheckpoint');
const {bytes, recordEvidence, sourceState} = require('./helpers/providerEvidence');

test('an approved fallback receives only the interrupted repair with its answer', () => repair('approved'));
test('sharing alone does not grant a repair retry', () => repair('denied'));
test('revoking the backup before handoff sends no additional POST', () => repair('revoked'));
test('an uncertain Primary POST cannot spend the fallback grant', () => repair('uncertain'));

async function repair(mode) {
    test.setTimeout(90000);
    const app = await launchElectronApp(electron, {isolatedUserDataDir: true});
    try {
        const home = await app.firstWindow();
        await app.evaluate(() => {
            globalThis.attempts = [];
            globalThis.fetch = async (url, init) => {
                if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'first'}, {name: 'second'}]});
                if (!['http://127.0.0.1:11434/api/chat', 'http://127.0.0.1:11435/api/chat'].includes(String(url))) throw new Error('Unexpected request');
                const {model, stream} = JSON.parse(init.body);
                const {requestId} = globalThis.__FDO_E2E_CODING_LIFECYCLE__.findLast(e => e.event === 'provider-request-dispatched');
                globalThis.attempts.push({model, requestId, method: init.method, url: String(url), body: init.body});
                // Hold the actual POST so the test can inspect its durable reservation.
                const lost = await new Promise(resolve => {globalThis.respond = resolve;});
                if (lost) throw Object.assign(new Error('Disconnected'), {code:'ECONNRESET'});
                if (globalThis.attempts.length === 2) return Response.json({error: 'Service unavailable'}, {status: 503});
                const content = JSON.stringify(globalThis.attempts.length === 1
                    ? {developerDecision: {question: 'Which comment should I add?', options: ['Reviewed', 'Checked']}}
                    : {path: '/index.ts', content: globalThis.expectedSource});
                const body = {message: {role: 'assistant', content}, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 40};
                return stream ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
                    : Response.json(body);
            };
        });
        await home.evaluate(async () => {
            const api = window.electron.settings.observability;
            await api.save({...await api.get(), localTracing: true});
            for (const [name, model] of [['Primary', 'first'], ['Backup', 'second']]) {
                await window.electron.settings.ai.addAssistant({name, model, provider: 'ollama', purpose: 'coding',
                    defaultThinkingMode: 'off', apiKey: '', baseUrl: model === 'first' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:11435', contextLength: 131072});
            }
        });
        const opening = app.waitForEvent('window');
        await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Fallback fixture', template: 'blank'}));
        const page = await opening;
        await page.waitForFunction(() => window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts')
            && window.__editorTestApi.getState().nodeModulesLoading === false);
        await page.getByRole('tab', {name: 'AI Coding Assistant', exact: true}).click({modifiers: ['Shift']});
        const source = await page.evaluate(() => {
            const api = window.__editorTestApi;
            // Keep the original backend-only workspace and unrelated privacy probe.
            for (const file of ['/SKILL.md', '/render.tsx', '/render.test.ts', '/styles.css']) api.deleteFile(file);
            api.createFile('/package.json', JSON.stringify({name: 'fallback-fixture', version: '1.0.0', author: 'FDO',
                description: 'Routing example', source: 'index.ts', main: 'dist/index.cjs',
                fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features: []}}}), 'json');
            api.createFile('/index.ts', 'export class Example { declareCapabilities() { return []; } }', 'typescript');
            api.createFile('/private.ts', 'export const unrelated = "DO_NOT_SEND_418";', 'typescript');
            api.createSnapshot();
            return api.getFileContent('/index.ts');
        });
        await app.evaluate((_, source) => {globalThis.expectedSource = '// Reviewed\n' + source;}, source);
        await page.getByRole('button', {name: 'Agent settings', exact: true}).click();

        if (mode !== 'denied') {
            await page.getByRole('button', {name:'Autonomy', exact:true}).click();
            await page.getByLabel('Retry a failed check', {exact:true}).selectOption('true');
        }
        await page.getByRole('button', {name: 'Collaboration', exact: true}).click();
        const panel = page.getByRole('region', {name: 'Collaboration settings'});
        await panel.getByLabel('Collaboration mode', {exact:true}).selectOption('fallback');
        await panel.getByLabel('Local models only', {exact: true}).selectOption('true');
        await panel.getByLabel('Secondary assistant', {exact: true}).selectOption({index: 1});
        await expect(panel.getByRole('button', {name: 'Inherit Secondary assistant'})).toBeVisible();
        await panel.getByRole('button', {name: 'Inherit Secondary assistant'}).click();
        await expect(panel.getByLabel('Secondary assistant', {exact: true})).toHaveValue('');
        await panel.getByLabel('Secondary assistant', {exact: true}).selectOption({index: 1});
        await page.getByRole('button', {name: 'Conversation', exact: true}).click();
        await page.locator('#ai-change-mode').selectOption('apply');
        await page.locator('#prompt-input').fill('WORKSPACE_REPAIR_PATHS: ["/index.ts"]\nAdd the selected comment. apiKey=sensitive-fixture');
        await page.getByRole('button', {name: 'Submit', exact: true}).click();
        const consent = page.getByRole('dialog', {name: 'Review sharing for this run'});
        await expect(consent).toContainText('workspace code');
        await consent.getByRole('button', {name: 'Review request'}).click();
        await expect(consent).not.toContainText('sensitive-fixture');
        const count = () => app.evaluate(() => globalThis.attempts.length);
        if (mode === 'denied') {
            await expect(consent).toContainText('Automatic repair handoff is off');
            await consent.screenshot({path:test.info().outputPath('sharing.png'), scale:'css'});
        }
        await expect(consent).toContainText('Backup');
        await consent.getByRole('button', {name:'Cancel'}).click();
        await expect(consent).toBeHidden();
        expect(await count()).toBe(0);
        await page.getByRole('button', {name:'Submit', exact:true}).click();
        const original = await sourceState(page);
        await consent.getByRole('button', {name:'Share once & run'}).click();
        const posts = [];
        const answer = {question:'Which comment should I add?', answer:'Reviewed'};
        const release = (lost = false) => app.evaluate((_, lost) => globalThis.respond(lost), lost);
        const observe = async n => {
            await expect.poll(count, {timeout:15000}).toBe(n);
            const post = await app.evaluate(() => globalThis.attempts.at(-1));
            const {body, ...route} = post;
            const {id, revision, answers, repair} = await repairCheckpoint(app);
            const {dispatch, tokens, authority} = repair.usage;
            const wire = bytes(body);
            posts.push({...route, id, revision, authority, dispatch, tokens, wire});
            expect(post.method).toBe('POST');
            expect(post.url).toBe('http://127.0.0.1:' + (n === 3 ? '11435' : '11434') + '/api/chat');
            expect(dispatch).toMatchObject({status:'pending', number:n, step:'/index.ts',
                input:wire.bytes, output:6144, fingerprint:wire.sha256});
            expect(tokens).toBe(posts.reduce((sum, p) => sum + p.wire.bytes + p.dispatch.output, 0));
            expect(repair.completed).toEqual([]);
            expect(answers).toEqual(n === 1 ? [] : [answer]);
            expect(body).not.toMatch(/sensitive-fixture|DO_NOT_SEND_418/);
            const request = JSON.parse(body);
            const prompt = request.messages.at(-1).content;
            expect(prompt).toContain('Add the selected comment.');
            expect(prompt).toContain(source);
            if (n === 1) expect(prompt).not.toContain('Reviewed');
            else expect(prompt).toContain(JSON.stringify([answer]));
            expect(await sourceState(page)).toEqual(original);
            return request;
        };
        await observe(1);
        await release();
        const question = page.getByRole('dialog', {name:'Developer input', exact:true});
        await expect(question).toBeVisible();
        expect((await repairCheckpoint(app)).repair.usage.dispatch).toMatchObject({
            id:posts[0].dispatch.id, status:'completed', outcome:'response'});
        await question.getByRole('button', {name:/Reviewed/}).click();
        const interrupted = await observe(2);
        if (mode === 'revoked') {
            await page.evaluate(() => window.electron.settings.ai.removeAssistant({name:'Backup', purpose:'coding'}));
        }
        await release(mode === 'uncertain');
        const evidence = async checkpoint => {
            const final = await sourceState(page);
            const {flow, usage} = checkpoint.repair;
            const {tasks} = await page.evaluate(() => window.electron.settings.observability.gateway(7));
            await recordEvidence(test.info(), {posts, tasks, phase:flow.phase, reason:flow.reason, candidate:flow.presented,
                dispatch:usage.dispatch, before:bytes(source), after:bytes(final.content),
                writes:final.version-original.version, beforeSnapshot:original.snapshot, snapshot:final.snapshot});
        };
        if (mode !== 'approved') {
            await expect.poll(async () => app.evaluate(() => globalThis.__FDO_E2E_CODING_LIFECYCLE__
                .some(e => e.event === 'request-finished')), {timeout:15000}).toBe(true);
            if (mode === 'denied') {
                await expect(page.getByText(/Automatic recovery stopped at the permission limit/).first()).toBeVisible();
                await expect(page.getByRole('region',{name:'Provider recovery'})).toHaveCount(0);
            }
            const stopped = await repairCheckpoint(app);
            await evidence(stopped);
            expect(await count()).toBe(2);
            expect(posts.map(p => p.model)).toEqual(['first','first']);
            // A scoped stop may save an unchanged recovery point.
            expect(await sourceState(page)).toMatchObject({content:source, version:original.version});
            const outcome = mode === 'uncertain' ? {status:'uncertain'} : {status:'completed', outcome:'rejected'};
            expect(stopped).toMatchObject({id:posts[0].id, revision:posts[0].revision, answers:[answer], repair:{
                completed:[], usage:{requests:2, tokens:posts[1].tokens, dispatch:{id:posts[1].dispatch.id, ...outcome}},
                ...(mode === 'denied' && {flow:{phase:'paused', reason:'permission'}})}});
            await expect(page.getByTestId('ai-provider-handoff')).toHaveCount(0);
            await expect(page.getByRole('button',{name:'Apply proposed changes'})).toHaveCount(0);
            return;
        }
        const backup = await observe(3);
        expect(backup).toEqual({...interrupted, model:'second'});
        expect(posts.map(p => p.model)).toEqual(['first','first','second']);
        for (const key of ['requestId','id','revision','authority']) expect(new Set(posts.map(p => p[key])).size).toBe(1);
        expect(new Set(posts.map(p => p.dispatch.id)).size).toBe(3);
        expect(posts[0].dispatch.route).toBe(posts[1].dispatch.route);
        expect(posts[2].dispatch.route).not.toBe(posts[1].dispatch.route);
        await release();
        const apply = page.getByRole('button',{name:'Apply proposed changes',exact:true});
        await expect(apply).toBeEnabled({timeout:20000});
        const candidate = '// Reviewed\n' + source;
        const id = candidateId('/index.ts', candidate);
        const staged = await repairCheckpoint(app);
        expect(staged).toMatchObject({id:posts[0].id, revision:posts[0].revision, answers:[answer], repair:{
            completed:[{path:'/index.ts',content:candidate}], capturedDispatch:posts[2].dispatch.id,
            usage:{requests:3, transports:1, answerCount:1, dispatch:{status:'completed', outcome:'response'}},
            flow:{phase:'ready', measuredCandidate:id, presented:{candidate:id, response:{id:posts[2].dispatch.id}}}}});
        expect(staged.repair.usage.admissions.map(a => a.kind)).toEqual(['initial','continuation','transport']);
        await openTaskSection(page, 'Context');
        const handoff = page.getByTestId('ai-provider-handoff');
        await expect(handoff).toContainText('Backup', {timeout: 15000});
        await expect(handoff).toContainText('attempt 3');
        await expect(handoff).toBeVisible();
        expect((await handoff.innerText()).replace(/[,\s]/g,'')).toContain(posts[2].tokens + 'tokensreserved');
        await expect(page.getByLabel('Inspect request', {exact: true})).toBeVisible();
        await page.getByRole('button', {name: 'Request text', exact: true}).click();
        const inspector = page.getByRole('region', {name: 'Context inspector'});
        await expect(inspector).not.toContainText('sensitive-fixture');
        await expect(inspector).toContainText('Backup');
        const attempts = inspector.getByLabel('Inspect request', {exact:true});
        await expect(attempts.locator('option')).toHaveCount(4);
        await attempts.selectOption({index:1});
        await expect(inspector).toContainText('Primary');
        await expect(inspector).not.toContainText('sensitive-fixture');
        await openTaskSection(page, 'Review');
        await apply.click();
        const approval = page.getByRole('dialog',{name:'Apply reviewed changes?'});
        await expect(approval).toContainText(id.slice(0,12));
        expect(await sourceState(page)).toEqual(original);
        await approval.getByRole('button',{name:'Recheck and apply'}).click();
        await expect(page.locator('#code-editor').getByText(/^Applied as snapshot /)).toBeVisible({timeout: 30000});
        await expect(page.getByText('Registry source check · Failed', {exact: true})).toHaveCount(0);
        await evidence(staged);
        const applied = await sourceState(page);
        expect(applied.content).toBe(candidate);
        expect(applied.version).toBe(original.version + 1);
        expect(applied.snapshot).not.toBe(original.snapshot);
        expect(await count()).toBe(3);
        const history = () => page.evaluate(() => window.electron.settings.observability.gateway(7));
        await expect.poll(async () => (await history()).tasks[0]?.checks).toEqual(expect.arrayContaining([
            expect.objectContaining({id: 'publishing', status: 'passed'}),
        ]));
        const {tasks} = await history();
        expect(tasks[0]).toMatchObject({status: 'completed', attempts: [
            {model: 'first', outcome: 'question', input:100, output:40, tokens:140},
            {model: 'first', outcome: 'provider', tokens:null},
            {model: 'second', outcome: 'accepted', input:100, output:40, tokens:140, fallback: 'Provider temporarily unavailable', corrections: 0},
        ]});
        expect(JSON.stringify(tasks)).not.toMatch(/sensitive-fixture|Reviewed|index\.ts/);
        await page.evaluate(async version => {
            const api = window.__editorTestApi;
            api.createFile('/index.ts','// unsaved probe');
            await api.switchSnapshot(version);
        }, applied.snapshot);
        await expect.poll(async () => (await sourceState(page)).content).toBe(candidate);
        const editorHash = await page.evaluate(() => location.hash);
        await page.reload();
        await page.evaluate(route => {if (!location.hash.startsWith('#/editor')) location.hash = route;}, editorHash);
        await page.getByRole('tab', {name: /AI Coding Assistant/}).click({modifiers: ['Shift'], timeout: 10000});
        await page.getByRole('button', {name: 'Agent settings', exact: true}).click();
        await page.getByRole('button', {name: 'Collaboration', exact: true}).click();
        await expect(page.getByLabel('Collaboration mode', {exact:true})).toHaveValue('solo');
        expect(await count()).toBe(3);
    } finally { await closeElectronApp(app); }
}
