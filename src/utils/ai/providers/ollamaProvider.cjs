const {assertProviderNotHtml, readProviderJson, findProviderResponseError} = require('./providerResponseDiagnostics.cjs');
const {pbkdf2Sync} = require('node:crypto');

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const CODING_METADATA_TTL_MS = 120000;
const codingMetadata = new Map();

function normalizeOllamaBaseUrl(value = DEFAULT_OLLAMA_URL) {
    let url;
    try { url = new URL(value || DEFAULT_OLLAMA_URL); } catch { throw new Error("Enter a valid Ollama server URL."); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error("Ollama URL must use HTTP or HTTPS without credentials, query parameters, or a fragment.");
    }
    return url.href.replace(/\/+$/, "");
}

function isOpenAICompatibleOllamaUrl(value) {
    return new URL(normalizeOllamaBaseUrl(value)).pathname.replace(/\/+$/, "").endsWith("/v1");
}

function ollamaOpenAIMode(baseUrl, setting) {
    if (setting !== undefined && typeof setting !== 'boolean') throw new Error('Ollama OpenAI compatibility must be enabled or disabled.');
    return setting ?? isOpenAICompatibleOllamaUrl(baseUrl);
}

function ollamaApiBaseUrl(baseUrl, openAICompatible) {
    const url = normalizeOllamaBaseUrl(baseUrl);
    const hasV1 = isOpenAICompatibleOllamaUrl(url);
    return openAICompatible ? (hasV1 ? url : `${url}/v1`) : (hasV1 ? url.slice(0, -3) : url);
}

function ollamaAccessToken(value) {
    const token = String(value || "").trim();
    if (/[\s\r\n]/.test(token)) throw new Error("Ollama access token must not contain whitespace.");
    return token;
}

// A bearer token may only travel over HTTPS, except to the local machine.
function assertSecureTokenTransport(baseUrl, token) {
    if (!token) return;
    const url = new URL(normalizeOllamaBaseUrl(baseUrl));
    const host = url.hostname.replace(/^\[|]$/g, "");
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "::1"].includes(host)) {
        throw new Error("An Ollama access token can be sent only over HTTPS, or to localhost.");
    }
}

async function readOllamaResponse(response, context) {
    assertProviderNotHtml(response, context);
    if ([401, 403].includes(response.status)) throw new Error("The server rejected the access token. Check the token and the server's authentication settings.");
    const data = await readProviderJson(response, context);
    if (!response.ok || data.error) throw new Error(data.error || `Ollama returned HTTP ${response.status}.`);
    return data;
}

async function ollamaJson(baseUrl, path, {body, signal, apiKey, fetchImpl = globalThis.fetch} = {}) {
    const token = ollamaAccessToken(apiKey);
    assertSecureTokenTransport(baseUrl, token);
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    if (signal?.aborted) cancel();
    else signal?.addEventListener("abort", cancel, {once: true});
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const url = `${normalizeOllamaBaseUrl(baseUrl)}/${path}`;
        const method = body ? "POST" : "GET";
        const context = {service: 'ollama', url, route: '/' + path, method, apiKey: token};
        const response = await fetchImpl(url, {
            method, signal: controller.signal,
            headers: {"Content-Type": "application/json", ...(token ? {Authorization: `Bearer ${token}`} : {})},
            redirect: "error",
            ...(body ? {body: JSON.stringify(body)} : {}),
        });
        return await readOllamaResponse(response, context);
    } catch (error) {
        if (signal?.aborted || findProviderResponseError(error)) throw error;
        const message = token ? error.message.split(token).join('[REDACTED]') : error.message;
        throw new Error(`Ollama connection failed: ${message}. Check the server URL, the access token if one is required, and that the model is available.`);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
    }
}

async function listOllamaModels(baseUrl, {ollamaOpenAICompatible, ...options} = {}) {
    const openAI = ollamaOpenAIMode(baseUrl, ollamaOpenAICompatible);
    const host = ollamaApiBaseUrl(baseUrl, openAI);
    if (openAI) {
        const data = await ollamaJson(host, "models", options);
        return (Array.isArray(data.data) ? data.data : []).filter(model => typeof model.id === "string" && model.id)
            .map(model => ({label: model.id, value: model.id, provider: "ollama"}));
    }
    const data = await ollamaJson(host, "api/tags", options);
    return (data.models || []).map(model => ({label: model.name, value: model.name, provider: "ollama"}));
}

async function inspectOllamaModel(baseUrl, model, {requireVision = false, reuseCodingMetadata = false, ollamaOpenAICompatible, ...options} = {}) {
    if (!String(model || "").trim()) throw new Error("Choose an Ollama model.");
    options.signal?.throwIfAborted();
    const openAI = ollamaOpenAIMode(baseUrl, ollamaOpenAICompatible);
    const host = ollamaApiBaseUrl(baseUrl, openAI);
    const token = ollamaAccessToken(options.apiKey);
    const tokenSalt = `${host}|${openAI ? "openai" : "native"}|${model}`;
    const tokenKey = pbkdf2Sync(token, tokenSalt, 210000, 32, 'sha256').toString('hex');
    const key = reuseCodingMetadata && JSON.stringify([host, openAI, model, tokenKey]);
    const cached = key && codingMetadata.get(key);
    const fresh = cached && Date.now() - cached.checkedAt < CODING_METADATA_TTL_MS;
    let data = fresh ? cached.data : null;
    if (!data && openAI) {
        const catalog = await ollamaJson(host, "models", options);
        const metadata = (Array.isArray(catalog.data) ? catalog.data : []).find(item => item.id === model);
        if (!metadata) throw new Error(`The OpenAI-compatible Ollama endpoint does not offer model "${model}". Reload the model list and select an available model.`);
        data = {...metadata, model};
    } else if (!data) {
        data = await ollamaJson(host, "api/show", {...options, body: {model}});
    }
    if ((!openAI || Array.isArray(data.capabilities)) && (!Array.isArray(data.capabilities) || !data.capabilities.includes("completion"))) {
        throw new Error("This Ollama model does not report text-generation support. Choose a completion model and update Ollama if needed.");
    }
    if (key && !fresh) {
        codingMetadata.delete(key);
        if (codingMetadata.size >= 32) codingMetadata.delete(codingMetadata.keys().next().value);
        codingMetadata.set(key, {data, checkedAt: Date.now()});
    }
    if (requireVision && !Array.isArray(data.capabilities)) {
        throw new Error(`The OpenAI-compatible Ollama endpoint does not advertise image support for "${model}". Use the native Ollama API with a vision-capable model.`);
    }
    if (requireVision && !data.capabilities.includes("vision")) {
        throw new Error(`Ollama model "${model}" does not support images. Choose a vision-capable model for screenshot-based generation.`);
    }
    return data;
}

function ollamaLlmOptions(assistant = {}) {
    if (assistant.provider !== "ollama") return {};
    const contextLength = Number(assistant.contextLength ?? 32768);
    if (!Number.isInteger(contextLength) || contextLength < 4096 || contextLength > 262144) {
        throw new Error("Ollama context length must be an integer from 4096 to 262144.");
    }
    const baseUrl = normalizeOllamaBaseUrl(assistant.baseUrl);
    const apiKey = ollamaAccessToken(assistant.apiKey);
    assertSecureTokenTransport(baseUrl, apiKey);
    const {modelMetadata, defaultThinkingMode} = assistant;
    const ollamaOpenAICompatible = ollamaOpenAIMode(baseUrl, assistant.ollamaOpenAICompatible);
    return {baseUrl, apiKey, ollamaOpenAICompatible, options: {num_ctx: contextLength}, ...(modelMetadata ? {modelMetadata} : {}),
        ...(modelMetadata?.capabilities?.includes('thinking') && ['on', 'off'].includes(defaultThinkingMode)
            ? {think: defaultThinkingMode === 'on'} : {})};
}

module.exports = {DEFAULT_OLLAMA_URL, normalizeOllamaBaseUrl, isOpenAICompatibleOllamaUrl, ollamaOpenAIMode, ollamaApiBaseUrl, listOllamaModels, inspectOllamaModel, ollamaLlmOptions};
