/** @jest-environment node */
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import {estimateTokens, modelContextLimit, planContext} from '../../src/utils/ai/providers/ollamaContext';
import {ollamaEvents, responseFor, consume, text} from '../helpers/aiProviderWire';

beforeAll(() => jest.spyOn(console, 'warn').mockImplementation(() => {}));

const tooLong = () => new Response(JSON.stringify({error: 'the prompt is longer than the context length currently available to the model; shorten the prompt'}), {status: 400, headers: {'content-type': 'application/json'}});
const show = limit => new Response(JSON.stringify({model_info: {'general.architecture': 'llama', 'llama.context_length': limit}, capabilities: ['completion']}), {headers: {'content-type': 'application/json'}});
const chatBody = fetchImpl => fetchImpl.mock.calls.filter(([url]) => url.endsWith('/api/chat')).map(([, init]) => JSON.parse(init.body));
const ask = async (fetchImpl, prompt, model) => consume(await new AiProviderClient({service: 'ollama', model, baseUrl: 'http://localhost:11434',
    max_tokens: 1024, options: {num_ctx: 4096}, fetchImpl}).chat(prompt, {stream: true}));

test('reads the model context window from its metadata', () => {
    expect(modelContextLimit({model_info: {'general.architecture': 'qwen3', 'qwen3.context_length': 40960}})).toBe(40960);
    expect(modelContextLimit({model_info: {'other.context_length': 8192}})).toBe(8192);
    expect(modelContextLimit({model_info: {}})).toBeNull();
});

test('preserves input and honors configured and model context limits', () => {
    const messages = [{role: 'user', content: 'x'.repeat(30000)}];
    expect(planContext({messages, configured: 32768, reserve: 4096})).toMatchObject({numCtx: 32768, fits: true});
    expect(planContext({messages, configured: 8192, modelLimit: 131072, reserve: 4096})).toMatchObject({numCtx: 14336, fits: true});
    expect(planContext({messages, configured: 8192, modelLimit: 131072, reserve: 4096, allowGrowth: false}))
        .toMatchObject({numCtx: 8192, fits: false, messages});
    expect(planContext({messages, configured: 32768, modelLimit: 8192, reserve: 4096}))
        .toMatchObject({numCtx: 8192, fits: false, messages});
});

test('preserves oversized system, history, and source messages, and counts images', () => {
    const messages = [{role: 'system', content: 'rules'.repeat(3000)}, {role: 'user', content: 'history'.repeat(2000)},
        {role: 'user', content: 'source'.repeat(2000)}];
    expect(planContext({messages, configured: 4096, modelLimit: 4096, reserve: 1024}))
        .toMatchObject({fits: false, messages});
    expect(estimateTokens([{role: 'user', content: '', images: ['x', 'y']}])).toBeGreaterThan(3000);
});

test('an Ollama request that fits is sent unchanged without extra lookups', async () => {
    const fetchImpl = jest.fn(async () => responseFor(ollamaEvents(), 'ollama'));
    expect((await ask(fetchImpl, 'short', 'fits')).complete.content).toBe(text);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(chatBody(fetchImpl)[0].options.num_ctx).toBe(4096);
});

test('an oversized prompt never exceeds an explicitly configured context window', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(131072) : responseFor(ollamaEvents(), 'ollama'));
    await expect(ask(fetchImpl, 'word '.repeat(7000), 'explicit-ceiling')).rejects.toThrow('context window');
    expect(fetchImpl.mock.calls.some(([url]) => url.endsWith('/api/show'))).toBe(true);
    expect(chatBody(fetchImpl)).toHaveLength(0);
});

test('rejects oversized coding input rather than discarding system instructions or history', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(4096) : responseFor(ollamaEvents(), 'ollama'));
    const client = new AiProviderClient({service: 'ollama', model: 'coding-input', baseUrl: 'http://localhost:11434',
        max_tokens: 1024, options: {num_ctx: 4096}, fetchImpl});
    client.system('mandatory instructions '.repeat(400));
    client.user('previous source '.repeat(400));
    await expect(consume(await client.chat('current source '.repeat(400), {stream: true}))).rejects.toThrow('context window');
    expect(chatBody(fetchImpl)).toHaveLength(0);
});

test('an oversized image request looks up the model limit and grows an implicit window', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(8192) : responseFor(ollamaEvents(), 'ollama'));
    const client = new AiProviderClient({service: 'ollama', model: 'image-growth', baseUrl: 'http://localhost:11434', max_tokens: 1024, fetchImpl});
    const attachments = Array.from({length: 3}, () => AiProviderClient.Attachment.fromPNG('YQ=='));
    await consume(await client.chat('describe', {stream: true, attachments}));
    expect(fetchImpl.mock.calls.some(([url]) => url.endsWith('/api/show'))).toBe(true);
    expect(chatBody(fetchImpl)[0]).toMatchObject({options: {num_ctx: 6144},
        messages: [{content: 'describe', images: ['YQ==', 'YQ==', 'YQ==']}]});
});

test('rejects instead of shortening when a known model limit is below the configured window', async () => {
    const fetchImpl = jest.fn(async () => responseFor(ollamaEvents(), 'ollama'));
    const client = new AiProviderClient({service: 'ollama', model: 'known-limit', baseUrl: 'http://localhost:11434',
        max_tokens: 1024, options: {num_ctx: 32768}, modelMetadata: {model_info: {'llama.context_length': 8192}}, fetchImpl});
    client.system('mandatory rules');
    await expect(consume(await client.chat('source '.repeat(5000), {stream: true}))).rejects.toThrow('8192-token context');
    expect(fetchImpl).not.toHaveBeenCalled();
});

test('sends the known smaller model limit even when the prompt fits', async () => {
    const fetchImpl = jest.fn(async () => responseFor(ollamaEvents(), 'ollama'));
    const client = new AiProviderClient({service: 'ollama', model: 'known-small', baseUrl: 'http://localhost:11434',
        max_tokens: 1024, options: {num_ctx: 32768}, modelMetadata: {model_info: {'llama.context_length': 8192}}, fetchImpl});
    await consume(await client.chat('hello', {stream: true}));
    expect(chatBody(fetchImpl)[0].options.num_ctx).toBe(8192);
});

test('retries with a stricter estimate without modifying the input', async () => {
    let chats = 0;
    const fetchImpl = jest.fn(async url => {
        if (url.endsWith('/api/show')) return show(65536);
        return ++chats === 1 ? tooLong() : responseFor(ollamaEvents(), 'ollama');
    });
    const client = new AiProviderClient({service: 'ollama', model: 'retries', baseUrl: 'http://localhost:11434', max_tokens: 1024, fetchImpl});
    expect((await consume(await client.chat('word '.repeat(1700), {stream: true}))).complete.content).toBe(text);
    const [first, second] = chatBody(fetchImpl);
    expect(second.options.num_ctx).toBeGreaterThan(4096);
    expect(second.messages).toEqual(first.messages);
});

test('a context-error retry cannot exceed an explicit ceiling or send shortened input', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(65536) : tooLong());
    await expect(ask(fetchImpl, 'word '.repeat(1700), 'retry-ceiling')).rejects.toThrow('context window');
    const bodies = chatBody(fetchImpl);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].options.num_ctx).toBe(4096);
    expect(bodies[0].messages.at(-1).content).toBe('word '.repeat(1700));
});

test('surfaces the server error when no adjustment can help', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(4096) : tooLong());
    await expect(ask(fetchImpl, 'hello', 'rejected')).rejects.toThrow('longer than the context length');
    expect(chatBody(fetchImpl)).toHaveLength(3);
});
