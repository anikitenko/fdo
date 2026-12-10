import {createAnthropicClient} from './anthropic';
import {createOpenAIClient} from './openai';
import {providerMetadataFetch, findProviderResponseError} from './providerResponseDiagnostics.cjs';

export async function listOpenAIModels(apiKey, {fetchImpl = globalThis.fetch} = {}) {
    const key = String(apiKey || '').trim();
    if (!key) throw new Error('An API key is required for OpenAI.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const fetch = providerMetadataFetch((url, init) => fetchImpl(url, {...init, redirect: 'error'}), {service: 'openai', apiKey: key});
        const client = await createOpenAIClient({apiKey: key, maxRetries: 0, fetch});
        const models = [];
        for await (const model of client.models.list({signal: controller.signal})) models.push(model);
        return models;
    } catch (error) { throw findProviderResponseError(error) || new Error(String(error?.message || error).split(key).join('[REDACTED]')); }
    finally { clearTimeout(timer); }
}

export async function listAnthropicModels(apiKey, {fetchImpl = globalThis.fetch} = {}) {
    const key = String(apiKey || '').trim();
    if (!key) throw new Error('An API key is required for Anthropic.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const fetch = providerMetadataFetch((url, init) => fetchImpl(url, {...init, redirect: 'error'}), {service: 'anthropic', apiKey: key});
        const client = await createAnthropicClient({apiKey: key, maxRetries: 0, fetch});
        const models = [];
        for await (const model of client.models.list({limit: 100}, {signal: controller.signal})) models.push({id: model.id, label: model.display_name || model.id,
            value: model.id, provider: 'anthropic', modelMetadata: model});
        return models;
    } catch (error) { throw findProviderResponseError(error) || new Error(String(error?.message || error).split(key).join('[REDACTED]')); }
    finally { clearTimeout(timer); }
}
