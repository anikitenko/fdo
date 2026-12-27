/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createCoreTaskStore, callAIGateway} from '../../src/utils/ai/gateway/coreTasks';
import {openRepair, repairCommand, resumedRepairPrompt} from '../../src/utils/ai/gateway/repairTasks';
import {pluginGateway} from '../../src/utils/ai/gateway/aiGateway';
import {applyCapabilityToggle} from '../../src/utils/plugins/security/pluginCapabilitySelection';
import {createRecoveryBudget} from '../../src/utils/ai/gateway/recoveryBudget';

jest.mock('electron', () => ({app: {}}));

const files = [{path: '/view.ts', content: 'const original = 1;'}, {path: '/x.ts', content: 'unrelated baseline'}];
const proposal = [{path: '/view.ts', content: 'const original = 2;'}];
const context = {workspace: 'sandbox', files, snapshot: 'one', sdk: 'v1'};
const options = {request: 'Fix the view', paths: ['/view.ts'], findings: ['bad constant']};
const owner = ['editor', 'sandbox'];
let dir, store;
const restart = () => createCoreTaskStore(dir);
beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-'));
    store = restart();
});
afterEach(() => fs.rmSync(dir, {recursive: true, force: true}));

test('atomic snapshots contain source references, accepted choices and approved scope, excluding raw replies', () => {
    const session = openRepair(store, context, {...options, apiKey: 'never-save-me', response: 'provider-output'});
    session.save({questions: [{question: 'Change helper?', options: ['Yes'], availablePaths: ['/x.ts'], repairPathsByOption: [['/x.ts']]}]});
    const resumed = openRepair(restart(), context, {resume: session.token});
    resumed.accept(['Yes']);
    const next = openRepair(restart(), context, {resume: resumed.token});
    expect(next.record.repair.questions).toEqual([]);
    expect(next.record.repair.paths).toEqual(['/view.ts', '/x.ts']);
    expect(next.record.answers).toEqual([{question: 'Change helper?', answer: 'Yes'}]);
    expect(() => resumed.save({questions: []})).toThrow(/changed/);
    const [name] = fs.readdirSync(dir);
    const raw = fs.readFileSync(path.join(dir, name), 'utf8');
    expect(raw).not.toMatch(/unrelated baseline|never-save-me|provider-output/);
    expect(() => openRepair(store, context, {...options, request: 'apiKey="secret-value"'})).toThrow(/credentials/);
    expect(store.inspect(owner).id).toBe(next.token.id);
});

test.each([true, false])('credential references survive a checkpoint and restart (whole-file Fix: %s)', direct => {
    const session = openRepair(store, context, {...options, direct});
    const content = [
        'new Client({apiKey: config.apiKey});',
        'const password = await sdk.secrets.get("password");',
        'const settings = {apiKey: suppliedKey, clientSecret: process.env.CLIENT_SECRET};',
        'const headers = {Authorization: `Bearer ${accessToken}`};',
    ].join('\n');
    const completed = [{path: '/view.ts', content}];
    session.checkpoint({completed, pending: []});
    const resumed = openRepair(restart(), context, {resume: session.token});
    expect(resumed.record.repair.completed).toEqual(completed);
});

test.each([
    'new Client({apiKey: "secret-value"});',
    "const password = 'secret-value';",
    'const settings = {"client_secret": "secret-value"};',
    'const accessToken = `secret-value`;',
    'const headers = {Authorization: `Bearer secret-value`};',
    'const value = "sk-syntheticvalue123";',
    'const url = "https://example.com?apiKey=secret-value";',
    'const password = 123456;',
    'const url = "https://person:secret-value@example.com";',
])('credential literals never replace a good repair checkpoint (%#)', content => {
    const session = openRepair(store, context, options);
    const previous = session.record;
    expect(() => session.checkpoint({completed: [{path: '/view.ts', content}], pending: []})).toThrow(/credentials/);
    expect(restart().inspect(owner)).toEqual(previous);
});

test.each(['password=hunter2', 'api_key: sample-value', 'Authorization: Bearer synthetic-token'])(
    'unquoted credentials in task text remain excluded (%#)', request => {
        expect(() => openRepair(store, context, {...options, request})).toThrow(/credentials/);
        expect(restart().inspect(owner)).toBeNull();
    },
);

test.each([{snapshot: 'two'}, {sdk: 'v2'}, {files: [files[0]]}])('declines stale approvals and proposal reuse %o', changes => {
    const job = openRepair(store, context, options);
    job.checkpoint({completed: proposal, pending: []});
    const token = repairCommand(store, context, {op: 'manifest', file: {path: '/package.json', content: '{}'}, token: job.token});
    expect(() => openRepair(restart(), {...context, ...changes}, {resume: token})).toThrow(/changed|switched/);
    expect(() => repairCommand(store, {...context, ...changes}, {op: 'approved', token, file: files[1]})).toThrow();
});

test('the last successful check is durable, another proposal invalidates checks, application is single-use', () => {
    const job = openRepair(store, context, options);
    job.checkpoint({completed: proposal, pending: []});
    let token = job.token;
    const step = (op, params) => {
        token = repairCommand(restart(), context, {op, token, proposal, ...params});
        return token;
    };
    expect(step('validate').passed).toEqual([]);
    step('passed', {check: 'types'});
    expect(step('validate').passed).toEqual(['types']);
    expect(step('validate', {proposal: [files[0]]}).passed).toEqual([]);
    step('validate');
    expect(() => step('apply')).toThrow();
    for (const check of ['types', 'build', 'tests']) step('passed', {check});
    step('apply');
    expect(() => step('apply')).toThrow(/already/);
    expect(() => openRepair(restart(), context, {resume: token})).toThrow(/already/);
    step('discard');
    expect(restart().inspect(owner)).toBeNull();
});

test('budget reservations survive cancellation, repeated resume and an authorized different provider', async () => {
    const first = openRepair(store, context, options);
    const pool = (job, provider) => createRecoveryBudget({provider, model: 'test', limits: {maxRequests: 1},
        saved: job.record.repair.usage, checkpoint: usage => job.save({usage})});
    const initial = pool(first, 'codex-cli');
    await initial.run('/view.ts', 4, async admit => {admit(5); return {content: 'draft'};});
    await expect(initial.run('/view.ts', 4, async admit => {admit(5); throw new Error('cancelled');})).rejects.toThrow('cancelled');
    const second = openRepair(restart(), context, {resume: first.token});
    expect(second.record.repair.usage).toMatchObject({requests: 1, tokens: 9});
    const resumed = pool(second, 'openai');
    expect(resumed.balance().remainingRequests).toBe(0);
    await expect(resumed.reconcile({confirm: async () => true})).rejects.toThrow(/No authorized retry budget/);
    await expect(resumed.run('/view.ts', 4, async admit => admit(5))).rejects.toThrow(/may have been charged/);
});

test('corruption, unknown schema and expiration fail closed, and unreadable records can be discarded', () => {
    openRepair(store, context, options);
    const file = path.join(dir, fs.readdirSync(dir)[0]);
    fs.writeFileSync(file, '{"version":99}');
    expect(() => restart().inspect(owner)).toThrow(/Invalid saved task/);
    fs.writeFileSync(file, '{');
    expect(() => restart().inspect(owner)).toThrow(/Invalid saved task/);
    store.discard(owner, null);
    openRepair(store, context, options);
    expect(createCoreTaskStore(dir, () => Date.now() + 7 * 86400000).inspect(owner)).toBeNull();
    expect(fs.readdirSync(dir)).toEqual([]);
});

test.each(['plugin', 'chat'])('%s stores only masked prompts, findings and answers', kind => {
    const client = [kind, 'client'];
    const task = callAIGateway(store, client, {op: 'create', request: 'Review apiKey=hidden-1',
        findings: ['password=hidden-2'], pending: ['choose'], revision: 'a'});
    callAIGateway(store, client, {...task, op: 'checkpoint', step: 'choose',
        answer: {question: 'Which key?', answer: 'token=hidden-3'}});
    const saved = restart().inspect(client);
    expect(JSON.stringify(saved)).not.toContain('hidden-');
    expect(saved.answers[0].answer).toBe('token=[FDO_REDACTED]');
});

test('AI Gateway requires current declared and granted permissions and cannot target another caller', () => {
    const read = ['system.ai', 'system.ai.gateway.history'];
    const grants = applyCapabilityToggle([], {capability: 'system.ai.gateway.tasks', checked: true});
    expect(grants.sort()).toEqual([...read, 'system.ai.gateway.tasks']);
    expect(applyCapabilityToggle(grants, {capability: 'system.ai', checked: false})).toEqual([]);
    expect(applyCapabilityToggle(grants, {capability: read[1], checked: false})).toEqual(['system.ai']);
    const principal = {current: () => true, declared: grants, granted: grants, pluginId: 'sandbox'};
    const call = (params, overrides) => pluginGateway({...principal, ...overrides}, params, restart);
    for (const denied of [{declared: []}, {granted: ['system.ai', 'system.ai.request']}, {current: () => false}]) {
        expect(call({op: 'inspect'}, denied).code).toBe('CAPABILITY_DENIED');
    }
    openRepair(store, context, options);
    const start = {op: 'create', request: 'Draft summary', revision: 'a', pending: ['summarize'], owner};
    const created = call(start).task;
    expect(created.repair).toBeUndefined();
    expect(call({op: 'inspect'}, {granted: read}).task.id).toBe(created.id);
    for (const op of ['create', 'checkpoint', 'resume', 'complete', 'discard']) {
        for (const scope of [{granted: read}, {declared: read}]) {
            expect(call({...created, op}, scope).code).toBe('CAPABILITY_DENIED');
        }
    }
    expect(call({op: 'inspect'}, {pluginId: 'other'}).task).toBeNull();
    const chat = ['chat', 'sandbox'];
    expect(callAIGateway(store, chat, {op: 'inspect'})).toBeNull();
    const chatTask = callAIGateway(store, chat, start);
    expect(chatTask.id).not.toBe(created.id);
    const resumed = call({...created, op: 'resume'}).task;
    expect(call({...created, op: 'resume'}).ok).toBe(false);
    const done = call({...resumed, op: 'checkpoint', step: 'summarize'}).task;
    expect(done.steps).toEqual(['summarize']);
    expect(call({...done, op: 'complete'})).toEqual({ok: true, task: null});
    expect(store.inspect(owner).request).toBe(options.request);
});

test('identical manifest contents cannot carry approval to another source proposal', () => {
    const job = openRepair(store, context, options);
    job.checkpoint({completed: proposal, pending: []});
    const file = {path: '/package.json', content: '{}'};
    const token = repairCommand(store, context, {op: 'manifest', file, token: job.token, proposal});
    const approved = proposal => repairCommand(restart(), context, {op: 'approved', file, token, proposal}).approved;
    expect(approved(proposal)).toBe(true);
    expect(approved([files[0]])).toBe(false);
    expect(() => repairCommand(store, context, {op: 'validate', token, proposal: [files[0], file]})).toThrow(/authorized paths/);
});

test('review compression after overflow preserves completed files, original findings and SDK wiring evidence', () => {
    const findings = [
        JSON.stringify({file: '/view.ts', issue: 'Wrong value', evidence: 'repeated detail', repair: 'Fix value'}),
        JSON.stringify({file: '/x.ts', issue: 'Bad wiring', evidence: 'SDK action requirement', repair: 'Wire action'}),
    ];
    const task = openRepair(store, context, {...options, paths: ['/view.ts', '/x.ts'], findings, interactionPaths: ['/x.ts']});
    task.checkpoint({completed: proposal, pending: [{path: '/x.ts'}]});
    const resumed = openRepair(restart(), context, {resume: task.token});
    const prompt = resumedRepairPrompt(resumed.record, true);
    expect(prompt).toContain('Wrong value');
    expect(prompt).not.toContain('repeated detail');
    expect(prompt).toContain('SDK action requirement');
    expect(resumedRepairPrompt(resumed.record)).toContain('repeated detail');
    expect(resumed.record.repair).toMatchObject({completed: proposal, pending: ['/x.ts']});
    expect(resumed.record.findings).toEqual(findings);
});

test('resuming a saved repair requires the original message references without storing their contents', () => {
    const withRefs = {...context, contextFingerprint: 'a'.repeat(64)};
    const session = openRepair(store, withRefs, options);
    const resume = {resume: session.token};
    expect(() => openRepair(restart(), context, resume)).toThrow('Reattach');
    expect(() => openRepair(restart(), {...withRefs, contextFingerprint: 'b'.repeat(64)}, resume)).toThrow('Reattach');
    expect(openRepair(restart(), withRefs, resume).record.request).toBe(options.request);
});

test('saved repairs bind the original image without saving pixels or claiming a mismatched step', () => {
    const original = {...context, imageFingerprint: 'c'.repeat(64)};
    const resume = {resume: openRepair(store, original, options).token};
    expect(() => openRepair(restart(), context, resume)).toThrow('original screenshot');
    expect(() => openRepair(restart(), {...context, imageFingerprint: 'd'.repeat(64)}, resume)).toThrow('original screenshot');
    expect(openRepair(restart(), original, resume).record.request).toBe(options.request);
});

test('ordinary scope expansion after restart cannot turn verification data into an implementation',()=>{
    const input={...context,guarded:true,files:[
        {path:'/view.ts',content:'export const run=(x)=>x-1;'},
        {path:'/x.ts',content:'export const x=1;'},
        {path:'/check.test.ts',content:"import {run} from './view';import {x} from './x';assert.equal(x,run(1));"},
    ]};
    const task=openRepair(store,input,options);
    task.save({questions:[{question:'Change data?',options:['Yes'],availablePaths:['/x.ts'],repairPathsByOption:[['/x.ts']]}]});
    const resumed=openRepair(restart(),input,{resume:task.token});
    const saved=restart().inspect(owner);
    expect(()=>resumed.accept(['Yes'])).toThrow(/Protected verification inputs.*maintenance separately/);
    expect(()=>resumed.checkpoint({completed:[{path:'/check.test.ts',content:'// replaced'}],pending:[]}))
        .toThrow(/Protected verification inputs/);
    expect(restart().inspect(owner)).toEqual(saved);
    resumed.save({verification:'0'.repeat(64)});
    expect(()=>openRepair(restart(),input,{resume:resumed.token})).toThrow(/Verification inputs changed/);
});

test.each(["import(where)","require('./missing')","const load=require; load(where)",
    "import {readFileSync as read} from 'node:fs';read(where)",
    "import * as fs from 'node:fs';const read=fs.readFileSync;read(where)"])(
    'no durable task for unresolved verification data · %s',content=>{
        expect(()=>openRepair(store,{...context,guarded:true,files:[...files,{path:'/check.test.ts',content}]},options))
            .toThrow(/verification dependency.*maintenance separately/);
        expect(store.inspect(owner)).toBeFalsy();
    });
