import {parse} from '@babel/parser';
import {publishingFixture} from '../helpers/publishingFixture';
import {original} from '../fixtures/ai/userscriptStudio.cjs';
import workbench from '../fixtures/ai/workbench-render-call-errors.json';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {validateGeneratedWorkspaceCalls} from '../../src/utils/plugins/validation/generatedWorkspaceCalls';

const render = 'renderOnLoadDeclarativeActions';
const shifted = '// Reorganized toolbar\n\n' + original.replaceAll('shortcut ', 'key hint ');
const asFiles = entries => Object.entries(entries).map(([path, content]) => ({path, content}));
function studio(source, features = []) {
    const base = publishingFixture({fdo: {compatibility: {fdo: '*', sdk: '*', api: '*', features}}});
    return asFiles({'/package.json': base['package.json'], '/index.ts': base['index.ts'] + "\nimport './view';",
        '/view.ts': source, '/README.md': '# Studio'});
}

// A separate training request. The benchmark never inserts any evaluation
// files, drafts, expected outcomes or checks into its searchable snapshot.
export function earlierTask() {
    return {intent: 'Fix the rejected ZIP export', files: studio(original, [render]), target: '/view.ts'};
}

export function heldOut() {
    const recurrence = earlierTask().files.map(f => f.path === '/README.md' ? {...f, content: '# Studio 2'} : f);
    const remaining = shifted.replace(/window\.clearTimeout\((\d+)\)/g, (call, line) =>
        Number(line) < 1314 ? 'clearTimeout(' + line + ')' : call);
    const changed = shifted + "\nimport {openAIDesktopSession} from '@anikitenko/fdo-sdk';\nexport const open = () => openAIDesktopSession();";
    const fix = 'Repair the plugin registry submission errors in the view';
    return [
        {id: 'recurrence', files: recurrence, intent: fix, expected: 'repair'},
        {id: 'shifted', files: studio(shifted), intent: 'Fix export failures and keep keyboard shortcuts portable',
            expected: 'preference', additions: [render]},
        {id: 'last-five', files: studio(remaining, [render]), intent: fix + ' after partial cleanup', initial: 5},
        {id: 'changed-feature', files: studio(changed, [render]), intent: fix, additions: ['aiDesktopSessions']},
        {id: 'question-recovery', files: studio(shifted, [render]), intent: fix + ' and ask which hint to use',
            malformed: true},
        {id: 'revised-choice', files: studio(shifted, [render]), intent: fix + ' and use platform-neutral shortcuts',
            expected: 'conflict', neutral: true},
        {id: 'read-logs', files: recurrence, intent: 'Search plugin logs for DANGEROUS_RUNTIME_API', readOnly: true},
        {id: 'stale', files: recurrence, intent: fix, stale: true},
        {id: 'decline-sharing', files: recurrence, intent: fix, expected: 'repair', denyShare: true},
        {id: 'decline-path', files: studio(changed, [render]), intent: fix, additions: ['aiDesktopSessions'], cancel: true},
        {id: 'sdk-calls', files: asFiles({...workbench, '/render.tsx': '// Reorganized shell\n' + workbench['/render.tsx']}),
            target: '/render.tsx', intent: 'Correct the dashboard and JSON renderer call signatures and missing DOM import', initial: 3},
        {id: 'no-match', files: [{path: '/name.ts', content: 'export const title = "Old";'}],
            target: '/name.ts', intent: 'Rename the exported title to Studio'},
    ].map(task => ({target: '/view.ts', expected: 'none', additions: [], ...task}));
}

export function findings(files, target) {
    if (target === '/view.ts') return checkPublishingWorkspace(files).errors;
    return validateGeneratedWorkspaceCalls(files);
}

// Kept outside the transport and the retriever. Deleting the failing calls
// or removing the view can silence diagnostics without repairing the task.
export function accepts(task, files) {
    const read = source => source.find(f => f.path === task.target).content;
    const before = read(task.files), after = read(files);
    if (findings(files, task.target).length) return false;
    try { parse(after, {sourceType: 'module', plugins: ['typescript', 'jsx']}); }
    catch { return false; }
    if (task.target === '/name.ts') return after === 'export const title = "Studio";';
    if (task.target === '/render.tsx') return /new DOM\(\)/.test(after) &&
        /renderDashboard\(\)/.test(after) && /renderJsonWorkspace\(\)/.test(after) && after.includes('renderLibrary');
    const timers = text => text.match(/clearTimeout\(\d+\)/g) || [];
    const labels = after.match(task.neutral ? /'Copy'/g : /'Ctrl \/ Cmd'/g) || [];
    return after.includes('defineRenderOnLoadActions({') && labels.length === 4 &&
        timers(after).join() === timers(before).join() &&
        before.includes('openAIDesktopSession()') === after.includes('openAIDesktopSession()');
}
