// A bounded fallback for scoped repairs whose complete-file response overflowed.
// Exact matches are applied atomically against the original source, never against
// partial provider output. The caller validates the reconstructed complete file.
export const WORKSPACE_EXACT_REPAIR_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['edits'],
    properties: {edits: {type: 'array', minItems: 1, maxItems: 16, items: {
        type: 'object', additionalProperties: false, required: ['before', 'after'],
        properties: {before: {type: 'string', minLength: 1}, after: {type: 'string'}},
    }}},
};

export const INVALID_WORKSPACE_REPAIR_EDITS = 'INVALID_WORKSPACE_REPAIR_EDITS';

// Only errors constructed by this parser carry a content-free rejection reason.
export class WorkspaceRepairEditError extends Error {}

function rejectRepair(protocol, reason, details = {}) {
    throw Object.assign(new WorkspaceRepairEditError(`${protocol} file repair rejected: ${reason}. No edits were applied.`),
        {code: INVALID_WORKSPACE_REPAIR_EDITS,
            diagnosticReason: details.matchCount === undefined ? reason : 'before text must match exactly once', ...details});
}

// Decode only complete, bounded JSON replies. An echoed path is a scope check,
// never a source of authority. Error messages deliberately omit provider data.
function decodeWorkspaceRepair(response, path, protocol, diagnostic) {
    const fail = reason => rejectRepair(protocol, reason);
    if (diagnostic) diagnostic.replyShape = typeof response === 'string' ? 'unparsed text' : 'non-text response';
    if (typeof response !== 'string') fail('expected a text response containing JSON');
    if (diagnostic) diagnostic.responseCharacters = response.length;
    if (response.length > 48000) fail('response exceeds its size limit');
    let value;
    try { value = JSON.parse(response.trim().replace(/^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i, '$1')); }
    catch {
        if (diagnostic) diagnostic.replyShape = response.trim() ? 'invalid JSON' : 'empty text';
        rejectRepair(protocol, 'expected one complete JSON edits object', {invalidJson: true});
    }
    if (diagnostic) {
        const edits = Array.isArray(value) ? value : value?.edits;
        diagnostic.replyShape = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
        if (value && !Array.isArray(value) && typeof value === 'object') {
            const known = ['path', 'edits', 'lines', 'content'].filter(key => Object.hasOwn(value, key));
            diagnostic.knownFields = known;
            diagnostic.otherFieldCount = Object.keys(value).length - known.length;
        }
        if (Array.isArray(edits)) {
            diagnostic.editCount = edits.length;
            if (edits.length > 0 && edits.length <= 16) {
                const shapes = edits.map(edit => {
                    if (!edit || typeof edit !== 'object') return 'invalid';
                    if (Object.hasOwn(edit, 'before')) return 'exact text';
                    if (Object.hasOwn(edit, 'start') || Object.hasOwn(edit, 'end')) return 'line range';
                    return 'unrecognized';
                });
                diagnostic.editShape = shapes.every(shape => shape === shapes[0]) ? shapes[0] : 'mixed';
            }
        }
    }
    if (!value || typeof value !== 'object') fail('expected an object containing an edits array');
    if (Object.hasOwn(value, 'path') && (!path || value.path !== path)) fail('reply targets a different file');
    const keys = Object.keys(value);
    if (path && value.path === path && keys.length === 2 && (Object.hasOwn(value, 'lines') || Object.hasOwn(value, 'content'))) {
        // The caller validates the same envelope as an ordinary file response.
        return {file: JSON.stringify(value)};
    }
    if (!Array.isArray(value)) {
        if (!Object.hasOwn(value, 'edits')) fail('reply is missing the edits array');
        if (keys.some(key => key !== 'edits' && key !== 'path')) fail('unexpected fields alongside edits');
    }
    const edits = Array.isArray(value) ? value : value.edits;
    if (!Array.isArray(edits)) fail('edits must be an array');
    if (!edits.length) fail('the assistant proposed zero edits');
    if (edits.length > 16) fail('the assistant proposed more than 16 edits');
    return {edits};
}

export function applyWorkspaceExactRepair(source, response) {
    return applyExactEdits(source, decodeWorkspaceRepair(response, undefined, 'Exact').edits);
}

// Direct Edit/Fix has already parsed the SEARCH blocks. Do not serialize
// copied source as a second, compact JSON response. Bound the replacement
// text separately from the unchanged parts of an existing large file.
export function applyDirectSearchEdits(source, edits) {
    const fail = reason => rejectRepair('SEARCH/REPLACE', reason);
    if (!edits.length || edits.length > 64) fail('expected between 1 and 64 blocks');
    if (edits.reduce((sum, edit) => sum + edit.after.length, 0) > 48000) fail('replacement text exceeds 48000 characters');
    const maxFileCharacters = 1024 * 1024;
    if (source.length > maxFileCharacters) fail('source exceeds the direct edit limit');
    return applyExactEdits(source, edits, 'SEARCH/REPLACE', maxFileCharacters);
}

function applyExactEdits(source, edits, protocol = 'Exact', maxLength = 48000) {
    const fail = (reason, details) => rejectRepair(protocol, reason, details);
    const spans = edits.map((edit, index) => {
        if (!edit || typeof edit.before !== 'string' || !edit.before || typeof edit.after !== 'string'
            || Object.keys(edit).some(key => !['before', 'after'].includes(key))) fail('invalid replacement');
        const start = source.indexOf(edit.before);
        const firstMatches = [];
        let matchCount = 0;
        for (let at = start; at >= 0; at = source.indexOf(edit.before, at + 1)) {
            if (++matchCount <= 5) firstMatches.push(at);
        }
        if (matchCount !== 1) {
            const lines = firstMatches.map(at => source.slice(0, at).split('\n').length);
            fail(`edit ${index + 1}: before block has ${matchCount} exact matches in the original file${lines.length ? ` (starting at lines ${lines.join(', ')})` : ''}; each before block must match exactly once. ${matchCount ? 'Include surrounding unchanged source to identify a unique occurrence' : 'Copy the before text exactly from the original file, including whitespace and source escaping'}`,
                {code: 'EXACT_REPAIR_MATCH', editIndex: index, matchCount});
        }
        if (edit.before === edit.after) fail('replacement must change the source');
        return {start, end: start + edit.before.length, after: edit.after};
    }).sort((a, b) => a.start - b.start);
    if (spans.some((span, index) => index > 0 && spans[index - 1].end > span.start)) fail('replacements overlap');
    let result = source;
    for (const span of spans.reverse()) result = result.slice(0, span.start) + span.after + result.slice(span.end);
    if (result.length > maxLength) fail('reconstructed file exceeds its size limit');
    return result;
}

// A correction can select host-issued whole-line anchors instead of copying a
// multiline before block. Anchors belong to this immutable snapshot only.
export function createAnchoredWorkspaceRepair(source) {
    const lines = source.match(/[^\n]*\n|[^\n]+$/g) || [];
    let offset = 0;
    const anchors = lines.map((text, index) => {
        const entry = {id: index + 1, start: offset, end: offset + text.length, text};
        offset = entry.end;
        return entry;
    });
    return {
        responseSchema: {type: 'object', additionalProperties: false, required: ['edits'], properties: {
            edits: {type: 'array', minItems: 1, maxItems: 16, items: {type: 'object', additionalProperties: false,
                required: ['start', 'end', 'after'], properties: {
                    start: {type: 'integer', minimum: 1, maximum: Math.max(1, lines.length)},
                    end: {type: 'integer', minimum: 1, maximum: Math.max(1, lines.length)}, after: {type: 'string'},
                }}},
        }},
        prompt: `ANCHORED EDIT CORRECTION — replaces the before/after response format for this request only.
Return {"edits":[{"start":1,"end":1,"after":"complete replacement lines"}]}. The numbers in this example illustrate the format only; select the actual lines needing repair.
Select inclusive whole-line ranges from the numbered ORIGINAL SNAPSHOT below. start and end must be integers from 1 through ${lines.length}. Use the same number for a one-line edit. Do not return strings, hashes, L prefixes, source text, or numbers taken from diagnostic stack traces. Ranges must not overlap. Preserve unchanged portions of selected lines in after, and preserve meaningful assertions and unrelated behavior. Never include line labels in after. An empty after deletes the selected lines. All edits refer to this snapshot; no edit has been applied. Return the complete intended correction, not just the first previously rejected edit. No new paths, fuzzy matching or additional attempts.
${anchors.map(entry => `${entry.id} | ${entry.text.replace(/\r?\n$/, '')}`).join('\n')}`,
        apply(response) {
            return applyEdits(decodeWorkspaceRepair(response, undefined, 'Anchored').edits);
        },
        fileResponse(response, path, useLineEdits, diagnostic) {
            const {file, edits} = decodeWorkspaceRepair(response, path, useLineEdits ? 'Anchored' : 'Exact', diagnostic);
            if (file) return file;
            const content = useLineEdits ? applyEdits(edits) : applyExactEdits(source, edits);
            return JSON.stringify({path, content});
        },
    };

    function applyEdits(edits) {
        // Both protocols identify positions in this same immutable source.
        if (edits.every(edit => edit && Object.hasOwn(edit, 'before'))) return applyExactEdits(source, edits, 'Anchored');
        const fail = reason => rejectRepair('Anchored', reason);
        const byId = new Map(anchors.map(entry => [entry.id, entry]));
        const spans = edits.map((edit, index) => {
            if (!edit || Object.keys(edit).some(key => !['start', 'end', 'after'].includes(key)) || typeof edit.after !== 'string') fail(`edit ${index + 1} must contain only start, end and a string after`);
            const start = byId.get(edit.start), end = byId.get(edit.end);
            if (!start || !end || start.start > end.start) fail('start/end must be integer line numbers within the original snapshot, with start <= end');
            let after = edit.after;
            if (after && end.text.endsWith('\n') && !after.endsWith('\n')) after += end.text.endsWith('\r\n') ? '\r\n' : '\n';
            if (after === source.slice(start.start, end.end)) fail('edit leaves the selected range unchanged');
            return {start: start.start, end: end.end, after};
        }).sort((a, b) => a.start - b.start);
        if (spans.some((span, index) => index && spans[index - 1].end > span.start)) fail('overlapping ranges');
        let result = source;
        for (const span of spans.reverse()) result = result.slice(0, span.start) + span.after + result.slice(span.end);
        if (result.length > 48000) fail('reconstructed source exceeds its size limit');
        return result;
    }
}
