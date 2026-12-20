import {
    classifyRepairFailure,
    createDeterministicRepairGateway,
    createMemoryRepairStore,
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
    const restored = createPluginIssueRepairController({
        pluginKey: 'rose', pluginName: 'Rose Calculator', workspace: 'sandbox_rose',
        client: clients.client, store, gateway, files,
    });
    restored.restoreInterrupted({boot: true});
    expect(gateway.sends).toHaveLength(sendsBefore);
    expect(restored.snapshot().completed[0].content).toContain('toFixed');
    expect(restored.snapshot().interrupted).toBe(true);
    expect(restored.needsYou()[0].action).toBe('Resume');
    release();
    await started;
    const writesBefore = gateway.writes.length;
    await restored.resume({issue: clients.client.snapshot()[0], files});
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

test('a Gateway developer question during planCode stays visible until it is answered', async () => {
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
            questions: [{question: 'Keep whole-number sums unchanged?', options: ['Yes', 'No']}],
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
    expect(live.snapshot().pendingQuestion.question).toMatch(/whole-number/);
    expect(live.snapshot().progress).toBe('Waiting for your answer');
    const answered = await live.answer('Yes');
    expect(answered.ok).toBe(true);
    expect(answerDecision).toHaveBeenCalledWith(expect.objectContaining({decisionId: 'q1', answers: ['Yes']}));
    await started;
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
