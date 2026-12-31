import {IMAGE_ALLOWANCE, providerProfile} from './providerProfile';
import {assertSdkEvidenceFits, selectSdkEvidenceForDispatch} from '../generation/codingEvidence';

const bytes = value => Buffer.byteLength(value);
const encoded = value => JSON.stringify(value);
const limitError = message => Object.assign(new Error(message + ' No inference request was sent for this attempt.'), {code: 'CONTEXT_LIMIT', retryable: false});

// The same ceiling applies to candidate selection, optional editor context,
// the complete provider envelope and each actual transport attempt. A provider
// may wrap the input differently or add fields during a native retry.
export function codingAdmission({assistant, outputTokens, image, format, messages = [], responseSchema,
    stream, cliPrefix = '', cliTools = [], cliInstructions = [], providerOptions}) {
    const profile = providerProfile(assistant);
    const imageTokens = image ? IMAGE_ALLOWANCE : 0;
    const budget = (profile.context - outputTokens - imageTokens) * 3;
    const imageData = image ? image.slice(image.indexOf(',') + 1) : '';
    let required = [], groups = [], currentKnowledge;
    const cliBytes = (body, schema, tools, instructions = []) => bytes(body) + (schema ? bytes(encoded(schema)) : 0)
        + (tools.length ? bytes(encoded(tools)) : 0)
        + instructions.reduce((total, content) => total + bytes(content), 0);
    const measureBody = body => {
        if (profile.cli) return cliBytes(cliPrefix + body, responseSchema, cliTools, cliInstructions);
        const input = {model: assistant.model, messages: [...messages, {role: 'user', content: body}], stream};
        const envelope = bytes(encoded({...input, response_format: responseSchema, max_tokens: outputTokens}));
        if (assistant.provider !== 'ollama' || assistant.ollamaOpenAICompatible) return envelope;
        return Math.max(envelope, bytes(encoded({...input, format: responseSchema, tools: [],
            options: {...providerOptions, num_predict: outputTokens}, think: false})));
    };
    const measure = prompt => measureBody(format(prompt));
    function check(size) {
        if (!Number.isSafeInteger(size) || size < 0 || size > budget || outputTokens > profile.output) {
            throw limitError('Required coding context and response allowance exceed this assistant’s context limit.');
        }
        return size;
    }
    function verify(text, serialized = false) {
        if (currentKnowledge && !currentKnowledge()) throw limitError('Installed SDK knowledge changed. Prepare a fresh request.');
        for (const group of groups) {
            if (!text.includes(serialized ? encoded(group.text).slice(1, -1) : group.text)) {
                throw limitError('Selected SDK knowledge group is incomplete in the provider request.');
            }
        }
        for (const declaration of required) {
            if (!text.includes(serialized ? encoded(declaration).slice(1, -1) : declaration)) {
                throw limitError('Required SDK declaration is missing from the provider request.');
            }
        }
    }
    return {
        measure,
        select(prompt, evidence) {
            const selection = selectSdkEvidenceForDispatch({prompt, evidence, measure,
                maxPromptBytes: budget, responseTokens: outputTokens, imageTokens});
            // A rejected alternative cannot clear the last admitted evidence.
            if (selection.ok) {
                groups = (evidence.groups || []).filter(group => selection.selectedKnowledge.includes(group.id));
                required = evidence.blocks.filter(block => block.selection === 'required').map(block => block.text);
                currentKnowledge = required.length || groups.length ? evidence.currentKnowledge : undefined;
            }
            return selection;
        },
        prepared(body) {
            verify(body);
            return check(measureBody(body));
        },
        cli(body, schema, tools, instructions) {
            verify(body);
            return check(cliBytes(body, schema, tools, instructions));
        },
        wire(body) {
            if (body == null) throw limitError('Cannot verify the provider request body.');
            const text = typeof body === 'string' ? body : ArrayBuffer.isView(body)
                ? Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('utf8') : encoded(body);
            verify(text, true);
            // Account for image tokens once. Keep the enclosing image metadata.
            return check(bytes(text) - (imageData && text.includes(imageData) ? bytes(imageData) : 0));
        },
    };
}

export function prepareCodingInput(admission, prompt, evidence, report) {
    if (!evidence) return prompt;
    const selection = admission.select(prompt, evidence);
    report?.(selection);
    return assertSdkEvidenceFits(selection).prompt;
}
