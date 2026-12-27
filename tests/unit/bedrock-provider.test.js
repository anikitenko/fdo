/** @jest-environment node */
import {ConverseCommand, ConverseStreamCommand} from '@aws-sdk/client-bedrock-runtime';
import {ListFoundationModelsCommand, ListInferenceProfilesCommand} from '@aws-sdk/client-bedrock';
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';
import {configureUsageLedger} from '../../src/utils/ai/billing/ledger';
import {listBedrockModels} from '../../src/utils/ai/providers/bedrock';
import {destination, modelKey, providerProfile} from '../../src/utils/ai/gateway/providerProfile';
import {consume} from '../helpers/aiProviderWire';

const model = 'anthropic.claude-3-haiku-20240307-v1:0';
const tool = {name: 'lookup', description: 'Look up a value', input_schema: {type: 'object', properties: {query: {type: 'string'}}}};

test('Bedrock streams text, tool proposals, and usage through the shared completion contract', async () => {
    const stream = (async function* () {
        yield {messageStart: {role: 'assistant'}};
        yield {contentBlockDelta: {contentBlockIndex: 0, delta: {text: 'Checking '}}};
        yield {contentBlockStart: {contentBlockIndex: 1, start: {toolUse: {toolUseId: 'call-1', name: 'lookup'}}}};
        yield {contentBlockDelta: {contentBlockIndex: 1, delta: {toolUse: {input: '{"query":'}}}};
        yield {contentBlockDelta: {contentBlockIndex: 1, delta: {toolUse: {input: '"weather"}'}}}};
        yield {messageStop: {stopReason: 'tool_use'}};
        yield {metadata: {usage: {inputTokens: 14, outputTokens: 8, totalTokens: 22, cacheReadInputTokens: 2,
            cacheWriteInputTokens: 3, cacheDetails: [{ttl: '5m', inputTokens: 1}, {ttl: '1h', inputTokens: 2}]}}};
    })();
    const runtimeClient = {send: jest.fn(async (command, requestOptions) => {
        expect(command).toBeInstanceOf(ConverseStreamCommand);
        expect(requestOptions.abortSignal).toBeInstanceOf(AbortSignal);
        return {stream};
    })};
    const client = new AiProviderClient({service: 'bedrock', model, awsRegion: 'us-west-2', awsProfile: 'fdo-test',
        bedrockRuntimeClient: runtimeClient, tools: [tool], max_tokens: 1024, extended: true});
    client.system('Use only approved tools.');
    client.user('Earlier question');
    client.assistant('Earlier answer');

    const result = await consume(await client.chat('Look this up', {stream: true}));

    expect(result.complete).toEqual({content: 'Checking ', tool_calls: [{id: 'call-1', name: 'lookup', input: {query: 'weather'}}],
        usage: {input_tokens: 19, output_tokens: 8, total_tokens: 27, cached_input_tokens: 2,
            cache_write_tokens: 3, cache_write_1h_tokens: 2}});
    expect(runtimeClient.send.mock.calls[0][0].input).toMatchObject({
        modelId: model,
        system: [{text: 'Use only approved tools.'}],
        messages: [{role: 'user', content: [{text: 'Earlier question'}]}, {role: 'assistant', content: [{text: 'Earlier answer'}]},
            {role: 'user', content: [{text: 'Look this up'}]}],
        inferenceConfig: {maxTokens: 1024},
        toolConfig: {tools: [{toolSpec: {name: 'lookup', inputSchema: {json: tool.input_schema}}}]},
    });
});

test('Bedrock buffered requests map uploaded images and PDFs and always set maxTokens', async () => {
    const runtimeClient = {send: jest.fn(async command => {
        expect(command).toBeInstanceOf(ConverseCommand);
        return {output: {message: {content: [{text: 'Reviewed.'}]}}, stopReason: 'end_turn',
            usage: {inputTokens: 6, outputTokens: 2, totalTokens: 8}};
    })};
    const client = new AiProviderClient({service: 'bedrock', model, bedrockRuntimeClient: runtimeClient, max_tokens: 77, extended: true});

    const result = await client.chat('Review these files', {attachments: [
        AiProviderClient.Attachment.fromPNG('YQ=='), AiProviderClient.Attachment.fromPDF('Yg=='),
    ]});

    expect(result).toMatchObject({content: 'Reviewed.', usage: {input_tokens: 6, output_tokens: 2, total_tokens: 8}});
    const request = runtimeClient.send.mock.calls[0][0].input;
    expect(request.inferenceConfig.maxTokens).toBe(77);
    expect(request.messages[0].content).toEqual([
        {text: 'Review these files'},
        {image: {format: 'png', source: {bytes: Buffer.from('a')}}},
        {document: {format: 'pdf', name: 'attachment.pdf', source: {bytes: Buffer.from('b')}}},
    ]);
});

test('Bedrock response usage is priced using the selected region and inference profile', async () => {
    const ledger = configureUsageLedger({now: () => '2026-12-24T12:00:00.000Z'});
    const foundationModelId = 'anthropic.claude-haiku-4-5-20251001-v1:0';
    const runtimeClient = {send: jest.fn(async () => ({output: {message: {content: [{text: 'Ready.'}]}}, stopReason: 'end_turn',
        usage: {inputTokens: 1000, outputTokens: 100}}))};
    const client = new AiProviderClient({service: 'bedrock', model: `global.${foundationModelId}`, awsRegion: 'us-east-1',
        modelMetadata: {foundationModelId}, bedrockRuntimeClient: runtimeClient, extended: true});

    await client.chat('Respond briefly.');

    expect(ledger.entries[0]).toMatchObject({provider: 'bedrock', awsRegion: 'us-east-1',
        cost: {status: 'estimated', inputCost: .001, outputCost: .0005, totalCost: .0015,
            pricing: {verifiedAt: '2026-12-24'}}});
});

test('Bedrock model discovery includes text models and active inference profiles with modality metadata', async () => {
    const controlClient = {send: jest.fn(async command => {
        if (command instanceof ListFoundationModelsCommand) return {modelSummaries: [{
            modelId: model, modelName: 'Claude 3 Haiku', providerName: 'Anthropic', inputModalities: ['TEXT', 'IMAGE'],
            outputModalities: ['TEXT'], responseStreamingSupported: true, inferenceTypesSupported: ['ON_DEMAND'],
        }]};
        if (command instanceof ListInferenceProfilesCommand) return {inferenceProfileSummaries: [{
            inferenceProfileId: 'us.anthropic.claude-3-haiku-20240307-v1:0', inferenceProfileName: 'US Claude Haiku',
            status: 'ACTIVE', models: [{modelArn: `arn:aws:bedrock:us-east-1::foundation-model/${model}`}],
        }, {inferenceProfileId: 'inactive', status: 'NOT_READY', models: [{modelArn: `arn:aws:bedrock:us-east-1::foundation-model/${model}`}]}]};
        throw new Error(`Unexpected command ${command.constructor.name}`);
    })};

    const models = await listBedrockModels({awsRegion: 'us-east-1', bedrockControlClient: controlClient});

    expect(models.map(item => item.value)).toEqual([model, 'us.anthropic.claude-3-haiku-20240307-v1:0']);
    expect(models[0].modelMetadata).toMatchObject({provider: 'bedrock', inputModalities: ['TEXT', 'IMAGE'], streaming: true,
        responseStreamingSupported: true, supportsToolUse: true, capabilities: ['tools']});
    expect(controlClient.send.mock.calls[0][0].input.byOutputModality).toBe('TEXT');
});

test('Bedrock model discovery excludes Nova Sonic models that do not support Converse', async () => {
    const sonicModel = 'amazon.nova-2-5-sonic';
    const controlClient = {send: jest.fn(async command => {
        if (command instanceof ListFoundationModelsCommand) return {modelSummaries: [
            {modelId: model, outputModalities: ['TEXT'], inferenceTypesSupported: ['ON_DEMAND']},
            {modelId: sonicModel, outputModalities: ['TEXT'], inferenceTypesSupported: ['ON_DEMAND']},
        ]};
        if (command instanceof ListInferenceProfilesCommand) return {inferenceProfileSummaries: [{
            inferenceProfileId: `us.${sonicModel}`, status: 'ACTIVE',
            models: [{modelArn: `arn:aws:bedrock:us-east-1::foundation-model/${sonicModel}`}],
        }]};
        throw new Error(`Unexpected command ${command.constructor.name}`);
    })};

    const models = await listBedrockModels({awsRegion: 'us-east-1', bedrockControlClient: controlClient});

    expect(models.map(item => item.value)).toEqual([model]);
});

test('Bedrock rejects direct Nova Sonic calls with a Converse-specific explanation', async () => {
    const runtimeClient = {send: jest.fn()};
    const client = new AiProviderClient({service: 'bedrock', model: 'amazon.nova-2-5-sonic',
        bedrockRuntimeClient: runtimeClient, extended: true});

    await expect(client.chat('Answer this question')).rejects.toThrow(/Nova Sonic.*does not support Bedrock Converse/i);
    expect(runtimeClient.send).not.toHaveBeenCalled();
});

test('Bedrock preserves text-model discovery when inference-profile listing is denied', async () => {
    const controlClient = {send: jest.fn(async command => {
        if (command instanceof ListFoundationModelsCommand) return {modelSummaries: [{modelId: model, outputModalities: ['TEXT'],
            inputModalities: ['TEXT'], inferenceTypesSupported: ['ON_DEMAND']}]};
        throw Object.assign(new Error('Access denied'), {name: 'AccessDeniedException'});
    })};

    await expect(listBedrockModels({bedrockControlClient: controlClient})).resolves.toEqual([
        expect.objectContaining({value: model, provider: 'bedrock'}),
    ]);
});

test('Bedrock structured output uses its strict JSON-string schema only on supported models', async () => {
    const schema = {type: 'object', properties: {answer: {type: 'string'}}, required: ['answer'], additionalProperties: false};
    const runtimeClient = {send: jest.fn(async () => ({output: {message: {content: [{text: '{"answer":"ok"}'}]}}, stopReason: 'end_turn'}))};
    const client = new AiProviderClient({service: 'bedrock', model: 'anthropic.claude-haiku-4-5-20251001-v1:0',
        modelMetadata: {structuredOutput: true}, responseSchema: schema, bedrockRuntimeClient: runtimeClient, extended: true});

    await client.chat('Answer');

    expect(runtimeClient.send.mock.calls[0][0].input).toMatchObject({
        outputConfig: {textFormat: {type: 'json_schema', structure: {jsonSchema: {schema: JSON.stringify(schema)}}}},
    });
    expect(runtimeClient.send.mock.calls[0][0].input.system).toBeUndefined();
});

test('Bedrock does not require an API key and falls back to Converse when streaming is unavailable', async () => {
    const runtimeClient = {send: jest.fn(async command => {
        expect(command).toBeInstanceOf(ConverseCommand);
        return {output: {message: {content: [{text: 'A complete answer.'}]}}, stopReason: 'end_turn'};
    })};
    const client = new AiProviderClient({service: 'bedrock', model, bedrockRuntimeClient: runtimeClient,
        modelMetadata: {responseStreamingSupported: false}, extended: true});

    const result = await consume(await client.chat('Answer', {stream: true}));

    expect(result.complete.content).toBe('A complete answer.');
    expect(result.chunks).toEqual([]);
});

test('Bedrock coding destinations are available without keys and pin region/profile', () => {
    const assistant = {id: 'bedrock-coder', provider: 'bedrock', model, purpose: 'coding', apiKey: '', hasApiKey: false,
        awsRegion: 'us-west-2', awsProfile: 'work', modelMetadata: {provider: 'bedrock', model,
            inputModalities: ['TEXT', 'IMAGE'], streaming: true, responseStreamingSupported: true, capabilities: ['tools']}};
    const profile = providerProfile(assistant);

    expect(profile).toMatchObject({available: true, streaming: true, tools: true, images: true});
    expect(destination({...assistant, awsProfile: 'other'})).not.toBe(destination(assistant));
    expect(modelKey({...assistant, awsRegion: 'us-east-1'})).not.toBe(modelKey(assistant));
});

test.each(['allowed', 'revoked', 'exhausted', 'timeout'])('Bedrock SDK retries authorize each serialized attempt, %s', async mode => {
    const {BedrockRuntimeClient} = await import('@aws-sdk/client-bedrock-runtime');
    const {Readable} = await import('node:stream');
    const sends = [];
    let saved;
    const pool = createRecoveryBudget({provider: 'bedrock', model, adaptive: true,
        limits: {maxRequests: mode === 'exhausted' ? 1 : 2}, checkpoint: usage => {saved = usage;}});
    // Real Smithy retry stack, isolated signer and request handler. No AWS lookup or network.
    const runtime = new BedrockRuntimeClient({region: 'us-east-1', maxAttempts: 2,
        signer: {sign: async request => request}, credentials: {accessKeyId: 'fixture', secretAccessKey: 'fixture'},
        requestHandler: {handle: async request => {
            sends.push({size: Buffer.byteLength(request.body), reservation: saved.dispatch});
            if (mode === 'timeout') throw Object.assign(new Error('response lost'), {name: 'TimeoutError', code: 'ETIMEDOUT'});
            return {response: {statusCode: 503, headers: {'content-type': 'application/json'},
                body: Readable.from([Buffer.from('{"message":"Unavailable"}')])}};
        }}});
    const client = new AiProviderClient({service: 'bedrock', model, bedrockRuntimeClient: runtime, max_tokens: 512});
    const authorizeDispatch = jest.fn();
    try {
        await expect(pool.run('review', 512, admit => {
            authorizeDispatch.mockImplementation(async () => {
                if (mode === 'revoked' && sends.length) throw new Error('Permission revoked');
                return size => admit(size, !!sends.length, {route: 'a'.repeat(64), fingerprint: 'b'.repeat(64)});
            });
            return client.chat('Review the view', {authorizeDispatch, verifyBody: body => Buffer.byteLength(body)});
        })).rejects.toThrow();
        expect(authorizeDispatch).toHaveBeenCalledTimes(2);
        expect(sends).toHaveLength(mode === 'allowed' ? 2 : 1);
        sends.forEach(({size, reservation}, index) =>
            expect(reservation).toMatchObject({number: index + 1, input: size, output: 512, status: 'pending'}));
        expect(saved.requests).toBe(sends.length);
        expect(saved.dispatch).toMatchObject({...sends.at(-1).reservation, status: mode === 'timeout' ? 'uncertain' : 'completed'});
        if (mode === 'timeout') {
            expect(saved.tokens).toBe(sends[0].size + 512);
            const retry = jest.fn();
            await expect(pool.run('review', 512, retry)).rejects.toMatchObject({pause: true, retryable: false});
            expect(retry).not.toHaveBeenCalled();
        } else expect(saved.dispatch.outcome).toBe('rejected');
    } finally { runtime.destroy(); }
});
