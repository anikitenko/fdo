import {incompleteStream} from './messages';
import {chatTools, completion, outputLimit, tokenUsage} from './messages';
import {openaiRequest} from './openai';
import {ollamaOpenAIMode, ollamaApiBaseUrl} from './ollamaProvider.cjs';
import {CONTEXT_ERROR, DEFAULT_CHARS_PER_TOKEN, modelContextLimit, planContext} from './ollamaContext';

const DEFAULT_CONTEXT = 4096;
const MAX_CONTEXT_RETRIES = 2;
const limits = new Map();

async function contextLimit(client, host, model) {
    const key = `${host}\0${model}`;
    const cached = limits.get(key);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.value;
    try {
        const value = modelContextLimit(await client.show({model}));
        if (value) limits.set(key, {value, at: Date.now()});
        return value;
    } catch { return null; }
}

export async function* ollamaRequest(config, conversation, options, signal) {
    const openAI = ollamaOpenAIMode(options.baseUrl, options.ollamaOpenAICompatible);
    const host = ollamaApiBaseUrl(options.baseUrl, openAI);
    if (openAI) {
        // The SDK requires a nonempty key; the shared fetch removes this
        // placeholder for keyless Ollama servers.
        yield* openaiRequest({...config, apiKey: config.apiKey || 'ollama', baseURL: host}, conversation, {...options, api: 'chat.completions'}, signal);
        return;
    }
    const {Ollama} = await import('ollama');
    const client = new Ollama({host, fetch: config.fetch});
    const source = [...(conversation.system ? [{role: 'system', content: conversation.system}] : []), ...conversation.messages.map(message => {
        if (message.attachments?.some(attachment => !attachment.mediaType.startsWith('image/') || attachment.url)) throw new Error('Ollama requires base64 image attachments.');
        return {role: message.role, content: message.content, ...(message.attachments?.length ? {images: message.attachments.map(attachment => attachment.data)} : {})};
    })];
    const tools = chatTools(options.tools);
    const extraChars = JSON.stringify(tools).length + (options.responseSchema ? JSON.stringify(options.responseSchema).length : 0);
    const configured = options.options?.num_ctx ?? DEFAULT_CONTEXT;
    const reserve = outputLimit(options);
    let modelLimit = modelContextLimit(options.modelMetadata), lookedUp = Boolean(options.modelMetadata), charsPerToken = DEFAULT_CHARS_PER_TOKEN;
    try {
        for (let attempt = 0; ; attempt++) {
            const plan = () => planContext({messages: source, extraChars, configured, modelLimit, reserve, charsPerToken,
                allowGrowth: options.options?.num_ctx == null});
            if (!lookedUp && (attempt > 0 || !plan().fits)) { modelLimit = await contextLimit(client, host, options.model); lookedUp = true; }
            const {messages, numCtx, fits, promptTokens} = plan();
            if (fits === false) {
                throw new Error(`This request needs about ${promptTokens} input tokens plus response space and does not fit the ${numCtx}-token context window available for ${options.model}. Increase the configured context length, use a model with a larger window, or send less content.`);
            }
            if (numCtx !== configured) console.warn(`[Ollama] ${options.model}: context ${configured} -> ${numCtx} tokens`);
            let started = false;
            try {
                const response = await client.chat({model: options.model, messages, stream: !!options.stream, tools,
                    ...(options.responseSchema ? {format: options.responseSchema} : {}),
                    ...(typeof options.think === 'boolean' ? {think: options.think} : {}),
                    options: {...options.options, ...(numCtx !== configured || options.options?.num_ctx != null ? {num_ctx: numCtx} : {}),
                        num_predict: reserve, ...(options.temperature != null ? {temperature: options.temperature} : {})}});
                let text = '';
                const calls = [];
                for await (const event of options.stream ? response : [response]) {
                    if (event.message?.content) { text += event.message.content; started = true; yield {type: 'content', content: event.message.content}; }
                    if (event.message?.thinking) { started = true; yield {type: 'thinking', content: event.message.thinking}; }
                    for (const call of event.message?.tool_calls || []) calls.push({id: call.id || `ollama-${calls.length}`, name: call.function.name, input: call.function.arguments});
                    if (event.done) { options.onResponseModel?.(event.model); yield completion(text, calls, tokenUsage(event), event.done_reason); return; }
                }
            } catch (error) {
                // A server-side rejection means the estimate was too low: plan again with a stricter one.
                if (started || attempt >= MAX_CONTEXT_RETRIES || !CONTEXT_ERROR.test(String(error?.message))) throw error;
                charsPerToken *= 0.67;
                client.abort();
                continue;
            }
            throw incompleteStream('Ollama stream ended without successful completion.');
        }
    } finally { client.abort(); }
}
