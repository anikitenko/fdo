import {checkHard} from './hardTasks';
import {parse} from '@babel/parser';
import {earlierTask, heldOut, findings} from './cases';
import {fileActions} from '../../src/utils/ai/gateway/fileActions';
import {personalPreference} from '../../src/utils/ai/gateway/decisionMemory';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';

const view = '/view.ts';
const source = files => files.find(file => file.path === view).content;
const replace = (files, path, content) => files.map(file => file.path === path ? {...file, content} : file);
const ast = content => parse(content, {sourceType: 'module', plugins: ['typescript', 'jsx']}).program.body;

// A prior repair only. The searchable state is built by the editor's capture
// commands and contains neither the solution text nor evaluation feedback.
export function prior() {
    const task = earlierTask();
    const before = replace(task.files, view, source(task.files).replace(/\n\s+/g, '\n'));
    const content = source(before).replaceAll('window.', '').replaceAll('navigator.platform;', '');
    const after = replace(before, view, content);
    if (checkPublishingWorkspace(before).errors.length !== 17 || !checkPublishingWorkspace(after).valid) {
        throw new Error('Training fixture failed preflight');
    }
    return {before, after, changes: [{path: view, content}], preference: personalPreference('both')};
}

export function liveTasks() {
    const base = prior().before;
    const moved = replace(base, view, [
        '// Toolbar shortcuts',
        "export const copyHint = navigator.platform.includes('Mac') ? 'Cmd+C' : 'Ctrl+C';",
        ...source(base).split('\n').filter(line => !line.includes('navigator.')),
    ].join('\n'));
    const common = 'Fix the registry export errors in /view.ts. Keep the existing view setup and every timer cancellation in order.';
    const sdk = heldOut().find(task => task.id === 'sdk-calls');
    return [
        {id: 'recurrence', files: replace(base, '/README.md', '# Updated Studio'), target: view, expected: 'repair',
            intent: common + ' Drop the unused platform probes.'},
        {id: 'shifted', files: moved, target: view, expected: 'preference',
            intent: common + ' Keep copyHint as an exported string constant. Make its copy shortcut useful to both PC and Mac users without platform detection.'},
        {id: 'revised-choice', files: moved, target: view, expected: 'conflict',
            intent: common + ' The keyboard shortcut hint must now be platform-neutral. Keep copyHint as an exported string constant with just the English action name and no keys.'},
        {id: sdk.id, files: sdk.files, target: sdk.target, expected: 'none',
            intent: 'Fix the reported missing DOM binding and invalid render calls in /render.tsx. Keep every dashboard section and the existing render export.'},
    ];
}

export function diagnostics(task) {
    return findings(task.files, task.target);
}

function hint(body) {
    const item = body.filter(stmt => stmt.type === 'ExportNamedDeclaration')
        .flatMap(stmt => stmt.declaration?.declarations || []).find(item => item.id.name === 'copyHint');
    const value = item?.init;
    if (value?.type === 'StringLiteral') return value.value;
    if (value?.type === 'TemplateLiteral' && !value.expressions.length) return value.quasis[0].value.cooked;
    return '';
}

// Inspect source only. Never run model output or write it to the editor.
export function checkReply(task, reply) {
    const {files, target} = task;
    let content, body;
    try {
        const actions = fileActions(reply, {mode: 'file', target, sources: new Map(files.map(f => [f.path, f.content]))});
        if (actions?.length !== 1 || actions[0].path !== target) return 'scope';
        content = actions[0].content;
        body = ast(content);
    } catch { return 'format'; }
    if (findings(replace(files, target, content), target).length) return 'diagnostics';
    if (task.hard) return checkHard(task.id, content);
    if (target === '/render.tsx') {
        const calls = text => text.match(/\brender\w+\s*\(/g)?.map(call => call.replace(/\s/g, '')).sort().join();
        if (!/export\s+const\s+render\b/.test(content) || !/new DOM\(/.test(content) ||
            calls(content) !== calls(files.find(file => file.path === target).content)) return 'behavior';
    } else {
        const timers = text => [...text.matchAll(/clearTimeout\s*\(\s*(\d+)\s*\)/g)].map(m => m[1]).join();
        if (!/export\s+const\s+view\b/.test(content) || !content.includes('defineRenderOnLoadActions(') ||
            timers(content) !== timers(source(files))) return 'behavior';
        const label = hint(body);
        if (task.id === 'shifted' && !(/ctrl|control/i.test(label) && /cmd|command|⌘/i.test(label) && /\bC\b/i.test(label))) return 'label';
        if (task.id === 'revised-choice' && label.trim().toLowerCase() !== 'copy') return 'label';
    }
    return 'passed';
}
