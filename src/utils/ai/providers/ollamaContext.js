// Ollama does not expose a tokenizer, so estimate conservatively and reject
// requests that cannot fit without discarding input.
export const MAX_CONTEXT = 262144;
export const DEFAULT_CHARS_PER_TOKEN = 3;
export const CONTEXT_ERROR = /prompt is longer than the context length|exceeds? the (?:available )?context (?:length|size|window)/i;
const IMAGE_TOKENS = 1500;
const MESSAGE_TOKENS = 8;

export function modelContextLimit(showData) {
    const info = showData?.model_info || {};
    const key = `${info['general.architecture']}.context_length`;
    const value = Number(key in info ? info[key] : Object.entries(info).find(([name]) => name.endsWith('.context_length'))?.[1]);
    return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_CONTEXT) : null;
}

export function estimateTokens(messages, extraChars = 0, charsPerToken = DEFAULT_CHARS_PER_TOKEN) {
    const characters = messages.reduce((total, message) => total + String(message.content || '').length, extraChars);
    const overhead = messages.reduce((total, message) => total + MESSAGE_TOKENS + (message.images?.length || 0) * IMAGE_TOKENS, 0);
    return Math.ceil(characters / charsPerToken) + overhead;
}

export function planContext({messages, extraChars = 0, configured, modelLimit = null, reserve, charsPerToken = DEFAULT_CHARS_PER_TOKEN,
    allowGrowth = true}) {
    const prompt = estimateTokens(messages, extraChars, charsPerToken);
    const wanted = Math.min(reserve, 8192);
    const knownLimit = modelLimit ? Math.min(MAX_CONTEXT, modelLimit) : null;
    let numCtx = knownLimit ? Math.min(configured, knownLimit) : configured;
    if (allowGrowth && knownLimit && prompt + wanted > numCtx) {
        numCtx = Math.min(knownLimit, Math.max(numCtx, Math.ceil((prompt + wanted) / 1024) * 1024));
    }
    const room = Math.min(wanted, Math.floor(numCtx / 4));
    return {messages, numCtx, fits: prompt <= numCtx - room, promptTokens: prompt};
}
