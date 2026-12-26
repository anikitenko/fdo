const {test, expect, _electron: electron} = require('@playwright/test');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {launchElectronApp, closeElectronApp} = require('./electronApp');

async function checkpointEditor(app, fresh = true) {
    const home = await app.firstWindow();
    const opened = app.waitForEvent('window');
    await home.evaluate(create => window.electron.system.openEditorWindow({
        name:'Interrupted Plugin', ...(create && {template:'blank'}),
    }), fresh);
    const page = await opened;
    await page.waitForFunction(() => window.__editorTestApi?.getState().sandboxName === 'sandbox_interrupted-plugin');
    await require('./reviewedWorkspace.cjs').installReviewedWorkspaceFixture(page);
    return page;
}

// Read the atomic checkpoint at the mock HTTP boundary, before returning
// headers, a rejection, any stream bytes or a completion signal.
async function observeReservations(instance) {
    await instance.evaluate(({app}) => {
        const fs = process.getBuiltinModule('node:fs');
        const path = process.getBuiltinModule('node:path');
        const hash = process.getBuiltinModule('node:crypto').createHash('sha256').update('sandbox_interrupted-plugin').digest('hex');
        const root = path.join(app.getPath('userData'), 'ai-generation-checkpoints');
        const transport = globalThis.fetch;
        globalThis.__reservations = [];
        globalThis.fetch = (url, init) => {
            if (init?.method === 'POST') {
                const file = path.join(root, fs.readdirSync(root)[0], hash + '.json');
                const saved = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'));
                globalThis.__reservations.push(saved?.usage?.dispatch);
            }
            return transport(url, init);
        };
    });
}

async function reservations(instance, posts) {
    const sends = await instance.evaluate(() => globalThis.__reservations);
    expect(sends).toHaveLength(posts.length);
    for (const [i, body] of posts.entries()) {
        const encoded = JSON.stringify(body);
        expect(sends[i]).toMatchObject({status: 'pending', input: Buffer.byteLength(encoded), output: body.max_tokens,
            fingerprint: createHash('sha256').update(encoded).digest('hex')});
    }
    return sends;
}

// Restart the main process with the original disposable profile. The caller's
// finally block owns removal of that profile after both processes have exited.
async function resumeInterrupted(app, initial, {split = false, afterRejection = false} = {}) {
    const profile = await app.evaluate(({app}) => app.getPath('userData'));
    const workspaceId = 'sandbox_interrupted-plugin';
    const directory = path.join(profile, 'ai-generation-checkpoints');
    const filename = path.join(directory, fs.readdirSync(directory)[0], createHash('sha256').update(workspaceId).digest('hex') + '.json');
    const read = () => JSON.parse(fs.readFileSync(filename, 'utf8'));
    const saved = read();
    const step = split ? '/render.ts' : '/index.ts';
    const interrupted = saved.usage.dispatch;
    expect(interrupted).toMatchObject({step, status: 'uncertain', output: 6144,
        id: expect.any(String), route: expect.stringMatching(/^[0-9a-f]{64}$/), fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/)});
    const before = await reservations(app, initial);
    expect(interrupted).toEqual({...before.at(-1), status: 'uncertain'});
    expect(saved.capturedDispatch).not.toBe(interrupted.id);
    expect(saved.pending.map(file => file.path)).toEqual(split ? ['/render.ts', '/index.ts'] : ['/index.ts']);
    expect(saved.pendingSplit).toBe(split ? step : undefined);
    expect(saved.completed.map(file => file.path)).toEqual(split ? [] : ['/render.ts']);
    if (!split) expect(saved.completed[0].content).toContain('export const render = () => "Hello";');
    expect(JSON.stringify(saved)).not.toMatch(/TRUNCATED_SOURCE|x{500}|The entry imports the completed renderer/);
    // Legacy generation charges only repeated logical steps to recovery.
    const priorRequests = afterRejection ? 1 : 0;
    const priorTokens = afterRejection ? interrupted.input + interrupted.output : 0;
    expect(interrupted.number).toBe(priorRequests);
    expect(saved.usage).toMatchObject({started: split ? ['plan', step] : ['plan', '/render.ts', step],
        requests: priorRequests, tokens: priorTokens, maxRequests: 12});
    expect(initial).toHaveLength(split ? 2 : 3 + priorRequests);
    expect(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used)).toBe(initial.length);
    // End the disposable editor without waiting for its unsaved-draft dialog.
    await app.evaluate(({BrowserWindow}) => {
        for (const win of BrowserWindow.getAllWindows()) if (win.__fdoEditorWindow) win.destroy();
    });
    await app.close();
    const restarted = await launchElectronApp(electron, {isolatedUserDataDir: true, reviewedWorkspaceFixture: true,
        env: {FDO_E2E_USER_DATA_DIR: profile, FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: 'auto'}});
    try {
        const page = await checkpointEditor(restarted, false);
        await restarted.evaluate(({dialog}, split) => {
            globalThis.__posts = [];
            globalThis.__questions = [];
            dialog.showMessageBox = async (...args) => {
                globalThis.__questions.push(args.at(-1));
                return new Promise(resolve => { globalThis.__answer = response => resolve({response}); });
            };
            const responses = [
                {files: [{path: '/features/greeting.ts', contract: 'Greeting feature'}]},
                {path: '/features/greeting.ts', content: 'export const greeting = () => "Hello";'},
                {path: '/render.ts', content: 'import {greeting} from "./features/greeting";\nexport const render = greeting;'},
                {path: '/index.ts', content: 'import {render} from "./render";'},
            ];
            globalThis.fetch = async (url, init = {}) => {
                const base = `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/`;
                if (['a', 'b'].some(account => String(url).startsWith(
                    `https://api.cloudflare.com/client/v4/accounts/${account.repeat(32)}/ai/models/search?`))) return Response.json({success: true,
                    result: [{name: '@cf/qwen/qwen3.8-27b', task: {name: 'Text Generation'}}]});
                const body = JSON.parse(init.body);
                const index = globalThis.__posts.push(body) - 1;
                if (init.method !== 'POST' || String(url) !== base + 'run/@cf/qwen/qwen3.8-27b') throw new Error('Unexpected endpoint');
                const reply = responses[index + (split ? 0 : 3)];
                if (!reply) throw new Error('Unexpected extra POST');
                const usage = {prompt_tokens: 100, completion_tokens: 20};
                if (!body.stream) return Response.json({result: {response: reply, finish_reason: 'stop', usage}});
                return new Response([
                    {choices: [{delta: {content: JSON.stringify(reply)}, finish_reason: null}]},
                    {choices: [{delta: {}, finish_reason: 'stop'}], usage},
                ].map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {headers: {'content-type': 'text/event-stream'}});
            };
        }, split);
        await observeReservations(restarted);
        const summary = await page.evaluate(async workspaceId => {
            const agent = window.electron.aiCodingAgent;
            const input = window.__withReviewedWorkspace({workspaceId});
            const {checkpoint} = await agent.getGenerationCheckpoint(input);
            const [assistant] = await window.electron.settings.ai.getAssistants();
            window.__resume = { ...input, assistantId: assistant.id, prompt: checkpoint.requirements,
                userRequirements: checkpoint.requirements, checkpointId: checkpoint.id, recoveryMode: 'resume'};
            window.__events = {done: [], errors: [], stages: []};
            agent.on.streamDone(event => window.__events.done.push(event));
            agent.on.streamError(event => window.__events.errors.push(event));
            agent.on.streamDelta(event => { if (event.type === 'stage') window.__events.stages.push(event.label); });
            return checkpoint;
        }, workspaceId);
        expect(summary).toMatchObject({id: saved.id, canResume: true, path: step, reason: expect.stringMatching(/may have been charged.*confirm/i)});
        if (split) expect(summary.reason).toContain('plan helpers for /render.ts');
        const posts = () => restarted.evaluate(() => globalThis.__posts);
        const questions = () => restarted.evaluate(() => globalThis.__questions);
        expect(await posts()).toEqual([]);
        expect(await questions()).toEqual([]);
        const changed = await page.evaluate(() => window.electron.aiCodingAgent.planCode({...window.__resume,
            requestId: 'changed', workspaceFiles: [...window.__resume.workspaceFiles, {path: '/extra.ts', content: 'export {}'}]}));
        expect(changed.error).toMatch(/workspace has changed/i);
        const redirected = await page.evaluate(async () => {
            const ai = window.electron.settings.ai;
            await ai.addAssistant({name: 'Different destination', provider: 'cloudflare', purpose: 'coding',
                model: '@cf/qwen/qwen3.8-27b', accountId: 'b'.repeat(32), apiKey: 'test-token'});
            const other = (await ai.getAssistants()).find(item => item.name === 'Different destination');
            return window.electron.aiCodingAgent.planCode({...window.__resume, requestId: 'redirected', assistantId: other.id});
        });
        expect(redirected.error).toMatch(/destination or permissions changed/);
        expect(await questions()).toEqual([]);
        const resume = async (requestId, response, count, whileOpen) => {
            await page.evaluate(requestId => {
                window.__pending = window.electron.aiCodingAgent.planCode({...window.__resume, requestId});
            }, requestId);
            await expect.poll(async () => (await questions()).length).toBe(count);
            const dialog = (await questions()).at(-1);
            expect(dialog).toMatchObject({buttons: ['Keep paused', 'Send a new request'], defaultId: 0, cancelId: 0,
                message: expect.stringContaining('unknown outcome')});
            expect(dialog.detail).toContain(step);
            expect(dialog.detail).toContain('cloudflare');
            expect(dialog.detail).toMatch(/charged.*reservation is retained.*another charge/i);
            expect(await posts()).toEqual([]);
            expect(read().usage).toEqual(saved.usage);
            whileOpen?.();
            await restarted.evaluate((_electron, response) => globalThis.__answer(response), response);
            return page.evaluate(() => window.__pending);
        };
        expect(await resume('declined', 0, 1)).toMatchObject({success: false, error: expect.stringMatching(/may have been charged/i)});
        expect(read().usage).toEqual(saved.usage);
        expect(await posts()).toEqual([]);
        expect(await page.evaluate(() => window.__events.done)).toEqual([]);
        // A newer revision under the same checkpoint id invalidates an
        // already open dialog. Simulate another writer in this private profile.
        const stale = await resume('stale', 1, 2, () => {
            const newer = read();
            newer.updatedAt = new Date(Date.parse(newer.updatedAt) + 1).toISOString();
            fs.writeFileSync(filename, JSON.stringify(newer));
        });
        expect(stale.error).toContain('checkpoint changed during confirmation');
        expect(await posts()).toEqual([]);
        expect(read().usage).toEqual(saved.usage);
        const result = await resume('confirmed', 1, 3);
        expect(result.success, result.error).toBe(true);
        await expect.poll(() => page.evaluate(() => window.__events.done.map(event => event.requestId))).toEqual(['confirmed']);
        const sent = await posts();
        expect(sent).toHaveLength(split ? 4 : 1);
        const after = await reservations(restarted, sent);
        expect(new Set([...before, ...after].map(send => send.id)).size).toBe(initial.length + sent.length);
        expect(after.map(send => send.step)).toEqual(split ? ['plan', '/features/greeting.ts', '/render.ts', '/index.ts'] : ['/index.ts']);
        expect(await restarted.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used)).toBe(sent.length);
        const final = read();
        expect(final.pending).toEqual([]);
        expect(result.content).toContain('### File: /index.ts');
        expect(result.content).toContain('### File: /render.ts');
        expect(result.content).not.toMatch(/TRUNCATED_SOURCE|x{500}/);
        expect(final.pendingSplit).toBeUndefined();
        expect(final.completed.map(file => file.path)).toEqual(split ? ['/features/greeting.ts', '/render.ts', '/index.ts'] : ['/render.ts', '/index.ts']);
        if (!split) {
            expect(final.completed[0]).toEqual(saved.completed[0]);
            expect(sent[0].messages).toEqual(initial[2].messages);
            expect(sent[0].max_tokens).toBe(6144);
        }
        expect(final.usage.dispatch).toMatchObject({status: 'completed', outcome: 'response', step: '/index.ts'});
        expect(final.capturedDispatch).toBe(final.usage.dispatch.id);
        expect(final.capturedDispatch).not.toBe(interrupted.id);
        expect(final.usage).toMatchObject({authority: saved.usage.authority, maxRequests: 12, requests: priorRequests + (split ? 2 : 1)});
        const repeated = split ? [sent[0], sent[2]] : sent;
        expect(final.usage.tokens).toBe(repeated.reduce((sum, body) => sum + Buffer.byteLength(JSON.stringify(body)) + body.max_tokens, priorTokens));
        const usage = await page.evaluate(() => window.electron.aiUsage.get({surface: 'coding'}));
        expect(usage.entries).toHaveLength(initial.length + sent.length);
        expect(usage.entries.filter(entry => entry.status === 'completed')).toHaveLength(initial.length + sent.length - 1 - priorRequests);
        expect(final.usage.dispatch.route).toBe(interrupted.route);
        expect(final.usage.dispatch).toEqual({...after.at(-1), status: 'completed', outcome: 'response'});
        const evidence = {
            pausedAfter: initial.length, step, status: interrupted.status, pendingSplit: saved.pendingSplit,
            confirmedPosts: sent.length, priorTokens, recoveryRequests: final.usage.requests, reservedTokens: final.usage.tokens,
            usage: usage.entries.map(entry => entry.status), completed: final.completed.map(file => file.path),
        };
        const report = test.info().outputPath('staged-recovery.json');
        fs.writeFileSync(report, JSON.stringify(evidence, null, 2));
        await test.info().attach('Staged recovery', {path: report, contentType: 'application/json'});
        const events = await page.evaluate(() => window.__events);
        return {result, ...events, errors: events.errors.filter(event => event.requestId === 'confirmed'), requests: [...initial, ...sent], usage};
    } finally { await closeElectronApp(restarted); }
}
module.exports = {checkpointEditor, observeReservations, resumeInterrupted};
