'use strict';

// The SDK decodes SSE. Only a single, explicitly completed answer is
// eligible for structured parsing. Exclude keepalives and reasoning.
async function readAnswer(stream, record, progress) {
    let text = '',
        stop;
    for await (const event of stream) {
        const choices = event.choices;
        const choice = choices?.[0];
        if (event.error || choice?.error || choices?.length > 1 || (choice && choice.index !== 0))
            throw Error('Invalid completion event');
        if (!choice) continue;
        if (typeof event.model === 'string' && /^[\w./:-]{1,120}$/.test(event.model)) record.model = event.model;
        if (choice.delta?.tool_calls || choice.delta?.refusal) throw Error('Unexpected completion');
        const part = choice.delta?.content;
        if (stop) {
            // Some compatible servers repeat the terminal choice on the usage frame.
            // Never accept more answer data or a changed finish reason after stop.
            if (
                event.usage &&
                choice.finish_reason === stop &&
                (part == null || part === '') &&
                Object.keys(choice.delta ?? {}).every((key) => key === 'role' || key === 'content')
            )
                continue;
            throw Error('Unexpected completion');
        }
        if (part != null) {
            if (typeof part !== 'string' || text.length + part.length > 65536) throw Error('Invalid answer');
            text += part;
            progress(part);
        }
        stop = choice.finish_reason;
        if (stop === 'length') {
            record.outcome = 'length';
            return;
        }
        if (stop && stop !== 'stop') {
            record.outcome = 'invalid';
            return;
        }
    }
    if (stop !== 'stop' || !text.trim()) {
        record.outcome = 'empty-completion';
        return;
    }
    return text;
}
module.exports = { readAnswer };
