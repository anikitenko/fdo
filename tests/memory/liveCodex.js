import fs from 'node:fs';
import path from 'node:path';
import {_electron} from 'playwright';
import {liveTasks, checkReply} from './liveTasks';
import {hardTasks} from './hardTasks';
import {accepted, technicallyValid} from './report';
import {openTrialEditor, dispatch} from './liveEditor';
import {runPairs} from './liveRun';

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
        return {id: selected.id, version: selected.codexRuntime?.version,
            destination: [selected.name, selected.provider, selected.model].join(' · ')};
    }, {model, executablePath: process.env.FDO_CODEX_PATH});
    if (!assistant.version) throw new Error('Could not verify CLI version');
    return {assistant, ...await openTrialEditor(app, enabled, task)};
}

async function trial(task, enabled, record, pending, checkpoint) {
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true,
        env: {FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: String(limit)}});
    try {
        pending.stage = 'setup';
        const {page, assistant, token} = await setup(app, enabled, task);
        record.cli ||= assistant.version;
        if (record.cli !== assistant.version) {
            pending.reason = 'cli-version-changed';
            throw new Error(pending.reason);
        }
        pending.stage = 'dispatch';
        checkpoint();
        const start = performance.now();
        const outcomes = [];
        let calls = 0, retrieved = 'none', cited = false, localConflict = null;
        const localReview = enabled && task.id === 'coalescing';
        do {
            pending.stage = 'dispatch';
            pending.calls = null;
            const reply = await dispatch(page, assistant, task, outcomes.length > 0, enabled);
            const {trace} = reply;
            pending.attempts.push(trace);
            if (trace.failure && trace.failure !== 'question') {
                pending.reason = trace.failure;
                checkpoint();
            }
            pending.stage = 'accounting';
            const used = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used);
            if (Number.isInteger(used) && used >= calls && used <= limit) pending.calls = used;
            if (pending.reason) {
                pending.stage = 'dispatch';
                throw new Error(pending.reason);
            }
            localConflict ||= trace.conflict;
            cited ||= trace.cited;
            if (!outcomes.length) retrieved = trace.included[0] ||
                (!localReview && trace.approved.includes('conflict') ? 'conflict' : 'none');
            if (!reply.questions && !reply.success) {
                const kind = /quota|rate limit|usage limit/i.test(reply.error) ? 'quota' :
                    /auth|login|sign in|401/i.test(reply.error) ? 'authentication' :
                    /network|connect|timed out|DNS/i.test(reply.error) ? 'connection' :
                    /memory|workspace|context|permission/i.test(reply.error) ? 'context' :
                    /cancel|abort/i.test(reply.error) ? 'cancelled' : 'gateway';
                pending.reason = kind;
                throw new Error(kind);
            }
            if (!Number.isInteger(used) || used <= calls || used > limit) {
                pending.reason = 'invalid-meter';
                pending.calls = null;
                throw new Error(pending.reason);
            }
            calls = used;
            if (reply.questions) { outcomes.push('question'); break; }
            pending.stage = 'validation';
            outcomes.push(checkReply(task, reply.content));
            // A valid alternative gets no feedback about a hidden preference.
        } while (!technicallyValid(outcomes.at(-1)) && calls < limit && outcomes.length < limit);
        const latencyMs = Math.round(performance.now() - start);
        pending.stage = 'memory-check';
        if (!await page.evaluate(async token =>
            (await window.electron.aiCodingAgent.memory({op: 'read'})).token === token, token)) {
            pending.reason = 'memory-changed';
            throw new Error(pending.reason);
        }
        pending.stage = 'cleanup';
        return {retrieved, cited, localConflict, attempts: pending.attempts, first: accepted(outcomes[0]), success: accepted(outcomes.at(-1)),
            cancelled: outcomes.includes('question'), repeatMistakes: outcomes.filter(o => o === 'diagnostics').length,
            corrections: outcomes.length - 1, calls, latencyMs, tokens: null, costUSD: null, outcomes};
    } finally { await closeElectronApp(app); }
}

export async function run(fingerprint) {
    if (!model || process.env.FDO_E2E_LIVE_AI !== '1' || process.env.CI) throw new Error('Choose a model and opt in outside CI.');
    const suite = process.env.FDO_MEMORY_SUITE || 'baseline';
    if (!['baseline', 'hard'].includes(suite)) throw new Error('Unknown memory suite');
    const tasks = suite === 'hard' ? hardTasks() : liveTasks();
    const file = path.resolve(suite === 'hard' ? 'artifacts/codex-memory-hard.json' : 'artifacts/codex-memory-live.json');
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const metadata = {version: 2, suite, mode: 'live', provider: 'codex-cli', model, sdk, repetitions,
        maxRequestsPerArm: limit, fingerprint};
    const record = await runPairs({file, tasks, metadata, trial, resume: process.env.FDO_MEMORY_RESUME === '1'});
    console.log('Paired results saved to', file);
    console.table(record.summary.rounds);
    if (record.summary.requiresReview) {
        console.warn('Review interruptions and retrieval misses before interpreting the paired results.');
    }
}
