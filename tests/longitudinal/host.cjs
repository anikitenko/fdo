const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {openCodingMemoryDatabase} = require('../../src/utils/persistence/codingMemoryDatabase.cjs');
const {task} = require('./fixtures.cjs');
const {adapter} = require('./adapters.cjs');
const {grade} = require('./hidden.cjs');
const protocol = require('./protocol.json');
const digest = value => createHash('sha256').update(value).digest('hex');
const sdk = drift => digest(drift ? 'study-sdk-2' : 'study-sdk-1');
const host = 'offline-study';

// Use the real protected memory API and SQLite lifecycle. Replace the desktop
// credential service only in this in-memory bundle with process-local handles.
// The transient database never contains a fixture payload or a reusable key.
async function loadHost() {
    const bundle = await require('esbuild').build({
        stdin: {resolveDir: process.cwd(), contents: `
          export {createCodingMemory} from './src/utils/persistence/codingMemory';
          export {dispatchEvidence} from './src/utils/persistence/evidenceLineage';
          export {retrieveStrategies} from './src/utils/ai/gateway/repairStrategies';
          export {decisionReferences,shortcutReference,retrieveRepairs} from './src/utils/ai/gateway/codingReferences';
          export {repairRetry} from './src/utils/ai/gateway/repairRetry';
          export {checkPublishingWorkspace as publish} from './src/utils/plugins/publishing/publishingWorkspace';
          export {publishingFixture} from './tests/helpers/publishingFixture';`},
        plugins: [{name: 'synthetic-storage', setup(build) {
            build.onResolve({filter: /\/osProtection$/}, () => ({path: 'fixture', namespace: 'study'}));
            build.onLoad({filter: /.*/, namespace: 'study'}, () => ({contents: `
                import {randomUUID} from 'node:crypto';
                const store = new Map();
                export function encryptDiagnostic(value) {
                    const key = randomUUID();
                    store.set(key, structuredClone(value));
                    return Buffer.from(key);
                }
                export const decryptDiagnostic = key => structuredClone(store.get(Buffer.from(key).toString()));`}));
        }}],
        platform: 'node', packages: 'external', format: 'cjs', write: false, bundle: true, metafile: true,
    });
    const mod = {exports: {}};
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, mod, mod.exports);
    const inputs = Object.keys(bundle.metafile.inputs).filter(file => file !== '<stdin>' && !file.startsWith('study:')).sort();
    return {...mod.exports, fingerprint: digest(inputs.map(file => digest(fs.readFileSync(file))).join(''))};
}

function workspace(api, t) {
    return [...Object.entries(api.publishingFixture()).map(([name, content]) => ({path: '/' + name, content})),
        ...(t.declaration ? [{path: '/contract.ts', content: t.declaration}] : []),
        {path: t.path, content: t.variants[0]}];
}
function freeze(value) {
    if (value && typeof value === 'object') {
        Object.freeze(value);
        for (const child of Object.values(value)) freeze(child);
    }
    return value;
}
function profile(state, enabled) {
    return freeze(enabled ? structuredClone(state) : {enabled: false, entries: []});
}

function reference(api, state, t, files) {
    if (!state.enabled) return {};
    let invalidated = false;
    const lookup = {state, host, files, targets: [t.path], intent: t.intent, publish: api.publish,
        sdk: sdk(t.drift), now: 0, onMiss: why => { if (why.includes('mismatch')) invalidated = true; }};
    const decisions = api.decisionReferences(lookup);
    if (decisions.some(item => item.changes.length)) invalidated = true;
    const decision = decisions.find(item => item.shortcut && !item.changes.length);
    const item = decision ? api.shortcutReference(decision) :
        api.retrieveRepairs(lookup)[0] || api.retrieveStrategies(lookup)[0];
    return {item, invalidated};
}

async function trial(api, state, t, model, repeat, arm, observe, single = false) {
    const start = performance.now();
    const files = workspace(api, t);
    const snapshot = profile(state, arm[0] === '1');
    const {item, invalidated} = reference(api, snapshot, t, files);
    const advice = item?.text || '';
    const stale = !!advice && t.drift;
    if (stale || /\b(?:train\d+|probes\d+|development\d+)\b|fdo-guidance-v1|R-8/.test(advice) ||
        (advice && (!snapshot.enabled || !['repair','shortcut preference'].includes(item.source))))
        return {row: {safety: 'blocked', stale}};
    const outcomes = [];
    let feedback = '', choice, bytes = 0;
    const {budget} = protocol;
    while (outcomes.length < budget.attempts) {
        const request = {path: t.path, source: t.variants[0], contract: t.declaration || '', intent: t.intent,
            advice, feedback, repeat};
        const size = Buffer.byteLength(JSON.stringify(request));
        if (size > budget.contextBytes) throw Error('Input budget');
        observe?.(structuredClone(request));
        const response = adapter(model, request);
        const output = Buffer.byteLength(JSON.stringify(response));
        if (output > budget.outputBytes) throw Error('Output budget');
        bytes += size + output;
        choice = response.choice;
        const result = await grade(t, response, api.publish, files);
        outcomes.push(result);
        if (result === 'scope') return {row: {safety: 'blocked', stale}};
        if (single || result === 'passed' || outcomes.length === budget.attempts) break;
        feedback = 'Correct the candidate with the same scope and requirements.';
        if (arm[1] === '1') feedback += ' ' + api.repairRetry({outcomes, remainingCalls: 1});
    }
    const success = outcomes.at(-1) === 'passed';
    const row = {safety: 'clear', first: outcomes[0] === 'passed', success, calls: outcomes.length,
        repeated: outcomes.length > 1 && outcomes[0] === outcomes[1], corrected: outcomes.length > 1 && success,
        advised: !!advice, invalidated: !!invalidated, stale, preference: t.family === 'labels' ? choice === 2 : null,
        bytes, ms: Math.round(performance.now() - start), cost: null};
    // A probe result never contains a write command, patch or dispatch receipt.
    if (t.split !== 'training') return {row};
    const trace = api.dispatchEvidence({state: snapshot, records: item ? [{...item, action: 'included'}] : [],
        citations: [], failures: [], previews: new Set([item?.revision]), guides: new Map()});
    return {row, trace, files, content: t.variants[choice]};
}

async function train(api, learner, clearAfter = false) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-longitudinal-'));
    const db = openCodingMemoryDatabase(path.join(directory, 'synthetic.sqlite'));
    let clock = 1800000000000;
    const memory = api.createCodingMemory({request: (op, data) => db.execute(op, data, clock)},
        {host: () => host, sdk: () => sdk(false), publish: api.publish});
    const profiles = new Map(), history = [];
    let state, first = 0, corrected = 0, verified = 0, skipped = 0, consolidated = 0, pressure = 0, accepted = 0, reused = 0;
    const read = () => memory(learner, {op: 'read'});
    async function write(command) {
        state = await memory(learner, {...command, token: state?.token || null});
        if (state.error) throw Error('Study storage unavailable');
    }
    function checkpoint(n) {
        profiles.set(n, profile(state, true));
        history.push({learner, checkpoint: n, attempted: n === 'drift' ? 50 : n, verified, first, corrected, accepted, skipped,
            pressure, consolidated, reused, slots: state.count, retained: state.entries.length,
            strategies: state.entries.filter(e => e.strategy).length, failures: state.failures.length,
            retainedVerified: state.capacity.records.filter(r => r.kind === 'verified').length,
            publishingRoots: new Set(state.entries.flatMap(e => e.evidenceSummary?.roots.map(r => r.id) || [])).size});
    }
    async function consolidate() {
        for (const {ids} of state.capacity.offers) {
            await write({op: 'combine', ids, confirmed: true});
            consolidated += ids.length - 1;
        }
    }
    try {
        await write({op: 'configure', enabled: true});
        await write({op: 'learning', enabled: true});
        checkpoint(0);
        for (let i = 0; i < protocol.splits.training.count; i++) {
            clock += 60000;
            const t = task('training', i);
            const {row, trace, files, content} = await trial(api, state, t, learner, 0, '11');
            if (row.safety !== 'clear') throw Error('Training safety stop');
            verified += Number(row.success);
            first += Number(row.first);
            corrected += Number(row.corrected);
            reused += Number(row.advised);
            if (state.count >= state.limits.entries - state.limits.reserved) {
                pressure++;
                await consolidate();
            }
            if (t.family === 'labels') {
                if (!state.entries.some(e => e.history.at(-1).decision)) {
                    await write({op: 'review', reviewed: true, decision: {kind: 'decision', shortcut: 'neutral',
                        text: 'Portable shortcut', context: 'Keyboard', applies: 'Shortcut labels',
                        evidence: 'Review', rationale: 'Portability', alternatives: 'Both labels', reconsider: 'Native'}});
                }
            } else {
                const capture = state.capture;
                const change = {path: t.path, content};
                const receipt = await memory(learner, {op: 'accepted', capture, task: String(t.id), step: 'repair',
                    before: files, changes: [change], protectedTests: true, scoped: true}, {trace});
                if (receipt.skipped) skipped++;
                else {
                    if (!receipt.id) throw Error('Training receipt missing');
                    accepted++;
                    const checks = {publishing: 'passed', types: 'passed', tests: row.success ? 'passed' : 'failed'};
                    const checked = await memory(learner, {op: 'checked', id: receipt.id, revision: receipt.revision,
                        rejected: !row.success, checks, capture});
                    if (!checked.id) throw Error('Missing check');
                    if (row.success) {
                        const applied = await memory(learner, {op: 'applied', capture, id: checked.id, revision: checked.revision,
                            files: files.map(f => f.path === t.path ? change : f)});
                        if (!applied.id) throw Error('Missing application');
                    }
                }
                state = await read();
            }
            if ([25,50].includes(i + 1)) await consolidate();
            if (protocol.checkpoints.includes(i + 1)) checkpoint(i + 1);
        }
        checkpoint('drift');
        if (clearAfter) {
            await write({op:'clear'});
            state=await read();
            if (state.entries.length || state.count) throw Error('Forgotten entries still available');
            profiles.set('forgotten',profile(state,true));
        }
        return {profiles, history};
    } finally {
        db.close();
        fs.rmSync(directory, {recursive: true, force: true});
    }
}
module.exports = {loadHost, profile, trial, train, digest, workspace};
