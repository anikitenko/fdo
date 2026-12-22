import {destination, modelKey, providerProfile} from '../../../utils/ai/gateway/providerProfile';
import {maskPromptSecrets} from '../../../utils/ai/gateway/promptSecrets';

export const levels = ['Global', 'Workspace', 'Task'];
export const actions = {read: 'Read project context', draftFiles: 'Draft files', checks: 'Run checks', retry: 'Retry a failed check'};
export const collaboration = {mode: 'Collaboration mode', primary: 'Primary assistant', secondary: 'Secondary assistant', localOnly: 'Local models only'};
export const profiles = {'Ask first': [false, false, false, false], Guided: [true, true, true, false], Independent: [true, true, true, true]};
export const modes = {solo: 'Solo', reviewer: 'Reviewer', consensus: 'Consensus', fallback: 'Fallback'};
export const explanations = {
    solo: 'Only the primary assistant receives the request.',
    reviewer: 'The reviewer checks the proposed changes. With retries enabled it can also diagnose measured failures independently. It has no tools or write access.',
    consensus: 'Two assistants propose separate solutions within the same scope. Compare the checks and choose a candidate for validation.',
    fallback: 'After a temporary provider failure, only the interrupted step can move to the backup. A denial or cancellation stops the request.',
};
export const defaults = {read: true, draftFiles: true, checks: true, retry: false, mode: 'solo', primary: '', secondary: '', localOnly: false};
const root = 'fdo:assistant-policy:v1';
export const policyKeys = workspace => [root, workspace ? root + ':' + JSON.stringify(workspace) : null];

export function cleanSettings(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return {};
    return Object.fromEntries(Object.entries(row).filter(([key, value]) => Object.hasOwn(defaults, key) &&
        (key === 'mode' ? Object.hasOwn(modes, value) && typeof value === 'string' :
            typeof defaults[key] === 'boolean' ? typeof value === 'boolean' : typeof value === 'string' && value.length < 256)));
}
export function readSettings(key) {
    if (!key) return {};
    try {return cleanSettings(JSON.parse(localStorage.getItem(key)));}
    catch {return {};}
}
export function resolveSettings(rows, level = 2) {
    const value = {...defaults}, origin = {};
    for (const key of Object.keys(value)) {
        origin[key] = 0;
        for (let i = 0; i <= level; i++) {
            if (Object.hasOwn(rows[i], key)) {value[key] = rows[i][key]; origin[key] = i;}
        }
    }
    return {...value, origin};
}
export function profileName(value) {
    return Object.keys(profiles).find(key => Object.keys(actions).every((field, i) => value[field] === profiles[key][i])) || 'Custom';
}
export function approvals(value, readOnly) {
    return Object.keys(actions).filter(key => key !== 'retry' && !value[key] && (!readOnly || key === 'read')).map(key => actions[key]);
}
export const label = assistant => assistant ? assistant.name + ' · ' + assistant.model : 'Unavailable';
export function teamFor(value, assistants) {
    const primary = value.primary ? assistants.find(a => a.id === value.primary) : assistants.find(a => a.default) || assistants[0];
    const secondary = assistants.find(a => a.id === value.secondary);
    const localOnly = !!(value.localOnly || primary?.localOnly);
    const eligible = assistants.filter(a => providerProfile(a).available && (!localOnly || providerProfile(a).local) &&
        (!primary || modelKey(a) !== modelKey(primary)));
    let problem = '';
    if (!primary || primary.disabled || primary.enabled === false) problem = 'Select an available primary assistant.';
    else if (localOnly && !providerProfile(primary).local) problem = 'Choose a local Ollama primary on a loopback endpoint.';
    else if (primary.taskFreeModel && value.mode !== 'solo') problem = 'Restore automatic free routing before using collaboration.';
    else if (value.mode !== 'solo') {
        if (providerProfile(primary).cli) problem = 'CLI sessions may use tools. Choose an API assistant or run solo.';
        else if (secondary && modelKey(primary) === modelKey(secondary)) problem = 'Choose two different models.';
        else if (!eligible.includes(secondary)) problem = 'Choose an eligible secondary assistant or run solo.';
    }
    return {primary, secondary, localOnly, eligible, problem};
}
export function routeFor(value, team) {
    if (team.problem) throw new Error(team.problem);
    const enabled = value.mode !== 'solo';
    return {primary: destination(team.primary), localOnly: team.localOnly, enabled, inspect: true,
        ...(team.primary.taskFreeModel && {freeModel: team.primary.model}),
        mode: value.mode, chain: enabled ? [destination(team.secondary)] : []};
}
export const safeText = (text, assistants = []) => assistants.reduce((clean, a) =>
    maskPromptSecrets(clean, {apiKey: a.apiKey}), maskPromptSecrets(String(text || '')));
export const byteSize = text => new Blob([text || '']).size;
export function previewContext({prompt, selection, path, files = [], skills = [], assistants, assistant, plugin, image, messageContext = []}) {
    const rows = [];
    const add = (source, action, reason, text, revision) => rows.push({source, action, reason, revision,
        ...(text !== undefined && {text: safeText(text, assistants), bytes: byteSize(safeText(text, assistants))})});
    add(plugin ? 'Plugin brief' : 'Task description', 'included', 'Editable request before gateway formatting.', prompt);
    if (selection) add(path || 'Selected code', 'included', 'Current editor selection. Routing determines the final target.', selection);
    if (image) add('Reference image', 'included', 'Sent separately to an image-capable model. Image bytes are outside the text count.');
    for (const item of messageContext) {
        if (item.type !== 'skill') add(item.name, 'included', 'Explicit message reference captured when added.', item.content);
    }
    const references = new Set(String(prompt || '').split(/\s+/));
    for (const file of files) {
        if (references.has('@' + file.path.slice(1)) || references.has('@' + file.path)) {
            add(file.path, 'included', 'Explicit reference. The gateway may select an excerpt.', file.content);
        }
    }
    for (const skill of skills) {
        if (skill.enabled && skill.assistantIds?.includes(assistant?.id)) {
            add('$' + skill.name, 'included', messageContext.some(r => r.type === 'skill' && r.name === skill.name)
                ? 'Explicitly selected for this message.' : 'Assigned Codex skill. The runtime can load its instructions.', undefined, skill.revision || skill.updatedAt);
        }
    }
    add('Credentials', 'local', 'Secret values are masked in previews. Authentication stays in the host.');
    add('Repair history', 'local', 'Private history stays local. Eligible references require a separate gateway decision.');
    if (plugin) add('Open workspace', 'withheld', 'An isolated plugin starts with no editor files or prior messages.');
    else add('Other project sources', 'pending', 'Retrieval, history, SDK evidence and directory guidance are resolved during dispatch.');
    const text = rows.filter(r => r.action === 'included' && r.text).map(r => r.text).join('\n\n');
    return {items: rows, text, bytes: byteSize(text), destination: label(assistant), draft: true};
}
