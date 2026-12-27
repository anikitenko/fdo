import {incompatibleBriefItems} from '../../src/components/editor/utils/pluginIssueRepairBrief';
import {
    classifyRepairFailure,
    createDeterministicRepairGateway,
    createMemoryRepairStore,
    createLocalRepairStore,
    createPluginIssueRepairController,
    defaultPluginIssueRepairGateway,
    fingerprintWorkspaceFiles,
    inspectablePluginIssueAttempt,
    parseRepairGatewayFile,
    pluginIssueNeedsFreshBrief,
} from '../../src/components/editor/utils/pluginIssueRepairTask';
import {
    ROSE_CALCULATOR_ISSUES,
    createPluginIssueWorkspaceClients,
    fixtureIssue,
} from '../fixtures/plugin-issues/workspace-fixture';

const files = [
    {path: '/src/calculator.js', content: 'export function add(a, b) { return a + b; }'},
    {path: '/src/format.js', content: 'export function show(value) { return String(value); }'},
];

function linkedIssue(overrides = {}) {
    return fixtureIssue({
        ...ROSE_CALCULATOR_ISSUES[0],
        relativePaths: ['src/calculator.js', 'src/format.js'],
        attempts: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
            taskId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9',
            taskLink: 'linked',
            status: 'pending',
            issueRevisionAtStart: 1,
            createdAt: 1,
            updatedAt: 1,
        }],
        ...overrides,
    });
}

function setup(script = {}, issue = linkedIssue()) {
    const clients = createPluginIssueWorkspaceClients([issue, ROSE_CALCULATOR_ISSUES[1]]);
    const store = createMemoryRepairStore();
    const gateway = createDeterministicRepairGateway({
        files: {
            '/src/calculator.js': 'export function add(a, b) { return Number((a + b).toFixed(12)); }',
            '/src/format.js': 'export function show(value) { return String(value); }',
        },
        ...script,
    });
    const controller = createPluginIssueRepairController({
        pluginKey: 'rose',
        pluginName: 'Rose Calculator',
        workspace: 'sandbox_rose',
        client: clients.client,
        store,
        gateway,
        files,
    });
    return {clients, store, gateway, controller, issue, attempt: issue.attempts[0]};
}

test('classifies overflow, provider errors, truncation and rate limits', () => {
    expect(classifyRepairFailure({preflight: true}).kind).toBe('preflight_overflow');
    expect(classifyRepairFailure({preflight: true}).requestSent).toBe(false);
    expect(classifyRepairFailure({code: 'rate_limit', error: '429'}).kind).toBe('rate_limit');
    expect(classifyRepairFailure({error: 'output truncated'}).kind).toBe('output_truncation');
    expect(classifyRepairFailure({error: 'socket hang up'}).kind).toBe('provider_error');
    expect(classifyRepairFailure({error: 'socket hang up'}).requestSent).toBe(true);
});

test('progress is transient and cannot authorize review or overwrite a different dispatch', async () => {
    const {controller,gateway,store,issue,attempt}=setup();
    const send=gateway.send.bind(gateway);
    const updates=[];
    gateway.send=async request=>{
        updates.push(request.onProgress);
        const report={transition:updates.length,phase:'ready'};
        request.onProgress(report);
        expect(controller.snapshot().liveReport).toEqual(report);
        expect(controller.snapshot().repairReport).toBeUndefined();
        expect(controller.snapshot().writeAuthority).toBe(false);
        if (updates.length===1) {
            request.onDecision({requestId:request.requestId,questions:[{question:'Confirm scope?'}]});
            expect(store.load(attempt.id).liveReport).toBeUndefined();
        } else {
            updates[0]({transition:33,phase:'stopped'});
            expect(controller.snapshot().liveReport).toEqual(report);
        }
        return send(request);
    };
    await controller.start({issue,attempt,files,brief:{title:'Repair #1',brief:'Fix decimals'}});
    expect(updates).toHaveLength(2);
    updates[1]({transition:34,phase:'blocked'});
    expect(store.load(attempt.id).liveReport).toBeUndefined();
    expect(controller.snapshot().liveReport).toBeUndefined();
});

test('analytics requires both a retained issue reference and its own workspace checkpoint',()=>{
    const {controller,store,issue,attempt}=setup();
    const ref={issueId:issue.id,id:attempt.id,number:1,status:'completed'};
    const run={attemptId:attempt.id,issueId:issue.id,workspace:'sandbox_rose',pluginKey:'rose',
        startedAt:100,repairReport:{phase:'ready'},prompt:'private',proposal:files};
    for (const override of [{workspace:'other'},{pluginKey:'other'},{issueId:'other'},{attemptId:'other'}]) {
        store.save(attempt.id,{...run,...override});
        expect(controller.recoveryReports([ref])).toEqual([]);
    }
    store.save(attempt.id,run);
    expect(controller.recoveryReports([])).toEqual([]);
    expect(controller.recoveryReports([ref])).toEqual([{...ref,startedAt:100,report:{phase:'ready'}}]);
});

test('runs one linked multi-file repair, stages the proposal and routes to Needs review', async () => {
    const {controller, gateway, clients, issue, attempt} = setup();
    const started = await controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix decimals'}});
    expect(started.ok).toBe(true);
    expect(gateway.sends).toHaveLength(2);
    expect(gateway.writes).toHaveLength(0);
    const run = controller.snapshot();
    expect(run.completed.map(file => file.path)).toEqual(['/src/calculator.js', '/src/format.js']);
    expect(run.pending).toEqual([]);
    expect(run.status).toBe('needs_review');
    expect(run.writes).toBe(0);
    expect(run.writeAuthority).toBe(false);
    expect(run.closedIssue).toBe(false);
    const saved = clients.client.snapshot().find(item => item.id === issue.id);
    expect(saved.status).toBe('needs_review');
    expect(saved.status).not.toBe('closed');
    expect(saved.attempts[0].status).toBe('completed');
});

test('interrupts after one saved step, restores without resending, then resumes remaining work', async () => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const {controller, gateway, store, clients, issue, attempt} = setup({
        onSend: async (_request, count) => {
            if (count === 2) await held;
            return null;
        },
    });
    const started = controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix decimals'}});
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(controller.snapshot().completed).toHaveLength(1);
    expect(controller.snapshot().pending).toEqual(['/src/format.js']);
    const sendsBefore = gateway.sends.length;
    // Restart from the durable state at the instant of interruption. The
    // previous renderer can finish independently without advancing this host.
    const restarted = createPluginIssueWorkspaceClients(clients.client.snapshot());
    const recoveredStore = createMemoryRepairStore();
    recoveredStore.save(attempt.id, store.load(attempt.id));
    const restored = createPluginIssueRepairController({
        pluginKey: 'rose', pluginName: 'Rose Calculator', workspace: 'sandbox_rose',
        client: restarted.client, store: recoveredStore, gateway, files,
    });
    restored.restoreInterrupted({boot: true});
    expect(gateway.sends).toHaveLength(sendsBefore);
    expect(restored.snapshot().completed[0].content).toContain('toFixed');
    expect(restored.snapshot().interrupted).toBe(true);
    expect(restored.needsYou()[0].action).toBe('Resume');
    release();
    await started;
    const writesBefore = gateway.writes.length;
    await restored.resume({issue: restarted.client.snapshot().find(item => item.id === issue.id), files});
    expect(gateway.sends.length).toBeGreaterThan(sendsBefore);
    expect(gateway.writes).toHaveLength(writesBefore);
    expect(restored.snapshot().completed[0].path).toBe('/src/calculator.js');
});

test('pause, stop and resume have distinct outcomes and keep stopped attempts inspectable', async () => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const paused = setup({
        onSend: async (_request, count) => {
            if (count === 1) await held;
            return null;
        },
    });
    const running = paused.controller.start({
        issue: paused.issue, attempt: paused.attempt, files, brief: {title: 'Repair #1', brief: 'Fix'},
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    await paused.controller.pause();
    expect(paused.controller.snapshot().progress).toMatch(/Pausing|paused/i);
    release();
    await running;
    expect(paused.controller.snapshot().status).toBe('paused');
    expect(paused.clients.client.snapshot()[0].attempts[0].status).toBe('paused');

    const stopped = setup({
        onSend: async () => {
            await new Promise(resolve => setTimeout(resolve, 30));
            return null;
        },
    });
    const stopRun = stopped.controller.start({
        issue: stopped.issue, attempt: stopped.attempt, files, brief: {title: 'Repair #1', brief: 'Fix'},
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    await stopped.controller.stop();
    await stopRun;
    expect(stopped.controller.snapshot().status).toBe('stopped');
    expect(stopped.clients.client.snapshot()[0].attempts[0].status).toBe('stopped');
    expect(stopped.clients.client.snapshot()[0].status).not.toBe('closed');
});

test('pending question survives restore and resume does not reuse consent automatically', async () => {
    const {controller, gateway, store, clients, issue, attempt} = setup({questionAt: 1});
    await controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix'}});
    expect(controller.snapshot().pendingQuestion.question).toMatch(/whole-number/);
    const sends = gateway.sends.length;
    const restored = createPluginIssueRepairController({
        pluginKey: 'rose', pluginName: 'Rose Calculator', workspace: 'sandbox_rose',
        client: clients.client, store, gateway, files,
    });
    restored.restore(attempt.id);
    expect(gateway.sends).toHaveLength(sends);
    expect(restored.snapshot().pendingQuestion.question).toMatch(/whole-number/);
    expect(restored.reviewContext().providerRequest).toBe(false);
    expect(gateway.sends).toHaveLength(sends);
});

test('changed workspace rejects a stale checkpoint and asks for a fresh brief', async () => {
    const {controller, store, clients, issue, attempt, gateway} = setup({questionAt: 1});
    await controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix'}});
    const restored = createPluginIssueRepairController({
        pluginKey: 'rose', pluginName: 'Rose Calculator', workspace: 'sandbox_rose',
        client: clients.client, store, gateway,
        files: [{...files[0], content: 'changed'}, files[1]],
    });
    restored.restore(attempt.id);
    const result = await restored.resume({
        issue: clients.client.snapshot()[0],
        files: [{...files[0], content: 'changed'}, files[1]],
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('stale');
    expect(result.next).toMatch(/fresh brief/i);
    expect(fingerprintWorkspaceFiles(files)).not.toBe(fingerprintWorkspaceFiles([{...files[0], content: 'changed'}, files[1]]));
});

test('rejects a second active repair and concurrent starts from two windows', async () => {
    const firstIssue = linkedIssue();
    const secondIssue = fixtureIssue({
        ...ROSE_CALCULATOR_ISSUES[1],
        attempts: [{
            id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
            taskId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
            taskLink: 'linked', status: 'pending', issueRevisionAtStart: 2, createdAt: 1, updatedAt: 1,
        }],
    });
    const clients = createPluginIssueWorkspaceClients([firstIssue, secondIssue]);
    const store = createMemoryRepairStore();
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const gateway = createDeterministicRepairGateway({
        onSend: async () => { await held; return null; },
    });
    const windowA = createPluginIssueRepairController({
        pluginKey: 'rose', pluginName: 'Rose Calculator', workspace: 'sandbox_rose',
        client: clients.client, store, gateway, files,
    });
    const windowB = createPluginIssueRepairController({
        pluginKey: 'rose', pluginName: 'Rose Calculator', workspace: 'sandbox_rose',
        client: clients.client, store, gateway, files,
    });
    const startA = windowA.start({issue: firstIssue, attempt: firstIssue.attempts[0], files, brief: {title: 'A', brief: 'A'}});
    await new Promise(resolve => setTimeout(resolve, 10));
    const startB = await windowB.start({issue: secondIssue, attempt: secondIssue.attempts[0], files, brief: {title: 'B', brief: 'B'}});
    expect(startB.ok).toBe(false);
    expect(startB.code).toBe('active_repair');
    expect(startB.currentIssueNumber).toBe(1);
    release();
    await startA;
});

test('ignores duplicate, out-of-order and late events after cancel or plugin switch', async () => {
    const {controller, issue, attempt, clients} = setup({
        onSend: async () => {
            await new Promise(resolve => setTimeout(resolve, 25));
            return null;
        },
    });
    const running = controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix'}});
    await new Promise(resolve => setTimeout(resolve, 5));
    await controller.stop();
    await running;
    const before = controller.snapshot();
    await controller.applyLateEvent({
        ok: true, type: 'file', path: '/src/calculator.js', content: 'late',
        attemptId: attempt.id, sequence: 99, requestId: 'late',
    });
    expect(controller.snapshot().completed).toEqual(before.completed);
    expect(controller.snapshot().status).toBe('stopped');
    controller.setPlugin({pluginKey: 'finops', pluginName: 'AWS FinOps'});
    await controller.applyLateEvent({
        ok: true, type: 'file', path: '/src/format.js', content: 'switched',
        attemptId: attempt.id, sequence: 100, requestId: 'switch',
    });
    expect(controller.snapshot().completed.find(file => file.content === 'switched')).toBeUndefined();
    const saved = clients.client.snapshot()[0];
    expect(saved.attempts.filter(item => item.status === 'stopped')).toHaveLength(1);
});

test('preflight overflow is not retried as the same oversized request', async () => {
    const {controller, gateway, issue, attempt} = setup({
        failAt: 1,
        failPreflight: true,
        failRequestSent: false,
        failCode: 'preflight_overflow',
        failError: 'Required coding context and response allowance exceed this assistant\'s context limit',
    });
    await controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix'}});
    expect(gateway.sends).toHaveLength(1);
    expect(controller.snapshot().error.kind).toBe('preflight_overflow');
    expect(controller.snapshot().requestSent).toBe(false);
    await controller.resume({issue, files});
    expect(gateway.sends).toHaveLength(1);
});

test('discarding a proposal keeps the issue and original evidence', async () => {
    const {controller, clients, issue, attempt} = setup();
    await controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix'}});
    const discarded = await controller.discardProposal();
    expect(discarded.ok).toBe(true);
    expect(discarded.issue.id).toBe(issue.id);
    expect(discarded.evidenceRefs).toEqual(issue.evidenceRefs);
    expect(clients.client.snapshot()[0].status).not.toBe('closed');
    expect(controller.snapshot().writeAuthority).toBe(false);
});

test('delayed responses do not write files or close the issue', async () => {
    const {controller, gateway, clients, issue, attempt} = setup({delayMs: 15});
    await controller.start({issue, attempt, files, brief: {title: 'Repair #1', brief: 'Fix'}});
    expect(gateway.sends.length).toBe(2);
    expect(gateway.writes).toHaveLength(0);
    expect(clients.client.snapshot()[0].status).toBe('needs_review');
});

test('parses a real-shaped Gateway plan response and rejects a missing requested file', () => {
    const content = [
        'Here is the repair.',
        '### File: /src/calculator.js',
        '```js',
        'export function add(a, b) { return Number((a + b).toFixed(12)); }',
        '```',
        '',
        'The format helper is unchanged.',
    ].join('\n');
    expect(parseRepairGatewayFile({success: true, content}, '/src/calculator.js')).toEqual({
        path: '/src/calculator.js',
        content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }',
    });
    expect(parseRepairGatewayFile({success: true, content}, '/src/format.js')).toBeNull();
    expect(parseRepairGatewayFile({success: true, content: 'I updated the calculator.'}, '/src/calculator.js')).toBeNull();
});

test('desktop Gateway dispatch uses planCode scope, checkpoint resume and parsed file contents', async () => {
    const token = {id: 'repair-1', sequence: 2};
    const planCode = jest.fn()
        .mockResolvedValueOnce({
            success: true,
            repairToken: token,
            content: '### File: /src/calculator.js\n```js\nexport function add(a, b) { return Number((a + b).toFixed(12)); }\n```\n',
        })
        .mockResolvedValueOnce({
            success: true,
            repairToken: {id: 'repair-1', sequence: 3},
            content: 'The assistant explained the change without a file envelope.',
        });
    window.electron = {aiCodingAgent: {planCode, smartMode: jest.fn(), cancelRequest: jest.fn()}};
    const gateway = defaultPluginIssueRepairGateway();
    const first = await gateway.send({
        requestId: 'req-1',
        sequence: 1,
        attemptId: 'attempt-1',
        path: '/src/calculator.js',
        paths: ['/src/calculator.js', '/src/format.js'],
        files,
        prompt: 'Fix decimals',
        assistantId: 'coder',
        workspace: 'sandbox_rose',
        snapshot: '7',
        resume: false,
        findings: [],
    });
    expect(window.electron.aiCodingAgent.smartMode).not.toHaveBeenCalled();
    expect(planCode).toHaveBeenCalledWith(expect.objectContaining({
        repairPaths: ['/src/calculator.js', '/src/format.js'],
        workspaceId: 'sandbox_rose',
        snapshot: '7',
        repairTask: {request: 'Fix decimals', findings: []},
    }));
    expect(first).toMatchObject({
        ok: true,
        type: 'file',
        path: '/src/calculator.js',
        content: 'export function add(a, b) { return Number((a + b).toFixed(12)); }',
        checkpointToken: token,
    });
    expect(first.content).not.toContain('### File:');

    const resumed = await gateway.send({
        requestId: 'req-2',
        sequence: 2,
        attemptId: 'attempt-1',
        path: '/src/format.js',
        paths: ['/src/calculator.js', '/src/format.js'],
        files,
        prompt: 'Fix decimals',
        assistantId: 'coder',
        workspace: 'sandbox_rose',
        snapshot: '7',
        resume: true,
        checkpointToken: token,
        findings: [],
    });
    expect(planCode.mock.lastCall[0].repairTask).toEqual({resume: token});
    expect(resumed.ok).toBe(false);
    expect(resumed.code).toBe('missing_file');
    expect(resumed.content).toBeUndefined();
});

test('a Gateway reply without the requested file does not advance the repair', async () => {
    const issue = linkedIssue();
    const clients = createPluginIssueWorkspaceClients([issue, ROSE_CALCULATOR_ISSUES[1]]);
    window.electron = {
        aiCodingAgent: {
            planCode: jest.fn(async () => ({
                success: true,
                content: '### File: /other.js\n```js\nexport const other = 1;\n```\n',
                repairToken: {id: 'repair-2', sequence: 1},
            })),
        },
    };
    const live = createPluginIssueRepairController({
        pluginKey: 'rose',
        pluginName: 'Rose Calculator',
        workspace: 'sandbox_rose',
        client: clients.client,
        store: createMemoryRepairStore(),
        gateway: defaultPluginIssueRepairGateway(),
        files,
    });
    await live.start({issue, attempt: issue.attempts[0], files, brief: {title: 'Repair #1', brief: 'Fix'}});
    expect(live.snapshot().completed).toEqual([]);
    expect(live.snapshot().pending[0]).toBe('/src/calculator.js');
    expect(live.snapshot().status).toBe('failed');
    expect(live.snapshot().writes).toBe(0);
    expect(clients.client.snapshot()[0].status).not.toBe('needs_review');
    expect(clients.client.snapshot()[0].status).not.toBe('closed');
});

test('inspectable attempts prefer the active or latest linked repair', () => {
    const issue = linkedIssue({
        status: 'in_progress',
        attempts: [
            {id: 'old', taskId: 'task-old', taskLink: 'linked', status: 'completed'},
            {id: 'new', taskId: 'task-new', taskLink: 'linked', status: 'completed'},
        ],
    });
    expect(inspectablePluginIssueAttempt(issue).id).toBe('new');
    expect(pluginIssueNeedsFreshBrief(issue)).toBe(true);
    expect(pluginIssueNeedsFreshBrief({...issue, status: 'needs_review'})).toBe(false);
});

test.each([false,true])('Gateway collects distinct answers before submission (batch: %s)', async batch => {
    const listeners = [];
    let finish;
    const planCode = jest.fn(({requestId}) => new Promise(resolve => {
        finish = () => resolve({
            success: true,
            repairToken: {id: 'repair-q', sequence: 1},
            content: '### File: /src/calculator.js\n```js\nexport function add(a, b) { return Number((a + b).toFixed(12)); }\n```\n',
        });
        listeners.forEach(listener => listener({
            requestId,
            type: 'developer-decision',
            decisionId: 'q1',
            questions: [{question: 'Keep whole-number sums unchanged?', options: ['Yes', 'No']},
                ...(batch ? [{question:'Show rounding warnings?',options:['Yes','No']}] : [])],
        }));
    }));
    const answerDecision = jest.fn(async () => {
        finish();
        return {success: true};
    });
    window.electron = {aiCodingAgent: {
        planCode,
        answerDecision,
        cancelRequest: jest.fn(),
        on: {streamDelta: callback => { listeners.push(callback); return () => {}; }},
        off: {streamDelta: jest.fn()},
    }};
    const issue = linkedIssue({relativePaths: ['src/calculator.js']});
    const clients = createPluginIssueWorkspaceClients([issue, ROSE_CALCULATOR_ISSUES[1]]);
    const live = createPluginIssueRepairController({
        pluginKey: 'rose',
        pluginName: 'Rose Calculator',
        workspace: 'sandbox_rose',
        client: clients.client,
        store: createMemoryRepairStore(),
        gateway: defaultPluginIssueRepairGateway(),
        files,
    });
    const started = live.start({issue, attempt: issue.attempts[0], files, brief: {title: 'Repair #1', brief: 'Fix decimals'}});
    await waitForQuestion(live);
    listeners.forEach(listener=>listener({requestId:planCode.mock.calls[0][0].requestId,
        type:'developer-decision',decisionId:'private',memoryConsent:{library:true,excerpt:'Private preview'},
        questions:[{question:'Share a lesson?',options:['Share this reference']}]}));
    expect(live.snapshot().waitingDecision.decisionId).toBe('q1');
    expect(live.snapshot().pendingQuestion.question).toMatch(/whole-number/);
    expect(live.snapshot().progress).toBe('Waiting for your answer');
    const answered = await live.answer('Yes');
    expect(answered.ok).toBe(true);
    if (batch) {
        expect(answerDecision).not.toHaveBeenCalled();
        expect(live.snapshot().pendingQuestion.question).toBe('Show rounding warnings?');
        expect((await live.answer('No')).ok).toBe(true);
    }
    const answers=batch ? ['Yes','No'] : ['Yes'];
    expect(answerDecision).toHaveBeenCalledWith(expect.objectContaining({decisionId:'q1',answers}));
    await started;
    expect(live.snapshot().answers.map(row=>row.answer)).toEqual(answers);
    expect(live.snapshot().status).toBe('needs_review');
    expect(live.snapshot().writes).toBe(0);
});

async function waitForQuestion(controller) {
    for (let i = 0; i < 40; i++) {
        if (controller.snapshot()?.pendingQuestion) return;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Repair question did not appear.');
}

test('no file scope must never produce a ready proposal', async () => {
    const { controller, gateway, issue, attempt } = setup({}, linkedIssue({ relativePaths: [] }));
    const blockers = incompatibleBriefItems({ issue, files, assistant: { model: 'mock', provider: 'openai' } });
    const result = await controller.start({ issue, attempt, files, prompt: 'Fix decimal addition' });
    expect(gateway.sends).toHaveLength(0);
    expect(blockers).toContainEqual(expect.objectContaining({ id: 'scope', required: true }));
    expect(result.ok).toBe(false);
    expect(controller.snapshot()?.status).not.toBe('needs_review');
});
test('changed expected outcome must invalidate a paused attempt', async () => {
    const { controller, gateway, issue, attempt, clients } = setup({ questionAt: 1 });
    await controller.start({ issue, attempt, files, prompt: 'Use original criteria' });
    const latest = clients.client.snapshot().find((i) => i.id === issue.id);
    const edited = { ...latest, expected: 'Entirely different request', revision: latest.revision + 1 };

    const result = await controller.resume({ issue: edited, files });
    expect(result.code).toBe('stale');
});
test('do not send if the host rejects running the attempt', async () => {
    const { controller, gateway, issue, attempt, clients } = setup();
    const command = clients.client.command.bind(clients.client);
    clients.client.command = async (c) =>
        ['transition', 'updateAttempt'].includes(c.op) ? { ok: false, code: 'conflict' } : command(c);
    const result = await controller.start({ issue, attempt, files, prompt: 'Repair' });
    expect(result.ok).toBe(false);
    expect(gateway.sends).toHaveLength(0);
});
test('one multi-file proposal from planCode should not resend the entire repair', async () => {
    const { clients, issue, attempt, store } = setup();
    const calls = [];
    const previous = window.electron;
    try {
        window.electron = {
            aiCodingAgent: {
                planCode: async (request) => {
                    calls.push(request);
                    return {
                        success: true,
                        repairToken: 'token',
                        files: files.map((f) => ({ ...f, content: f.content + ' // v' + calls.length })),
                    };
                },
            },
        };
        const controller = createPluginIssueRepairController({
            pluginKey: 'rose',
            workspace: 'rose',
            files,
            client: clients.client,
            store,
            gateway: defaultPluginIssueRepairGateway(),
        });
        await controller.start({ issue, attempt, files, prompt: 'Fix' });
        expect(calls).toHaveLength(1);
        expect(controller.snapshot().proposal).toHaveLength(2);
    } finally {
        window.electron = previous;
    }
});
test('failed checkpoint persistence must be visible to the caller', () => {
    const store = createLocalRepairStore('rose', {
        getItem() {
            return null;
        },
        setItem() {
            throw new Error('quota exhausted');
        },
    });
    const claimed = store.claim('rose', 'attempt');
    expect(claimed).toBe(false);
});
test('changed outcome must block a resumed dispatch after one failed file', async () => {
    const { controller, gateway, issue, attempt, clients } = setup({
        failAt: 1,
        failCode: 'unavailable',
        failError: 'Network failure',
    });
    await controller.start({ issue, attempt, files, prompt: 'Use original criteria' });
    const latest = clients.client.snapshot().find((i) => i.id === issue.id);
    const edited = { ...latest, expected: 'Entirely different request', revision: latest.revision + 1 };
    const result = await controller.resume({ issue: edited, files });
    expect(result.code).toBe('stale');
    expect(gateway.sends).toHaveLength(1);
});

test('a failed first save can be retired without sending a request or leaving a host claim', async () => {
    const {clients, gateway, issue, attempt} = setup();
    const store = createLocalRepairStore('rose', {
        getItem: () => null,
        setItem() { throw new Error('Storage quota exceeded'); },
    });
    const controller = createPluginIssueRepairController({
        pluginKey: 'rose', workspace: 'sandbox_rose', client: clients.client, store, gateway, files,
    });
    const start = await controller.start({issue, attempt, files, prompt: 'Repair'});
    expect(start).toMatchObject({ok: false, code: 'checkpoint', run: {status: 'failed'}});
    expect(gateway.sends).toHaveLength(0);
    const result = await controller.retire(issue);
    expect(result.issue.attempts.at(-1).status).toBe('stopped');
});

test('an edit during evidence inspection cancels the dispatch', async () => {
    const {clients, gateway, issue, attempt, store} = setup();
    let current = files;
    const controller = createPluginIssueRepairController({
        pluginKey: 'rose', workspace: 'sandbox_rose', client: clients.client, store, gateway, files,
        getFiles: () => current,
        validateContext: async () => { current = [{...files[0], content: 'edited'}, files[1]]; },
    });
    const result = await controller.start({issue, attempt, files, prompt: 'Repair'});
    expect(result.ok).toBe(false);
    expect(gateway.sends).toHaveLength(0);
});

test('a new plugin draft with the same name cannot restore an unrelated repair', () => {
    const {store, controller, issue, attempt} = setup();
    store.save(attempt.id, {issueId: issue.id, taskId: attempt.taskId, attemptId: attempt.id, status: 'running'});
    expect(controller.restoreInterrupted({boot: true, issues: []})).toEqual([]);
    expect(controller.snapshot()).toBeNull();
    expect(store.load(attempt.id).status).toBe('running');
    expect(controller.restoreInterrupted({boot: true, issues: [issue]})).toHaveLength(1);
    expect(controller.snapshot().status).toBe('interrupted');
});

test('pins test context to the reviewed workspace before dispatch and preserves an explicit empty selection', async () => {
    const brief = {title:'Fix decimals',brief:'Repair',regressionSelection:[],regressionRevision:fingerprintWorkspaceFiles(files)};
    const stale = setup();
    await stale.controller.start({issue:stale.issue,attempt:stale.attempt,files,
        brief:{...brief,regressionRevision:fingerprintWorkspaceFiles([...files,{path:'/extra.test.js',content:'test();'}])}});
    expect(stale.gateway.sends).toHaveLength(0);
    const {controller, gateway, issue, attempt} = setup();
    expect((await controller.start({issue,attempt,files,brief})).ok).toBe(true);
    expect(gateway.sends.map(send => send.regressionSelection)).toEqual([[],[]]);
    expect(controller.snapshot().regressionSelection).toEqual([]);
});

test('a task override revokes a queued review without changing its sibling', async () => {
    const {controller} = setup();
    const run = {taskId:'task',snapshotVersion:'',repairReport:{phase:'ready'},repairPolicy:[{retry:true}]};
    const release = controller.watchPolicy(run.taskId, () => ({retry:false}));
    await expect(controller.validateForReview(run)).rejects.toThrow(/permissions changed/);
    await expect(controller.validateForReview({...run,taskId:'sibling'})).resolves.toBeUndefined();
    release();
    await expect(controller.validateForReview({...run,snapshotVersion:'old'})).rejects.toThrow(/Snapshot changed/);
});

test('review rechecks the linked issue criteria even when the editor has reloaded the changed issue',async()=>{
    const {controller,issue,attempt}=setup();
    await controller.start({issue,attempt,files});
    const run={...controller.snapshot(),repairReport:{phase:'ready'}};
    await expect(controller.validateForReview(run,false,issue)).resolves.toBeUndefined();
    await expect(controller.validateForReview(run,false,{...issue,expected:'New acceptance criterion'}))
        .rejects.toThrow(/acceptance criteria changed/i);
});

test.each([false,true])('a discarded attempt persists evidence without a proposal, paused=%s', async paused => {
    const {controller,gateway,store,issue,attempt}=setup();
    const repairReport={phase:'paused',reason:'diagnosis',rolledBack:true,rejected:{candidate:'discarded'}};
    gateway.send=jest.fn(async request=>{
        request.onProgress({transition:'old',phase:'validate'});
        if (paused) await controller.pause();
        return {ok:false,repairReport,checkpointToken:{id:'old'},requestSent:true};
    });
    await controller.start({issue,attempt,files,brief:{title:'Repair #1',brief:'Fix decimals'}});
    expect(store.load(attempt.id)).toMatchObject({status:paused?'paused':'failed',repairReport,completed:[],pending:[],
        checkpointToken:null,proposal:null,writeAuthority:false,writes:0});
    expect(controller.snapshot().liveReport).toBeUndefined();
    controller.restore(attempt.id);
    expect(controller.needsYou()[0].action).toBe('View execution');
    expect((await controller.resume()).ok).toBe(false);
    expect(gateway.send).toHaveBeenCalledTimes(1);
});

test('partial decisions survive reload without sending, reject old answers and stop without widening scope', async () => {
    const {controller, gateway, issue, clients, store, attempt} = setup();
    const answerDecision = jest.fn().mockResolvedValue({success:false,error:'Stale approval'});
    window.electron = {aiCodingAgent:{answerDecision}};
    const questions = [
        {question:'Which label should users see?',options:['Short','Full']},
        {question:'Also change /extra.ts?',options:['Yes','No'],availablePaths:['/extra.ts'],repairPathsByOption:[['/extra.ts'],[]]},
    ];
    const sends = [];
    gateway.send = request => new Promise(resolve => {
        sends.push(resolve);
        request.onDecision({requestId:request.requestId,decisionId:'batch-'+sends.length,
            questions,questionIds:['label','scope']});
    });
    const start = controller.start({issue,attempt,files,brief:{title:'Repair #1',brief:'Fix'}});
    await waitForQuestion(controller);
    const choice = {decisionId:'batch-1',id:'label',paths:[]};
    expect((await controller.answer('Full',choice)).ok).toBe(true);
    expect(store.load(attempt.id).decisionDraft.answers).toEqual(['Full']);
    expect(answerDecision).not.toHaveBeenCalled();
    const restored = createPluginIssueRepairController({pluginKey:'rose',workspace:'sandbox_rose',
        client:clients.client,store,gateway,files});
    restored.restoreInterrupted({boot:true});
    expect(restored.snapshot().waitingDecision).toBeNull();
    expect(sends).toHaveLength(1);
    const resume = restored.resume({files});
    await waitForQuestion(restored);
    expect(restored.snapshot().pendingQuestion.question).toBe(questions[1].question);
    const scope = {decisionId:'batch-2',id:'scope',paths:['/extra.ts']};
    for (const stale of [choice,{...scope,paths:[]},{...scope,id:'label'}])
        expect((await restored.answer('Yes',stale)).ok).toBe(false);
    expect(answerDecision).not.toHaveBeenCalled();
    expect((await restored.answer('Yes',scope)).ok).toBe(false);
    expect(answerDecision).toHaveBeenCalledWith(expect.objectContaining({answers:['Full','Yes']}));
    expect(restored.snapshot().answers || []).toEqual([]);
    expect(restored.snapshot().pendingQuestion.question).toBe(questions[1].question);
    await restored.stop();
    expect((await restored.answer('Yes',scope)).ok).toBe(false);
    expect(answerDecision).toHaveBeenCalledTimes(1);
    expect(restored.snapshot().scope).not.toContain('/extra.ts');
    expect(restored.snapshot().writes).toBe(0);
    for (const done of sends) done({cancelled:true});
    await Promise.all([start,resume]);
});

test('retirement requires the saved revision and clears partial work only after host success',async()=>{
    const {controller,gateway,store,clients,issue,attempt}=setup({failAt:2});
    const send=gateway.send.bind(gateway);
    const checkpointToken={id:'saved-task',sequence:7};
    gateway.send=async request=>({...await send(request),checkpointToken});
    gateway.retire=jest.fn().mockRejectedValueOnce(Error('Saved revision changed')).mockResolvedValueOnce({});
    await controller.start({issue,attempt,files,prompt:'Repair'});
    const latest=clients.client.snapshot().find(item=>item.id===issue.id);
    const saved=store.load(attempt.id);
    expect(saved.checkpointToken).toEqual(checkpointToken);
    expect(saved.proposal.length).toBeGreaterThan(0);
    expect((await controller.retire(latest)).ok).toBe(false);
    expect(gateway.retire).toHaveBeenCalledWith('sandbox_rose',attempt.id,checkpointToken);
    expect(store.load(attempt.id)).toEqual(saved);
    expect((await controller.retire(latest)).ok).toBe(true);
    expect(store.load(attempt.id)).toMatchObject({status:'revised',reviewToken:null,proposal:null,completed:[],writeAuthority:false});
});

test('a pending pause keeps its real failure and receipt until an eligible Resume',async()=>{
    const {controller,issue,attempt,gateway}=setup();
    const token={id:'paused-task',sequence:5};
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    const send=gateway.send.bind(gateway);
    let current;
    gateway.send=jest.fn(async request=>{
        if (!current) {
            current=request.current;
            await held;
            expect(await current('read')).toBe(true);
            expect(await current('send')).toBe('pause');
            return {ok:false,error:'Interrupted before headers',requestSent:true,checkpointToken:token,repairRequests:1};
        }
        expect(await request.current('send')).toBe(true);
        return send(request);
    });
    const pending=controller.start({issue,attempt,files,prompt:'Repair'});
    while(!current) await new Promise(resolve=>setTimeout(resolve,1));
    await controller.pause();
    release();
    await pending;
    expect(controller.snapshot()).toMatchObject({status:'paused',pauseRequested:true,checkpointToken:token,
        sends:1,error:{requestSent:true},writes:0});
    expect((await controller.resume({issue:{...issue,expected:'different'},files})).ok).toBe(false);
    expect(controller.snapshot().pauseRequested).toBe(true);
    expect(gateway.send).toHaveBeenCalledTimes(1);
    await controller.resume({files});
    expect(gateway.send.mock.calls[1][0].checkpointToken).toEqual(token);
    expect(controller.snapshot()).toMatchObject({status:'needs_review',pauseRequested:false,writes:0});
});

test.each(['legacy','missing-token','old-reply','permission'])('incomplete measured repair cannot become a proposal · %s',async mode=>{
    const {controller,issue,attempt,store,gateway}=setup();
    const report={phase:'paused',reason:'intentional',remaining:3,measured:true,
        presented:{revision:'draft'},pendingCorrection:'draft'};
    const checkpointToken={id:'measured',sequence:15};
    gateway.send=jest.fn(async request=>{
        if (!request.resume) {
            await controller.pause();
            expect(await request.current('retry')).toBe('pause');
            return {ok:false,paused:true,repairReport:report,checkpointToken,repairRequests:1};
        }
        // A pre-upgrade host could return the partial bytes as a successful file.
        return {ok:true,type:'file',path:request.path,content:'partial',repairReport:report,repairRequests:1};
    });
    await controller.start({issue,attempt,files,brief:{repairPolicy:[{retry:true}]}});
    const saved=store.load(attempt.id);
    expect(saved).toMatchObject({status:'paused',checkpointToken,repairReport:report,sends:1,writes:0});
    if (mode==='legacy') delete saved.repairReport.pendingCorrection;
    if (mode==='missing-token') saved.checkpointToken=null;
    store.save(attempt.id,saved);
    controller.restore(attempt.id);
    if (mode==='permission') controller.watchPolicy(attempt.taskId,()=>({retry:false}));
    if (mode==='legacy'||mode==='missing-token') expect(controller.needsYou()[0].action).not.toBe('Resume');
    await controller.resume({files});
    expect(controller.snapshot()).toMatchObject({proposal:null,writeAuthority:false,writes:0,sends:1});
    expect(controller.snapshot().reviewToken).toBeFalsy();
    expect(controller.needsYou()[0].action).not.toBe('Resume');
    expect((await controller.resume({files})).ok).toBe(false);
    expect(gateway.send).toHaveBeenCalledTimes(mode==='old-reply'?2:1);
});
