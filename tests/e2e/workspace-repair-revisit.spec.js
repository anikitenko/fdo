const {test, expect, _electron: electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

test('a late calculator finding can reopen multiple approved files through native workspace IPC', async () => {
    test.setTimeout(120000);
    const paths = ['/features/calculator/actions.ts', '/render.tsx', '/tests/acceptance.test.ts', '/features/calculator/render.ts'];
    const replies = [
        "export const matches = (key: string) => key === '=';",
        "export const rootId = 'calculator';",
        "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {matches} from '../features/calculator/actions';\ntest('Equals', () => assert.ok(matches('=')));",
        'FDO_REVISIT: ' + JSON.stringify({paths: paths.slice(0, 3), reason: 'Wire Equals and Enter to the same action.'}),
        "export const matches = (key: string) => key === '=' || key === 'Enter';",
        "import {matches} from './features/calculator/actions';\nexport const rootId = 'calculator';\nexport const onKey = matches;",
        "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {onKey} from '../render';\ntest('Equals', () => { assert.ok(onKey('=')); assert.ok(onKey('Enter')); });",
        "export const label = 'Equals';",
    ];
    const app = await launchElectronApp(electron, {reviewedWorkspaceFixture: true, isolatedUserDataDir: true,
        env: {FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: String(replies.length)}});
    try {
        const page = await app.firstWindow();
        await scriptProvider(app, replies);
        const result = await page.evaluate(async repairPaths => {
            const settings = window.electron.settings.ai;
            await settings.addAssistant({name: 'Revisit', provider: 'ollama', model: 'test-model', purpose: 'coding',
                baseUrl: 'http://127.0.0.1:11434', apiKey: '', contextLength: 32768, defaultThinkingMode: 'off'});
            const assistant = (await settings.getAssistants()).find(item => item.name === 'Revisit');
            return window.electron.aiCodingAgent.planCode(window.__withReviewedWorkspace({
                requestId: 'calculator-repair', assistantId: assistant.id, repairPaths,
                prompt: 'EXECUTION MODE: WORKSPACE TASK IMPLEMENTATION\nRepair Equals and Enter together.',
                workspaceFiles: repairPaths.map(path => ({path, content: 'export const initial = true;'})),
            }));
        }, paths);
        expect(result.success, result.error).toBe(true);
        expect([...result.content.matchAll(/^### File: (.+)$/gm)].map(match => match[1])).toEqual(paths);
        expect(result.content).toContain("key === 'Enter'");
        expect(result.content).toContain("assert.ok(onKey('Enter'))");
        expect(result.content).not.toContain('FDO_REVISIT');
        expect(await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used)).toBe(replies.length);
    } finally { await closeElectronApp(app); }
});

async function scriptProvider(app, replies) {
        await app.evaluate((_electron, queue) => {
            globalThis.fetch = async (url, init = {}) => {
                const address = String(url);
                if (address === 'http://127.0.0.1:11434/api/tags') return Response.json({models: [{name: 'test-model'}]});
                if (address === 'http://127.0.0.1:11434/api/show') return Response.json({capabilities: ['completion', 'vision']});
                if (address !== 'http://127.0.0.1:11434/api/chat' || !queue.length) throw Error('Unexpected provider request');
                let content = queue.shift();
                if (content === 'EXPECT_ISOLATED') {
                    if (!init.body.includes('ISOLATED SINGLE RANGE REPAIR') || init.body.includes('private-reply')) {
                        throw Error('Expected an independent correction without rejected content');
                    }
                    content = JSON.stringify({edits: [{start: 1, end: 1, after: 'export const wired = true;'}]});
                }
                if (content.startsWith('FDO_REVISIT:') && !init.body.includes('FDO_REVISIT:')) throw Error('Missing repair instructions');
                return new Response(JSON.stringify({message: {role: 'assistant', content}, done: true, done_reason: 'stop',
                    prompt_eval_count: 1000, eval_count: 100}) + '\n', {headers: {'content-type': 'application/x-ndjson'}});
            };
        }, replies);
}

test('a developer answer adds a previously omitted test to the actual IPC repair order', async () => {
    const answer = 'Reissue the repair with /tests/acceptance.test.ts included alongside the renderer. Preserve every named test and assertion.';
    const question = {question: 'Which scope should the editor issue?', options:[answer, 'Keep it', 'Stop']};
    const source = "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nconst count = 1;\ntest('Equals', () => assert.equal(count, 1));";
    const replies = ['FDO_ASK:' + JSON.stringify(question), 'export const wired = true;', source.replace('const count','const count: number')];
    const result = await runScopeChange({source, answer, replies, extraPath: '/tests/acceptance.test.ts'});
    expect(result.response.success, result.response.error).toBe(true);
    expect(result.batches).toHaveLength(1);
    expect(result.response.addedRepairPaths).toEqual(['/tests/acceptance.test.ts']);
    expect(result.response.content).toContain('const count: number');
});

test('a resumed repair can add the manifest and recover from malformed edits through IPC', async () => {
    const answer = 'Include the plugin manifest';
    const question = {question: 'Also update required features?', options: [answer, 'Leave unchanged', 'Stop'],
        repairPathsByOption: [['/package.json'], [], []]};
    const manifest = {name: 'demo', version: '1.0.0', author: 'Fixture', description: 'Desktop session example',
        source: 'render.tsx', main: 'dist/index.cjs', fdo: {compatibility: {fdo: '^1', sdk: '^1', api: '*'}}};
    const source = JSON.stringify(manifest);
    manifest.fdo.compatibility.features = ['aiDesktopSessions'];
    const replies = [
        JSON.stringify({edits: [{start: 1, end: 1, after: 'FDO_ASK:{"developerDecisions":['}]}),
        JSON.stringify({developerDecisions: [question]}), '{"edits":[',
        JSON.stringify({edits: [{start: 1, end: 1, after: 'export const wired = true;'}]}),
        '```json\n' + JSON.stringify(manifest) + '\n```'];
    const result = await runScopeChange({source, answer, replies, extraPath: '/package.json', resume: true});
    expect(result.response.success, result.response.error).toBe(true);
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0][0].availablePaths).toContain('/package.json');
    expect(result.response.addedRepairPaths).toEqual(['/package.json']);
    expect(result.response.content).toContain('export const wired = true;');
    expect(result.response.content).toContain('aiDesktopSessions');
});

for (const resume of [false, true]) {
    test('two unreadable questions stop the repair and preserve recovery, resumed=' + resume, async () => {
        const result = await runScopeChange({source: '{}', extraPath: '/package.json', resume,
            replies: ['FDO_ASK:{', 'FDO_ASK:{"developerDecisions":[']});
        expect(result.batches).toHaveLength(0);
        expect(result.response).toMatchObject({success: false, failure: {
            code: 'SCOPED_REPAIR_INVALID_DECISION', path: '/render.tsx', workspaceChanged: false,
        }});
        expect(result.response.content).toBeUndefined();
        expect(result.response.error).toContain('after retrying');
    });
}

async function runScopeChange({source = '{}', answer, replies, extraPath = '/package.json', resume = false, cancel = false}) {
    const app = await launchElectronApp(electron, {reviewedWorkspaceFixture:true,isolatedUserDataDir:true,
        env:{FDO_E2E_LIVE_AI:'1',FDO_TEST_AI_MAX_REQUESTS:String(replies.length)}});
    try {
        const page = await app.firstWindow();
        await scriptProvider(app,replies);
        const result = await page.evaluate(async ({source,answer,extraPath,resume,cancel}) => {
            const settings = window.electron.settings.ai;
            await settings.addAssistant({name:'Order',provider:'ollama',model:'test-model',purpose:'coding',
                baseUrl:'http://127.0.0.1:11434', apiKey:'',contextLength:32768,defaultThinkingMode:'off'});
            const assistant = (await settings.getAssistants()).find(item => item.name === 'Order');
            const api = window.electron.aiCodingAgent;
            const batches = [], failures = [];
            let reply;
            api.on.streamError(data => { if (data.requestId === 'extend-scope') failures.push(data); });
            api.on.streamDelta(({type,requestId,decisionId,questions}) => {
                if (type !== 'developer-decision') return;
                batches.push(questions);
                reply = (async () => {
                    const payload = {requestId, decisionId, answers: [answer || 'Custom choice']};
                    const stale = await api.answerDecision({...payload, decisionId: 'stale'});
                    const accepted = cancel || !answer ? await api.cancelRequest({requestId}) : await api.answerDecision(payload);
                    const replay = await api.answerDecision(payload);
                    return [stale.success, accepted.success, replay.success];
                })();
            });
            const response = await api.planCode(window.__withReviewedWorkspace({
                requestId:'extend-scope',assistantId:assistant.id,repairPaths:['/render.tsx'],
                ...(resume ? {repairRecoveryPath:'/render.tsx'} : {}),
                prompt:'EXECUTION MODE: WORKSPACE TASK IMPLEMENTATION\nRepair the keyboard bindings.',
                workspaceFiles:[{path:'/render.tsx',content:'export const wired = false;'},
                    {path:extraPath,content:source}],
            }));
            return {response, batches, acknowledgements: await reply, failures};
        },{source,answer,extraPath,resume,cancel});
        result.used = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__.used);
        return result;
    } finally { await closeElectronApp(app); }
}

const question = {question: 'Which keyboard shortcut?', options: ['Enter', ' enter ', 'Escape']};
const choices = JSON.stringify({developerDecisions: [question]});
const completeEdit = JSON.stringify({edits: [{start: 1, end: 1, after: 'export const wired = true;'}]});

test('question recovery keeps two choices, rejects stale answers and suppresses repeats', async () => {
    const result = await runScopeChange({resume: true, answer: 'Use Ctrl + Enter',
        replies: ['{"developerDecisions":[{"question":"private-reply', 'Checking keyboard behavior.' + choices,
            choices, 'Preparing the edit.' + completeEdit]});
    expect(result.response.success, result.response.error).toBe(true);
    expect(result.batches).toHaveLength(1);
    expect(result.batches[0][0].options).toEqual(['Enter', 'Escape']);
    expect(result.acknowledgements).toEqual([false, true, false]);
    expect(result.used).toBe(4);
    expect(result.response.content).toContain('wired = true');
    expect(result.failures).toEqual([]);
});

test('a question retry cannot execute mixed edits and decisions', async () => {
    const mixed = JSON.stringify({developerDecision: question, edits: [{start: 1, end: 1, after: 'private-reply'}]});
    const result = await runScopeChange({resume: true, replies: ['FDO_ASK:{', mixed]});
    expect(result.response.failure).toMatchObject({code: 'SCOPED_REPAIR_INVALID_DECISION', workspaceChanged: false});
    expect(result.batches).toEqual([]);
    expect(result.failures).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('private-reply');
});

test('a developer can cancel a plain-language question without another dispatch', async () => {
    const result = await runScopeChange({resume: true, cancel: true, replies: ['Which shortcut should I keep?\n- Enter\n- Escape']});
    expect(result.batches[0][0].options).toEqual(['Enter', 'Escape']);
    expect(result.acknowledgements).toEqual([false, true, false]);
    expect(result.response.cancelled).toBe(true);
    expect(result.response.content).toBeUndefined();
    expect(result.used).toBe(1);
});

test('a truncated edit and failed correction can fall back to one independent range', async () => {
    const result = await runScopeChange({resume: true, replies: ['{"edits":[', '{"edits":[{"after":"private-reply', 'EXPECT_ISOLATED']});
    expect(result.response.success, result.response.error).toBe(true);
    expect(result.response.content).toContain('wired = true');
    expect(result.used).toBe(3);
});

test('exhausted edit recovery exposes one blocker without rejected payloads', async () => {
    const result = await runScopeChange({resume: true, replies: Array(3).fill('{"edits":[{"after":"private-reply')});
    expect(result.response.failure).toMatchObject({code: 'SCOPED_REPAIR_INVALID_EDITS', workspaceChanged: false});
    expect(result.used).toBe(3);
    expect(result.failures).toHaveLength(1);
    expect(result.response.content).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('private-reply');
});
