import {modelContextLimit} from '../providers/ollamaContext';

const limit = (...values) => values.find(value => Number.isSafeInteger(value) && value > 0);

export function inputLimits(metadata = {}) {
    const contextLength = limit(metadata.context_length, metadata.inputTokenLimit, metadata.max_input_tokens,
        metadata.maxInputTokens, metadata.contextLength, modelContextLimit(metadata));
    const maxOutputTokens = limit(metadata.max_output_tokens, metadata.maxOutputTokens,
        metadata.outputTokenLimit, metadata.top_provider?.max_completion_tokens, metadata.max_tokens);
    return {...(contextLength && {contextLength}), ...(maxOutputTokens && {maxOutputTokens}),
        ...(limit(metadata.routerCeiling) && {routerCeiling: metadata.routerCeiling}),
        ...(limit(metadata.visionContext) && {visionContext: metadata.visionContext})};
}

export function assistantInputCapabilities(assistant = {}, metadata = assistant.inputCapabilities || {}) {
    const identity = {provider: assistant.provider, model: assistant.model};
    if (assistant.provider === 'codex-cli' && assistant.codexRuntime?.supportsImage === true) {
        return {...identity, imageSupport: 'supported', source: 'provider-metadata', reason: 'The installed Codex CLI and selected model accept images.'};
    }
    if (['codex-cli', 'gemini-cli'].includes(assistant.provider)) return {...identity, imageSupport: 'unsupported', source: 'integration',
        reason: 'This CLI integration accepts text only in FDO, even if the underlying model supports images.'};
    if (metadata.imageSupport && metadata.provider === assistant.provider && metadata.model === assistant.model) return metadata;
    if (metadata.imageSupport) metadata = {};
    const modalities = [metadata.modalities, metadata.modalities?.input, metadata.inputModalities, metadata.input_modalities,
        metadata.architecture?.input_modalities].find(value => Array.isArray(value) && value.length);
    const capabilities = metadata.capabilities;
    let support;
    if (Array.isArray(modalities) && modalities.length) support = modalities.some(item => ['image', 'image_url'].includes(String(item).toLowerCase()));
    else if (Array.isArray(capabilities) && capabilities.includes('vision')) support = true;
    else if (Array.isArray(capabilities) && capabilities.length && assistant.provider === 'ollama') support = false;
    else if (typeof capabilities?.image_input?.supported === 'boolean') support = capabilities.image_input.supported;
    else if (typeof capabilities?.imageInput?.supported === 'boolean') support = capabilities.imageInput.supported;
    return {...identity, ...inputLimits(metadata), imageSupport: support === undefined ? 'unknown' : support ? 'supported' : 'unsupported', source: 'provider-metadata',
        reason: support === undefined ? 'The provider metadata does not declare image input support.'
            : support ? 'Provider metadata advertises image input.' : 'Provider metadata does not advertise image input.'};
}

export function imageSupportLabel(capabilities) {
    return capabilities?.imageSupport === 'supported' ? 'Images supported'
        : capabilities?.imageSupport === 'unsupported' ? capabilities.source === 'integration' ? 'Text only in FDO' : 'Text only'
            : 'Image support unknown';
}

// Keep transport-wide limits and missing catalog data out of every option.
// The selected assistant's details describe these once, below the selector.
export function imageSupportOptionSuffix(capabilities) {
    return capabilities?.imageSupport && capabilities.imageSupport !== 'unknown' && capabilities.source !== 'integration'
        ? ` · ${imageSupportLabel(capabilities)}` : '';
}
