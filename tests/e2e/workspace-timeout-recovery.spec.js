const {test, expect, _electron: electron} = require('@playwright/test');
const {checkpointEditor, observeReservations, resumeInterrupted} = require('./helpers/stagedConfirmation.cjs');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

// Electron delivers the invoke reply and stream events on different channels.
// Read the live event list after the matching completion, not a snapshot of
// the array taken as soon as planCode resolves.
async function observePlan(page, requestId) {
    const result = await page.evaluate(() => window.__timeoutResult);
    if (result.success) {
        await expect.poll(() => page.evaluate(() => window.__planEvents.done.map(event => event.requestId)))
            .toEqual([requestId]);
    }
    return {result, ...await page.evaluate(() => window.__planEvents)};
}

test('native Cloudflare independently splits media, social and render with compact dependency context', async () => {
    const app = await launchElectronApp(electron, {reviewedWorkspaceFixture: true, isolatedUserDataDir: true, env: {
        FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: 'auto',
    }});
    try {
        const page = await app.firstWindow();
        await expect.poll(() => page.evaluate(async () => {
            try { return Array.isArray(await window.electron.settings.ai.getAssistants()); } catch { return false; }
        })).toBe(true);
        await app.evaluate(() => {
            globalThis.__independentRequests = [];
            let plans = 0;
            const roots = ['/media.ts', '/social.ts', '/render.tsx'];
            const expanded = new Set();
            globalThis.fetch = async (url, init = {}) => {
                const base = `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/`;
                if (String(url).startsWith(`${base}models/search?`)) return Response.json({success: true,
                    result: [{name: '@cf/qwen/qwen3.8-27b', task: {name: 'Text Generation'}}]});
                if (String(url) !== `${base}run/@cf/qwen/qwen3.8-27b`) throw new Error('Unexpected endpoint');
                const body = JSON.parse(init.body);
                globalThis.__independentRequests.push(body);
                const path = body.response_format?.json_schema?.properties.path?.enum[0]
                    || body.messages.at(-1).content.match(/Generate ONLY (\/[^\s]+)\. Its contract:/)?.[1];
                const reply = (content, finishReason = 'stop') => body.stream
                    ? new Response([
                        {choices: [{delta: {content: JSON.stringify(content)}}]},
                        {choices: [{delta: {}, finish_reason: finishReason}], usage: {prompt_tokens: 100, completion_tokens: 20}},
                    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {headers: {'content-type': 'text/event-stream'}})
                    : Response.json({result: {choices: [{message: {content: JSON.stringify(content)}, finish_reason: finishReason}],
                        usage: {prompt_tokens: 100, completion_tokens: 20}}});
                let content;
                if (!path) {
                    content = {files: plans === 0 ? roots.map(path => ({path, contract: 'Export feature renderer'}))
                        : [{path: `/helpers/helper${plans}.ts`, contract: 'Export focused helper'}]};
                    if (plans) expanded.add(roots[plans - 1]);
                    plans++;
                } else if (roots.includes(path) && !expanded.has(path)) {
                    return reply('truncated', 'length');
                } else {
                    content = {path, lines: ['export function render(): string {',
                        ...Array(80).fill('// INTERNAL_IMPLEMENTATION_DETAIL preserved in source'), 'return "Hello";', '}']};
                }
                return reply(content);
            };
        });
        await page.evaluate(async () => {
            await window.electron.settings.ai.addAssistant({name: 'Independent splits', provider: 'cloudflare', purpose: 'coding',
                model: '@cf/qwen/qwen3.8-27b', accountId: 'a'.repeat(32), apiKey: 'test-token', defaultThinkingMode: 'off'});
            const assistant = (await window.electron.settings.ai.getAssistants()).find(item => item.name === 'Independent splits');
            const done = [], errors = [];
            window.electron.aiCodingAgent.on.streamDone(event => done.push(event));
            window.electron.aiCodingAgent.on.streamError(event => errors.push(event));
            window.__planEvents = {done, errors};
            window.__timeoutResult = window.electron.aiCodingAgent.planCode(window.__withReviewedWorkspace({requestId: 'independent-splits', assistantId: assistant.id,
                prompt: 'Build a plugin with media, social and render modules.'}));
        });
        const observed = await observePlan(page, 'independent-splits');
        expect(observed.result.success, observed.result.error).toBe(true);
        expect(observed.errors).toEqual([]);
        expect(observed.done).toHaveLength(1);
        expect(observed.result.content.match(/### File:/g)).toHaveLength(6);
        expect(observed.result.content.match(/INTERNAL_IMPLEMENTATION_DETAIL/g)).toHaveLength(480);
        const requests = await app.evaluate(() => globalThis.__independentRequests);
        expect(requests).toHaveLength(13);
        const lastPrompt = requests.at(-1).messages.at(-1).content;
        expect(lastPrompt).toContain('export function render(): string');
        expect(lastPrompt).not.toContain('INTERNAL_IMPLEMENTATION_DETAIL');
        const budget = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__);
        expect(budget.used).toBe(13);
        const lifecycle = await app.evaluate(() => globalThis.__FDO_E2E_CODING_LIFECYCLE__);
        const rendererCalls = lifecycle.filter(entry => entry.event === 'provider-request-dispatched' && entry.workspaceStep === '/render.tsx');
        expect(rendererCalls.map(entry => entry.maxOutputTokens)).toEqual([6144, 2048]);
        expect(rendererCalls.every(entry => entry.promptCharacters > 0 && entry.systemCharacters > 0 && !entry.structured)).toBe(true);
        expect(lifecycle.find(entry => entry.event === 'request-failed')).toMatchObject({workspaceStep: '/media.ts', elapsedMs: expect.any(Number)});
        expect(lifecycle.find(entry => entry.event === 'request-completed')).toMatchObject({inputTokens: 100, outputTokens: 20});
        expect(JSON.stringify(lifecycle)).not.toMatch(/test-token|INTERNAL_IMPLEMENTATION_DETAIL/);
    } finally { await closeElectronApp(app); }
});


for (const scenario of ['recovers', 'persists', 'incomplete stream', 'incomplete stream after 503', 'planning timeout', 'aborted', 'budget exhausted', 'cancelled']) {
    const afterRejection = scenario === 'incomplete stream after 503';
    const incomplete = scenario === 'incomplete stream' || afterRejection;
    test(`native Cloudflare provider transport recovery: ${scenario}`, async () => {
        const app = await launchElectronApp(electron, {reviewedWorkspaceFixture: true, isolatedUserDataDir: true, env: {
            FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: scenario === 'budget exhausted' ? '3' : 'auto',
        }});
        try {
            const page = incomplete ? await checkpointEditor(app) : await app.firstWindow();
            await expect.poll(() => page.evaluate(async () => {
                try { return Array.isArray(await window.electron.settings.ai.getAssistants()); } catch { return false; }
            })).toBe(true);
            await app.evaluate((_electron, {scenario, incomplete, afterRejection}) => {
                globalThis.__timeoutRequests = [];
                globalThis.fetch = async (url, init = {}) => {
                    const base = `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/`;
                    if (String(url).startsWith(`${base}models/search?`)) return Response.json({success: true,
                        result: [{name: '@cf/qwen/qwen3.8-27b', task: {name: 'Text Generation'}}]});
                    if (init.method !== 'POST' || String(url) !== `${base}run/@cf/qwen/qwen3.8-27b`) throw new Error('Unexpected endpoint');
                    const body = JSON.parse(init.body);
                    const attempt = globalThis.__timeoutRequests.push(body);
                    if (attempt === 3 && (afterRejection || ['recovers', 'budget exhausted'].includes(scenario))) {
                        return Response.json({success: false, errors: [{message: 'Temporarily unavailable'}]}, {status: 503});
                    }
                    if (scenario === 'planning timeout' || (attempt === 3 && ['persists', 'aborted'].includes(scenario))) {
                        return Response.json({errors: [{message: 'Request timeout', code: scenario === 'aborted' ? 3008 : 3046}],
                            success: false, result: {}, messages: []}, {status: 408});
                    }
                    if (scenario === 'cancelled' && attempt === 3) return new Promise((resolve, reject) => {
                        const abort = () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'}));
                        if (init.signal.aborted) abort();
                        else init.signal.addEventListener('abort', abort, {once: true});
                    });
                    if (attempt >= 4 || (attempt === 3 && incomplete)) {
                        const text = 'The entry imports the completed renderer.\n```ts\nimport {render} from "./render";\n```\nUpdated the requested file.';
                        const events = [{choices: [{delta: {content: text}, finish_reason: null}]}];
                        if (!incomplete) events.push({choices: [{delta: {}, finish_reason: 'stop'}],
                            usage: {prompt_tokens: 100, completion_tokens: 20}});
                        return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
                            {headers: {'content-type': 'text/event-stream'}});
                    }
                    const content = attempt === 1 ? {files: [
                        {path: '/render.ts', contract: 'Export render()'}, {path: '/index.ts', contract: 'Import render()'},
                    ]} : {path: '/render.ts', content: 'export const render = () => "Hello";'};
                    if (body.stream) return new Response([
                        {choices: [{delta: {content: JSON.stringify(content)}}]},
                        {choices: [{delta: {}, finish_reason: 'stop'}], usage: {prompt_tokens: 100, completion_tokens: 20}},
                    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {headers: {'content-type': 'text/event-stream'}});
                    return Response.json({result: {choices: [{message: {content: JSON.stringify(content)}, finish_reason: 'stop'}],
                        usage: {prompt_tokens: 100, completion_tokens: 20}}});
                };
            }, {scenario, incomplete, afterRejection});
            if (incomplete) await observeReservations(app);
            await page.evaluate(async incomplete => {
                await window.electron.settings.ai.addAssistant({name: 'Timeout workspace', provider: 'cloudflare', purpose: 'coding',
                    model: '@cf/qwen/qwen3.8-27b', accountId: 'a'.repeat(32), apiKey: 'test-token', defaultThinkingMode: 'off'});
                const assistant = (await window.electron.settings.ai.getAssistants()).find(item => item.name === 'Timeout workspace');
                const done = [], errors = [], stages = [];
                window.electron.aiCodingAgent.on.streamDone(event => done.push(event));
                window.electron.aiCodingAgent.on.streamError(event => errors.push(event));
                window.electron.aiCodingAgent.on.streamDelta(event => { if (event.type === 'stage') stages.push(event); });
                window.__planEvents = {done, errors, stages};
                window.__timeoutResult = window.electron.aiCodingAgent.planCode(window.__withReviewedWorkspace({requestId: 'timeout-test', ...(incomplete && {workspaceId: 'sandbox_interrupted-plugin'}), assistantId: assistant.id,
                    prompt: 'Build a greeting plugin.'}));
            }, incomplete);
            if (scenario === 'cancelled') {
                await expect.poll(() => app.evaluate(() => globalThis.__timeoutRequests.length)).toBe(3);
                await page.evaluate(() => window.electron.aiCodingAgent.cancelRequest({requestId: 'timeout-test'}));
            }
            const observed = await observePlan(page, 'timeout-test');
            const requests = await app.evaluate(() => globalThis.__timeoutRequests);
            // Confirmed HTTP rejections can retry within the budget. EOF
            // without a terminal event locks the last send until confirmation.
            const expectedCalls = afterRejection || ['planning timeout', 'recovers'].includes(scenario) ? 4 : 3;
            expect(requests).toHaveLength(expectedCalls);
            if (scenario === 'recovers') {
                expect(requests[2].stream).toBe(true);
                expect(requests[2].response_format).toBeUndefined();
                expect(requests[3].stream).toBe(true);
                expect(requests[3].response_format).toBeUndefined();
                expect(requests[3].max_tokens).toBe(requests[2].max_tokens);
            }
            if (incomplete) {
                if (afterRejection) expect(requests[3]).toEqual(requests[2]);
                expect(requests[2].stream).toBe(true);
                expect(requests[2].response_format).toBeUndefined();
                expect(requests[2].messages.at(-1).content).toContain('Generate ONLY /index.ts');
                expect(observed.result.error).toMatch(/may have been charged.*confirm/i);
                expect(observed.result.content).toBeUndefined();
            }
            if (scenario === 'planning timeout') {
                expect(requests.every(request => request.stream === false && request.response_format)).toBe(true);
            }
            expect(observed.stages.some(stage => stage.label.startsWith('Splitting'))).toBe(false);
            const success = scenario === 'recovers';
            expect(observed.done).toHaveLength(success ? 1 : 0);
            expect(observed.result.success).toBe(success);
            if (success) {
                expect(observed.errors).toEqual([]);
                expect(observed.result.content).toContain('export const render = () => "Hello";');
                expect(observed.result.content).toContain('### File: /index.ts');
                expect(observed.result.content.match(/### File:/g)).toHaveLength(2);
                expect(observed.result.content).not.toContain('The entry imports');
                expect(observed.result.content).not.toContain('Updated the requested file.');
            } else if (scenario === 'persists') expect(observed.result.error).toContain('/index.ts timed out at the provider while streaming');
            else if (scenario === 'planning timeout') expect(observed.result.error).toContain('Planning workspace files');
            else if (scenario === 'aborted') expect(observed.result.error).toContain('3008');
            else if (scenario === 'budget exhausted') {
                expect(observed.result.error).toContain('503');
                expect(observed.result.error).toContain('Temporarily unavailable');
            }
            else if (incomplete) expect(observed.result.error).toContain('before a completion event');
            else expect(observed.result.cancelled).toBe(true);
            const budget = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__);
            expect(budget.used).toBe(requests.length);
            const usage = await page.evaluate(() => window.electron.aiUsage.get({surface: 'coding'}));
            expect(usage.entries).toHaveLength(requests.length);
            expect(usage.entries.filter(entry => entry.status === 'completed')).toHaveLength(scenario === 'planning timeout' ? 0 : success ? 3 : 2);
            if (incomplete) await resumeInterrupted(app, requests, {afterRejection});
        } finally { await closeElectronApp(app); }
    });
}
