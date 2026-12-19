import {MASKED_SECRET} from './promptSecrets';
import {sanitizeVirtualWorkspacePath} from '../../../components/editor/utils/aiCodingAgentWorkspacePath';
import {applyDirectSearchEdits, createAnchoredWorkspaceRepair} from '../../plugins/validation/workspaceExactRepair';
import {unifiedDiff} from './unifiedDiff';

const fence = /^\x60{3}([\w+-]*)[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}[ \t]*$/;
// Only SEARCH blocks parsed here can use direct Edit/Fix limits.
const directSearch = Symbol('directSearch');
const heading = /^###[ \t]+(?:File:[ \t]*)?(\/\S+)[ \t]*\r?$/m;
const fileMarkers = /^[ \t]*(?:###[ \t]+(?:File:|\/)|(?:\/\/[ \t]*)?File:|<<<<<<< SEARCH|--- |\+\+\+ |@@ |diff --git )/im;
const delimiters = /^[ \t]*(?:\x60{3}|~~~|<<<<<<< SEARCH|>>>>>>> REPLACE)/m;

function check(ok, message = 'Incomplete or mixed file response') {
    if (!ok) throw Object.assign(new Error(message + '. No changes were applied.'), {code: 'INVALID_WORKSPACE_FILE', reason: message});
}

function exactPath(path) {
    check(typeof path === 'string' && sanitizeVirtualWorkspacePath(path) === path &&
        !/[\s:\x00-\x1f]|\/\/|\/\.(?:\/|$)|\/$|\/(?:node_modules|\.git)(?:\/|$)/i.test(path),
        'Expected one exact virtual workspace path');
    return path;
}

function sections(text) {
    const files = [];
    const section = /###[ \t]+(?:File:[ \t]*)?(\/\S+)[ \t]*\r?\n(?:[ \t]*\r?\n)*[ \t]*\x60{3}[\w+-]*[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}[ \t]*(?=\r?\n|$)\s*/y;
    while (section.lastIndex < text.length) {
        const match = section.exec(text);
        check(match, 'Expected complete file sections only');
        files.push({path: match[1], content: match[2]});
    }
    return files;
}

// Edit and Fix may wrap each patch separately. Parse every fence on its own
// so a partial block cannot borrow a closing marker from the next one.
function patchBodies(text, mode) {
    if (!text.startsWith('```')) return [text];
    const wrapper = /\x60{3}[\w+-]*[ \t]*\n([\s\S]*?)\n[ \t]*\x60{3}[ \t]*(?=\n|$)\s*/y;
    const bodies = [];
    while (text.startsWith('```', wrapper.lastIndex)) {
        const match = wrapper.exec(text);
        check(match && match[1].trim());
        bodies.push(match[1].trim());
    }
    const note = text.slice(wrapper.lastIndex);
    if (note) {
        // Only Edit/Fix allow a trailing explanation. Never ignore another action.
        check(mode === 'selection' && !fileMarkers.test(note) && !delimiters.test(note));
        check(!/^[ \t]*(?:[\[{]|=======|\/\/ SOLUTION|#{1,6}\s+File:|FDO_\w+:)|<tool_call\b/im.test(note));
    }
    return bodies;
}

function searchBlocks(text, target, readSource, mode) {
    const groups = new Map();
    const block = /(?:(?:#{1,6}[ \t]+)?File:[ \t]*(\S+)[ \t]*\n)?<<<<<<< SEARCH\n([\s\S]*?)\n=======\n([\s\S]*?)\n>>>>>>> REPLACE(?=\n|$)\s*/y;
    for (const body of patchBodies(text.replace(/\r\n/g, '\n'), mode)) {
        block.lastIndex = 0;
        while (block.lastIndex < body.length) {
            const match = block.exec(body);
            check(match && !delimiters.test(match[2]) && !delimiters.test(match[3]));
            const path = match[1] || target;
            if (!groups.has(path)) groups.set(path, []);
            groups.get(path).push({before: match[2], after: match[3]});
        }
    }
    return Array.from(groups, ([path, edits]) => {
        // The exact matcher uses the captured bytes, including line endings.
        if (readSource(path).includes('\r\n')) {
            for (const edit of edits) {
                edit.before = edit.before.replace(/\n/g, '\r\n');
                edit.after = edit.after.replace(/\n/g, '\r\n');
            }
        }
        return {path, edits, [directSearch]: mode === 'selection' && Boolean(target)};
    });
}

// JSON.parse silently keeps the last duplicate property. Reject ambiguous
// envelopes (including escaped key names) before using any file or edit.
export function rejectDuplicateKeys(json) {
    const stack = [];
    for (const match of json.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
        const token = match[0];
        if (token === '{') stack.push(new Set());
        else if (token === '}') stack.pop();
        else if (stack.length && /^\s*:/.test(json.slice(match.index + token.length))) {
            const key = JSON.parse(token);
            const keys = stack.at(-1);
            check(!keys.has(key), 'Duplicate JSON property');
            keys.add(key);
        }
    }
}

function decodeFiles(reply, target, readSource, mode) {
    const trimmed = reply.trim();
    const wrapped = fence.exec(trimmed);
    const text = wrapped ? wrapped[2] : trimmed;
    if (/^(?:diff --git |--- )/.test(text)) return unifiedDiff(text, readSource);
    if (/^<<<<<<< SEARCH\r?$/m.test(text)) return searchBlocks(trimmed, target, readSource, mode);
    check(!wrapped || !/^(diff|patch)$/i.test(wrapped[1]), 'Invalid patch');
    if (heading.test(trimmed)) return sections(trimmed);
    if (/^(?:\/\/ SOLUTION(?: READY TO APPLY)?\s+)?\/\/[ \t]*FILE:/i.test(text)) {
        const parts = text.split(/^\/\/[ \t]*FILE:[ \t]*(\S+)[ \t]*\r?\n/im);
        check(parts.length > 1 && !delimiters.test(text));
        const files = [];
        for (let i = 1; i < parts.length; i += 2) files.push({path: parts[i], content: parts[i + 1].replace(/\r?\n$/, '')});
        return files;
    }
    if (/^(?:\{|\[)/.test(text)) {
        let value;
        try { value = JSON.parse(text); } catch {
            throw Object.assign(new Error('Expected complete JSON. No changes were applied.'), {
                code: 'INVALID_WORKSPACE_FILE', invalidJson: true, reason: 'Incomplete JSON envelope',
            });
        }
        rejectDuplicateKeys(text);
        if (Array.isArray(value)) return [{path: target, edits: value}];
        if (Object.hasOwn(value, 'files')) {
            check(Object.keys(value).length === 1 && Array.isArray(value.files));
            return value.files;
        }
        if (['path', 'content', 'lines', 'edits'].some(key => Object.hasOwn(value, key))) return [value];
        if (!target?.endsWith('.json')) return null;
    }
    check(!fileMarkers.test(text) && !/<tool_call\b/i.test(text));
    if (!target) {
        check(!/^\/\/ SOLUTION(?: READY TO APPLY)?$/m.test(text), 'Missing target');
        return null;
    }
    if (wrapped) return [{path: target, content: text.replace(/^\/\/ SOLUTION READY TO APPLY\r?\n/, '')}];
    if (mode === 'file') {
        check(!delimiters.test(trimmed));
        return [{path: target, content: reply}];
    }
    if (mode === 'generate' && /^\x60{3}/.test(trimmed)) {
        const generated = /^(\x60{3}[\w+-]*\r?\n\/\/ SOLUTION READY TO APPLY\r?\n[\s\S]*?\r?\n\x60{3})(?:\r?\n\s*[-*] [^\n]+){1,3}$/.exec(trimmed);
        if (generated) return decodeFiles(generated[1], target, readSource, mode);
    }
    check(!delimiters.test(trimmed) && !/^\/\/ SOLUTION/m.test(trimmed));
    return null;
}

// A whole response is converted before returning any candidate. Neither the
// provider nor the first file in a batch can change the base for later edits.
export function fileActions(reply, {sources, target, mode}) {
    const readSource = path => {
        exactPath(path);
        check((!target || path === target) && sources.has(path), 'Missing or conflicting source revision');
        return sources.get(path);
    };
    const files = decodeFiles(reply, target, readSource, mode);
    if (!files) return null;
    check(files.length > 0 && (!target || files.length === 1));
    const seen = new Set();
    const aliases = new Set(Array.from(sources.keys(), path => path.normalize().toLowerCase()));
    const directories = new Set();
    function registerParents(key) {
        for (let i = key.indexOf('/', 1); i >= 0; i = key.indexOf('/', i + 1)) {
            const parent = key.slice(0, i);
            check(!aliases.has(parent) && !seen.has(parent), 'A file cannot be a parent directory');
            directories.add(parent);
        }
    }
    for (const key of aliases) registerParents(key);
    return files.map(file => {
        check(file && typeof file === 'object' && !Array.isArray(file));
        const path = exactPath(Object.hasOwn(file, 'path') ? file.path : target);
        const key = path.normalize().toLowerCase();
        check((!target || target === path) && !seen.has(key) && (!aliases.has(key) || sources.has(path)), 'Duplicate or conflicting file path');
        check(!directories.has(key), 'A directory cannot be replaced by a file');
        registerParents(key);
        seen.add(key);
        const fields = Object.keys(file).filter(field => field !== 'path');
        check(fields.length === 1);
        const directPatch = file[directSearch];
        let content;
        if (directPatch) {
            content = applyDirectSearchEdits(readSource(path), file.edits);
        } else if (fields[0] === 'edits') {
            content = createAnchoredWorkspaceRepair(readSource(path)).apply(JSON.stringify({edits: file.edits}));
        } else if (fields[0] === 'lines') {
            check(Array.isArray(file.lines) && file.lines.every(line => typeof line === 'string' && !/[\r\n]/.test(line)));
            content = file.lines.join('\n');
        } else {
            check(fields[0] === 'content' && typeof file.content === 'string');
            content = file.content;
        }
        check(!content.includes(MASKED_SECRET), 'The proposed change contains a masked secret');
        check(content.trim() && (directPatch || content.length <= 48000) && !/^[ \t]*(?:\x60{3}|<<<<<<< SEARCH|>>>>>>> REPLACE)/m.test(content));
        return {type: sources.has(path) ? 'FILE_EDIT' : 'FILE_CREATE', path, content};
    });
}

export function renderFiles(actions, {mode, sources}) {
    const [{path, content}] = actions;
    if (mode === 'file') return JSON.stringify({path, content});
    if (mode === 'selection') {
        const before = sources.get(path);
        check(before && !delimiters.test(before) && !/^=======$/m.test(before + '\n' + content));
        return ['```patch', 'File: ' + path, '<<<<<<< SEARCH', before, '=======', content, '>>>>>>> REPLACE', '```'].join('\n');
    }
    if (mode === 'generate') return ['```', '// SOLUTION READY TO APPLY', content, '```'].join('\n');
    return actions.map(file => {
        const language = /\.(\w+)$/.exec(file.path)?.[1] || '';
        return ['### File: ' + file.path, '```' + language, file.content, '```'].join('\n');
    }).join('\n\n');
}
