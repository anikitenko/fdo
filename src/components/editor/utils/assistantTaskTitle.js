import {maskPromptSecrets, MASKED_SECRET} from '../../../utils/ai/gateway/promptSecrets';
import {DEPLOYMENT_REVIEW_PROMPT} from '../../../utils/plugins/deployment/workspaceDeployment';
import {WORKSPACE_REPAIR_PROMPT, WORKSPACE_REVIEW_PROMPT} from './aiCodingAgentReview';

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

function repairTitle(files) {
    if (!files.length) return 'Workspace repair';
    if (files.length > 1) return 'Repair ' + files.length + ' files';
    const name = maskPromptSecrets(files[0]).split('/').at(-1);
    return name && name.length <= 44 && !name.includes(MASKED_SECRET) ? 'Repair ' + name : 'Workspace repair';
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

export function taskTitleFromHistory(history, draft = '') {
    const request = history.find(message => message.role === 'user' && !message.taskOnly && message.content?.trim());
    return taskName(request?.content || draft);
}
