const providerNames = {
    openai: 'OpenAI', anthropic: 'Anthropic', cloudflare: 'Cloudflare Workers AI',
    gemini: 'Gemini', opencode: 'OpenCode Zen', openrouter: 'OpenRouter', ollama: 'Ollama',
};

class ProviderResponseError extends Error {}

function mediaType(response) {
    const value = response.headers?.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    return value && /^[a-z0-9.+-]{1,50}\/[a-z0-9.+-]{1,70}$/.test(value) ? value : undefined;
}

function providerResponseError(response, {service, url, route = '', method = 'GET', apiKey}, html) {
    // Origin and fixed API routes are sufficient to identify the request.
    // Response bodies, queries and redirect locations can contain credentials.
    let origin;
    try {origin = new URL(url instanceof Request ? url.url : url).origin;} catch { /* No usable request URL. */ }
    const requestId = ['request-id', 'x-request-id', 'x-goog-request-id', 'cf-ray']
        .map(name => response.headers?.get(name))
        .find(value => typeof value === 'string' && /^[a-z0-9][a-z0-9._:-]{0,95}$/i.test(value));
    const redact = value => typeof value === 'string' && apiKey ? value.split(apiKey).join('[REDACTED]') : value;
    const diagnostics = {
        method: /^[A-Z]{3,8}$/.test(method) ? method : 'GET',
        endpoint: redact(origin),
        route: route || undefined,
        status: response.status,
        contentType: redact(mediaType(response)),
        requestId: redact(requestId),
    };
    const {endpoint, status, contentType} = diagnostics;
    const details = [endpoint && `${diagnostics.method} ${endpoint}`, route && `API route ${route}`, `HTTP ${status}`,
        `Content-Type ${contentType || 'not sent'}`, diagnostics.requestId && `request ID ${diagnostics.requestId}`]
        .filter(Boolean).join(' · ');
    const hint = service === 'ollama'
        ? 'Check that the Ollama server URL reaches its API and that any reverse proxy forwards /api requests. Check for a proxy sign-in or error page.'
        : 'Check for a proxy sign-in page, gateway error, or provider outage.';
    return Object.assign(new ProviderResponseError(
        `${providerNames[service] || 'The AI provider'} returned ${html ? 'an HTML page' : 'a response with invalid JSON'} instead of API data. ${hint} (${details})`
    ), {code: html ? 'AI_PROVIDER_HTML_RESPONSE' : 'AI_PROVIDER_INVALID_JSON', status, diagnostics});
}

function assertProviderNotHtml(response, options) {
    if (['text/html', 'application/xhtml+xml'].includes(mediaType(response))) {
        if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
        throw providerResponseError(response, options, true);
    }
    return response;
}

async function readProviderJson(response, options) {
    assertProviderNotHtml(response, options);
    try {
        return await response.json();
    } catch (error) {
        if (error?.name !== 'SyntaxError') throw error;
        const html = /unexpected token\s+['"]?<|<!doctype\s+html|<html[\s>]/i.test(error.message);
        throw providerResponseError(response, options, html);
    }
}

function providerMetadataFetch(fetchImpl, options) {
    return async (url, init = {}) => {
        const response = await fetchImpl(url, init);
        const context = {...options, url, method: init.method || url?.method || 'GET'};
        assertProviderNotHtml(response, context);
        // SDKs differ in how they handle invalid success bodies. Validate a
        // copy of metadata replies and let the SDK own normal parsing/errors.
        if (response.ok) {
            try {await readProviderJson(response.clone(), context);}
            catch (error) {
                void response.body?.cancel().catch(() => {});
                throw error;
            }
        }
        return response;
    };
}

function findProviderResponseError(error) {
    const seen = new Set();
    for (let current = error; current && !seen.has(current); current = current.cause) {
        if (current instanceof ProviderResponseError) return current;
        seen.add(current);
    }
}

module.exports = {assertProviderNotHtml, readProviderJson, providerMetadataFetch, findProviderResponseError};
