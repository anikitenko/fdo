import {seedFor} from '../evaluation/phase16';
import {randomUUID} from 'node:crypto';
import {prior, diagnostics} from './liveTasks';
import {hardSeed} from './hardTasks';
import {dispatchInEditor} from './liveDispatch';

export async function openTrialEditor(app, enabled, task) {
    const home = await app.firstWindow();
    const opening = app.waitForEvent('window', {timeout: 30000});
    await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Memory trial', template: 'blank'}));
    const page = await opening;
    await page.waitForLoadState('load');
    // Preload exposes the bridge before the editor has finished initializing.
    await page.waitForFunction(() => window.electron?.aiCodingAgent?.memory &&
        window.__editorTestApi?.getState().workspaceTreeIds.includes('/index.ts') &&
        window.__editorTestApi.getState().nodeModulesLoading === false);
    const seed = !enabled ? null : task.phase16 ? await seedFor(task.id) : task.hard ? hardSeed(task.id) : prior();
    const token = await page.evaluate(async seed => {
        const memory = window.electron.aiCodingAgent.memory;
        const initial = await memory({op: 'read'});
        if (initial.error || initial.enabled || initial.count !== 0) throw new Error('Expected a fresh workspace');
        if (!seed) return initial.token;
        const {before, after, changes, preference, correction} = seed;
        const config = await memory({op: 'configure', enabled: true, token: initial.token});
        if (seed.decision) {
            const reviewed = await memory({op:'review', reviewed:true, token:config.token, decision:seed.decision});
            if (reviewed.count !== 1 || !reviewed.entries[0].history.at(-1).decision) throw new Error('Missing decision');
            return reviewed.token;
        }
        const {capture} = await memory({op: 'learning', enabled: true, token: config.token});
        const saved = await memory({op: 'accepted', capture, task: 'earlier-repair', step: 'repair',
            before, changes, protectedTests: true, scoped: true});
        const checked = await memory({op: 'checked', capture, id: saved.id, revision: saved.revision,
            checks: seed.checks || {publishing: 'passed'}, rejected: !!seed.rejected});
        if (!seed.rejected) await memory({op: 'applied', capture, id: saved.id, revision: checked.revision, files: after});
        const read = await memory({op: 'read'});
        const stopped = await memory({op: 'learning', enabled: false, token: read.token});
        if (seed.checks) {
            const item = stopped.entries[0]?.history.at(-1).outcome;
            if (stopped.count !== 1 || stopped.capture || !item?.sdk || !item.checked ||
                item.applied === seed.rejected || item.rejected !== seed.rejected) throw new Error('Earlier repair unavailable');
            return stopped.token;
        }
        const review = {op: 'review', reviewed: true, manifest: before.find(f => f.path === '/package.json').content};
        let state = await memory({...review, token: stopped.token, decision: preference});
        if (correction) {
            const id = state.entries.find(e => e.history.at(-1).decision)?.id;
            state = await memory({...review, token: state.token, id, decision: correction});
            const history = state.entries.find(e => e.id === id)?.history;
            if (history?.length !== 2 || history.at(-1).decision.shortcut !== correction.shortcut) {
                throw new Error('Preference revision unavailable');
            }
        }
        if (state.count !== 2 || state.capture || !state.entries.some(e => e.history.at(-1).outcome?.claim === 'local source pass')) {
            throw new Error('Verified seed unavailable');
        }
        const repair = state.entries.find(e => e.history.at(-1).outcome)?.history.at(-1).outcome;
        const decision = state.entries.find(e => e.history.at(-1).decision)?.history.at(-1);
        if (!repair?.sdk || !decision?.constraints?.sdk) throw new Error('Missing seed SDK fingerprint');
        return state.token;
    }, seed);
    return {page, token};
}

export async function dispatch(page, assistant, task, retry, enabled) {
    const expected = enabled ? task.expected : 'none';
    const localReview = enabled && task.id === 'coalescing';
    const code = task.files.find(f => f.path === task.target).content;
    const prompt = task.intent + ' Only edit ' + task.target + '. Return the entire corrected file in one workspace file section without commentary.' +
        (retry ? '\nThe last proposal did not pass local validation. Retry from the original source and preserve all requested behavior.' : '');
    const context = 'File ' + task.target + '\nCurrent local findings\n' + diagnostics(task).join('\n');
    const payload = {assistantId: assistant.id, requestId: randomUUID(), prompt, context, code,
        language: 'typescript', targetFilePath: task.target, workspaceFiles: task.files,
        editorContext: {files: task.files, intent: task.intent}};
    return page.evaluate(dispatchInEditor, {payload, expected, localReview, enabled, destination: assistant.destination});
}
