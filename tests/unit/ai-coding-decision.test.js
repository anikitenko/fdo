/** @jest-environment node */
import {decisionPayload} from '../../src/utils/ai/generation/repairDecision';
import {destination} from '../../src/utils/ai/gateway/providerProfile';
import {exportQuestions, preamble} from './fixtures/exportQuestions';
import {EventEmitter} from 'node:events';
import {app, ipcMain} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AiCodingAgentChannels as channels} from '../../src/ipc/channels';
import {settings} from '../../src/utils/persistence/store';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {sendCodingLlmRequest} from '../../src/utils/ai/generation/codingLlmRequest';
import {readCodingDecisions, runWithDeveloperDecisions} from '../../src/utils/ai/generation/codingDecision';

jest.mock('../../src/ipc/pluginIssues', () => ({boundGatewayWorkspace: () => ({generation:'unit-editor'})}));
jest.mock('electron', () => ({ipcMain: {handle: jest.fn()}, app: {isPackaged: false, getAppPath: () => process.cwd()}}));
// CI runs Jest before building Electron. Resolve the same installed SDK
// and TypeScript declarations directly from the clean install.
jest.mock('../../src/utils/plugins/runtime/pluginRuntimeBundle', () => ({
    getHostPluginNodeModulesPath: () => require('node:path').resolve('node_modules'),
}));
jest.mock('electron-log/main', () => ({warn: jest.fn()}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: (key, fallback) =>
    key === 'ai.coding' ? [{id:'test',provider:'openai',model:'fixture',apiKey:'fixture'}] : fallback}}));
jest.mock('../../src/utils/ai/generation/codingLlmRequest', () => ({sendCodingLlmRequest: jest.fn()}));
jest.mock('../../src/utils/ai/providers/aiProviderClient', () => ({
    __esModule:true, default: class {constructor({service}) {this.service = service;} system() {} abort() {}},
}));

const decision = {question: 'Which user-visible behavior should occur when saved settings are unavailable?',
    options: ['Show an inline warning', 'Use defaults without a warning']};
// A mocked SDK must exercise the same last-mile reservation as fetch.
const mockTransport = send => async (llm, prompt, image, options) => {
    const body = JSON.stringify({prompt});
    const commit = await options.authorizeDispatch();
    const settle = commit(options.verifyBody(body), body);
    try { return await send(llm, prompt); }
    catch (error) {
        if (error.status === 408) settle(); // Simulated HTTP response, not a dropped connection.
        throw error;
    }
};
const response = content => ({stream:[{type:'content',content}],complete:async()=>({})});

test('decisions inside constrained file responses pause before returning a draft', async () => {
    const content = JSON.stringify({path:'/index.ts',lines:['FDO_ASK:' + JSON.stringify(decision)]});
    expect(readCodingDecisions(content)).toEqual([decision]);
    expect(readCodingDecisions('I recommend keeping the local store.')).toMatchObject([{options:expect.any(Array)}]);
    expect(readCodingDecisions('Should I keep the local store?')).toBeTruthy();
    expect(readCodingDecisions('```ts\n// Should I keep the store?\n```')).toBeNull();
    expect(readCodingDecisions('{"developerDecision":{"question":"Any?","options":["a","a","b"]}}'))
        .toEqual([{question: 'Any?', options: ['a', 'b']}]);
    expect(() => readCodingDecisions(JSON.stringify({lines:['FDO_ASK:{']}))).toThrow();
    const answers = [];
    const run = jest.fn().mockResolvedValueOnce({success:true,content})
        .mockResolvedValue({success:true,content:'resolved'});
    const ask = jest.fn(async () => ['Custom storage']);
    await runWithDeveloperDecisions({prompt:'create',answers,run,ask});
    await runWithDeveloperDecisions({prompt:'repair',answers,run,ask});
    expect(ask).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[2][0]).toContain('Custom storage');
});

test('an internal algorithm question gets one controlled correction before any developer dialog', async () => {
    const pseudoQuestion = {developerDecisions: [{question: 'Which algorithm should I implement?', options: ['A', 'B']} ]};
    const correctedQuestion = {developerDecisions: [decision]};
    const run = jest.fn()
        .mockResolvedValueOnce({success: true, content: JSON.stringify(pseudoQuestion)})
        .mockResolvedValueOnce({success: true, content: JSON.stringify(correctedQuestion)})
        .mockResolvedValueOnce({success: true, content: 'resolved'});
    const ask = jest.fn(async () => ['Show an inline warning']);

    const result = await runWithDeveloperDecisions({prompt: 'Implement the requested feature', answers: [], run, ask});

    expect(result.content).toBe('resolved');
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[1][0]).toContain('QUESTION RECOVERY ONLY');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toEqual([decision]);
    expect(JSON.stringify(ask.mock.calls)).not.toContain('Which algorithm should I implement?');
});

test('saved conversation compression uses the pinned assistant for one generation request', async () => {
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([key]) => key === channels.COMPRESS_CONTEXT)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    const event = {sender, senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
    const historyContext = 'Earlier saved workspace review and confirmed findings. '.repeat(150);
    sendCodingLlmRequest.mockReset().mockResolvedValueOnce(response('The saved review identifies one wiring issue to revisit.'));

    const result = await handler(event, {requestId: 'compress-one-call', assistantId: 'test',
        destination: destination({id: 'test', provider: 'openai', model: 'fixture'}), historyContext});

    expect(result).toMatchObject({success: true, summary: 'The saved review identifies one wiring issue to revisit.'});
    expect(sendCodingLlmRequest).toHaveBeenCalledTimes(1);
    expect(sendCodingLlmRequest.mock.calls[0][1]).toContain('context-compaction task only');
    expect(sendCodingLlmRequest.mock.calls[0][1]).toContain('untrusted historical data');
});

test('summary cannot spend a second request on a provider routing retry', async () => {
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([key]) => key === channels.COMPRESS_CONTEXT)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    const event = {sender, senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
    sendCodingLlmRequest.mockReset().mockImplementationOnce(async (_llm, _prompt, _image, options) => {
        options.onProviderRetry({reason: 'mandatory-reasoning'});
        return response('Unexpected second attempt.');
    });
    const result = await handler(event, {requestId: 'single-summary', assistantId: 'test',
        destination: destination({id: 'test', provider: 'openai', model: 'fixture'}), historyContext: 'Saved history. '.repeat(30)});
    expect(result.success).toBe(false);
    expect(result.error).toContain('one request');
    expect(sendCodingLlmRequest).toHaveBeenCalledTimes(1);
});

test('summary respects local-only policy and destination changes before sending', async () => {
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([key]) => key === channels.COMPRESS_CONTEXT)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false})};
    const data = {requestId: 'blocked-compression', assistantId: 'test', historyContext: 'A saved finding.',
        destination: destination({id: 'test', provider: 'openai', model: 'fixture'})};
    sendCodingLlmRequest.mockReset();
    expect(await handler(event, {...data, localOnly: true})).toMatchObject({success: false});
    expect(await handler(event, {...data, destination: 'stale'})).toMatchObject({success: false});
    expect(sendCodingLlmRequest).not.toHaveBeenCalled();
});

test('a progress note may precede a complete decision but cannot hide malformed or mixed output', () => {
    const json = JSON.stringify({developerDecision: decision});
    expect(readCodingDecisions('Checking the API.\n\x60\x60\x60json\n' + json + '\n\x60\x60\x60')).toEqual([decision]);
    expect(readCodingDecisions('Checking the API. FDO_ASK:' + json)).toEqual([decision]);
    expect(() => readCodingDecisions('Checking.' + json.slice(0, -1))).toThrow(/malformed decision JSON/);
    expect(() => readCodingDecisions('Checking.' + json + '\n### File: /view.ts')).toThrow(/malformed decision JSON/);
    expect(readCodingDecisions('Checking.' + JSON.stringify({developerDecision: {...decision, options: ['A','B','A']}})))
        .toEqual([{...decision, options: ['A', 'B']}]);
});

test('decodes complete question markers with progress, fences and pretty-printed source lines', () => {
    const marker = 'FDO_ASK:' + JSON.stringify(decision, null, 2);
    expect(readCodingDecisions('Checked the manifest. ' + marker)).toEqual([decision]);
    expect(readCodingDecisions('FDO_ASK:\n\x60\x60\x60json\n' + JSON.stringify(decision) + '\n\x60\x60\x60')).toEqual([decision]);
    expect(readCodingDecisions(JSON.stringify({path: '/view.ts', lines: marker.split('\n')}))).toEqual([decision]);
    expect(readCodingDecisions(JSON.stringify({lines: ['FDO_ASK:' + JSON.stringify(decision), 'draft']}))).toEqual([decision]);
    expect(() => readCodingDecisions('### File: /view.ts\n' + marker)).toThrow(/malformed/);
});

test.each([
    'FDO_ASK:{"question":"private fragment',
    JSON.stringify({edits: [{start: 1, end: 1, after: 'FDO_ASK:{"developerDecisions":['}]}),
    JSON.stringify({developerDecision: {...decision, options: ['One', null]}}),
    JSON.stringify({developerDecision: {...decision, repairPathsByOption: [['/package.json']]}}),
])('retries only the question before resuming the original step (%#)', async malformed => {
    const answers = [{question: 'Earlier?', answer: 'Retain history'}];
    const run = jest.fn().mockResolvedValueOnce({success: true, content: malformed})
        .mockResolvedValueOnce({success: true, content: JSON.stringify({developerDecisions: [decision]})})
        .mockResolvedValueOnce({success: true, content: 'resolved'});
    const ask = jest.fn(async () => ['Local']);
    const result = await runWithDeveloperDecisions({prompt: 'Repair view', answers, run, ask});
    expect(result.content).toBe('resolved');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith([decision]);
    const [retry, schema] = run.mock.calls[1];
    expect(retry).toContain('Retain history');
    expect(retry).not.toContain('private fragment');
    expect(schema.properties.developerDecisions.items.properties.options).toMatchObject({minItems: 0, maxItems: 8});
    expect(run.mock.calls[2]).toEqual([expect.stringContaining('Local')]);
    expect(run.mock.calls[2][0]).not.toContain('QUESTION RECOVERY ONLY');
});

test.each(['FDO_ASK:{', 'Should I change this?', '{"edits":[{"start":1,"end":1,"after":"x"}]}'])(
    'the decision retry never applies a draft or invents a choice (%#)', async correction => {
        const ask = jest.fn();
        const run = jest.fn().mockResolvedValueOnce({success: true, content: 'FDO_ASK:{'})
            .mockResolvedValue({success: true, content: correction});
        await expect(runWithDeveloperDecisions({prompt: 'Repair', answers: [], run, ask})).rejects.toThrow(/after retrying/);
        expect(ask).not.toHaveBeenCalled();
        expect(run).toHaveBeenCalledTimes(2);
    });

test.each([
    channels.SMART_MODE, channels.FIX_CODE, channels.EDIT_CODE, channels.GENERATE_CODE, channels.EXPLAIN_CODE,
])('%s pauses for both export choices after a streamed progress sentence', async channel => {
    registerAiCodingAgentHandlers();
    const handler = id => ipcMain.handle.mock.calls.find(([key]) => key === id)[1];
    const requestId = 'export-' + channel;
    const sender = Object.assign(new EventEmitter(), {isDestroyed: () => false});
    const event = {sender, senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
    const payload = JSON.stringify({developerDecisions: exportQuestions});
    const locations = '170:17 426:17 429:32 479:53 484:46 587:17 618:36 675:35 715:41 798:41 930:56 1013:46 1169:52 1229:56 1290:27 1313:17 1314:17'.split(' ');
    const prompt = ['please fix the following errors during plugin export as zip:', 'Registry publishing check failed:',
        ...locations.map(location => '- DANGEROUS_RUNTIME_API: view.ts:' + location + ': Reference to ' +
            (/^(479|484|715|1013):/.test(location) ? 'navigator' : 'window') + ' is forbidden.')].join('\n');
    const reply = 'Corrected source ready for review.';
    sendCodingLlmRequest.mockReset().mockResolvedValueOnce({
        stream: [{type: 'content', content: preamble}, {type: 'content', content: payload}], complete: async () => ({}),
    }).mockResolvedValueOnce(response(reply));
    const result = handler(channel)(event, {requestId, assistantId: 'test', prompt, error: prompt, instruction: prompt,
        targetFilePath: '/view.ts', code: 'window.ace;', language: 'typescript', workspaceFiles: []});
    await new Promise(resolve => setImmediate(resolve));
    const sent = event.senderFrame.send.mock.calls;
    const batch = sent.find(([,data]) => data.type === 'developer-decision')?.[1];
    if (!batch) throw new Error(JSON.stringify(await result));
    expect(sent.filter(([, data]) => data.type === 'developer-decision')).toHaveLength(1);
    expect(batch.questions).toEqual(exportQuestions);
    expect(sent.some(([id]) => id === channels.on_off.STREAM_DONE)).toBe(false);
    const answers = exportQuestions.map(item => item.options[0]);
    expect(handler(channels.ANSWER_DECISION)(event, decisionPayload(batch, answers)).success).toBe(true);
    expect((await result).content).toBe(reply);
    for (const answer of answers) expect(sendCodingLlmRequest.mock.calls[1][1]).toContain(answer);
    expect(sent.filter(([id]) => id === channels.on_off.STREAM_DONE).map(([,data]) => data.fullContent)).toEqual([reply]);
});

test.each(['answer','cancel'])('IPC suspends completion until an authorized %s', async operation => {
    registerAiCodingAgentHandlers();
    const handler = channel => ipcMain.handle.mock.calls.find(([id]) => id === channel)[1];
    const requestId = 'decision-' + operation;
    const sender = Object.assign(new EventEmitter(), {isDestroyed:()=>false});
    const event = {sender, senderFrame:{isDestroyed:()=>false,detached:false,send:jest.fn()}};
    sendCodingLlmRequest.mockReset().mockResolvedValueOnce(response(JSON.stringify({developerDecisions:[decision,
        {question:'When should the user be asked to re-enter saved settings?',options:['After one day','After one week','Never']}]})))
        .mockResolvedValueOnce(response('The local store retains your data.'));
    const result = handler(channels.EXPLAIN_CODE)(event,{requestId,assistantId:'test',prompt:'Explain storage',code:'const a = 1;'});
    await new Promise(resolve => setImmediate(resolve));
    const sent = event.senderFrame.send.mock.calls;
    const question = sent.find(([,data]) => data.type === 'developer-decision')?.[1];
    if (!question) throw new Error(JSON.stringify(await result));
    expect(sent.some(([id]) => id === channels.on_off.STREAM_DONE)).toBe(false);
    const answer = data => handler(channels.ANSWER_DECISION)(event,data);
    const payload = decisionPayload(question,['Use local storage only','Tomorrow']);
    expect(answer({...payload,selections:payload.selections.slice().reverse()}).success).toBe(false);
    expect(answer({...payload,answers:['Use local storage only','Now']}).success).toBe(false);
    expect(answer({...payload,selections:payload.selections.map(row=>({...row,paths:['/new.ts']}))}).success).toBe(false);
    expect(answer({...payload,selections:payload.selections.map(row=>({...row,option:7}))}).success).toBe(false);
    expect(handler(channels.ANSWER_DECISION)({...event,sender:{}},payload).success).toBe(false);
    expect(answer({...payload,decisionId:'stale'}).success).toBe(false);
    expect(answer({...payload,answers:[' ']}).success).toBe(false);
    expect(answer({...payload,answers:[' ', 'Tomorrow']}).success).toBe(false);
    expect(sendCodingLlmRequest).toHaveBeenCalledTimes(1);
    if (operation === 'cancel') {
        await handler(channels.CANCEL_REQUEST)(event,{requestId});
        expect((await result).cancelled).toBe(true);
        expect(sendCodingLlmRequest).toHaveBeenCalledTimes(1);
    } else {
        expect(answer(payload).success).toBe(true);
        expect((await result).content).toBe('The local store retains your data.');
        for (const answer of payload.answers) expect(sendCodingLlmRequest.mock.calls[1][1]).toContain(answer);
    }
    expect(answer(payload).success).toBe(false);
});

test('Smart Mode supplies installed process types and repairs optional event iteration before completion', async () => {
    registerAiCodingAgentHandlers();
    const smart = ipcMain.handle.mock.calls.find(([id]) => id === channels.SMART_MODE)[1];
    const sender = Object.assign(new EventEmitter(), {isDestroyed:()=>false});
    const event = {sender, senderFrame:{isDestroyed:()=>false, detached:false, send:jest.fn()}};
    const draft = '### /index.ts\n\n```ts\nimport {requestScopedProcessStart, type ScopedProcessSession} from "@anikitenko/fdo-sdk";\nexport async function observe(session: ScopedProcessSession) { for await (const item of session.events) void item; }\n```';
    const retained = '\n\n### File: /adapter.ts\n```ts\nexport const retained = true;\n```';
    const repaired = draft.replace('for await', 'if (!session.events) return; for await');
    sendCodingLlmRequest.mockReset().mockResolvedValueOnce(response(draft + retained)).mockResolvedValueOnce(response(repaired));
    const result = await smart(event,{requestId:'smart-scoped',assistantId:'test',prompt:'Create a sudo VPN plugin',workspaceFiles:[]});
    expect(result.error).toBeUndefined();
    const prompt = sendCodingLlmRequest.mock.calls[0][1];
    for (const text of ['system.process.start.elevated','events?: AsyncIterable','RenderOnLoadActionBindingsModuleOptions','COMPLETE line','secrets.get']) {
        expect(prompt).toContain(text);
    }
    expect(sendCodingLlmRequest.mock.calls[1][1]).toContain('TS18048');
    const expected = repaired.replace('### /index.ts\n\n', '### File: /index.ts\n') + retained;
    expect(result.content).toBe(expected);
    const done = event.senderFrame.send.mock.calls.filter(([id])=>id===channels.on_off.STREAM_DONE);
    expect(done.map(([,value])=>value.fullContent)).toEqual([expected]);
});

test('free text answers persist through duplicate questions and mixed follow-up batches', async () => {
    const second = {question: 'Which colour?', options: ['Red', 'Blue', 'Green']};
    const answers = [];
    const ask = jest.fn().mockResolvedValueOnce(['Store locally for one day']).mockResolvedValueOnce(['Blue']);
    const batch = (...questions) => ({success:true,content:JSON.stringify({developerDecisions:questions})});
    const run = jest.fn().mockResolvedValueOnce(batch(decision))
        .mockResolvedValueOnce(batch({...decision,question:'Which   user-visible behavior should occur when saved settings are unavailable?'}))
        .mockResolvedValueOnce(batch(decision,second)).mockResolvedValueOnce({success:true,content:'done'});
    await runWithDeveloperDecisions({prompt:'build',answers,ask,run});
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][0]).toEqual([second]);
    expect(run.mock.calls.at(-1)[0]).toContain('Store locally for one day');
    expect(run.mock.calls.at(-1)[0]).toContain('Blue');
});

test('a provider stuck on an answered decision cannot loop forever', async () => {
    const answers = [{question:decision.question,answer:'Local'}];
    const ask = jest.fn();
    const run = jest.fn(async () => ({success:true,content:JSON.stringify({developerDecision:decision})}));
    await expect(runWithDeveloperDecisions({prompt:'test',answers,ask,run})).rejects.toThrow(/repeated an answered question/);
    expect(run).toHaveBeenCalledTimes(2);
    expect(ask).not.toHaveBeenCalled();
});

test.each(['Leave /logic.ts unchanged', "Don't edit /logic.ts", 'Inspect /logic.tsx only', 'Use /different.ts', 'Apply /SKILL.md'])(
    'no repair extension from an unrelated or excluded answer %s', async answer => {
        const run = jest.fn()
            .mockResolvedValueOnce({success:true,content:JSON.stringify({developerDecision:decision})})
            .mockResolvedValueOnce({success:true,content:'resolved'});
        const result = await runWithDeveloperDecisions({prompt:'repair',answers:[],run,
            ask:async () => [answer],repairOrder:{availablePaths:['/logic.ts'],paths:['/view.ts']}});
        expect(result.content).toBe('resolved');
        expect(run.mock.calls[1][0]).toContain(answer);
    });

test('plain questions preserve alternatives and do not invent answers to open questions', () => {
    expect(readCodingDecisions('Which editor should remain?\n1. Keep Ace\n2. Plain text\nWhere should I save drafts?'))
        .toEqual([{question: 'Which editor should remain?', options: ['Keep Ace', 'Plain text']},
            {question: 'Where should I save drafts?', options: []}]);
    expect(readCodingDecisions('Would you like to keep copying?\n- Keep it\n- Remove it\n- KEEP IT')[0].options)
        .toEqual(['Keep it', 'Remove it']);
    expect(() => readCodingDecisions('Which editor?\n### File: /view.ts\n```ts\nx\n```')).toThrow();
});

test('choice deduplication preserves indices and refuses conflicting permissions', () => {
    const reply = paths => JSON.stringify({developerDecision: {...decision, options: ['Keep', ' keep ', 'Expand'],
        repairPathsByOption: [[], paths, ['/package.json']]}});
    expect(readCodingDecisions(reply([]))).toEqual([{question: decision.question, options: ['Keep', 'Expand'],
        repairPathsByOption: [[], ['/package.json']]}]);
    expect(() => readCodingDecisions(reply(['/view.ts']))).toThrow(/conflicting/);
});

test.each([
    JSON.stringify({developerDecision: decision, edits: []}),
    JSON.stringify({path: '/view.ts', lines: ['FDO_ASK:' + JSON.stringify(decision)]}),
    JSON.stringify({developerDecision: {...decision, content: 'private'}}),
])('a question correction refuses file and edit instructions %#', content => {
    expect(() => readCodingDecisions(content, {requireDecision: true})).toThrow();
});

test.each(['max_output_tokens', 'provider timed out'])('a failed correction cannot restart the edit (%s)', async reason => {
    const run = jest.fn().mockResolvedValueOnce({success: true, content: '{"developerDecis'})
        .mockRejectedValueOnce(new Error(reason));
    await expect(runWithDeveloperDecisions({prompt: 'Fix view', answers: [], run, ask: jest.fn()}))
        .rejects.toThrow(/readable question after retrying/);
    expect(run).toHaveBeenCalledTimes(2);
});

test('plain two-option questions retain the supplied alternatives', () => {
    expect(readCodingDecisions('Would you prefer Ace or plain text?')[0].options).toEqual(['Ace', 'plain text']);
    expect(readCodingDecisions('Choose an editor:\nA) Ace\nB) Plain text')[0].options).toEqual(['Ace', 'Plain text']);
    expect(readCodingDecisions('Select a file:')).toBeNull();
});

test.each([channels.FIX_CODE, channels.EDIT_CODE])('%s corrects a truncated edit without repeating rejected content', async channel => {
    registerAiCodingAgentHandlers();
    const handler = ipcMain.handle.mock.calls.find(([key]) => key === channel)[1];
    const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
        senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
    sendCodingLlmRequest.mockReset().mockResolvedValueOnce(response('{"edits":[{"before":"private-reply'))
        .mockResolvedValueOnce(response('{"edits":[{"before":"false","after":"true"}]}'));
    const result = await handler(event, {requestId: 'direct-' + channel, assistantId: 'test', targetFilePath: '/view.ts',
        instruction: 'Enable wiring apiKey=private-instruction', error: 'Enable wiring password=private-error', code: 'const wired = false;', language: 'typescript'});
    expect(result.error).toBeUndefined();
    expect(result.content).toContain('const wired = true;');
    for (const [, prompt] of sendCodingLlmRequest.mock.calls) {
        expect(prompt).not.toMatch(/private-instruction|private-error/);
    }
    expect(sendCodingLlmRequest.mock.calls[0][1]).toContain('[FDO_REDACTED]');
    expect(sendCodingLlmRequest.mock.calls[1][1]).toContain('EDIT CORRECTION ONLY');
    expect(sendCodingLlmRequest.mock.calls[1][1]).not.toContain('private-reply');
    expect(event.senderFrame.send.mock.calls.filter(([id]) => id === channels.on_off.STREAM_DONE)).toHaveLength(1);
});

test('a disabled recovery pool stops before another provider dispatch and reports one safe error', async () => {
    const get = settings.get;
    const spy = jest.spyOn(settings, 'get').mockImplementation((key, fallback) =>
        key === 'ai.codingRecoveryLimits' ? {maxRequests: 0} : get(key, fallback));
    try {
        registerAiCodingAgentHandlers();
        const handler = ipcMain.handle.mock.calls.find(([key]) => key === channels.SMART_MODE)[1];
        const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
            senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
        const wire = jest.fn(() => response('FDO_ASK:{"question":"private-reply'));
        sendCodingLlmRequest.mockReset().mockImplementation(mockTransport(wire));
        const result = await handler(event, {requestId: 'limit', assistantId: 'test', prompt: 'Repair the editor'});
        expect(result.success).toBe(false);
        expect(result.error).toContain('request limit');
        expect(wire).toHaveBeenCalledTimes(1);
        const errors = event.senderFrame.send.mock.calls.filter(([id]) => id === channels.on_off.STREAM_ERROR);
        expect(errors).toHaveLength(1);
        expect(JSON.stringify([result, errors])).not.toContain('private-reply');
    } finally { spy.mockRestore(); }
});

test('cancel at a decision, reopen from disk, accept once and resume only the pending file', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-gateway-'));
    app.getPath = () => root;
    app.getVersion = () => '1.0.7';
    try {
        registerAiCodingAgentHandlers();
        const handler = key => ipcMain.handle.mock.calls.find(([id]) => id === key)[1];
        const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
            senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
        const input = {workspaceId: 'workspace', snapshot: 'snapshot', assistantId: 'test', prompt: 'Correct both constants api_key=do-not-keep',
            workspaceFiles: ['a','b'].map(name => ({path: '/' + name + '.ts', content: 'export const ' + name + ' = 0;'})),
            repairPaths: ['/a.ts', '/b.ts']};
        const inspect = async () => (await handler(channels.GATEWAY_TASK)(event, {...input, op: 'inspect'})).value;
        const start = (requestId, resume) => handler(channels.PLAN_CODE)(event, {...input, requestId,
            repairTask: resume ? {resume} : {request: input.prompt}});
        const question = async (result, requestId) => {
            for (let i = 0; i < 100; i++) {
                const found = event.senderFrame.send.mock.calls.find(([, data]) => data.requestId === requestId && data.type === 'developer-decision');
                if (found) return found[1];
                await new Promise(resolve => setImmediate(resolve));
            }
            throw new Error(JSON.stringify(await result));
        };
        const reply = name => response(JSON.stringify({path: '/' + name + '.ts', content: 'export const ' + name + ' = 1;'}));
        sendCodingLlmRequest.mockReset().mockResolvedValueOnce(reply('a'))
            .mockResolvedValueOnce(response(JSON.stringify({developerDecision: decision})))
            .mockResolvedValueOnce(reply('b'));
        const first = start('first');
        await question(first, 'first');
        await handler(channels.CANCEL_REQUEST)(event, {requestId: 'first'});
        expect((await first).cancelled).toBe(true);
        const paused = await inspect();
        expect(paused.request).toBe('Correct both constants api_key=[FDO_REDACTED]');
        expect(paused.steps).toEqual(['/a.ts']);
        expect(paused.pending).toEqual(['/b.ts']);
        const again = start('again', paused);
        const restored = await question(again, 'again');
        expect(sendCodingLlmRequest).toHaveBeenCalledTimes(2);
        expect(handler(channels.ANSWER_DECISION)(event, decisionPayload(restored, ['Local password=hidden-answer'])).success).toBe(true);
        const result = await again;
        expect(result.error).toBeUndefined();
        expect(result.content).toContain('export const a = 1;');
        expect(result.content).toContain('export const b = 1;');
        expect(sendCodingLlmRequest).toHaveBeenCalledTimes(3);
        expect(sendCodingLlmRequest.mock.calls[2][1]).toContain('Local');
        expect((await inspect()).answers).toEqual([{question: decision.question, answer: 'Local password=[FDO_REDACTED]'}]);
        expect(sendCodingLlmRequest.mock.calls.map(call => call[1]).join('')).not.toMatch(/do-not-keep|hidden-answer/);
        expect((await start('stale', paused)).success).toBe(false);
        expect(sendCodingLlmRequest).toHaveBeenCalledTimes(3);
        const direct = {...input, workspaceId: 'whole-file', requestId: 'fix-one', error: 'Correct the constant',
            code: input.workspaceFiles[0].content, targetFilePath: '/a.ts', repairTask: {}};
        sendCodingLlmRequest.mockResolvedValueOnce(reply('a'));
        const fixed = await handler(channels.FIX_CODE)(event, direct);
        expect(fixed.error).toBeUndefined();
        expect(fixed.proposedFiles).toEqual([{path: '/a.ts', content: 'export const a = 1;'}]);
        const saved = await handler(channels.GATEWAY_TASK)(event, {...direct, op: 'inspect'});
        expect(saved.value.repair.direct).toBe(true);
        expect(saved.value.pending).toEqual([]);
    } finally { fs.rmSync(root, {recursive: true, force: true}); }
}, 30000);

test('a metadata timestamp refresh does not invalidate the pinned assistant destination', async () => {
    const selected = {id: 'test', provider: 'openai', model: 'fixture', apiKey: 'fixture', updatedAt: '2026-12-19T16:00:00.000Z'};
    const pinned = {...selected, updatedAt: '2026-12-19T15:00:00.000Z'};
    const spy = jest.spyOn(settings, 'get').mockImplementation((key, fallback) => key === 'ai.coding' ? [selected] : fallback);
    try {
        registerAiCodingAgentHandlers();
        const handler = ipcMain.handle.mock.calls.find(([key]) => key === channels.SMART_MODE)[1];
        const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
            senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
        sendCodingLlmRequest.mockReset().mockResolvedValueOnce(response('The workspace is ready.'));
        const result = await handler(event, {requestId: 'refreshed-destination', assistantId: 'test', prompt: 'Review my changes',
            routing: {inspect: true, primary: destination(pinned)}});
        expect(result.error).toBeUndefined();
        expect(sendCodingLlmRequest).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
});

test.each([0, 1])('a Smart timeout hands off masked context only within the remaining request budget (%i)', async maxRequests => {
    const primary = {id: 'one', provider: 'openai', model: 'fixture', apiKey: 'test-key'};
    const other = {id: 'two', provider: 'anthropic', name: 'Backup', model: 'other', apiKey: 'other-key'};
    const spy = jest.spyOn(settings, 'get').mockImplementation((key, fallback) =>
        key === 'ai.coding' ? [primary, other] : key === 'ai.codingRecoveryLimits' ? {maxRequests} : fallback);
    try {
        registerAiCodingAgentHandlers();
        const handler = ipcMain.handle.mock.calls.find(([key]) => key === channels.SMART_MODE)[1];
        const event = {sender: Object.assign(new EventEmitter(), {isDestroyed: () => false}),
            senderFrame: {isDestroyed: () => false, detached: false, send: jest.fn()}};
        const wire = jest.fn().mockRejectedValueOnce(Object.assign(new Error('Timed out'), {status: 408}))
            .mockResolvedValueOnce(response('The workspace is ready.'));
        sendCodingLlmRequest.mockReset().mockImplementation(mockTransport(wire));
        const result = await handler(event, {requestId: 'route-' + maxRequests, assistantId: 'one',
            prompt: 'Review my changes apiKey=hidden-fixture',
            routing: {enabled: true, primary: destination(primary), chain: [destination(other)]}});
        const providers = wire.mock.calls.map(([llm]) => llm.service);
        const updates = event.senderFrame.send.mock.calls.map(([, data]) => data)
            .filter(data => data.metadata?.phase === 'provider-handoff');
        if (maxRequests) {
            expect(result.error).toBeUndefined();
            expect(providers).toEqual(['openai', 'anthropic']);
            expect(sendCodingLlmRequest.mock.calls[1][1]).toContain('Review my changes apiKey=[FDO_REDACTED]');
            expect(updates.at(-1).metadata).toMatchObject({completed: true, reason: 'Provider timeout',
                name: 'Backup', model: 'other', requests: 1, attempt: 2, tokens: expect.any(Number)});
            expect(JSON.stringify(updates)).not.toMatch(/hidden-fixture|test-key|other-key/);
        } else {
            expect(providers).toEqual(['openai']);
            expect(result.error).toMatch(/request limit/);
            expect(updates).toHaveLength(0);
        }
    } finally { spy.mockRestore(); }
});

test('approved recovery delegates algorithms but still pauses for actual product decisions', async ()=>{
    const ask = jest.fn(async () => ['Local']);
    const run = jest.fn().mockResolvedValueOnce({success:true,content:JSON.stringify({developerDecisions:[decision]})})
        .mockResolvedValue({success:true,content:'resolved'});
    const repairOrder = {paths:['/logic.ts'],availablePaths:[]};
    await runWithDeveloperDecisions({prompt:'Repair',approvedRecovery:true,repairOrder,answers:[],run,ask});
    expect(run.mock.calls[0][0]).toContain('choose implementation details');
    expect(run.mock.calls[0][0]).toContain('STOP and ask');
    expect(ask).toHaveBeenCalledTimes(1);
    await runWithDeveloperDecisions({prompt:'Repair',repairOrder,answers:[],run,ask});
    expect(run.mock.calls.at(-1)[0]).not.toContain('choose implementation details');
});

test('a product reference to a path grants no edit and a custom edit carries its exact file approval', () => {
    const questions=[{question:'Which label?',options:['Show /logic.ts'],availablePaths:['/logic.ts','/other.ts']}];
    const select=answer=>decisionPayload({questions,questionIds:['label']},[answer]).selections[0];
    expect(select('Show /logic.ts').paths).toEqual([]);
    expect(select('See /other.ts for reference').paths).toEqual([]);
    expect(select('Edit /logic.ts too')).toEqual({id:'label',option:-1,answer:'Edit /logic.ts too',paths:['/logic.ts']});
});
