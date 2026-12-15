/** @jest-environment node */
import {EventEmitter} from 'node:events';
import {ipcMain} from 'electron';
import {AiCodingAgentChannels as channels} from '../../src/ipc/channels';
import {registerAiCodingAgentHandlers} from '../../src/ipc/ai_coding_agent';
import {sendCodingLlmRequest} from '../../src/utils/ai/generation/codingLlmRequest';
import {readCodingDecisions, runWithDeveloperDecisions} from '../../src/utils/ai/generation/codingDecision';

jest.mock('electron', () => ({ipcMain: {handle: jest.fn()}, app: {isPackaged: false, getAppPath: () => process.cwd()}}));
jest.mock('electron-log/main', () => ({warn: jest.fn()}));
jest.mock('../../src/utils/persistence/store', () => ({settings: {get: (key, fallback) =>
    key === 'ai.coding' ? [{id:'test',provider:'openai',model:'fixture',apiKey:'fixture'}] : fallback}}));
jest.mock('../../src/utils/ai/generation/codingLlmRequest', () => ({sendCodingLlmRequest: jest.fn()}));
jest.mock('../../src/utils/ai/providers/aiProviderClient', () => ({
    __esModule:true, default: class {system() {} abort() {}},
}));

const decision = {question: 'Which storage should I use?', options: ['Local', 'Remote', 'Memory']};
const response = content => ({stream:[{type:'content',content}],complete:async()=>({})});

test('decisions inside constrained file responses pause before returning a draft', async () => {
    const content = JSON.stringify({path:'/index.ts',lines:['FDO_ASK:' + JSON.stringify(decision)]});
    expect(readCodingDecisions(content)).toEqual([decision]);
    expect(readCodingDecisions('I recommend keeping the local store.')).toMatchObject([{options:expect.any(Array)}]);
    expect(readCodingDecisions('Should I keep the local store?')).toBeTruthy();
    expect(readCodingDecisions('```ts\n// Should I keep the store?\n```')).toBeNull();
    expect(() => readCodingDecisions('{"developerDecision":{"question":"Any?","options":["a","a","b"]}}')).toThrow();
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

test.each(['answer','cancel'])('IPC suspends completion until an authorized %s', async operation => {
    registerAiCodingAgentHandlers();
    const handler = channel => ipcMain.handle.mock.calls.find(([id]) => id === channel)[1];
    const requestId = 'decision-' + operation;
    const sender = Object.assign(new EventEmitter(), {isDestroyed:()=>false});
    const event = {sender, senderFrame:{isDestroyed:()=>false,detached:false,send:jest.fn()}};
    sendCodingLlmRequest.mockReset().mockResolvedValueOnce(response(JSON.stringify({developerDecisions:[decision,{question:"When?",options:["Now","Later","Tomorrow"]}]})))
        .mockResolvedValueOnce(response('The local store retains your data.'));
    const result = handler(channels.EXPLAIN_CODE)(event,{requestId,assistantId:'test',prompt:'Explain storage',code:'const a = 1;'});
    await new Promise(resolve => setImmediate(resolve));
    const sent = event.senderFrame.send.mock.calls;
    const question = sent.find(([,data]) => data.type === 'developer-decision')?.[1];
    if (!question) throw new Error(JSON.stringify(await result));
    expect(sent.some(([id]) => id === channels.on_off.STREAM_DONE)).toBe(false);
    const answer = data => handler(channels.ANSWER_DECISION)(event,data);
    const payload = {requestId,decisionId:question.decisionId,answers:['Use local storage only','Tomorrow']};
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
        .mockResolvedValueOnce(batch({...decision,question:'Which   storage should I use?'}))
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
