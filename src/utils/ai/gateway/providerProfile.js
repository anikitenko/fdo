import {assistantInputCapabilities} from '../assistant/aiAssistantInputCapabilities';
import {STATIC_MODEL_CAPABILITIES} from '../../../ipc/ai/model_capabilities/static_map';
import {modelContextLimit} from '../providers/ollamaContext';

const direct = new Set(['openai', 'anthropic', 'ollama', 'gemini', 'cloudflare', 'opencode', 'openrouter']);
const minimum = (...values) => Math.min(...values.map(Number).filter(n => Number.isInteger(n) && n > 0));

// Consent pins the configured destination, including changes made under the same ID.
// Never serialize a credential or take a model/host from the renderer for dispatch.
export const destination = a => JSON.stringify([a.id, a.provider, a.model, a.baseUrl, a.accountId,
    a.ollamaOpenAICompatible, a.updatedAt]);
export const modelKey = a => JSON.stringify([a.provider, a.model, providerProfile(a).endpoint, a.accountId]);

export function providerProfile(a) {
    const cli = ['codex-cli', 'gemini-cli'].includes(a.provider);
    const known = STATIC_MODEL_CAPABILITIES[a.model];
    const catalog = known?.provider === a.provider ? known : {};
    const meta = a.modelMetadata || {};
    let endpoint = '';
    let local = false;
    if (a.provider === 'ollama') {
        try {
            const url = new URL(a.baseUrl || 'http://127.0.0.1:11434');
            if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
                endpoint = url.origin + url.pathname.replace(/\/$/, '');
                local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && !a.ollamaOpenAICompatible &&
                    !/\/v1\/?$/.test(url.pathname) && !/(?:-|:)cloud(?:-|$)/i.test(a.model) &&
                    !meta.remote_host && !meta.remote_model;
            }
        } catch { /* An invalid endpoint cannot receive a handoff. */ }
    }
    // These are FDO dispatch ceilings, not promises of model capacity. Honor
    // smaller configured/catalog limits and the adapter's live model checks.
    const context = minimum(a.contextLength, catalog.maxTokens, meta.context_length,
        meta.inputTokenLimit, modelContextLimit(meta), catalog.maxTokens || a.contextLength || 32768);
    const output = minimum(a.maxOutputTokens, meta.max_output_tokens, meta.outputTokenLimit,
        meta.top_provider?.max_completion_tokens, 16384);
    const supported = direct.has(a.provider);
    return {context, output, cli, local, endpoint,
        structured: supported && meta.structuredOutput !== false,
        streaming: (cli || supported) && catalog.streaming !== false && meta.streaming !== false,
        tools: cli ? a.provider === 'codex-cli' : supported && (catalog.tools ?? meta.capabilities?.includes?.('tools') ?? false),
        images: assistantInputCapabilities(a).imageSupport === 'supported',
        // CLI launches can load independent hooks, tools or auth sessions.
        // Never start one implicitly as an automatic destination.
        available: !!(supported && a.id && a.model && !a.disabled && a.enabled !== false &&
            (!a.localOnly || local) && (!a.purpose || a.purpose === 'coding') && (a.provider === 'ollama' ? endpoint : a.apiKey || a.hasApiKey) &&
            (a.provider !== 'cloudflare' || a.accountId))};
}

export function fitsStep(profile, {localOnly, image, schema, streaming, tools, inputBytes, outputTokens}) {
    return profile.available && (!localOnly || profile.local) && (!image || profile.images) &&
        (!schema || profile.structured) && (!streaming || profile.streaming) && (!tools || profile.tools) &&
        outputTokens <= profile.output && Math.ceil(inputBytes / 3) + outputTokens + (image ? 1500 : 0) <= profile.context;
}
