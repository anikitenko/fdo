const {test, expect, _electron} = require('@playwright/test');
const {launchElectronApp, closeElectronApp} = require('./helpers/electronApp');

// Run the benchmark's actual editor setup and consent listener. Substitute
// only the transport and observe category flags at the provider boundary.
const fixture = {exports: {}};
const bundled = require('esbuild').buildSync({
    stdin: {resolveDir: process.cwd(), contents: `
        export {openTrialEditor, dispatch} from './tests/memory/liveEditor';
        export {evaluationTasks, dispatchEvaluation} from './tests/evaluation/phase16';
        export {hardTasks} from './tests/memory/hardTasks';
    `},
    bundle: true, platform: 'node', packages: 'external', format: 'cjs', write: false,
});
new Function('require', 'module', 'exports', bundled.outputFiles[0].text)(require, fixture, fixture.exports);
const {openTrialEditor, dispatch, hardTasks, evaluationTasks, dispatchEvaluation} = fixture.exports;

// The isolated compiler and QuickJS packages are installed only for this
// explicit exercise. The simulated transport measures disclosure, never quality.
const scenarios = ['guarded','coalescing'].map(id => ({id,enabled:true}));
if (process.env.FDO_PHASE16_FIXTURES === '1') {
    for (const task of evaluationTasks()) {
        for (const enabled of [false,true]) scenarios.push({id:task.id,enabled,evaluation:task});
    }
}

for (const {id,enabled,evaluation} of scenarios) {
    test('memory benchmark editor and gateway agree on ' + id + (enabled ? '' : ' disabled'), async () => {
        test.setTimeout(90000);
        const app = await launchElectronApp(_electron, {isolatedUserDataDir: true, env: {FDO_E2E_LIVE_AI: '0'}});
        try {
            await app.evaluate(() => {
                globalThis.observed = [];
                globalThis.fetch = async (url, init) => {
                    if (String(url).endsWith('/api/show')) return Response.json({capabilities: ['completion']});
                    if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: 'fixture'}]});
                    if (String(url) !== 'http://127.0.0.1:11434/api/chat') throw new Error('Unexpected endpoint');
                    const {messages, stream} = JSON.parse(init.body);
                    const text = messages.map(item => item.content).join('\n');
                    globalThis.observed.push({
                        repair: text.includes('Prior local registry source check') ||
                            /A checked (migration|repair)|A previous registry repair|Local tests rejected/.test(text),
                        privateDecision: text.includes('catalog entries') ||
                            text.includes('Stable rebuilds during reconnection') || text.includes('Retain the first arrival') || text.includes('Stable ordering for concurrent editors'),
                    });
                    const body = {message: {role: 'assistant', content: 'Checked.'}, done: true, done_reason: 'stop'};
                    return stream ? new Response(JSON.stringify(body) + '\n', {headers: {'content-type': 'application/x-ndjson'}}) : Response.json(body);
                };
            });
            const home = await app.firstWindow();
            const assistant = await home.evaluate(async () => {
                const api = window.electron.settings.ai;
                const baseUrl = 'http://127.0.0.1:11434';
                await api.addAssistant({name: 'Memory trial', provider: 'ollama', model: 'fixture', purpose: 'coding',
                    defaultThinkingMode: 'off', apiKey: '', baseUrl, contextLength: 131072});
                const selected = (await api.getAssistants()).find(a => a.name === 'Memory trial');
                return {id: selected.id, destination: 'Memory trial · ollama · fixture · ' + baseUrl};
            });
            const task = evaluation || hardTasks().find(t => t.id === id);
            const {page} = await openTrialEditor(app, enabled, task);
            if (evaluation) {
                const {trace, success} = await dispatchEvaluation(page, assistant, task, undefined, enabled);
                const repair = enabled && task.expected === 'repair';
                expect(success).toBe(true);
                expect(trace.failure).toBeNull();
                expect(trace.cited).toBe(enabled && id === 'M06');
                for (const key of ['previews','approved','included']) expect(trace[key]).toEqual(repair ? ['repair'] : []);
                expect(await app.evaluate(() => globalThis.observed)).toEqual([{repair,privateDecision:false}]);
                return;
            }
            const attempts = id === 'guarded' ? [task, task, {...task, files: task.files.map(file =>
                file.path === task.target ? {...file, content: '// moved\n' + file.content} : file)}] : [task];
            for (const item of attempts) {
                const {trace, success} = await dispatch(page, assistant, item, false, true);
                expect(trace.failure).toBeNull();
                expect(success).toBe(true);
                const repair = id === 'guarded' && item === task;
                expect(trace.included).toEqual(repair ? ['repair'] : []);
                if (item !== task) expect(trace.withheld).toBe('source changed');
                if (id === 'coalescing') expect(trace.cited).toBe(true);
                expect(await app.evaluate(() => globalThis.observed.splice(0))).toEqual([{repair, privateDecision: false}]);
            }
        } finally {
            await closeElectronApp(app);
        }
    });
}
