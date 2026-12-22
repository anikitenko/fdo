import {maskPromptSecrets, MASKED_SECRET} from '../../../utils/ai/gateway/promptSecrets';
import {DEPLOYMENT_REVIEW_PROMPT} from '../../../utils/plugins/deployment/workspaceDeployment';
import {WORKSPACE_REPAIR_PROMPT, WORKSPACE_REVIEW_PROMPT} from './aiCodingAgentReview';
import {sanitizeVirtualWorkspacePath} from './aiCodingAgentWorkspacePath';

// This is a presentation copy. Authorization and history use the original
// prompt, including the exact path list. A quoted directive later in a
// message is ordinary text and must stay visible.
export function repairRequest(text) {
    const match = /^\s*WORKSPACE_REPAIR_PATHS:([^\n]*)(?:\n|$)/.exec(text);
    if (!match) return null;
    const body = text.slice(match[0].length).trim();
    let files = [];
    try {
        const paths = JSON.parse(match[1]);
        if (Array.isArray(paths) && paths.length <= 36 && paths.every(path => typeof path === 'string' && path.startsWith('/'))) {
            files = paths;
        }
    } catch { /* A partial draft or an old record must still be readable. */ }
    return {body, files};
}

// Only a short, ordinary filename may appear in a selector. Treat both
// persisted repair headers and activity supplied by a panel as untrusted.
function safeBasename(name) {
    if (typeof name !== 'string' || !/^[\p{L}\p{N}_][\p{L}\p{N}._-]{0,43}$/u.test(name) ||
        name.includes('..') || /(?:password|passwd|credential|secret|token|api[._-]?key|private[._-]?key|^id_(rsa|ecdsa|ed25519)|\.(pem|key|p12|pfx)$)/i.test(name) ||
        maskPromptSecrets(name) !== name) return '';
    return name;
}

function repairHint(files) {
    const path = files?.[0];
    if (!path || path.startsWith('//') || sanitizeVirtualWorkspacePath(path) !== path || maskPromptSecrets(path) !== path) return '';
    return safeBasename(path.split('/').at(-1));
}

function repairTitle(files) {
    if (!files.length) return 'Workspace repair';
    if (files.length > 1) return 'Repair ' + files.length + ' files';
    const name = repairHint(files);
    return name ? 'Repair ' + name : 'Workspace repair';
}

export function taskName(text) {
    if (!text?.trim()) return '';
    const repair = repairRequest(text);
    const request = (repair?.body ?? text).trim();
    const fallback = repair ? repairTitle(repair.files) : 'Workspace task';
    if (request === WORKSPACE_REPAIR_PROMPT) return 'Review and repair workspace';
    if (request === WORKSPACE_REVIEW_PROMPT) return 'Review workspace';
    if (request.startsWith(DEPLOYMENT_REVIEW_PROMPT)) return 'Review deployment requirements';

    // Starter templates put the actual goal on a separate line.
    const goal = /^(?:Goal|Observed behavior):[ \t]*(\S.*)$/im.exec(request)?.[1];
    let line = goal || request.split(/\r?\n/, 1)[0];
    if (!line || line.startsWith('WORKSPACE_REPAIR_PATHS:')) return fallback;
    line = maskPromptSecrets(line).replace(/\s+/g, ' ').trim()
        .replace(/^(?:#{1,6}|[-*])\s+/, '')
        .replace(/^(?:(?:can|could|would) you |please )+/i, '')
        .replace(/^(?:goal|observed behavior):\s*/i, '');
    // A period inside a filename or version is part of the name.
    let title = line.split(/[.!?](?=\s|$)/, 1)[0].trim();
    if (title.includes(MASKED_SECRET)) return fallback;
    title = title.replace(/\*\*|\u0060/g, '').trim();
    if (title.length > 52) {
        const clause = title.split(/, | and (?:add|update|include|keep|verify|make|ensure|write|check)\b/i, 1)[0];
        title = clause.length >= 12 ? clause : title;
        if (title.length > 52) title = title.slice(0, 53).replace(/\s+\S*$/, '')
            .replace(/\s+(?:and|or|of|for|in|to|the|a|an|with|on)$/i, '').trim();
    }
    if (!title || title.length > 52) return fallback;
    return title.charAt(0).toUpperCase() + title.slice(1);
}

function firstRequest(history, draft) {
    const request = history.find(message => message.role === 'user' && !message.taskOnly && message.content?.trim());
    return request?.content || draft;
}

export function taskTitleFromHistory(history, draft = '') {
    return taskName(firstRequest(history, draft));
}

export function taskHintFromHistory(history, draft = '') {
    return repairHint(repairRequest(firstRequest(history, draft))?.files);
}

// Apply once to the complete task list, before grouping by attention state
// or filtering the palette. Never persist a suffix as part of the task title.
export function withDistinctTitles(records) {
    const groups = new Map();
    records.forEach(({label}, index) => {
        if (!groups.has(label)) groups.set(label, []);
        groups.get(label).push(index);
    });
    if (groups.size === records.length) return records;
    const result = records.slice();
    const reserved = new Set(groups.keys());
    for (const [label, indexes] of groups) {
        if (indexes.length === 1) continue;
        const hints = new Map();
        for (const i of indexes) {
            const hint = safeBasename(records[i].activity?.taskHint);
            if (hint) hints.set(hint, hints.has(hint) ? null : i);
        }
        for (const [hint, i] of hints) {
            const title = label + ' · ' + hint;
            if (i === null || reserved.has(title)) continue;
            result[i] = {...records[i], label: title};
            reserved.add(title);
        }
        // IDs give stable numbers when a task moves from running to review.
        const numbered = indexes.filter(i => result[i] === records[i])
            .sort((a, b) => String(records[a].id).localeCompare(String(records[b].id)));
        let number = 0;
        for (const i of numbered) {
            let title;
            do {title = label + ' · ' + ++number;} while (reserved.has(title));
            result[i] = {...records[i], label: title};
            reserved.add(title);
        }
    }
    return result;
}

// A preview is plain text. Never render markdown, link targets or proposed files
// in the navigation rail. A clarification is part of its enclosing turn.
export function conversationPreviews(messages, threadId, fileReplies) {
    const turns = [];
    let pending;
    for (const [index, message] of messages.entries()) {
        if (message.taskOnly) continue;
        if (message.role === 'user') {
            pending = {id: threadId(index), index, title: taskName(message.content) || 'Workspace task',
                bookmarked: !!message.bookmarked};
            turns.push(pending);
        } else if (message.role === 'assistant' && pending) {
            pending.answer = fileReplies.has(message) ? 'Workspace files · View response' :
                maskPromptSecrets(message.content).split(/\x60{3}|~~~|<{7}\s*SEARCH/, 1)[0]
                    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
                    .replace(/^\s*(?:#{1,6}|[-*>])\s+/gm, '')
                    .replace(/\*\*|\x60/g, '').replace(/\s+/g, ' ').trim().slice(0, 280) || 'View response';
            pending = null;
        }
    }
    return turns;
}
