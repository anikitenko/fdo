import {readFile, lstat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';

// Codex runtimes share a model catalog under CODEX_HOME. The picker exposes
// model names, but not the default window. Never opt in to max_context_window.
function catalogEntry(catalog, model, now = Date.now()) {
    const age = now - Date.parse(catalog?.fetched_at);
    if (!(age >= 0 && age < 24 * 60 * 60 * 1000) || !model || !Array.isArray(catalog.models)) return;
    const entries = catalog.models.filter(entry => entry?.slug === model);
    if (entries.length !== 1) return;
    return entries[0];
}

export function catalogWindow(catalog, model, now = Date.now()) {
    const {context_window: tokens, effective_context_window_percent: percent} = catalogEntry(catalog, model, now) || {};
    if (!Number.isSafeInteger(tokens) || tokens <= 0 || !Number.isInteger(percent) || percent < 1 || percent > 100) return;
    return Math.floor(tokens * (percent / 100)) || undefined;
}

async function readCatalog(home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
    try {
        const file = join(home, 'models_cache.json');
        const info = await lstat(file);
        if (!info.isFile() || info.size > 4 * 1024 * 1024) return;
        return JSON.parse(await readFile(file, 'utf8'));
    } catch {
        // Missing or partially refreshed catalog. Keep the gateway fallback.
        return undefined;
    }
}

export async function codexWindow(model, home) {
    return catalogWindow(await readCatalog(home), model);
}

export async function codexImages(invocation, model, home) {
    if (!invocation?.execCapabilities?.supportsImage) return false;
    const modalities = catalogEntry(await readCatalog(home), model)?.input_modalities;
    return Array.isArray(modalities) && modalities.includes('image');
}

export function withCodexWindow(assistant, tokens) {
    if (!tokens || assistant?.provider !== 'codex-cli') return assistant;
    const limit = Number(assistant.contextLength);
    return {...assistant, contextLength: Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, tokens) : tokens};
}
