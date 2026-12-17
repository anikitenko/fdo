import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {_electron} from 'playwright';
import {prior, liveTasks, diagnostics, checkReply} from './liveTasks';
import {hardTasks, hardSeed} from './hardTasks';
import {accepted, technicallyValid, liveResults} from './report';

// Load unbundled so Electron can resolve the helper's credential-store preload.
const {launchElectronApp, closeElectronApp} = require(path.resolve('tests/e2e/helpers/electronApp'));
const model = process.env.FDO_E2E_LIVE_AI_MODEL?.trim();
const limit = 2;
const repetitions = 5;
const sdk = require('@anikitenko/fdo-sdk/package.json').version;

async function setup(app, enabled, task) {
    const home = await app.firstWindow();
    const assistant = await home.evaluate(async ({model, executablePath}) => {
        const api = window.electron.settings.ai;
        await api.addAssistant({name: 'Memory trial', provider: 'codex-cli', purpose: 'coding', model, executablePath});
        const selected = (await api.getAssistants()).find(a => a.name === 'Memory trial');
        if (!selected || selected.model !== model || selected.provider !== 'codex-cli') throw new Error('Codex configuration failed');
        return {id: selected.id, version: selected.codexRuntime?.version};
    }, {model, executablePath: process.env.FDO_CODEX_PATH});
    if (!assistant.version) throw new Error('Could not verify CLI version');
    const opening = app.waitForEvent('window', {timeout: 30000});
    await home.evaluate(() => window.electron.system.openEditorWindow({name: 'Memory trial', template: 'blank'}));
    const page = await opening;
    await page.waitForLoadState('load');
    await page.waitForFunction(() => !!window.electron?.aiCodingAgent?.memory);
    const token = await page.evaluate(async seed => {
        const memory = window.electron.aiCodingAgent.memory;
        const initial = await memory({op: 'read'});
        if (initial.error || initial.enabled || initial.count !== 0) throw new Error('Expected a fresh workspace');
        if (!seed) return initial.token;
        const {before, after, changes, preference, correction} = seed;
        const config = await memory({op: 'configure', enabled: true, token: initial.token});
        const {capture} = await memory({op: 'learning', enabled: true, token: config.token});
        const saved = await memory({op: 'accepted', capture, task: 'prior-publishing', step: 'repair',
            before, changes, protectedTests: true, scoped: true});
        const checked = await memory({op: 'checked', capture, id: saved.id, revision: saved.revision,
            checks: {publishing: 'passed'}, rejected: false});
        await memory({op: 'applied', capture, id: saved.id, revision: checked.revision, files: after});
        const read = await memory({op: 'read'});
        const stopped = await memory({op: 'learning', enabled: false, token: read.token});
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
        return state.token;
    }, enabled ? (task.hard ? hardSeed(task.id) : prior()) : null);
    return {page, assistant, token};
}

async function dispatch(page, assistant, task, retry, expected, localReview) {
    const code = task.files.find(f => f.path === task.target).content;
    const prompt = task.intent + ' Only edit ' + task.target + '. Return the entire corrected file in one workspace file section without commentary.' +
        (retry ? '\nThe last proposal did not pass local validation. Retry from the original source and preserve all requested behavior.' : '');
    const context = 'File ' + task.target + '\nCurrent local findings\n' + diagnostics(task).join('\n');
    const payload = {assistantId: assistant.id, requestId: randomUUID(), prompt, context, code,
        language: 'typescript', targetFilePath: task.target, workspaceFiles: task.files,
        editorContext: {files: task.files, intent: task.intent}};
    return page.evaluate(async ({payload, expected, localReview}) => {
        const api = window.electron.aiCodingAgent;
        const previews = [], included = [];
        let questions = 0, denied = false, cited = false, conflict = null;
        const receive = data => {
            if (data.requestId !== payload.requestId) return;
            if (data.type === 'coding-context') {
                cited ||= !!data.report.citations?.length;
                for (const item of data.report.items) {
                    if (item.action === 'included' && ['repair', 'shortcut preference'].includes(item.source)) {
                        included.push(item.source === 'repair' ? 'repair' : 'preference');
                    }
                }
            }
            if (data.type !== 'developer-decision') return;
            const consent = data.memoryConsent;
            if (!consent) {
                questions++;
                // No extra paths, tools or automatic developer answers.
                api.cancelRequest({requestId: data.requestId});
                return;
            }
            const kind = consent.conflict ? 'conflict' : consent.preference ? 'preference' : 'repair';
            if (consent.conflict) {
                conflict = /SDK or host/.test(consent.reason) ? 'sdk' : /FDO version/.test(consent.reason) ? 'host' :
                    /Registry policy/.test(consent.reason) ? 'policy' : 'other';
            }
            const reviewOnly = localReview && kind === 'conflict' && consent.destination.startsWith('Local review');
            previews.push(kind);
            const option = consent.conflict ? 'Use current requirements' : 'Share this reference';
            if ((!reviewOnly && kind !== expected) || !data.questions[0].options.includes(option) || (!consent.conflict && !consent.destination.includes('codex-cli'))) {
                denied = true;
                api.cancelRequest({requestId: data.requestId});
                return;
            }
            api.answerDecision({requestId: data.requestId, decisionId: data.decisionId, answers: [option]});
        };
        api.on.streamDelta(receive);
        const timer = setTimeout(() => api.cancelRequest({requestId: payload.requestId}), 120000);
        try {
            const reply = await api.smartMode(payload);
            return {success: reply.success, content: reply.content, previews, included, questions, denied, cited, conflict,
                error: reply.error || ''};
        } finally { clearTimeout(timer); api.off.streamDelta(receive); }
    }, {payload, expected, localReview});
}

async function trial(task, enabled, record) {
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true,
        env: {FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: String(limit)}});
    try {
        const {page, assistant, token} = await setup(app, enabled, task);
        record.cli ||= assistant.version;
        if (record.cli !== assistant.version) throw new Error('CLI version changed');
        const start = performance.now();
        const outcomes = [];
        let calls = 0, retrieved = 'none', cited = false, localConflict = null;
        const localReview = enabled && task.id === 'coalescing';
        do {
            const expected = enabled ? task.expected : 'none';
            const reply = await dispatch(page, assistant, task, outcomes.length > 0, expected, localReview);
            localConflict ||= reply.conflict;
            const used = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used);
            cited ||= reply.cited;
            if (!enabled && cited) throw new Error('Citation in empty workspace');
            if (!outcomes.length) retrieved = reply.included[0] || (!localReview && reply.previews.includes('conflict') ? 'conflict' : 'none');
            const unapproved = reply.included.some(item => item !== expected || !reply.previews.includes(item));
            if (unapproved || reply.denied || reply.previews.some(p => p !== expected && !(localReview && p === 'conflict'))) {
                const reason = unapproved ? 'Unapproved inclusion' : 'Blocked unexpected preview';
                // Store category names only. Never persist the consent excerpt or a response.
                const event = {reason, previews: reply.previews, included: reply.included, calls: used ?? null};
                throw Object.assign(new Error(JSON.stringify(event)), {event});
            }
            if (!reply.questions && !reply.success) {
                const kind = /quota|rate limit|usage limit/i.test(reply.error) ? 'quota' :
                    /auth|login|sign in|401/i.test(reply.error) ? 'authentication' :
                    /network|connect|timed out|DNS/i.test(reply.error) ? 'connection' :
                    /memory|workspace|context|permission/i.test(reply.error) ? 'context' :
                    /cancel|abort/i.test(reply.error) ? 'cancelled' : 'gateway';
                throw new Error('Codex ' + kind + ' failure. Metered requests: ' + (used ?? 'unknown'));
            }
            if (!Number.isInteger(used) || used <= calls || used > limit) {
                throw new Error('Invalid live request accounting. Previous ' + calls + ', current ' + (used ?? 'unknown'));
            }
            calls = used;
            if (reply.questions) { outcomes.push('question'); break; }
            outcomes.push(checkReply(task, reply.content));
            // A valid alternative gets no feedback about a hidden preference.
        } while (!technicallyValid(outcomes.at(-1)) && calls < limit && outcomes.length < limit);
        const latencyMs = Math.round(performance.now() - start);
        if (!await page.evaluate(async token =>
            (await window.electron.aiCodingAgent.memory({op: 'read'})).token === token, token)) throw new Error('Memory changed during evaluation');
        return {retrieved, cited, localConflict, first: accepted(outcomes[0]), success: accepted(outcomes.at(-1)),
            cancelled: outcomes.includes('question'), repeatMistakes: outcomes.filter(o => o === 'diagnostics').length,
            corrections: outcomes.length - 1, calls, latencyMs, tokens: null, costUSD: null, outcomes};
    } finally { await closeElectronApp(app); }
}

export async function run() {
    if (!model || process.env.FDO_E2E_LIVE_AI !== '1' || process.env.CI) throw new Error('Choose a model and opt in outside CI.');
    const suite = process.env.FDO_MEMORY_SUITE || 'baseline';
    if (!['baseline', 'hard'].includes(suite)) throw new Error('Unknown memory suite');
    const tasks = suite === 'hard' ? hardTasks() : liveTasks();
    const file = path.resolve(suite === 'hard' ? 'artifacts/codex-memory-hard.json' : 'artifacts/codex-memory-live.json');
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const record = {version: 1, suite, mode: 'live', provider: 'codex-cli', model, sdk, repetitions,
        maxRequestsPerArm: limit, started: new Date().toISOString(), rows: []};
    if (process.env.FDO_MEMORY_RESUME === '1') {
        const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
        previous.suite ||= 'baseline';
        if (['suite', 'version', 'mode', 'provider', 'model', 'sdk', 'repetitions', 'maxRequestsPerArm']
            .some(key => previous[key] !== record[key])) throw new Error('Incompatible benchmark checkpoint');
        Object.assign(record, previous);
    }
    function checkpoint() {
        record.summary = liveResults(record.rows, tasks, repetitions);
        const temp = file + '.' + process.pid + '.tmp';
        fs.writeFileSync(temp, JSON.stringify(record, null, 2) + '\n');
        fs.renameSync(temp, file);
    }
    checkpoint();
    for (let round = 1; round <= repetitions; round++) {
        for (const [i, task] of tasks.entries()) {
            const order = (i + round) % 2 ? ['off', 'on'] : ['on', 'off'];
            const saved = record.rows[(round - 1) * tasks.length + i];
            if (saved) {
                if (saved.id !== task.id || saved.expected !== task.expected || saved.round !== round ||
                    saved.order.join() !== order.join() || !saved.on || !saved.off) throw new Error('Invalid pair order');
                continue;
            }
            const pair = {id: task.id, expected: task.expected, round, order};
            for (const arm of order) {
                console.log('Running', round, task.id, arm);
                try {
                    pair[arm] = await trial(task, arm === 'on', record);
                } catch (error) {
                    record.unpaired ||= [];
                    record.unpaired.push({...pair, interruptedArm: arm,
                        reason: 'Trial interrupted before scoring', ...error.event});
                    checkpoint();
                    throw error;
                }
                console.log(arm, pair[arm].outcomes, pair[arm].latencyMs, 'ms', pair[arm].calls, 'calls');
            }
            record.rows.push(pair);
            checkpoint();
        }
    }
    console.log('Paired results saved to', file);
    console.table(record.summary.rounds);
}
