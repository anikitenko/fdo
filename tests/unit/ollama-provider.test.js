const {normalizeOllamaBaseUrl, listOllamaModels, inspectOllamaModel, ollamaLlmOptions} = require('../../src/utils/ai/providers/ollamaProvider.cjs');
const {readLiveAiConfig, preflightLiveAi} = require('../../scripts/lib/live-ai-config.cjs');
const {createReliabilityPlan} = require('../../scripts/lib/live-ai-reliability.cjs');

const reply = data => jest.fn(async () => ({ok: true, json: async () => data}));

test('discovers downloaded models through the native endpoint without credentials', async () => {
    const fetchImpl = reply({models: [{name: 'local-model:8b'}]});
    expect(await listOllamaModels(undefined, {fetchImpl})).toEqual([{label: 'local-model:8b', value: 'local-model:8b', provider: 'ollama'}]);
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:11434/api/tags', expect.objectContaining({method: 'GET', headers: {'Content-Type': 'application/json'}}));
});

test('validates screenshot capability without generating tokens', async () => {
    const fetchImpl = reply({capabilities: ['completion', 'vision']});
    await preflightLiveAi({provider: 'ollama', model: 'local-model'}, 'Web Tools Workbench', {fetchImpl});
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:11434/api/show', expect.objectContaining({body: JSON.stringify({model: 'local-model'})}));
    await expect(preflightLiveAi({provider: 'ollama', model: 'text-model'}, 'Web Tools Workbench', {fetchImpl: reply({capabilities: ['completion']})})).rejects.toThrow('does not support images');
    await expect(preflightLiveAi({provider: 'ollama', model: 'text-model'}, 'renames a plugin', {fetchImpl: reply({capabilities: ['completion']})})).resolves.toBeUndefined();
});

test('reuses coding metadata by endpoint, model and token while rechecking vision', async () => {
    const host = 'https://ollama-metadata.example';
    const fetchImpl = reply({capabilities: ['completion', 'thinking']});
    const options = {apiKey: 'test-a', fetchImpl, reuseCodingMetadata: true};
    const modelMetadata = await inspectOllamaModel(host, 'coder', options);
    await expect(inspectOllamaModel(host, 'coder', {...options, requireVision: true})).rejects.toThrow('does not support images');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    for (const [baseUrl, model, apiKey] of [[host, 'coder', 'test-b'], [host, 'other', 'test-a'], [host + '/other', 'coder', 'test-a']]) {
        await inspectOllamaModel(baseUrl, model, {...options, apiKey});
    }
    await inspectOllamaModel(host, 'coder', {...options, reuseCodingMetadata: false});
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(ollamaLlmOptions({provider: 'ollama', modelMetadata, defaultThinkingMode: 'off'})).toMatchObject({think: false});
    expect(ollamaLlmOptions({provider: 'ollama', modelMetadata, defaultThinkingMode: 'on'})).toMatchObject({think: true});
    expect(ollamaLlmOptions({provider: 'ollama', modelMetadata, defaultThinkingMode: 'auto'})).not.toHaveProperty('think');
});

test('accepts remote-hosted models but rejects non-generation models', async () => {
    await expect(inspectOllamaModel(undefined, 'model', {fetchImpl: reply({capabilities: ['completion'], remote_host: 'https://ollama.com'})})).resolves.toBeDefined();
    await expect(inspectOllamaModel(undefined, 'model', {fetchImpl: reply({capabilities: ['embedding']})})).rejects.toThrow('text-generation');
});

test('sends the optional access token as a bearer header, over HTTPS or localhost only', async () => {
    const fetchImpl = reply({models: []});
    await listOllamaModels('https://ollama.example.com', {apiKey: ' secret ', fetchImpl});
    expect(fetchImpl.mock.calls[0][1].headers).toEqual({'Content-Type': 'application/json', Authorization: 'Bearer secret'});
    await listOllamaModels('http://localhost:11434', {apiKey: 'secret', fetchImpl});
    await expect(listOllamaModels('http://ollama.example.com', {apiKey: 'secret', fetchImpl})).rejects.toThrow('only over HTTPS');
    expect(ollamaLlmOptions({provider: 'ollama', baseUrl: 'https://ollama.example.com', apiKey: 'secret'}))
        .toMatchObject({baseUrl: 'https://ollama.example.com', apiKey: 'secret'});
    expect(() => ollamaLlmOptions({provider: 'ollama', baseUrl: 'http://ollama.example.com', apiKey: 'secret'})).toThrow('only over HTTPS');
    await expect(listOllamaModels('https://ollama.example.com', {apiKey: 'secret', fetchImpl: jest.fn(async () => ({ok: false, status: 401, json: async () => ({})}))})).rejects.toThrow('rejected the access token');
});

test('reports missing models and connection failure clearly', async () => {
    await expect(inspectOllamaModel(undefined, 'missing', {fetchImpl: reply({error: 'model not found'})})).rejects.toThrow('model not found');
    await expect(listOllamaModels(undefined, {fetchImpl: jest.fn().mockRejectedValue(new Error('ECONNREFUSED'))})).rejects.toThrow('Check the server URL');
});

test('aborts stalled model discovery and releases its timer', async () => {
    jest.useFakeTimers();
    try {
        const fetchImpl = jest.fn((_url, {signal}) => new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')), {once: true});
        }));
        const result = listOllamaModels(undefined, {fetchImpl});
        const assertion = expect(result).rejects.toThrow('aborted');
        jest.advanceTimersByTime(15000);
        await assertion;
        expect(jest.getTimerCount()).toBe(0);
    } finally { jest.useRealTimers(); }
});

test.each(['ftp://localhost', 'http://user:password@localhost', 'http://localhost?key=x', 'http://localhost#x'])('rejects invalid endpoint %s', url => {
    expect(() => normalizeOllamaBaseUrl(url)).toThrow('Ollama URL');
});

test('keyless config ignores inherited hosted credentials and preserves local settings', () => {
    const config = readLiveAiConfig({FDO_TEST_AI_PROVIDER: 'ollama', FDO_TEST_AI_MODEL: 'local:8b', FDO_TEST_AI_API_KEY: 'secret', FDO_TEST_AI_BASE_URL: 'http://localhost:11434/', FDO_TEST_AI_CONTEXT_LENGTH: '16384'});
    expect(config).toEqual({provider: 'ollama', model: 'local:8b', apiKey: '', limit: 50, maximumRequestLimit: 86,
        requestProgressAllowance: 36, requestBudgetMode: 'adaptive', defaultThinkingMode: 'auto', firstResponseTimeoutMs: 300000, baseUrl: 'http://localhost:11434', contextLength: 16384,
        timeoutPolicy: {mode: 'adaptive', initialMs: 600000, maximumMs: 7200000, perFileMs: 120000, maximumFiles: 36}});
    expect(ollamaLlmOptions(config)).toEqual({baseUrl: config.baseUrl, apiKey: '', ollamaOpenAICompatible: false, options: {num_ctx: 16384}});
    const plan = createReliabilityPlan([{provider: 'ollama', model: config.model, contextLength: 16384}], {repeat: 1, env: {}});
    expect(plan[0]).toMatchObject({apiKeyEnv: null, contextLength: 16384});
    expect(JSON.stringify(plan)).not.toContain('secret');
});

test('passes a dedicated remote Ollama token to preflight without embedding it in reliability plans', async () => {
    const env = {FDO_TEST_AI_PROVIDER: 'ollama', FDO_TEST_AI_MODEL: 'remote',
        FDO_TEST_AI_BASE_URL: 'https://ollama.example', FDO_TEST_OLLAMA_TOKEN: 'ollama-test-token',
        FDO_TEST_AI_API_KEY: 'unrelated-hosted-key'};
    const config = readLiveAiConfig(env);
    const fetchImpl = jest.fn(reply({capabilities: ['completion']}));
    await preflightLiveAi(config, 'live review', {fetchImpl});
    expect(fetchImpl).toHaveBeenCalledWith('https://ollama.example/api/show', expect.objectContaining({
        headers: expect.objectContaining({Authorization: 'Bearer ollama-test-token'}), redirect: 'error',
    }));
    expect(() => readLiveAiConfig({...env, FDO_TEST_AI_BASE_URL: 'http://ollama.example'})).toThrow('HTTPS');
    const [run] = createReliabilityPlan([{provider: 'ollama', model: config.model}], {repeat: 1, env});
    expect(run.apiKeyEnv).toBe('FDO_TEST_OLLAMA_TOKEN');
    expect(JSON.stringify(run)).not.toContain(env.FDO_TEST_OLLAMA_TOKEN);
});

test('hosted providers still require explicit credentials; all providers keep bounded requests', () => {
    expect(() => readLiveAiConfig({FDO_TEST_AI_MODEL: 'hosted'})).toThrow('require FDO_TEST_AI_API_KEY');
    expect(() => readLiveAiConfig({FDO_TEST_AI_PROVIDER: 'ollama', FDO_TEST_AI_MODEL: 'local', FDO_TEST_AI_MAX_REQUESTS: '0'})).toThrow('integer from 1 to 50');
    expect(() => ollamaLlmOptions({provider: 'ollama', contextLength: 0})).toThrow('context length');
    expect(ollamaLlmOptions({provider: 'openai'})).toEqual({});
});

test('discovers and preflights models through an OpenAI-compatible Ollama /v1 catalog', async () => {
    const env = {FDO_TEST_AI_PROVIDER: 'ollama', FDO_TEST_AI_MODEL: 'remote-coder',
        FDO_TEST_AI_BASE_URL: 'https://ollama.example/v1', FDO_TEST_OLLAMA_TOKEN: 'test-token'};
    const config = readLiveAiConfig(env);
    const fetchImpl = reply({data: [{id: 'remote-coder'}]});
    expect(await listOllamaModels(config.baseUrl, {apiKey: config.apiKey, fetchImpl}))
        .toEqual([{label: 'remote-coder', value: 'remote-coder', provider: 'ollama'}]);
    await expect(preflightLiveAi(config, 'submits live question', {fetchImpl})).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
        'https://ollama.example/v1/models', 'https://ollama.example/v1/models',
    ]);
    expect(fetchImpl.mock.calls[0][1].headers).toMatchObject({Authorization: 'Bearer test-token'});
});

test.each([
    ['http://localhost:11434', true, 'http://localhost:11434/v1/models'],
    ['http://localhost:11434/proxy/v1', true, 'http://localhost:11434/proxy/v1/models'],
    ['http://localhost:11434/proxy/v1', false, 'http://localhost:11434/proxy/api/tags'],
])('uses the selected API for model discovery at %s (%s)', async (baseUrl, ollamaOpenAICompatible, expected) => {
    const fetchImpl = reply(ollamaOpenAICompatible ? {data: [{id: 'm'}]} : {models: [{name: 'm'}]});
    expect(await listOllamaModels(baseUrl, {ollamaOpenAICompatible, fetchImpl})).toEqual([{label: 'm', value: 'm', provider: 'ollama'}]);
    expect(fetchImpl.mock.calls[0][0]).toBe(expected);
});

test('does not claim image support from an OpenAI-compatible catalog without capabilities', async () => {
    const fetchImpl = reply({data: [{id: 'm'}]});
    const metadata = await inspectOllamaModel('http://localhost:11434', 'm', {ollamaOpenAICompatible: true, fetchImpl});
    expect(metadata.capabilities).toBeUndefined();
    await expect(inspectOllamaModel('http://localhost:11434', 'm', {ollamaOpenAICompatible: true, fetchImpl, requireVision: true}))
        .rejects.toThrow('does not advertise image support');
    expect(() => ollamaLlmOptions({provider: 'ollama', ollamaOpenAICompatible: 'false'})).toThrow('enabled or disabled');
});
