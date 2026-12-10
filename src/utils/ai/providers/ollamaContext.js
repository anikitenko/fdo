// Ollama rejects a prompt that does not fit num_ctx. It does not expose a tokenizer,
// so sizes are estimated conservatively, the window is raised up to what the model
// supports, and only then is the prompt shortened.
export const MAX_CONTEXT = 262144;
export const DEFAULT_CHARS_PER_TOKEN = 3;
export const CONTEXT_ERROR = /prompt is longer than the context length|exceeds? the (?:available )?context (?:length|size|window)/i;
const IMAGE_TOKENS = 1500;
const MESSAGE_TOKENS = 8;
const NOTE = '\n\nNote: part of the input was shortened to fit the model\'s context window. Work only from what is present, and say so if essential information is missing.';
const NOTE_TOKENS = Math.ceil(NOTE.length / 2);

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

function shorten(content, remove) {
    const marker = `\n\n[… ${remove} characters omitted to fit the model's context window …]\n\n`;
    const keep = content.length - remove;
    const head = Math.ceil(keep * 0.6);
    return content.slice(0, head) + marker + content.slice(content.length - (keep - head));
}

// Drops the oldest history first, then removes the middle of the largest message.
function trim(messages, budget, extraChars, charsPerToken) {
    const list = messages.map(message => ({...message}));
    let trimmed = false;
    const size = () => estimateTokens(list, extraChars, charsPerToken);
    while (size() > budget) {
        const first = list.findIndex(message => message.role !== 'system');
        if (first < 0 || first >= list.length - 1) break;
        list.splice(first, 1);
        trimmed = true;
    }
    for (let pass = 0; pass < 24 && size() > budget; pass++) {
        const target = list.reduce((largest, message) => String(message.content || '').length > String(largest.content || '').length ? message : largest);
        const length = String(target.content || '').length;
        const excess = Math.ceil((size() - budget) * charsPerToken) + 120;
        const remove = Math.min(excess, Math.floor(length * 0.8));
        if (length < 1000 || remove < 200) break;
        target.content = shorten(target.content, remove);
        trimmed = true;
    }
    const fits = size() <= budget;
    if (trimmed) {
        const system = list.find(message => message.role === 'system');
        if (system) system.content += NOTE;
        else list.unshift({role: 'system', content: NOTE.trim()});
    }
    return {messages: list, trimmed, fits};
}

export function planContext({messages, extraChars = 0, configured, modelLimit = null, reserve, charsPerToken = DEFAULT_CHARS_PER_TOKEN}) {
    const prompt = estimateTokens(messages, extraChars, charsPerToken);
    const wanted = Math.min(reserve, 8192);
    let numCtx = configured;
    if (prompt + wanted > configured) {
        const ceiling = Math.max(configured, Math.min(MAX_CONTEXT, modelLimit ?? configured));
        numCtx = Math.min(ceiling, Math.max(configured, Math.ceil((prompt + wanted) / 1024) * 1024));
    }
    const room = Math.min(wanted, Math.floor(numCtx / 4));
    if (prompt <= numCtx - room) return {messages, numCtx, trimmed: false, raised: numCtx !== configured, promptTokens: prompt};
    const budget = Math.max(numCtx - room - NOTE_TOKENS, Math.floor(numCtx / 2));
    const fitted = trim(messages, budget, extraChars, charsPerToken);
    return {...fitted, numCtx, raised: numCtx !== configured, promptTokens: prompt, budget};
}
