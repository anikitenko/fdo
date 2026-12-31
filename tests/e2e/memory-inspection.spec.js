const {test, expect, _electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');
const {publishingFixture} = require('../helpers/publishingFixture');

test('native workspace inspection discards peer edits and isolates a same-name draft', async () => {
    test.setTimeout(90000);
    const app = await launchElectronApp(_electron, {
        isolatedUserDataDir: true,
        offlineRegistry: true,
        env: {FDO_E2E_LIVE_AI: '0'},
    });
    try {
        const home = await app.firstWindow();
        const open = async (fresh) => {
            const opening = app.waitForEvent('window');
            await home.evaluate(
                (fresh) =>
                    window.electron.system.openEditorWindow({
                        name: 'Inspection',
                        ...(fresh && {template: 'blank'}),
                    }),
                fresh,
            );
            const page = await opening;
            await expect(page.getByRole('tab', {name: 'AI Coding Assistant', exact: true})).toBeVisible();
            return page;
        };
        const editor = await open(true);
        const peer = await open(false);
        const unrelated = await open(true);
        const memory = (page, command) => page.evaluate((c) => window.electron.aiCodingAgent.memory(c), command);
        const read = (page) => memory(page, {op: 'read'});

        // A real dispatch receipt is required for an independently countable
        // observation. Only this setup operation may make a mocked chat POST.
        await app.evaluate(({app, shell}) => {
            process.env.FDO_FEEDBACK_STORE = app.getPath('userData') + '/inspection-feedback';
            const audit = (globalThis.inspectionAudit = {posts: 0, calls: [], operations: []});
            shell.openExternal = async () => {
                audit.calls.push('browser');
            };
            globalThis.fetch = async (url, init = {}) => {
                if (!audit.inspecting) {
                    if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                    if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'fixture'}]});
                    if (String(url) === 'http://127.0.0.1:11434/api/chat' && init.method === 'POST') {
                        audit.posts++;
                        const content = JSON.stringify({path: '/timer.ts', lines: ['window.clearTimeout(1)']});
                        const reply = {
                            message: {role: 'assistant', content},
                            done: true,
                            done_reason: 'stop',
                            prompt_eval_count: 100,
                            eval_count: 20,
                        };
                        return JSON.parse(init.body).stream
                            ? new Response(JSON.stringify(reply) + '\n', {headers: {'content-type': 'application/x-ndjson'}})
                            : Response.json(reply);
                    }
                }
                audit.calls.push('fetch');
                return Response.error();
            };
        });
        const assistantId = await editor.evaluate(async () => {
            const api = window.electron.settings.ai;
            await api.addAssistant({
                name: 'Inspection',
                provider: 'ollama',
                model: 'fixture',
                purpose: 'coding',
                baseUrl: 'http://127.0.0.1:11434',
                defaultThinkingMode: 'off',
                apiKey: '',
                contextLength: 32768,
            });
            return (await api.getAssistants()).find((a) => a.name === 'Inspection').id;
        });
        const files = [
            ...Object.entries(publishingFixture()).map(([name, content]) => ({path: '/' + name, content})),
            {path: '/timer.ts', content: 'window.clearTimeout(0)'},
        ];
        const enabled = await memory(editor, {op: 'configure', enabled: true, token: (await read(editor)).token});
        const {capture} = await memory(editor, {op: 'learning', enabled: true, token: enabled.token});
        const attemptId = 'inspection-seed';
        const prompt = 'Set the timer identifier to one.';
        const planned = await editor.evaluate((data) => window.electron.aiCodingAgent.planCode(data), {
            requestId: attemptId,
            assistantId,
            prompt,
            workspaceFiles: files,
            repairPaths: ['/timer.ts'],
            editorContext: {files, attemptId, intent: prompt},
        });
        expect(planned.error).toBeFalsy();
        expect(planned.content).toContain('window.clearTimeout(1)');
        const saved = await memory(editor, {
            op: 'accepted',
            task: attemptId,
            step: 'repair',
            assistantId,
            attemptId,
            capture,
            before: files,
            changes: [{path: '/timer.ts', content: 'window.clearTimeout(1)'}],
            scoped: true,
            protectedTests: true,
        });
        const checked = await memory(editor, {
            op: 'checked',
            capture,
            id: saved.id,
            revision: saved.revision,
            checks: {publishing: 'failed'},
            rejected: true,
        });
        expect(checked).toMatchObject({id: saved.id, revision: 2});
        const before = await read(editor);
        expect((await read(peer)).token).toBe(before.token);
        expect((await read(unrelated)).token).not.toBe(before.token);
        const query = {op: 'memoryEvolution', files, assistantId, threshold: 1};
        const positive = {evaluations: [{id: saved.id, revalidation: 'historical'}], candidates: [{included: true}]};
        expect(await memory(editor, query)).toMatchObject(positive);

        // Intercept only delivery of the real SQLite worker's response.
        // The registered IPC handler, scope, database and payload stay real.
        await app.evaluate((_, token) => {
            const audit = globalThis.inspectionAudit;
            audit.inspecting = true;
            const {Worker} = process.getBuiltinModule('node:worker_threads');
            const post = Worker.prototype.postMessage;
            Worker.prototype.postMessage = function (message, ...rest) {
                if (message?.value?.scope) {
                    audit.operations.push(message.operation);
                    if (audit.hold === message.operation) {
                        audit.hold = false;
                        const emit = this.emit;
                        this.emit = function (event, response, ...args) {
                            if (event !== 'message' || response.id !== message.id)
                                return emit.call(this, event, response, ...args);
                            this.emit = emit;
                            audit.ready =
                                message.operation === 'read'
                                    ? response.result?.token === token
                                    : message.value.token === token && response.result?.current;
                            audit.release = () => {
                                audit.ready = false;
                                delete audit.release;
                                emit.call(this, event, response, ...args);
                            };
                            return true;
                        };
                    }
                }
                return post.call(this, message, ...rest);
            };
        }, before.token);
        let network = 0;
        await app.context().route(/^https?:/, (route) => {
            network++;
            return route.abort();
        });
        await editor.evaluate(() => {
            window.peerInvalidations = 0;
            window.electron.aiCodingAgent.onMemoryInspectionInvalidated(() => window.peerInvalidations++);
        });
        const race = async (page, label, op = 'sourceChanged', phase = 'read') => {
            await app.evaluate((_, phase) => {
                globalThis.inspectionAudit.hold = phase;
            }, phase);
            const pending = memory(editor, query);
            await expect.poll(() => app.evaluate(() => !!globalThis.inspectionAudit.release)).toBe(true);
            expect(await app.evaluate(() => globalThis.inspectionAudit.ready)).toBe(true);
            if (op === 'closed') await (await app.browserWindow(page)).evaluate((win) => win.destroy());
            else expect(await memory(page, {op})).toEqual({});
            await app.evaluate(() => globalThis.inspectionAudit.release());
            const result = await pending;
            console.log('Inspection held, event acknowledged, worker released', phase, label, op, {
                discarded: !!result.error,
                included: result.candidates?.[0]?.included,
            });
            return result;
        };
        expect(await race(unrelated, 'same-name unrelated')).toMatchObject(positive);
        expect(await editor.evaluate(() => window.peerInvalidations)).toBe(0);
        const obsolete = [
            await race(editor, 'requesting editor'),
            await race(peer, 'peer editor'),
            await race(peer, 'peer editor', 'lessonSourceChanged'),
            await race(peer, 'peer editor', 'sourceChanged', 'captureState'),
            await race(peer, 'peer editor', 'closed'),
        ];
        expect(await editor.evaluate(() => window.peerInvalidations)).toBe(4);
        expect(await memory(editor, query)).toMatchObject(positive);
        expect(await read(editor)).toEqual(before);
        const audit = await app.evaluate(() => ({
            ...globalThis.inspectionAudit,
            feedback: process.getBuiltinModule('node:fs').existsSync(process.env.FDO_FEEDBACK_STORE),
        }));
        console.log('Native inspection audit', audit, {network});
        expect(audit).toMatchObject({posts: 1, calls: [], feedback: false});
        expect(new Set(audit.operations)).toEqual(new Set(['read', 'captureState']));
        expect(network).toBe(0);
        for (const result of obsolete) expect(result).toEqual({error: expect.stringMatching(/memory changed/i)});
    } finally {
        await closeElectronApp(app);
    }
});
