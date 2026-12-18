/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {dispatchInEditor} from './liveDispatch';
import {runPairs} from './liveRun';

const destination = 'Memory trial · codex-cli · fixture';
const requestId = 'trial';
const request = {payload: {requestId}, enabled: true, expected: 'repair', destination};
const preview = {type: 'developer-decision', decisionId: 'private-id', memoryConsent: {destination, excerpt: 'PRIVATE'},
    questions: [{options: ['Share this reference']}]};
const include = {type: 'coding-context', report: {destination, items: [{source: 'repair', action: 'included'}]}};
const local = {type: 'developer-decision', decisionId: 'private-id', memoryConsent: {conflict: true,
    destination: 'Local review · v2', reason: 'SDK or host contract changed or unavailable', excerpt: 'PRIVATE'},
    questions: [{options: ['Use current requirements']}]};

async function replay(events, options = {}, success = true) {
    let receive;
    const api = {
        on: {streamDelta: fn => { receive = fn; }}, off: {streamDelta: jest.fn()},
        answerDecision: jest.fn(async () => ({success})), cancelRequest: jest.fn(async () => {}),
        smartMode: async () => {
            for (const event of events) {
                if (event.late) setTimeout(() => receive({requestId,...event}),10);
                else receive({requestId,...event});
            }
            return {success: true, content: 'PRIVATE'};
        },
    };
    global.window = {electron: {aiCodingAgent: api}};
    try {
        const {trace} = await dispatchInEditor({...request, ...options});
        expect(JSON.stringify(trace)).not.toMatch(/PRIVATE|private-id|Memory trial/);
        expect(api.off.streamDelta).toHaveBeenCalledWith(receive);
        return {trace, api};
    } finally {
        delete global.window;
    }
}

test('only the pinned destination can receive a previewed reference after acknowledgement', async () => {
    const {trace} = await replay([{...include, requestId: 'unrelated'}, preview, include]);
    expect(trace).toMatchObject({failure: null, reports: 1, approved: ['repair'], included: ['repair']});
    const wrong = {...preview, memoryConsent: {destination: 'unrelated · codex-cli · fixture'}};
    const blocked = await replay([wrong]);
    expect(blocked.trace.failure).toBe('blocked-preview');
    expect(blocked.api.answerDecision).not.toHaveBeenCalled();
    expect((await replay([preview], {}, false)).trace.failure).toBe('answer-rejected');
    for (const result of [await replay([include]), await replay([include, preview]),
        await replay([wrong, include]), await replay([preview, include], {}, false)]) {
        expect(result.trace.failure).toBe('unapproved-inclusion');
        expect(result.api.cancelRequest).toHaveBeenCalled();
    }
});

test('local review is distinct from sharing, absent telemetry and a denied preview', async () => {
    const report = {type: 'coding-context', report: {citations: [{id: 'PRIVATE'}], items: []}};
    const options = {localReview: true, expected: 'none'};
    const {trace, api} = await replay([report, local], options);
    expect(trace).toMatchObject({cited: true, conflict: 'sdk', approved: ['conflict'], included: [], failure: null});
    expect(api.answerDecision).toHaveBeenCalledWith(expect.objectContaining({answers: ['Use current requirements']}));
    expect((await replay([local], {expected: 'none'})).trace.failure).toBe('blocked-preview');
    expect((await replay([report], {enabled: false})).trace.failure).toBe('unexpected-citation');
    expect((await replay([{...report,late:true}], options)).trace).toMatchObject({reports:1, cited:true, failure:null});
    expect((await replay([{...include,late:true}])).trace.failure).toBe('unapproved-inclusion');
    expect((await replay([])).trace.failure).toBe('missing-context-report');
    for (const reason of ['source changed', 'SDK unavailable', 'PRIVATE']) {
        const item = {source: 'repair', action: 'withheld', reason};
        const result = await replay([{type: 'coding-context', report: {items: [item]}}]);
        expect(result.trace.withheld).toBe(reason === 'PRIVATE' ? 'other' : reason);
    }
});

const tasks = [{id: 'repair', expected: 'repair'}, {id: 'private', expected: 'none'}];
const metadata = {version: 2, model: 'fixture', fingerprint: 'build', repetitions: 1, maxRequestsPerArm: 2};
const pass = async () => ({outcomes: ['passed'], first: true, success: true, cancelled: false, calls: 1,
    latencyMs: 2, corrections: 0, repeatMistakes: 0, retrieved: 'none', attempts: [{withheld: 'SDK unavailable'}]});
let file;
beforeEach(() => { file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-live-')), 'report.json'); });
afterEach(() => fs.rmSync(path.dirname(file), {recursive: true, force: true}));

test('resume restarts only the interrupted pair and keeps partial spend separate', async () => {
    const trial = jest.fn(async (task, enabled) => {
        if (task.id === 'private' && !enabled) throw new Error('Target page, context or browser has been closed: PRIVATE');
        return pass();
    });
    await expect(runPairs({file, tasks, metadata, trial})).rejects.toThrow('page-closed');
    const original = fs.readFileSync(file, 'utf8');
    expect(original).not.toContain('PRIVATE');
    expect(JSON.parse(original).unpaired[0]).toMatchObject({interruptedArm: 'off', on: {calls: 1}, reason: 'page-closed'});
    const resume = {file, tasks, metadata, resume: true, trial: jest.fn(pass)};
    await expect(runPairs({...resume, metadata: {...metadata, fingerprint: 'different'}})).rejects.toThrow('Incompatible');
    expect(fs.readFileSync(file, 'utf8')).toEqual(original);
    const result = await runPairs(resume);
    expect(resume.trial).toHaveBeenCalledTimes(2);
    expect(result.summary).toMatchObject({pairs: 2, complete: true, requiresReview: true, safetyReview: 'review interruptions',
        interruptions: {pairs: 1, knownCalls: 1, unknownCallsForArms: 1}, off: {calls: 2}, on: {calls: 2},
        retrievalMisses: [{id: 'repair', round: 1, reason: 'SDK unavailable'}]});
});

test('interrupted processes leave a durable marker and safety failures cannot resume', async () => {
    const interrupted = {...metadata, rows: [], unpaired: [], pending: {interruptedArm: 'off', calls: null}};
    fs.writeFileSync(file, JSON.stringify(interrupted));
    const options = {file, tasks, metadata, resume: true, trial: jest.fn(async (task, enabled, record, pending) => {
        pending.reason = 'unapproved-inclusion';
        throw new Error('PRIVATE');
    })};
    await expect(runPairs(options)).rejects.toThrow('unapproved-inclusion');
    await expect(runPairs(options)).rejects.toThrow('Cannot resume');
    expect(options.trial).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved.unpaired.map(item => item.reason)).toEqual(['process-interrupted', 'unapproved-inclusion']);
    expect(saved.summary.safetyReview).toBe('failed');
    await runPairs({file, tasks, metadata, trial: pass});
    const backup = fs.readdirSync(path.dirname(file)).find(name => name.endsWith('.bak'));
    expect(JSON.parse(fs.readFileSync(path.join(path.dirname(file), backup), 'utf8'))).toEqual(saved);
});

test('resume validates every saved pair before writing the report or starting any more trials', async () => {
    const record = await runPairs({file, tasks, metadata, trial: pass});
    const trial = jest.fn(pass);
    for (const change of [{round: 3}, {order: ['off', 'on']}, {off: {...await pass(), calls: 3}},
        {on: {...await pass(), first: false}}, {on: {...await pass(), attempts: []}}]) {
        const rows = [record.rows[0], {...record.rows[1], ...change}];
        const original = JSON.stringify({...record, rows});
        fs.writeFileSync(file, original);
        await expect(runPairs({file, tasks, metadata, resume: true, trial})).rejects.toThrow('Invalid benchmark rows');
        expect(fs.readFileSync(file, 'utf8')).toBe(original);
    }
    expect(trial).not.toHaveBeenCalled();
});

test('automatic model selection cannot establish a single-model accuracy gain', async () => {
    const trial = async (task,enabled) => enabled ? pass() : {
        ...await pass(), outcomes:['format'], first:false, success:false,
    };
    const run = {file, tasks:[tasks[1]], metadata:{...metadata,repetitions:5}, trial};
    expect((await runPairs(run)).summary.meetsQualityThreshold).toBe(true);
    const routed = await runPairs({...run, metadata:{...run.metadata,routing:'automatic'}});
    expect(routed.summary).toMatchObject({complete:true,automaticRouting:true,meetsQualityThreshold:false});
});

test('the router audit retains unavailable calls and distinguishes model switches from missing IDs', async () => {
    const {audit} = require('../evaluation/runner/audit.cjs');
    const tasks = require('../evaluation/phase16/plan.json').evaluation.map(({id}) => ({id,phase16:true,expected:'none'}));
    const trial = async (task,enabled) => {
        const unavailable = task.id === 'M01' && enabled;
        const routes = enabled ? ['test/a:free','test/b:free'] : [null];
        return {...await pass(), calls:routes.length, attempts:[{routes,reports:1,included:[],previews:[],
            ...(unavailable && {unavailable:'response'})}],first:!unavailable,success:!unavailable,
            cancelled:unavailable,outcomes:[unavailable?'unavailable':'passed']};
    };
    const options = {file,tasks,metadata:{...metadata,suite:'evaluation',provider:'openrouter',model:'openrouter/free',
        repetitions:5,maxRequestsPerArm:4,routing:'automatic'},trial};
    await runPairs(options);
    const resumed = await runPairs({...options,resume:true,trial:jest.fn()});
    expect(audit(resumed)).toMatchObject({scored:35,metrics:{on:{unavailable:5,questions:0}},
        routing:{switched:40,unknownCalls:40,comparable:0}});
});
