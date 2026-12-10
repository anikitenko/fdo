/** @jest-environment node */
import AiProviderClient from '../../src/utils/ai/providers/aiProviderClient';
import {listOllamaModels, inspectOllamaModel} from '../../src/utils/ai/providers/ollamaProvider.cjs';
import {listCloudflareModels} from '../../src/utils/ai/providers/cloudflareProvider.cjs';
import {listGeminiModels} from '../../src/utils/ai/providers/geminiProvider.cjs';
import {listOpenRouterModels} from '../../src/utils/ai/providers/openRouterProvider.cjs';
import {listOpenCodeModels} from '../../src/utils/ai/providers/opencodeProvider.cjs';

const apiKey = 'secret-test-token';
const html = `<!doctype html><title>PRIVATE proxy contents ${apiKey}</title>`;
const response = (contentType = 'text/html; charset=utf-8', status = 200) => new Response(html, {
    status, headers: {'content-type': contentType, 'x-request-id': 'req_proxy_123', 'set-cookie': 'hidden-cookie'},
});

test.each(['text/html; charset=utf-8', 'application/json', 'text/plain'])('Ollama reports HTML served as %s without exposing the response', async contentType => {
    const request = listOllamaModels('https://example.test/private-proxy-path', {apiKey, fetchImpl: async () => response(contentType, 502)});
    await expect(request).rejects.toMatchObject({
        code: 'AI_PROVIDER_HTML_RESPONSE',
        status: 502,
        diagnostics: {endpoint: 'https://example.test', route: '/api/tags', method: 'GET',
            requestId: 'req_proxy_123', contentType: contentType.split(';')[0]},
    });
    await expect(request).rejects.toThrow(/Ollama returned an HTML page.*reverse proxy.*HTTP 502.*req_proxy_123/);
    await request.catch(error => expect(error.message + JSON.stringify(error)).not.toMatch(/doctype|PRIVATE|secret-test-token|hidden-cookie|private-proxy-path/i));
});

test('Ollama model verification distinguishes an HTML sign-in page from a JSON auth failure', async () => {
    const request = inspectOllamaModel('https://example.test', 'model', {apiKey, fetchImpl: async () => response('text/html', 403)});
    await expect(request).rejects.toMatchObject({diagnostics: {route: '/api/show', method: 'POST', status: 403}});
    await expect(request).rejects.toThrow(/HTML page.*proxy sign-in/);
});

test.each([
    ['openai', fetchImpl => new AiProviderClient({service: 'openai', model: 'fixture', apiKey, fetchImpl}).verifyConnection()],
    ['anthropic', fetchImpl => new AiProviderClient({service: 'anthropic', model: 'fixture', apiKey, fetchImpl}).verifyConnection()],
    ['gemini', fetchImpl => listGeminiModels(apiKey, {fetchImpl})],
    ['cloudflare', fetchImpl => listCloudflareModels({apiKey, accountId: 'a'.repeat(32)}, {fetchImpl})],
    ['openrouter', fetchImpl => listOpenRouterModels(apiKey, {fetchImpl})],
    ['opencode', fetchImpl => listOpenCodeModels(apiKey, {fetchImpl})],
])('%s preserves HTML diagnostics through its connection check', async (_service, run) => {
    const request = run(async () => response('application/json'));
    await expect(request).rejects.toMatchObject({code: 'AI_PROVIDER_HTML_RESPONSE', status: 200,
        diagnostics: {requestId: 'req_proxy_123', contentType: 'application/json'}});
    await expect(request).rejects.toThrow(/HTML page.*HTTP 200.*req_proxy_123/);
    await request.catch(error => expect(error.message + JSON.stringify(error)).not.toMatch(/doctype|PRIVATE|secret-test-token|hidden-cookie/i));
});

test('malformed JSON reports the response metadata and omits the parser excerpt', async () => {
    const request = listOllamaModels('https://example.test', {fetchImpl: async () => new Response('broken private payload', {
        headers: {'content-type': 'application/json'},
    })});
    await expect(request).rejects.toMatchObject({code: 'AI_PROVIDER_INVALID_JSON', status: 200});
    await expect(request).rejects.toThrow(/invalid JSON.*HTTP 200.*application\/json/);
    await request.catch(error => expect(error.message).not.toContain('private payload'));
});
