import {cloudflareConnection} from './cloudflareProvider.cjs';
import {codingFirstResponseTimeoutMs} from '../generation/codingRequestPolicy.cjs';
import {providerRetryAfterMs} from './aiProviderRetry';
import {conversation, TerminalResponseError} from './messages';
import {openaiRequest, createOpenAIClient} from './openai';
import {anthropicRequest, createAnthropicClient} from './anthropic';
import {cloudflareRequest} from './cloudflare';
import {geminiRequest} from './gemini';
import {inspectGeminiModel} from './geminiProvider.cjs';
import {opencodeRequest} from './opencode';
import {inspectOpenCodeModel} from './opencodeProvider.cjs';
import {openrouterRequest} from './openrouter';
import {inspectOpenRouterModel} from './openRouterProvider.cjs';
import {ollamaRequest} from './ollama';
import {bedrockRequest, inspectBedrockModel} from './bedrock';
import {usageLedger} from '../billing/ledger';
import {assertProviderNotHtml, findProviderResponseError, providerMetadataFetch} from './providerResponseDiagnostics.cjs';
import {AI_PROVIDER_EMPTY_RESPONSE} from '../assistant/aiCodingOutputRecovery';

const providers = {openai: openaiRequest, anthropic: anthropicRequest, cloudflare: cloudflareRequest, gemini: geminiRequest, opencode: opencodeRequest, openrouter: openrouterRequest, ollama: ollamaRequest, bedrock: bedrockRequest};

export const UNDECLARED_TOOL_CALL = 'undeclared_tool_call';

function describeToolNames(names) {
    const unique = [...new Set(names)];
    if (!unique.length) return 'none';
    // Tool names come from the wire. Keep the diagnostic bounded and single-line.
    const visible = unique.slice(0, 8).map(name =>
        typeof name === 'string' && name.length && name.length <= 128 && !/[^a-z0-9_.-]/i.test(name)
            ? JSON.stringify(name) : '[missing or invalid name]');
    if (unique.length > visible.length) visible.push(`+${unique.length - visible.length} more`);
    return visible.join(', ');
}

function validateProviderResult(result, reason, {service, model, tools = [], reasoningCharacters}) {
    if (['tool_calls', 'tool_use'].includes(reason) && !result.tool_calls.length) throw new Error('Assistant stream ended without successful completion: missing tool calls.');
    const modelId = typeof model === 'string' && model.length && model.length <= 160 && !/[^a-z0-9_./:@+~-]/i.test(model)
        ? ` (${model})` : '';
    if (!result.content?.trim() && !result.tool_calls?.length) {
        const finishReason = /^[a-z_]{1,40}$/.test(reason || '') ? ` Finish reason: ${reason}.` : '';
        const reasoningOnly = reasoningCharacters > 0;
        throw Object.assign(new TerminalResponseError(`${service}${modelId} completed without answer text or tool calls.${finishReason}`
            + (reasoningOnly ? ' The model returned reasoning only.' : ' The provider returned an empty answer.')),
        {code: AI_PROVIDER_EMPTY_RESPONSE, reasoningOnly});
    }
    // Tool calls are proposals only. Reject undeclared tools;
    // the app's existing policy owns their execution.
    const declared = new Set(tools.map(tool => tool.name));
    const rejected = result.tool_calls.map(call => call.name).filter(name => !declared.has(name));
    if (rejected.length) {
        throw Object.assign(new Error(
            `Provider returned an undeclared tool call. ${service}${modelId} requested ${describeToolNames(rejected)}. `
            + `Declared tools for this request: ${describeToolNames(declared)}. The request was rejected.`
        ), {code: UNDECLARED_TOOL_CALL, retryable: false});
    }
}

function validateResponseCompletion(signal, complete) {
    if (signal.aborted) throw new DOMException('AI request was cancelled.', 'AbortError');
    if (!complete) throw new Error('The AI response has not completed successfully.');
}

// This is an application boundary, not a model framework. Each adapter uses
// its provider's official client. FDO retains tool authorization and retries.
export default class AiProviderClient {
    constructor(options = {}) {
        this.options = options;
        this.service = options.service;
        this.model = options.model;
        this.apiKey = String(options.apiKey || '').trim();
        if (!providers[this.service]) throw new Error(`Unsupported AI provider: ${this.service}`);
        if (['openai', 'anthropic', 'gemini', 'opencode', 'openrouter'].includes(this.service) && !this.apiKey) throw new Error(`An API key is required for ${this.service}.`);
        if (this.service === 'cloudflare') cloudflareConnection(options);
        this.messages = [];
        this.controller = new AbortController();
        this.transport = {requestStarted: false, headersReceived: false, events: 0, answerCharacters: 0, reasoningCharacters: 0};
    }
    system(content) { this.addMessage('system', content); }
    user(content) { this.addMessage('user', content); }
    assistant(content) { this.addMessage('assistant', content); }
    addMessage(role, content, native) { this.messages.push({role, content, ...(native ? {native} : {})}); }
    abort() { this.controller.abort(); }
    describeTransport() {
        const name = {openai: 'OpenAI', anthropic: 'Anthropic', cloudflare: 'Cloudflare', gemini: 'Gemini', opencode: 'OpenCode Zen', openrouter: 'OpenRouter', ollama: 'Ollama', bedrock: 'Amazon Bedrock'}[this.service];
        if (!this.transport.requestStarted) return `Preparing the ${name} request.`;
        // Fetch resolves when response headers arrive, not when the connection
        // is established. Buffered generation may wait here for the whole file.
        if (this.transport.responseMode === 'buffered') {
            return `Waiting for the complete response from ${name}. This request returns its answer all at once.`;
        }
        return this.transport.headersReceived
            ? `Receiving the response from ${name}; ${this.transport.events} response events received.`
            : `Waiting for a response from ${name}.`;
    }
    clientConfig(verifyBody, authorizeDispatch) {
        return {apiKey: this.apiKey, onRequestStarted: () => {this.transport.requestStarted = true;}, onResponseStarted: () => {this.transport.headersReceived = true;}, maxRetries: 0, timeout: 30 * 60 * 1000, fetch: async (url, init = {}) => {
            const headers = new Headers(init.headers);
            // Ollama's library can inherit OLLAMA_API_KEY. Send only the token
            // configured for this assistant, never an inherited credential.
            if (this.service === 'ollama') {
                headers.delete('authorization');
                if (this.apiKey) headers.set('authorization', `Bearer ${this.apiKey}`);
            }
            const signal = init.signal ? AbortSignal.any([init.signal, this.controller.signal]) : this.controller.signal;
            let settle;
            if ((verifyBody || authorizeDispatch) && !['GET', 'HEAD'].includes(init.method || 'POST') &&
                !(this.service === 'ollama' && String(url).endsWith('/api/show'))) {
                const body = init.body ?? (url instanceof Request ? await url.clone().text() : undefined);
                const commit = await authorizeDispatch?.();
                signal.throwIfAborted();
                const size = verifyBody?.(body);
                // No await between the final checks, durable reservation and fetch.
                settle = commit?.(size, body);
            }
            this.transport.requestStarted = true;
            const response = await (this.options.fetchImpl || globalThis.fetch)(url, {...init, headers, signal, redirect: 'error'});
            if (response.status >= 400) settle?.();
            this.transport.headersReceived = true;
            this.transport.status = response.status;
            this.transport.retryAfterMs = providerRetryAfterMs({headers: response.headers});
            return assertProviderNotHtml(response, {service: this.service, url, method: init.method, apiKey: this.apiKey});
        }};
    }
    async chat(prompt, request = {}) {
        if (this.controller.signal.aborted) throw new DOMException('AI request was cancelled.', 'AbortError');
        const options = {...this.options, ...request, options: {...this.options.options, ...request.options}};
        this.transport = {requestStarted: false, headersReceived: false, events: 0, answerCharacters: 0,
            reasoningCharacters: 0, responseMode: options.stream ? 'streaming' : 'buffered'};
        const attachments = [...(request.attachments || [])];
        if (request.image) attachments.push(Attachment.fromDataUrl(request.image));
        const events = providers[this.service](this.clientConfig(options.verifyBody, options.authorizeDispatch), conversation(this.messages, prompt, attachments, this.apiKey), options, this.controller.signal);
        let complete, finished = false;
        const self = this;
        const stream = (async function* () {
            const billing = self.service === 'bedrock' ? {awsRegion: options.awsRegion,
                foundationModelId: options.modelMetadata?.foundationModelId} : undefined;
            const entry = usageLedger.begin(self.service, options.model, undefined, billing);
            let observedUsage, reportedUsage = false, outcome = 'interrupted', serviceTier;
            try {
                for await (const event of events) {
                    if (event.type === 'response-mode') {
                        self.transport.responseMode = event.mode;
                        options.onResponseMode?.(event.mode);
                        continue;
                    }
                    self.transport.events++;
                    if (event.type === 'usage') { observedUsage = event.usage; reportedUsage = !!event.complete; serviceTier = event.serviceTier; }
                    if (event.type === 'result') {
                        const result = event.result;
                        observedUsage = result.usage;
                        reportedUsage = true;
                        serviceTier = result.serviceTier ?? serviceTier;
                        validateProviderResult(result, event.reason, {service: self.service, model: options.model, tools: options.tools || [],
                            reasoningCharacters: self.transport.reasoningCharacters});
                        complete = result;
                    } else if (event.type === 'content' || event.type === 'thinking') {
                        self.transport[event.type === 'content' ? 'answerCharacters' : 'reasoningCharacters'] += event.content.length;
                        yield event;
                    }
                }
                validateResponseCompletion(self.controller.signal, complete);
                finished = true;
                outcome = 'completed';
            } catch (error) {
                if (error instanceof TerminalResponseError) options.onTerminalResponseError?.();
                if (error.usage) { observedUsage = error.usage; reportedUsage = true; }
                outcome = self.controller.signal.aborted ? 'cancelled' : 'failed';
                throw self.normalizeError(error);
            } finally {
                const record = entry.finish(outcome, observedUsage, {completeUsage: reportedUsage, serviceTier});
                if (typeof request.onAccounting === 'function') request.onAccounting(record);
                if (complete && ['estimated', 'local'].includes(record.cost.status)) {
                    complete.usage = {...complete.usage, input_cost: record.cost.inputCost, output_cost: record.cost.outputCost,
                        total_cost: record.cost.totalCost, local: record.cost.status === 'local'};
                }
                if (!finished) self.abort();
            }
        })();
        const response = {stream, complete: async () => {
            if (!finished) throw new Error('The AI response has not completed successfully.');
            return complete;
        }};
        if (options.stream) return response;
        const timer = setTimeout(() => this.abort(), codingFirstResponseTimeoutMs({provider: this.service, firstResponseTimeoutMs: options.firstResponseTimeoutMs}));
        try {
            for await (const _event of stream) { /* Non-streaming providers return the same completion boundary. */ }
            return options.extended ? complete : complete.content;
        } finally { clearTimeout(timer); }
    }
    normalizeError(error) {
        // An SDK can wrap an admission rejection as a connection failure.
        for (let cause = error, depth = 0; cause && depth < 8; cause = cause.cause, depth++) {
            if (cause.code === 'CONTEXT_LIMIT') { error = cause; break; }
        }
        const diagnostic = findProviderResponseError(error);
        if (diagnostic) error = diagnostic;
        const safe = new Error(String(error?.message || error).split(this.apiKey || '[unused-secret]').join('[REDACTED]'));
        safe.name = this.controller.signal.aborted ? 'AbortError'
            : error?.constructor?.name === 'APIUserAbortError' ? 'APIUserAbortError' : error?.name || 'Error';
        safe.status = error?.status ?? error?.statusCode ?? error?.status_code
            ?? (this.transport.status >= 400 ? this.transport.status : undefined);
        safe.code = error?.code ?? error?.error?.code ?? error?.error?.type;
        // SDKs can wrap a dropped socket in a generic APIConnectionError.
        // Only use a typed transport cause. Never infer a retry from prose.
        if (!safe.status && !this.controller.signal.aborted && !['AbortError', 'APIUserAbortError'].includes(safe.name)) {
            const seen = new Set();
            for (let cause = error; cause && !seen.has(cause); cause = cause.cause) {
                seen.add(cause);
                if (cause.retryable === false || ['ABORT_ERR', 'ERR_ABORTED'].includes(cause.code) ||
                    ['AbortError', 'APIUserAbortError'].includes(cause.name)) { safe.retryable = false; break; }
                if (['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT'].includes(cause.code)) {
                    safe.code = 'stream_incomplete';
                }
            }
        }
        if (safe.code === AI_PROVIDER_EMPTY_RESPONSE && error.reasoningOnly) safe.reasoningOnly = true;
        if (diagnostic) safe.diagnostics = diagnostic.diagnostics;
        if (this.service === 'openrouter') {
            // SSE starts with HTTP 200. The OpenAI SDK then throws APIError
            // with status undefined and the gateway status in error.code.
            // Preserve that structured status; the message alone is not a
            // reason to retry, and numeric codes from other SDKs differ.
            const code = error?.error?.code ?? error?.code;
            const embeddedStatus = typeof code === 'number' ? code
                : typeof code === 'string' && /^[45]\d{2}$/.test(code) ? Number(code) : NaN;
            if (!safe.status && Number.isInteger(embeddedStatus) && embeddedStatus >= 400 && embeddedStatus <= 599) {
                safe.status = embeddedStatus;
                safe.message = `OpenRouter upstream error (code ${embeddedStatus}): ${safe.message}`;
            }
            const errorType = error?.error?.metadata?.error_type;
            if (typeof errorType === 'string' && /^[a-z_]{1,80}$/.test(errorType)) safe.code = errorType;
        }
        const retryAfterMs = providerRetryAfterMs(error) ?? this.transport.retryAfterMs;
        if (retryAfterMs !== undefined) safe.retryAfterMs = retryAfterMs;
        if (Number(safe.status) === 429) {
            safe.message += ` The service is rate limiting requests (HTTP 429).${retryAfterMs !== undefined
                ? ` The server requests a wait of ${Math.ceil(retryAfterMs / 1000)} seconds.` : ''} Wait for provider capacity or your account's request limit to reset before starting another run.`;
        }
        // Preserve control metadata while discarding raw provider bodies and
        // headers, which can contain credentials. Cloudflare distinguishes an
        // abort from a timeout using errors[].code under the same HTTP 408.
        const details = Array.isArray(error?.errors) ? error.errors : error?.error?.errors;
        if (Array.isArray(details)) safe.errors = details.slice(0, 20)
            .filter(item => typeof item?.code === 'number' || typeof item?.code === 'string')
            .map(item => ({code: String(item.code).split(this.apiKey || '[unused-secret]').join('[REDACTED]')}));
        if (error?.retryable === false || error?.headers?.get?.('x-should-retry') === 'false') safe.retryable = false;
        return safe;
    }
    async verifyConnection() {
        if (this.service === 'bedrock') {
            await inspectBedrockModel(this.options);
            return true;
        }
        if (this.service === 'gemini') {
            await inspectGeminiModel(this.options, {fetchImpl: this.options.fetchImpl, signal: this.controller.signal});
            return true;
        }
        if (this.service === 'opencode') {
            // Zen's catalog endpoint validates key and model without spending tokens.
            await inspectOpenCodeModel({apiKey: this.apiKey, model: this.model}, {fetchImpl: this.options.fetchImpl, signal: this.controller.signal});
            return true;
        }
        if (this.service === 'openrouter') {
            // Key endpoint plus public catalog: metadata only, no tokens spent.
            await inspectOpenRouterModel({apiKey: this.apiKey, model: this.model}, {fetchImpl: this.options.fetchImpl, signal: this.controller.signal});
            return true;
        }
        const create = {openai: createOpenAIClient, anthropic: createAnthropicClient}[this.service];
        if (!create) throw new Error('Use provider-specific model discovery to verify this connection.');
        const timer = setTimeout(() => this.abort(), 15000);
        try {
            const config = this.clientConfig();
            const fetch = providerMetadataFetch(config.fetch, {service: this.service, apiKey: this.apiKey});
            const client = await create({...config, fetch});
            const model = this.service === 'anthropic'
                ? await client.models.retrieve(this.model, {}, {signal: this.controller.signal})
                : await client.models.retrieve(this.model, {signal: this.controller.signal});
            return typeof model.id === 'string' && model.id.length > 0;
        } catch (error) { throw this.normalizeError(error); } finally { clearTimeout(timer); }
    }
}

class Attachment {
    constructor(data) { Object.assign(this, data); }
    static fromBase64(data, type, mediaType) { return new Attachment({data, mediaType}); }
    static fromDataUrl(value) {
        const match = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(value);
        if (!match) throw new Error('Expected a base64 image attachment.');
        return Attachment.fromBase64(match[2], 'image', match[1]);
    }
    static fromImageURL(url) { return new Attachment({url: new URL(url).href, mediaType: 'image/*'}); }
    static fromDocumentURL(url) { return new Attachment({url: new URL(url).href, mediaType: 'application/pdf'}); }
}
for (const [name, mediaType] of Object.entries({PNG: 'image/png', JPEG: 'image/jpeg', GIF: 'image/gif', SVG: 'image/svg+xml', TIFF: 'image/tiff', WEBP: 'image/webp', PDF: 'application/pdf'})) {
    Attachment[`from${name}`] = data => Attachment.fromBase64(data, name === 'PDF' ? 'document' : 'image', mediaType);
}
AiProviderClient.Attachment = Attachment;
