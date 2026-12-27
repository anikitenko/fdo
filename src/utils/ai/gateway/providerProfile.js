import {assistantInputCapabilities, inputLimits} from '../assistant/aiAssistantInputCapabilities';
import {STATIC_MODEL_CAPABILITIES} from '../../../ipc/ai/model_capabilities/static_map';

export const IMAGE_ALLOWANCE = 1500;
const direct = new Set(['openai', 'anthropic', 'ollama', 'gemini', 'cloudflare', 'opencode', 'openrouter', 'bedrock']);
const minimum = (...values) => Math.min(...values.map(Number).filter(n => Number.isInteger(n) && n > 0));

// Consent pins the configured destination, not metadata timestamps that can
// change during routine assistant status updates. Never serialize credentials.
export const destination = a => JSON.stringify([a.id, a.provider, a.model, a.baseUrl, a.accountId,
    a.ollamaOpenAICompatible, a.awsRegion, a.awsProfile,
    ...(a.provider === 'codex-cli' && a.reasoningEffort ? [a.reasoningEffort] : [])]);
export const modelKey = a => JSON.stringify([a.provider, a.model, providerProfile(a).endpoint, a.accountId, a.awsRegion, a.awsProfile]);

export function providerProfile(a) {
    const cli = a.provider === 'codex-cli';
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
                    !/\/v1\/?$/.test(url.pathname) && !/[-:]cloud(?:-|$)/i.test(a.model) &&
                    !meta.remote_host && !meta.remote_model;
            }
        } catch { /* An invalid endpoint cannot receive a handoff. */ }
    }
    // These are FDO dispatch ceilings, not promises of model capacity. Honor
    // smaller configured/catalog limits and the adapter's live model checks.
    const saved = assistantInputCapabilities(a);
    const live = assistantInputCapabilities(a, meta);
    const inputs = live.imageSupport === 'unknown' ? saved : live;
    const limits = inputLimits(meta);
    const discovered = limits.contextLength || saved.contextLength;
    const context = minimum(a.contextLength, catalog.maxTokens, discovered,
        catalog.maxTokens || a.contextLength || discovered || 32768);
    const output = minimum(a.maxOutputTokens, limits.maxOutputTokens || saved.maxOutputTokens, 16384);
    const supported = direct.has(a.provider);
    return {context, output, cli, local, endpoint,
        structured: supported && meta.structuredOutput !== false,
        streaming: (cli || supported) && catalog.streaming !== false && meta.streaming !== false,
        tools: cli || supported && (catalog.tools ?? meta.capabilities?.includes?.('tools') ?? false),
        images: inputs.imageSupport === 'supported',
        // CLI launches can load independent hooks, tools or auth sessions.
        // Never start one implicitly as an automatic destination.
        available: !!(supported && a.id && a.model && !a.disabled && a.enabled !== false &&
            (!a.localOnly || local) && (!a.purpose || a.purpose === 'coding') &&
            (a.provider === 'ollama' ? endpoint : a.provider === 'bedrock' || a.apiKey || a.hasApiKey) &&
            (a.provider !== 'cloudflare' || a.accountId))};
}

export function fitsStep(profile, {localOnly, image, schema, streaming, tools, inputBytes, outputTokens}) {
    return profile.available && (!localOnly || profile.local) && (!image || profile.images) &&
        (!schema || profile.structured) && (!streaming || profile.streaming) && (!tools || profile.tools) &&
        outputTokens <= profile.output && Math.ceil(inputBytes / 3) + outputTokens + (image ? IMAGE_ALLOWANCE : 0) <= profile.context;
}
