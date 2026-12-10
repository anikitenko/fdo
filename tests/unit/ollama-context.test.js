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

test('keeps a prompt that fits and raises the window only up to the model limit', () => {
    const messages = [{role: 'user', content: 'x'.repeat(30000)}];
    expect(planContext({messages, configured: 32768, reserve: 4096})).toMatchObject({numCtx: 32768, raised: false, trimmed: false});
    expect(planContext({messages, configured: 8192, modelLimit: 131072, reserve: 4096})).toMatchObject({numCtx: 14336, raised: true, trimmed: false});
    const capped = planContext({messages, configured: 8192, modelLimit: 8192, reserve: 4096});
    expect(capped).toMatchObject({numCtx: 8192, trimmed: true, fits: true});
    expect(estimateTokens(capped.messages)).toBeLessThanOrEqual(8192 - 2048);
    expect(capped.messages.map(message => message.content).join('')).toContain('shortened to fit');
});

test('drops old history before shortening the latest request, and counts images', () => {
    const messages = [{role: 'system', content: 'rules'}, {role: 'user', content: 'a'.repeat(9000)}, {role: 'assistant', content: 'b'.repeat(9000)}, {role: 'user', content: 'final task'}];
    const plan = planContext({messages, configured: 4096, modelLimit: 4096, reserve: 1024});
    expect(plan.messages.map(message => message.content).some(content => content.startsWith('final task'))).toBe(true);
    expect(plan.messages.length).toBeLessThan(messages.length + 1);
    expect(estimateTokens([{role: 'user', content: '', images: ['x', 'y']}])).toBeGreaterThan(3000);
});

test('an Ollama request that fits is sent unchanged without extra lookups', async () => {
    const fetchImpl = jest.fn(async () => responseFor(ollamaEvents(), 'ollama'));
    expect((await ask(fetchImpl, 'short', 'fits')).complete.content).toBe(text);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(chatBody(fetchImpl)[0].options.num_ctx).toBe(4096);
});

test('an oversized prompt raises the context window to what the model supports', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(131072) : responseFor(ollamaEvents(), 'ollama'));
    await ask(fetchImpl, 'word '.repeat(7000), 'raises');
    const [body] = chatBody(fetchImpl);
    expect(body.options.num_ctx).toBeGreaterThan(4096);
    expect(body.options.num_ctx).toBeLessThanOrEqual(131072);
    expect(body.messages.at(-1).content).toBe('word '.repeat(7000));
});

test('a prompt larger than the model window is shortened rather than rejected', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(8192) : responseFor(ollamaEvents(), 'ollama'));
    await ask(fetchImpl, 'word '.repeat(20000), 'shortens');
    const [body] = chatBody(fetchImpl);
    expect(body.options.num_ctx).toBe(8192);
    expect(body.messages.some(message => message.content.includes('omitted to fit'))).toBe(true);
});

test('retries with a stricter estimate when the server still rejects the prompt', async () => {
    let chats = 0;
    const fetchImpl = jest.fn(async url => {
        if (url.endsWith('/api/show')) return show(65536);
        return ++chats === 1 ? tooLong() : responseFor(ollamaEvents(), 'ollama');
    });
    expect((await ask(fetchImpl, 'word '.repeat(1700), 'retries')).complete.content).toBe(text);
    const [first, second] = chatBody(fetchImpl);
    expect(second.options.num_ctx).toBeGreaterThan(first.options.num_ctx);
});

test('surfaces the server error when no adjustment can help', async () => {
    const fetchImpl = jest.fn(async url => url.endsWith('/api/show') ? show(4096) : tooLong());
    await expect(ask(fetchImpl, 'hello', 'rejected')).rejects.toThrow('longer than the context length');
    expect(chatBody(fetchImpl)).toHaveLength(3);
});
