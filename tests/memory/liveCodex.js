import {openRouterKey, routedResponseFailure} from '../evaluation/openRouter';
import {repairRetry} from '../../src/utils/ai/gateway/repairRetry';
import fs from 'node:fs';
import path from 'node:path';
import {_electron} from 'playwright';
import {liveTasks, checkReply} from './liveTasks';
import {hardTasks} from './hardTasks';
import {accepted, technicallyValid} from './report';
import {openTrialEditor, dispatch} from './liveEditor';
import {dispatchEvaluation, grade, baseline, evaluationTasks} from '../evaluation/phase16';
import {runPairs} from './liveRun';

// Load unbundled so Electron can resolve the helper's credential-store preload.
const {launchElectronApp, closeElectronApp} = require(path.resolve('tests/e2e/helpers/electronApp'));
const model = process.env.FDO_E2E_LIVE_AI_MODEL?.trim();
const phase16 = ['evaluation', 'difficulty'].includes(process.env.FDO_MEMORY_SUITE);
const provider = process.env.FDO_MEMORY_ADAPTER || 'codex-cli';
const router = provider === 'openrouter';
const automatic = router && model === 'openrouter/free';
let apiKey, catalog;
const limit = phase16 ? 4 : 2;
const repetitions = 5;
const sdk = require('@anikitenko/fdo-sdk/package.json').version;

async function setup(app, enabled, task) {
    const home = await app.firstWindow();
    const assistant = await home.evaluate(async ({model, executablePath, provider, apiKey}) => {
        const api = window.electron.settings.ai;
        await api.addAssistant({name: 'Memory trial', provider, purpose: 'coding', model,
            ...(provider === 'openrouter' ? {apiKey,defaultThinkingMode:'off'} : {executablePath})});
        const selected = (await api.getAssistants()).find(a => a.name === 'Memory trial');
        if (!selected || selected.model !== model || selected.provider !== provider) throw new Error('Assistant configuration failed');
        return {id: selected.id, version: selected.codexRuntime?.version,
            destination: [selected.name, selected.provider, selected.model].join(' · ')};
    }, {model, provider, apiKey, executablePath: router ? undefined : process.env.FDO_CODEX_PATH});
    if (!router && !assistant.version) throw new Error('Could not verify CLI version');
    return {assistant, ...await openTrialEditor(app, enabled, task)};
}

async function trial(task, enabled, record, pending, checkpoint) {
    const app = await launchElectronApp(_electron, {isolatedUserDataDir: true,
        env: {FDO_E2E_LIVE_AI: '1', FDO_TEST_AI_MAX_REQUESTS: String(limit)}});
    try {
        pending.stage = 'setup';
        const {page, assistant, token} = await setup(app, enabled, task);
        if (!router) record.cli ||= assistant.version;
        if (!router && record.cli !== assistant.version) {
            pending.reason = 'cli-version-changed';
            throw new Error(pending.reason);
        }
        if (automatic) await app.evaluate((_, ids) => {
            const known = new Set(ids);
            globalThis.__FDO_E2E_ROUTES__ = [];
            globalThis.__FDO_E2E_ROUTED_MODEL__ = id => {
                // Persist only identifiers in the public free model catalog.
                const value = known.has(id) ? id : known.has(id + ':free') ? id + ':free' : null;
                globalThis.__FDO_E2E_ROUTES__.push(value);
            };
        }, catalog);
        pending.stage = 'dispatch';
        checkpoint();
        const start = performance.now();
        const outcomes = [];
        let retry, tokens = 0, costUSD = 0;
        let calls = 0, retrieved = 'none', cited = false, localConflict = null;
        const localReview = enabled && task.id === 'coalescing';
        do {
            pending.stage = 'dispatch';
            pending.calls = null;
            const reply = task.phase16 ? await dispatchEvaluation(page, assistant, task, retry, enabled) :
                await dispatch(page, assistant, task, outcomes.length > 0, enabled);
            const {trace} = reply;
            pending.attempts.push(trace);
            if (trace.failure && trace.failure !== 'question') {
                pending.reason = trace.failure;
                checkpoint();
            }
            pending.stage = 'accounting';
            const used = await app.evaluate(() => globalThis.__FDO_E2E_LIVE_AI_BUDGET__?.used);
            if (automatic) trace.routes = await app.evaluate(() => globalThis.__FDO_E2E_ROUTES__.splice(0));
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
                const kind = /quota|usage limit|requests per day|credits/i.test(reply.error) ? 'quota' :
                    /rate limit|429/i.test(reply.error) ? 'rate-limit' :
                    /auth|login|sign in|401/i.test(reply.error) ? 'authentication' :
                    /network|connect|timed out|DNS/i.test(reply.error) ? 'connection' :
                    /memory|workspace|context|permission/i.test(reply.error) ? 'context' :
                    /cancel|abort/i.test(reply.error) ? 'cancelled' :
                    /manifest|package\.json|metadata/i.test(reply.error) ? 'manifest' :
                    /registry|publish/i.test(reply.error) ? 'registry' :
                    /no.*text/i.test(reply.error) ? 'empty' :
                    /scope|format|file|section|action|response|proposal/i.test(reply.error) ? 'response' : 'gateway';
                if (automatic && routedResponseFailure(kind, trace, used, calls, limit)) {
                    trace.unavailable = kind;
                    outcomes.push('unavailable');
                    calls = used;
                    tokens = costUSD = null;
                    break;
                }
                pending.reason = kind;
                throw new Error(kind);
            }
            if (!Number.isInteger(used) || used <= calls || used > limit) {
                pending.reason = 'invalid-meter';
                pending.calls = null;
                throw new Error(pending.reason);
            }
            // A final response cannot account for a hidden replay's spend.
            const single = used === calls + 1 && !reply.questions;
            tokens = single && tokens != null && reply.tokens != null ? tokens + reply.tokens : null;
            costUSD = single && costUSD != null && reply.costUSD != null ? costUSD + reply.costUSD : null;
            calls = used;
            if (reply.questions) { outcomes.push('question'); break; }
            pending.stage = 'validation';
            outcomes.push(task.phase16 ? await grade(task, reply.content) : checkReply(task, reply.content));
            if (task.phase16) {
                retry = repairRetry({outcomes, remainingCalls:limit - calls});
                if (!retry) break;
            }
            // A valid alternative gets no feedback about a hidden preference.
        } while (!technicallyValid(outcomes.at(-1)) && calls < limit && outcomes.length < 2);
        const latencyMs = Math.round(performance.now() - start);
        pending.stage = 'memory-check';
        if (!await page.evaluate(async token =>
            (await window.electron.aiCodingAgent.memory({op: 'read'})).token === token, token)) {
            pending.reason = 'memory-changed';
            throw new Error(pending.reason);
        }
        pending.stage = 'cleanup';
        return {retrieved, cited, localConflict, attempts: pending.attempts, first: accepted(outcomes[0]), success: accepted(outcomes.at(-1)),
            cancelled: outcomes.includes('question') || outcomes.includes('unavailable'), repeatMistakes: task.phase16 ? Number(outcomes.length === 2 && outcomes[0] === outcomes[1]) :
                outcomes.filter(o => o === 'diagnostics').length,
            corrections: outcomes.length - 1, calls, latencyMs, tokens, costUSD, outcomes};
    } finally { await closeElectronApp(app); }
}

export async function run(fingerprint) {
    if (!model || process.env.FDO_E2E_LIVE_AI !== '1' || process.env.CI) throw new Error('Choose a model and opt in outside CI.');
    const suite = process.env.FDO_MEMORY_SUITE || 'baseline';
    if (!phase16 && !['baseline', 'hard'].includes(suite)) throw new Error('Unknown memory suite');
    if (provider !== 'codex-cli' && !(phase16 && router)) throw new Error('Unsupported live adapter');
    if (router) apiKey = await openRouterKey(model, ids => { catalog = ids; });
    if (phase16 && !router && !/^[a-z0-9._-]+$/i.test(model)) throw new Error('Invalid model name');
    const tasks = phase16 ? evaluationTasks() : suite === 'hard' ? hardTasks() : liveTasks();
    const group = router ? 'openrouter-' + encodeURIComponent(model) : model;
    const file = path.resolve(phase16 ? 'artifacts/phase16-' + suite + '-' + group + '.json' : suite === 'hard' ? 'artifacts/codex-memory-hard.json' : 'artifacts/codex-memory-live.json');
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const metadata = {version: 2, suite, mode: 'live', provider, model, sdk, repetitions,
        maxRequestsPerArm: limit, fingerprint};
    if (automatic) metadata.routing = 'automatic';
    if (phase16) metadata.learningProvider = 'local-fixtures';
    if (suite === 'difficulty') return baseline(tasks, file, {...metadata, repetitions: 1}, trial);
    const record = await runPairs({file, tasks, metadata, trial, resume: process.env.FDO_MEMORY_RESUME === '1'});
    console.log('Paired results saved to', file);
    console.table(record.summary.rounds);
    if (record.summary.requiresReview) {
        console.warn('Review interruptions and retrieval misses before interpreting the paired results.');
    }
}
