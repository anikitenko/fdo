/** @jest-environment node */
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import {sendCodingLlmRequest} from '../../src/utils/ai/generation/codingLlmRequest';
import {ollamaEvents, responseFor, consume, text} from '../helpers/aiProviderWire';

test('Ollama SDK preserves native context/output limits and image messages without cloud keys', async () => {
    const previous = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'must-not-leak';
    try {
        const fetchImpl = jest.fn(async () => responseFor(ollamaEvents(), 'ollama', true));
        const client = new AiProviderClient({service: 'ollama', model: 'local-test', baseUrl: 'http://localhost:11434', max_tokens: 4096, options: {num_ctx: 16384}, fetchImpl});
        client.system('Plugin workspace only.');
        expect((await consume(await sendCodingLlmRequest(client, 'Build', 'data:image/png;base64,aGVsbG8='))).complete.content).toBe(text);
        const [url, init] = fetchImpl.mock.calls[0];
        expect(url).toBe('http://localhost:11434/api/chat');
        expect(JSON.parse(init.body)).toMatchObject({options: {num_ctx: 16384, num_predict: 4096}});
        expect(JSON.parse(init.body).messages.some(message => message.images?.includes('aGVsbG8='))).toBe(true);
        expect(JSON.stringify(init)).not.toContain('must-not-leak');
        expect(JSON.stringify(init.headers).toLowerCase()).not.toContain('authorization');
    } finally { if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous; }
});

test('Ollama uses OpenAI-compatible Chat Completions for a /v1 base URL', async () => {
    const token = 'ollama-test-token';
    const wire = [
        {choices: [{delta: {content: text}, finish_reason: null}]},
        {choices: [{delta: {}, finish_reason: 'stop'}]},
        {choices: [], usage: {prompt_tokens: 5, completion_tokens: 3}},
    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
    const fetchImpl = jest.fn(async () => new Response(wire, {headers: {'content-type': 'text/event-stream'}}));
    const client = new AiProviderClient({service: 'ollama', model: 'remote-coder', apiKey: token,
        baseUrl: 'https://ollama.example/v1', max_tokens: 128, fetchImpl});
    const response = await client.chat('Review the workspace.', {stream: true});
    expect((await consume(response)).complete.content).toBe(text);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://ollama.example/v1/chat/completions');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${token}`);
    expect(JSON.parse(init.body)).toMatchObject({model: 'remote-coder', stream: true, max_tokens: 128});
});

test('explicit OpenAI mode appends /v1 and sends no invented authorization for keyless servers', async () => {
    const wire = [
        {choices: [{delta: {content: text}, finish_reason: null}]},
        {choices: [{delta: {}, finish_reason: 'stop'}]},
    ].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
    const fetchImpl = jest.fn(async () => new Response(wire, {headers: {'content-type': 'text/event-stream'}}));
    const client = new AiProviderClient({service: 'ollama', model: 'local-test', baseUrl: 'http://localhost:11434',
        ollamaOpenAICompatible: true, fetchImpl});
    expect((await consume(await client.chat('Hello', {stream: true}))).complete.content).toBe(text);
    expect(fetchImpl.mock.calls[0][0]).toBe('http://localhost:11434/v1/chat/completions');
    expect(new Headers(fetchImpl.mock.calls[0][1].headers).has('authorization')).toBe(false);
});

test('explicit native mode uses native chat even when the saved URL ends in /v1', async () => {
    const fetchImpl = jest.fn(async () => responseFor(ollamaEvents(), 'ollama'));
    const client = new AiProviderClient({service: 'ollama', model: 'local-test',
        baseUrl: 'http://localhost:11434/proxy/v1', ollamaOpenAICompatible: false, options: {num_ctx: 16384}, fetchImpl});
    expect((await consume(await client.chat('Hello', {stream: true}))).complete.content).toBe(text);
    expect(fetchImpl.mock.calls[0][0]).toBe('http://localhost:11434/proxy/api/chat');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).options.num_ctx).toBe(16384);
});

test.each([true, false])('Ollama API mode %s supports buffered chat responses', async ollamaOpenAICompatible => {
    const body = ollamaOpenAICompatible
        ? {choices: [{message: {role: 'assistant', content: text}, finish_reason: 'stop'}], usage: {prompt_tokens: 4, completion_tokens: 3}}
        : {message: {role: 'assistant', content: text}, done: true, done_reason: 'stop'};
    const fetchImpl = jest.fn(async () => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}}));
    const client = new AiProviderClient({service: 'ollama', model: 'local-test', baseUrl: 'http://localhost:11434',
        ollamaOpenAICompatible, fetchImpl});
    expect(await client.chat('Hello', {stream: false})).toBe(text);
    expect(fetchImpl.mock.calls[0][0]).toBe(ollamaOpenAICompatible
        ? 'http://localhost:11434/v1/chat/completions' : 'http://localhost:11434/api/chat');
});

test.each(['truncated', 'length', 'error'])('Ollama %s never becomes completed source', async kind => {
    let events = ollamaEvents(text, kind);
    if (kind === 'truncated') events = events.slice(0, 1);
    if (kind === 'error') events = [{error: 'model unloaded'}];
    const client = new AiProviderClient({service: 'ollama', model: 'local-test', fetchImpl: async () => responseFor(events, 'ollama')});
    await expect(consume(await sendCodingLlmRequest(client, 'Build'))).rejects.toThrow();
});
