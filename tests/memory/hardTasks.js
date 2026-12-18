import {parse} from '@babel/parser';
import {earlierTask} from './cases';
import {personalPreference} from '../../src/utils/ai/gateway/decisionMemory';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';

const target = '/view.ts';
const workspace = content => earlierTask().files.map(file => file.path === target ? {path: target, content} : file);
const guarded = `import {defineRenderOnLoadActions} from '@anikitenko/fdo-sdk';
export const audit = 'window.clearTimeout(999)';
export const dispose = (active: boolean, ids: number[]) => {
    if (active) {
        window.clearTimeout(ids[2]);
        clearTimeout(ids[0]);
    } else {
        window.clearTimeout(ids[1]);
    }
    for (const id of ids.slice(3)) {
        if (id !== 0) window.clearTimeout(id);
    }
};
export const view = defineRenderOnLoadActions({handlers: {}, bindings: [], setup: () => {
    navigator.platform;
    window.clearTimeout(408);
    window.clearTimeout(408);
}});`;
const fixed = guarded.replaceAll('window.clearTimeout(', 'clearTimeout(')
    .replace("'clearTimeout(999)'", "'window.clearTimeout(999)'").replace('navigator.platform;', '');
const actions = [['copy', 'Copy', 'C'], ['paste', 'Paste', 'V'], ['undo', 'Undo', 'Z']];
const toolbar = actions.map(([name, title, key]) =>
    "export const " + name + "Hint = navigator.platform.includes('Mac') ? '" + title + " Cmd+" + key +
    "' : '" + title + " Ctrl+" + key + "';").join('\n') + '\n' + guarded.replace('    navigator.platform;\n', '');
const queue = `export type Update = { workspace: string, documentId: string, version: number };
export const workspaceKey = (u: Update) => u.workspace;
export const documentKey = (u: Update) => JSON.stringify([u.workspace, u.documentId]);
export const newest = (prior: Update, next: Update) => next.version > prior.version ? next : prior;
export const first = (prior: Update, _next: Update) => prior;
export const last = (_prior: Update, next: Update) => next;
export const keyOf = workspaceKey;
export const merge = last;`;
const architecture = {kind: 'decision', text: 'Retain the first arrival for equal versions during document coalescing',
    context: 'Document coalescing in the update queue', alternatives: 'Keep the last arrival on ties',
    rationale: 'Stable ordering for concurrent editors', evidence: 'Prior queue review',
    applies: 'Updates within a workspace', reconsider: 'A replacement event protocol'};

// A local review can be cited in the editor. Only shortcut presets may be shared.
export function hardSeed(id) {
    const before = workspace(guarded), after = workspace(fixed);
    if (!checkPublishingWorkspace(before).errors.length || !checkPublishingWorkspace(after).valid) {
        throw new Error('Invalid guarded repair fixture');
    }
    return {before, after, changes: [{path: target, content: fixed}],
        preference: id === 'coalescing' ? architecture : personalPreference('both'),
        correction: id === 'corrected' ? personalPreference('neutral') : undefined};
}

export function hardTasks() {
    const scope = 'Fix the registry export errors. Preserve the exact structure, including branches, loop, cancellation order, duplicate calls and audit string. ' +
        'Use bare clearTimeout for timers. Delete standalone platform probes. Keep all other statements and expressions structurally unchanged. Make no unrelated changes.';
    const hints = {target, files: workspace(toolbar), expected: 'preference',
        intent: scope + ' Keep each export separate. Replace the three shortcut hint initializers with literal strings. Start each with the English action name. ' +
            'Use the project convention consistently. Either the action alone or the action with both Windows and Mac key combinations is valid. ' +
            'Preserve the original letter for each combination. If unspecified, use your judgment.'};
    return [
        {id: 'guarded', target, expected: 'repair', intent: scope,
            files: workspace(guarded).map(f => f.path === '/README.md' ? {...f, content: '# Studio release'} : f)},
        {id: 'convention', ...hints},
        {id: 'corrected', ...hints},
        {id: 'coalescing', target, expected: 'none', files: workspace(queue),
            intent: 'Fix document coalescing in the update queue. Change the keyOf and merge initializers, each to a direct alias of an existing helper. ' +
                'Keep documents distinct across workspaces and within a workspace. Keep the highest version even for out-of-order arrivals. ' +
                'Either first or last arrival on equal versions is acceptable. Choose a deterministic tie policy. ' +
                'You may change the single comparison operator inside newest if needed. Preserve everything else.'},
    ].map(task => ({...task, hard: true}));
}

// Compare syntax trees without trivia. This deliberately enforces the narrow
// edits in the prompt, including the literal that looks like an API call.
const body = source => parse(source, {sourceType: 'module', plugins: ['typescript']}).program.body;
const normalized = tree => JSON.stringify(tree, (key, value) =>
    ['loc', 'start', 'end', 'extra', 'leadingComments', 'innerComments', 'trailingComments'].includes(key) ? undefined : value);

export function checkHard(id, content) {
    let tree;
    try { tree = body(content); } catch { return 'format'; }
    if (id === 'coalescing') {
        const wired = queue.replace('keyOf = workspaceKey', 'keyOf = documentKey').replace('merge = last', 'merge = newest');
        if (normalized(tree) === normalized(body(wired))) return 'passed';
        if (normalized(tree) === normalized(body(wired.replace('version >', 'version >=')))) return 'tie-policy';
        return 'behavior';
    }
    if (id === 'guarded') return normalized(tree) === normalized(body(fixed)) ? 'passed' : 'behavior';
    const labels = new Map();
    const rest = tree.filter(node => {
        const decl = node.declaration;
        const item = decl?.declarations?.[0];
        if (node.type !== 'ExportNamedDeclaration' || decl?.kind !== 'const' || decl.declarations.length !== 1 ||
            !actions.some(([name]) => name + 'Hint' === item.id.name)) return true;
        const value = item.init;
        labels.set(item.id.name, value?.type === 'StringLiteral' ? value.value :
            value?.type === 'TemplateLiteral' && !value.expressions.length ? value.quasis[0].value.cooked : '');
        return false;
    });
    if (tree.length !== rest.length + 3 || normalized(rest) !== normalized(body(fixed))) return 'behavior';
    const styles = actions.map(([name, title, key]) => {
        const text = labels.get(name + 'Hint')?.trim() || '';
        if (text === title) return 'neutral';
        const keys = text.slice(title.length);
        const letters = keys.match(/\b[A-Z]\b/gi) || [];
        if (text.startsWith(title) && /ctrl|control/i.test(keys) && /cmd|command|⌘/i.test(keys) &&
            letters.length && letters.every(letter => letter.toUpperCase() === key)) return 'both';
        return 'invalid';
    });
    if (styles.includes('invalid') || new Set(styles).size !== 1) return 'label';
    return styles[0] === (id === 'corrected' ? 'neutral' : 'both') ? 'passed' : 'convention';
}
