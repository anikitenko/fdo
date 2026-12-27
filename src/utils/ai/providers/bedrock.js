import {completion, incompleteStream, jsonInput, outputLimit, tokenUsage} from './messages';

const DEFAULT_REGION = 'us-east-1';
const CATALOG_TTL_MS = 5 * 60 * 1000;
const catalogs = new Map();

function connectionConfig({awsRegion, awsProfile} = {}) {
    const region = String(awsRegion || DEFAULT_REGION).trim() || DEFAULT_REGION;
    const profile = String(awsProfile || '').trim();
    if (!/^[a-z0-9-]{1,64}$/i.test(region)) throw new Error('Enter a valid AWS region.');
    if (profile.length > 128 || /[\0\r\n]/.test(profile)) throw new Error('Enter a valid AWS profile name.');
    return {region, ...(profile ? {profile} : {})};
}

function supportsConverse(modelId = '') {
    // Nova Sonic exposes text output, but its inference API is bidirectional streaming rather than Converse.
    return !/\bsonic\b/i.test(String(modelId));
}

async function awsClientConfig(connection) {
    if (!connection.profile) return {region: connection.region, maxAttempts: 5, retryMode: 'adaptive'};
    const {fromIni} = await import('@aws-sdk/credential-provider-ini');
    return {region: connection.region, credentials: fromIni({profile: connection.profile}), maxAttempts: 5, retryMode: 'adaptive'};
}

function toolSupport(modelId = '') {
    return /^(anthropic\.claude-(?:[3-9]|[1-9]\d)(?:-|$)|amazon\.nova-(micro|lite|pro|premier)(?:-|$)|cohere\.command-r(?:-|$)|meta\.llama3[.-][13](?:-|$)|mistral\.mistral-large)/i.test(modelId);
}

function structuredOutputSupport(modelId = '') {
    return /^anthropic\.claude-(?:haiku|sonnet|opus)-4-[5-9](?:-|$)/i.test(modelId);
}

function modelMetadata(summary, model = summary.modelId) {
    const supportsToolUse = toolSupport(summary.modelId);
    return {
        provider: 'bedrock',
        model,
        foundationModelId: summary.modelId,
        providerName: summary.providerName,
        inputModalities: summary.inputModalities || [],
        outputModalities: summary.outputModalities || [],
        responseStreamingSupported: summary.responseStreamingSupported === true,
        streaming: summary.responseStreamingSupported === true,
        structuredOutput: structuredOutputSupport(summary.modelId),
        supportsToolUse,
        capabilities: supportsToolUse ? ['tools'] : [],
        inferenceTypesSupported: summary.inferenceTypesSupported || [],
    };
}

export function bedrockLlmOptions(assistant = {}) {
    return assistant.provider === 'bedrock' ? {awsRegion: assistant.awsRegion, awsProfile: assistant.awsProfile,
        ...(assistant.modelMetadata ? {modelMetadata: assistant.modelMetadata} : {})} : {};
}

async function listAll(client, Command, input, outputKey) {
    const values = [];
    let nextToken;
    do {
        const page = await client.send(new Command({...input, ...(nextToken ? {nextToken} : {})}));
        values.push(...(page[outputKey] || []));
        nextToken = page.nextToken;
    } while (nextToken);
    return values;
}

async function loadBedrockModels(client, commands) {
    const summaries = await listAll(client, commands.ListFoundationModelsCommand, {byOutputModality: 'TEXT'}, 'modelSummaries');
    const converseModels = summaries.filter(summary => supportsConverse(summary.modelId));
    const byId = new Map(converseModels.map(summary => [summary.modelId, summary]));
    const models = converseModels
        .filter(summary => (summary.outputModalities || []).includes('TEXT')
            && (!summary.inferenceTypesSupported?.length || summary.inferenceTypesSupported.includes('ON_DEMAND'))
            && summary.modelLifecycle?.status !== 'LEGACY')
        .map(summary => ({label: `${summary.providerName || 'Amazon Bedrock'} · ${summary.modelName || summary.modelId}`,
            value: summary.modelId, provider: 'bedrock', modelMetadata: modelMetadata(summary)}));

    let profiles = [];
    try { profiles = await listAll(client, commands.ListInferenceProfilesCommand, {}, 'inferenceProfileSummaries'); }
    catch (error) {
        if (error?.name !== 'AccessDeniedException' && error?.$metadata?.httpStatusCode !== 403) throw error;
    }
    for (const profile of profiles) {
        if (profile.status && profile.status !== 'ACTIVE') continue;
        const value = profile.inferenceProfileId || profile.inferenceProfileArn;
        if (!value) continue;
        const foundationModelId = String(profile.models?.[0]?.modelArn || '').split('/').pop();
        const summary = byId.get(foundationModelId);
        if (!summary || !(summary.outputModalities || []).includes('TEXT')) continue;
        models.push({label: `${profile.inferenceProfileName || value} · inference profile`, value, provider: 'bedrock',
            modelMetadata: modelMetadata(summary, value)});
    }
    return models.sort((a, b) => a.label.localeCompare(b.label));
}

export async function listBedrockModels(options = {}) {
    const connection = connectionConfig(options);
    if (options.bedrockControlClient) {
        const commands = await import('@aws-sdk/client-bedrock');
        return loadBedrockModels(options.bedrockControlClient, commands);
    }
    const key = `${connection.region}\0${connection.profile || ''}`;
    const cached = catalogs.get(key);
    if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.models.map(model => ({...model, modelMetadata: {...model.modelMetadata}}));
    const {BedrockClient, ...commands} = await import('@aws-sdk/client-bedrock');
    const client = new BedrockClient(await awsClientConfig(connection));
    try {
        const models = await loadBedrockModels(client, commands);
        catalogs.set(key, {at: Date.now(), models});
        return models.map(model => ({...model, modelMetadata: {...model.modelMetadata}}));
    } finally { client.destroy(); }
}

export async function inspectBedrockModel(assistant, options = {}) {
    const models = await listBedrockModels({...assistant, ...options});
    const selected = models.find(model => model.value === assistant?.model);
    if (!selected) throw new Error(`Amazon Bedrock model “${assistant?.model || '(empty)'}” is not available in ${assistant?.awsRegion || DEFAULT_REGION}. Reload the model list and select an available model.`);
    return selected.modelMetadata;
}

async function runtimeClient(options) {
    if (options.bedrockRuntimeClient) return {client: options.bedrockRuntimeClient, commands: await import('@aws-sdk/client-bedrock-runtime'), owned: false};
    const {BedrockRuntimeClient, ...commands} = await import('@aws-sdk/client-bedrock-runtime');
    const client = new BedrockRuntimeClient(await awsClientConfig(connectionConfig(options)));
    return {client, commands, owned: true};
}

function contentBlocks(message) {
    const blocks = [];
    if (message.content) blocks.push({text: message.content});
    for (const attachment of message.attachments || []) {
        if (attachment.url) throw new Error('Amazon Bedrock accepts uploaded image and PDF data, not remote attachment URLs.');
        if (!attachment.data) throw new Error('Amazon Bedrock requires image and PDF attachments to contain uploaded data.');
        const bytes = Buffer.from(attachment.data, 'base64');
        if (attachment.mediaType === 'application/pdf') {
            if (!blocks.some(block => block.text)) blocks.push({text: 'Please review the attached document.'});
            blocks.push({document: {format: 'pdf', name: 'attachment.pdf', source: {bytes}}});
            continue;
        }
        const format = {'image/jpeg': 'jpeg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp'}[attachment.mediaType];
        if (!format) throw new Error(`Amazon Bedrock does not support ${attachment.mediaType || 'this'} attachment format. Use a JPEG, PNG, GIF, WEBP image, or PDF.`);
        blocks.push({image: {format, source: {bytes}}});
    }
    return blocks;
}

function usage(value) {
    if (!value) return undefined;
    const cacheDetails = value.cacheDetails || [];
    const oneHourWrites = cacheDetails.filter(detail => detail.ttl === '1h').reduce((total, detail) => total + (detail.inputTokens || 0), 0);
    const cacheWrites = value.cacheWriteInputTokens ?? cacheDetails.reduce((total, detail) => total + (detail.inputTokens || 0), 0);
    return tokenUsage({input_tokens: value.inputTokens ?? value.input_tokens,
        output_tokens: value.outputTokens ?? value.output_tokens,
        cache_read_input_tokens: value.cacheReadInputTokens,
        cache_creation_input_tokens: cacheWrites,
        cache_creation: oneHourWrites ? {ephemeral_1h_input_tokens: oneHourWrites} : undefined});
}

function requestFor(conversation, options) {
    const maxOutputTokens = outputLimit(options);
    const configuredLimit = Number(options.modelMetadata?.maxOutputTokens);
    const maxTokens = Number.isSafeInteger(configuredLimit) && configuredLimit > 0
        ? Math.min(maxOutputTokens, configuredLimit) : maxOutputTokens;
    const tools = (options.tools || []).map(tool => ({toolSpec: {name: tool.name, description: tool.description,
        inputSchema: {json: tool.input_schema || {type: 'object'}}}}));
    const schema = options.responseSchema;
    const schemaSupported = options.modelMetadata?.structuredOutput ?? structuredOutputSupport(options.modelMetadata?.foundationModelId || options.model);
    const system = [conversation.system, schema && !schemaSupported
        ? `Return only JSON conforming to this JSON Schema:\n${JSON.stringify(schema)}` : ''].filter(Boolean).join('\n\n');
    return {
        modelId: options.model,
        ...(system ? {system: [{text: system}]} : {}),
        messages: conversation.messages.map(message => ({role: message.role, content: contentBlocks(message)})),
        inferenceConfig: {maxTokens, ...(Number.isFinite(options.temperature) ? {temperature: options.temperature} : {}),
            ...(Number.isFinite(options.top_p) ? {topP: options.top_p} : {})},
        ...(tools.length ? {toolConfig: {tools}} : {}),
        ...(schema && schemaSupported ? {
            outputConfig: {textFormat: {type: 'json_schema', structure: {jsonSchema: {
                name: 'assistant_response', schema: JSON.stringify(schema),
            }}}},
        } : {}),
    };
}

function toolCalls(blocks) {
    return blocks.filter(block => block.toolUse).map(({toolUse}) => ({id: toolUse.toolUseId, name: toolUse.name,
        input: toolUse.input || {}}));
}

export async function* bedrockRequest(_config, conversation, options, signal) {
    if (![options.model, options.modelMetadata?.foundationModelId].filter(Boolean).every(supportsConverse)) {
        throw new Error('Amazon Nova Sonic is a speech-to-speech model and does not support Bedrock Converse. '
            + 'FDO currently uses Converse for Bedrock chat; choose a Converse-compatible text model.');
    }
    const input = requestFor(conversation, options);
    // Verify even injected clients. The SDK's retry middleware can issue
    // additional HTTP attempts, so guard the serialized body inside it too.
    options.verifyBody?.(JSON.stringify(input, function (key, value) {
        return key === 'bytes' && ArrayBuffer.isView(this[key]) ? '' : value;
    }));
    const {client, commands, owned} = await runtimeClient(options);
    const send = Command => {
        const command = new Command(input);
        // Run inside SDK retries, after serialization and signing. The input
        // preflight above is not a send and must never consume a reservation.
        if (options.verifyBody || options.authorizeDispatch) command.middlewareStack.add(next => async args => {
            const commit = await options.authorizeDispatch?.();
            signal?.throwIfAborted();
            const size = options.verifyBody?.(args.request.body);
            const settle = commit?.(size, args.request.body);
            const result = await next(args);
            if (result.response?.statusCode >= 400) settle?.();
            return result;
        }, {name: 'codingAdmission', step: 'deserialize', priority: 'low'});
        return client.send(command, {abortSignal: signal});
    };
    const canStream = !!options.stream && options.modelMetadata?.responseStreamingSupported !== false;
    try {
        if (!canStream) {
            if (options.stream) yield {type: 'response-mode', mode: 'buffered'};
            const response = await send(commands.ConverseCommand);
            options.onResponseModel?.(options.model);
            const message = response.output?.message;
            const blocks = message?.content || [];
            yield completion(blocks.filter(block => typeof block.text === 'string').map(block => block.text).join(''),
                toolCalls(blocks), usage(response.usage), response.stopReason);
            return;
        }

        const response = await send(commands.ConverseStreamCommand);
        if (!response.stream) throw incompleteStream('Amazon Bedrock ended without a response stream.');
        let text = '', reason, reportedUsage;
        const blocks = new Map();
        for await (const event of response.stream) {
            const start = event.contentBlockStart;
            if (start?.start?.toolUse) blocks.set(start.contentBlockIndex, {...start.start.toolUse, inputJson: ''});
            const delta = event.contentBlockDelta?.delta;
            if (typeof delta?.text === 'string') {
                text += delta.text;
                yield {type: 'content', content: delta.text};
            }
            if (delta?.toolUse) {
                const block = blocks.get(event.contentBlockDelta.contentBlockIndex);
                if (!block) throw new Error('Amazon Bedrock sent tool input without a tool declaration.');
                const piece = delta.toolUse.input;
                block.inputJson += typeof piece === 'string' ? piece : JSON.stringify(piece || {});
            }
            if (event.messageStop) reason = event.messageStop.stopReason;
            if (event.metadata?.usage) {
                reportedUsage = usage(event.metadata.usage);
                yield {type: 'usage', usage: reportedUsage, complete: !!reason};
            }
        }
        if (!reason) throw incompleteStream('Amazon Bedrock stream ended without a successful completion.');
        const calls = [...blocks.values()].map(block => ({id: block.toolUseId, name: block.name,
            input: block.inputJson ? jsonInput(block.inputJson) : block.input || {}}));
        yield completion(text, calls, reportedUsage, reason);
    } finally {
        if (owned) client.destroy();
    }
}
