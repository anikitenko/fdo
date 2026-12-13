/** @jest-environment node */
import os from 'node:os';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import {
    PluginRegistry,
    requestScopedProcessOperationStart as start,
    getScopedProcessOperationStatus as status,
    requestScopedProcessOperationStop as stop,
    cancelScopedProcessOperation as cancel,
    listScopedProcessOperations as list,
} from '@anikitenko/fdo-sdk';
import { createScopedProcessBroker } from '../../src/utils/plugins/security/scopedProcessSessions';
import { setHostSharedProcessScopes } from '../../src/utils/plugins/security/privilegedProcessScopeRegistry';
import { openPosixApproval } from '../../src/utils/plugins/security/processApproval';
import { requestPluginUiMessage } from '../../src/utils/plugins/runtime/pluginUiRequest';

const grants = [
    'system.process.start',
    'system.process.exec',
    'system.process.start.elevated',
    'system.process.scope.fixture',
    'system.process.session.elevated',
];
const command = (source) => ({ scopeId: 'fixture', command: process.execPath, cwd: os.tmpdir(), args: ['-e', source] });
const forever = command(
    "process.stdout.write('worker[123] Re');setTimeout(()=>process.stdout.write('ady!\\nReady!\\n'),10);setInterval(()=>{},1000)",
);
const once = command('process.exitCode=0');
const scope = (reuseElevation = true) =>
    setHostSharedProcessScopes([
        {
            scope: 'fixture',
            allowedExecutables: [process.execPath],
            allowedCwdRoots: [os.tmpdir()],
            allowedEnvKeys: [],
            requireConfirmation: false,
            timeoutCeilingMs: 30000,
            reuseElevation,
        },
    ]);
let broker, endpoint, confirm, audit, approval, currentGrants;
function bind(pluginId = 'demo') {
    return broker.bind({
        pluginId,
        sessionId: randomUUID(),
        isCurrent: () => true,
        getGrants: () => currentGrants,
        confirm,
        audit,
    });
}
function use(worker) {
    PluginRegistry.configureScopedProcesses({
        request: worker.operation,
        requestOperationV1: (request, correlationId) =>
            worker.operation('process.operation.v1', { request, correlationId }),
    });
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(id, phase) {
    for (let i = 0; i < 300; i++) {
        const reply = await status(id);
        if (!reply.ok) throw Error(reply.code);
        if (reply.result.phase === phase) return reply.result;
        if (['failed', 'stopped', 'exited', 'cancelled'].includes(reply.result.phase))
            throw Error(JSON.stringify(reply.result));
        await wait(15);
    }
    throw Error('Missing phase ' + phase);
}
beforeEach(() => {
    currentGrants = grants;
    scope();
    audit = jest.fn();
    confirm = jest.fn(async () => true);
    approval = jest.fn();
    broker = createScopedProcessBroker({ openApproval: approval });
    endpoint = bind();
    PluginRegistry.configureCapabilities({ granted: grants });
    use(endpoint);
});
afterEach(async () => {
    jest.useRealTimers();
    PluginRegistry.configureScopedProcesses(null);
    await broker.close();
    setHostSharedProcessScopes([]);
});

test('installed SDK receives a receipt, recognizes split readiness once, streams and cleans up once', async () => {
    const launched = await start({
        primary: forever,
        readyWhen: 'Ready!',
        output: true,
        setup: [once],
        cleanup: [{ ...once, ifSetupSucceeded: 0 }],
    });
    expect(launched.ok).toBe(true);
    const { operationId: id, session } = launched.result;
    await until(id, 'running');
    const [a, b] = await Promise.all([stop(id), stop(id)]);
    expect(a.ok && b.ok).toBe(true);
    const final = await until(id, 'stopped');
    expect(final.steps.filter((step) => step.stage === 'setup')).toHaveLength(1);
    expect(final.steps.filter((step) => step.stage === 'cleanup')).toHaveLength(1);
    expect(final).toMatchObject({ terminationConfirmed: true, retrySafe: true, authorization: 'not-required' });
    expect(await session.exited).toMatchObject({ reason: 'stopped' });
    let text = '';
    for await (const event of session.events) if (event.type === 'output') text += event.data;
    expect(text).toContain('worker[123] Ready!');
    expect((await stop(id)).result).toEqual(final);
    expect(JSON.stringify(audit.mock.calls)).not.toContain('worker[123]');
});

test('partial setup removes only owned resources and continues after tolerated and failed cleanup', async () => {
    const fail = command('process.exitCode=4');
    const receipt = await start({
        primary: forever,
        readyWhen: 'Ready!',
        setup: [once, fail],
        cleanup: [
            { ...fail, ignoreNonzeroExit: true, ifSetupSucceeded: 0 },
            { ...once, ifSetupSucceeded: 1 },
            fail,
            once,
        ],
    });
    const final = await until(receipt.result.operationId, 'failed');
    expect(final.failure).toMatchObject({ stage: 'setup', stepIndex: 1, code: 'NONZERO_EXIT', exitCode: 4 });
    expect(final.steps.filter((step) => step.stage === 'cleanup').map((step) => step.outcome)).toEqual([
        'ignored',
        'skipped',
        'failed',
        'succeeded',
    ]);
    expect(final.cleanupFailures).toMatchObject([{ stepIndex: 2, exitCode: 4 }]);
    expect(final.retrySafe).toBe(false);
});

test('declines ambiguous starts and foreign IDs, but a replacement worker can reconcile', async () => {
    const { operationId: id } = (await start({ primary: forever })).result;
    await until(id, 'running');
    expect(await start({ primary: forever })).toMatchObject({ code: 'OPERATION_CONFLICT' });
    use(bind('other'));
    expect(await status(id)).toMatchObject({ code: 'OPERATION_NOT_FOUND' });
    expect((await list()).result).toEqual([]);
    endpoint.close();
    use(bind());
    const final = await until(id, 'cancelled');
    expect(final.terminationConfirmed).toBe(true);
    expect((await list()).result).toEqual([final]);
});

test('a long approval does not block status or cancellation and a late decision cannot launch', async () => {
    jest.useFakeTimers();
    let answer;
    confirm.mockImplementation(
        () =>
            new Promise((resolve) => {
                answer = resolve;
            }),
    );
    const { operationId: id } = (await start({ primary: { ...once, elevated: true }, reuseElevation: true })).result;
    await jest.advanceTimersByTimeAsync(16000);
    expect(await status(id)).toMatchObject({ result: { phase: 'authorizing', elapsedMs: 16000 } });
    await cancel(id);
    await jest.advanceTimersByTimeAsync(1);
    answer(true);
    expect(await status(id)).toMatchObject({ result: { phase: 'cancelled', authorization: 'denied' } });
    expect(approval).not.toHaveBeenCalled();
});

test('validates the entire fixed plan and reports the specific rejected field without private context', async () => {
    const bad = { ...once, cwd: '/outside' };
    expect(await start({ primary: once, cleanup: [bad] })).toMatchObject({
        code: 'SCOPE_VIOLATION',
        reason: 'CWD_OUTSIDE_ALLOWED_ROOTS',
    });
    expect(await start({ primary: { ...once, command: '/not/authorized' } })).toMatchObject({
        code: 'SCOPE_VIOLATION',
        reason: 'COMMAND_NOT_ALLOWLISTED',
    });
    scope(false);
    expect(await start({ primary: { ...once, elevated: true }, reuseElevation: true })).toMatchObject({
        code: 'ACCESS_DENIED',
    });
    scope();
    currentGrants = grants.filter((item) => item !== 'system.process.session.elevated');
    expect(await start({ primary: { ...once, elevated: true }, reuseElevation: true })).toMatchObject({
        code: 'CAPABILITY_DENIED',
    });
    expect(confirm).not.toHaveBeenCalled();
    expect((await list()).result).toEqual([]);
});

test('expires readiness independently of an unlimited service lifetime', async () => {
    const { operationId: id } = (await start({ primary: forever, readyWhen: 'missing', timeouts: { readiness: 80 } }))
        .result;
    expect(await until(id, 'failed')).toMatchObject({
        failure: { stage: 'readiness', code: 'READINESS_TIMEOUT' },
        terminationConfirmed: true,
    });
});

test('revocation while awaiting consent prevents the approved command', async () => {
    confirm.mockImplementation(async () => {
        currentGrants = [];
        return true;
    });
    const { operationId: id } = (await start({ primary: { ...once, elevated: true }, reuseElevation: true })).result;
    expect(await until(id, 'failed')).toMatchObject({ failure: { code: 'CAPABILITY_DENIED' } });
    expect(approval).not.toHaveBeenCalled();
});

test('correlated replies isolate a late timeout while another request remains responsive', async () => {
    jest.useFakeTimers();
    const worker = Object.assign(new EventEmitter(), { __correlatedUi: true, postMessage: jest.fn() });
    const ask = (handler) => requestPluginUiMessage(worker, 'plugin', 'worker', { handler }, { timeoutMs: 50 });
    const slow = ask('slow'),
        quick = ask('quick');
    await jest.advanceTimersByTimeAsync(1);
    const reply = (i, response) =>
        worker.emit('message', {
            type: 'UI_MESSAGE',
            requestId: worker.postMessage.mock.calls[i][0].requestId,
            response,
        });
    reply(1, 'quick');
    expect(await quick).toBe('quick');
    await jest.advanceTimersByTimeAsync(51);
    expect(await slow).toMatchObject({ code: 'PLUGIN_BACKEND_TIMEOUT' });
    const next = ask('status');
    await jest.advanceTimersByTimeAsync(1);
    reply(0, 'stale');
    reply(2, 'status');
    expect(await next).toBe('status');
    expect(worker.listenerCount('message')).toBe(0);
});

(['darwin', 'linux'].includes(process.platform) ? test : test.skip)(
    'POSIX supervisor protocol runs fixed slots under one simulated OS approval without sudo',
    async () => {
        const launch = jest.fn((args) => spawn(args[0], args.slice(1), { stdio: ['ignore', 'ignore', 'pipe'] }));
        approval.mockImplementation((entries, prompt, signal) => openPosixApproval(entries, prompt, signal, launch));
        const admin = (step) => ({ ...step, elevated: true });
        const { operationId: id } = (
            await start({
                primary: admin(forever),
                readyWhen: 'Ready!',
                reuseElevation: true,
                setup: [admin(once), admin(once), admin(once), admin(once)],
                cleanup: [
                    { ...admin(command('process.exit(2)')), ifSetupSucceeded: 0, ignoreNonzeroExit: true },
                    { ...admin(once), ifSetupSucceeded: 1 },
                    admin(once),
                    admin(once),
                ],
            })
        ).result;
        await until(id, 'running');
        await stop(id);
        const final = await until(id, 'stopped');
        expect(final.authorization).toBe('released');
        expect(final.steps.filter((step) => step.stage === 'cleanup').map((step) => step.outcome)).toEqual([
            'ignored',
            'succeeded',
            'succeeded',
            'succeeded',
        ]);
        expect(launch).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(confirm.mock.calls)).not.toContain('process.exitCode');
        expect(JSON.stringify(launch.mock.calls)).not.toContain('process.exitCode');
        const again = await start({ primary: admin(once), reuseElevation: true });
        await until(again.result.operationId, 'exited');
        expect(launch).toHaveBeenCalledTimes(2);
        expect(confirm).toHaveBeenCalledTimes(2);
    },
    15000,
);

test('timeout during approval leaves no process and settles a pending output stream', async () => {
    confirm.mockImplementation(() => new Promise(() => {}));
    const { operationId: id, session } = (
        await start({
            primary: { ...once, elevated: true },
            reuseElevation: true,
            output: true,
            timeouts: { approval: 700 },
        })
    ).result;
    const final = await until(id, 'failed');
    expect(final).toMatchObject({ failure: { code: 'APPROVAL_TIMEOUT' }, authorization: 'denied', retrySafe: true });
    expect(await session.exited).toMatchObject({ exitCode: null, reason: 'stopped' });
    expect(approval).not.toHaveBeenCalled();
});

test('unexpected service exit still runs both finalizers and retains the original failure', async () => {
    const { operationId: id } = (
        await start({
            primary: command('setTimeout(()=>process.exit(13),50)'),
            cleanup: [once, once],
        })
    ).result;
    const final = await until(id, 'failed');
    expect(final.failure).toMatchObject({ stage: 'runtime', code: 'NONZERO_EXIT', exitCode: 13 });
    expect(final.steps.filter((s) => s.stage === 'cleanup').map((s) => s.outcome)).toEqual(['succeeded', 'succeeded']);
});

test('shutdown after worker loss runs cleanup before releasing approval, even without a subscriber', async () => {
    const release = jest.fn(async () => {
        throw Object.assign(new Error('private'), { code: 'RELEASE_FAILED' });
    });
    const launch = jest.fn(() => spawn(process.execPath, forever.args));
    approval.mockResolvedValue({ launch, release });
    const { operationId: id } = (
        await start({
            primary: { ...forever, elevated: true },
            reuseElevation: true,
            readyWhen: 'Ready!',
            setup: [once],
            cleanup: [{ ...once, ifSetupSucceeded: 0 }, once],
        })
    ).result;
    await until(id, 'running');
    endpoint.close();
    use(bind());
    const final = await until(id, 'failed');
    expect(final).toMatchObject({
        releaseFailure: { code: 'RELEASE_FAILED' },
        authorization: 'release-failed',
        retrySafe: false,
    });
    expect(final.steps.slice(-3).map((s) => s.stage)).toEqual(['cleanup', 'cleanup', 'release']);
    expect(release).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(audit.mock.calls)).not.toContain('private');
});

test('revoking an active grant stops the service and bars further unauthorized commands', async () => {
    const release = jest.fn(async () => {});
    const launch = jest.fn(() => spawn(process.execPath, forever.args));
    approval.mockResolvedValue({ launch, release });
    const { operationId: id } = (
        await start({
            primary: { ...forever, elevated: true },
            reuseElevation: true,
            readyWhen: 'Ready!',
            cleanup: [{ ...once, elevated: true }],
        })
    ).result;
    await until(id, 'running');
    scope(false);
    const final = await until(id, 'failed');
    expect(final).toMatchObject({ authorization: 'revoked', retrySafe: false, terminationConfirmed: true });
    expect(final.cleanupFailures).toMatchObject([{ code: 'ACCESS_DENIED' }]);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
});

test('unavailable reuse fails before prompting and never retries per command', async () => {
    const unsupported = createScopedProcessBroker({ openApproval: null });
    const worker = unsupported.bind({ pluginId: 'demo', isCurrent: () => true, getGrants: () => grants, confirm });
    use(worker);
    expect(await start({ primary: { ...once, elevated: true }, reuseElevation: true })).toMatchObject({
        code: 'HOST_UNSUPPORTED',
    });
    expect(confirm).not.toHaveBeenCalled();
    await unsupported.close();
});

(['darwin', 'linux'].includes(process.platform) ? test : test.skip)(
    'a released approval cannot replay a command or execute a non-elevated slot',
    async () => {
        const launcher = (args) => spawn(args[0], args.slice(1), { stdio: ['ignore', 'ignore', 'pipe'] });
        const ticket = await openPosixApproval(
            [
                { plan: once, elevated: true },
                { plan: once, elevated: false },
            ],
            'Test',
            new AbortController().signal,
            launcher,
        );
        try {
            const child = ticket.launch(0);
            await new Promise((resolve, reject) => {
                child.once('close', resolve);
                child.once('error', reject);
            });
            expect(() => ticket.launch(0)).toThrow();
            expect(() => ticket.launch(1)).toThrow();
            expect(() => ticket.launch(2)).toThrow();
        } finally {
            await ticket.release();
        }
        expect(() => ticket.launch(0)).toThrow();
    },
);

test('unconfirmed termination blocks a second launch and still attempts release', async () => {
    const child = Object.assign(new EventEmitter(), { kill: jest.fn() });
    const release = jest.fn(async () => {});
    approval.mockResolvedValue({
        launch: () => {
            setImmediate(() => child.emit('spawn'));
            return child;
        },
        release,
    });
    const plan = { primary: { ...once, elevated: true }, reuseElevation: true, timeouts: { stop: 60 } };
    const { operationId: id } = (await start(plan)).result;
    await until(id, 'running');
    await stop(id);
    expect(await until(id, 'failed')).toMatchObject({
        terminationConfirmed: false,
        orphaned: true,
        retrySafe: false,
        stopFailure: { code: 'STOP_TIMEOUT' },
    });
    expect(child.kill.mock.calls).toEqual([['SIGTERM'], ['SIGKILL']]);
    expect(release).toHaveBeenCalledTimes(1);
    expect(await start(plan)).toMatchObject({ code: 'OPERATION_CONFLICT' });
});

test('a stuck release is bounded and cannot silently become reusable', async () => {
    const abort = jest.fn();
    approval.mockResolvedValue({
        launch: () => spawn(process.execPath, once.args),
        release: () => new Promise(() => {}),
        abort,
    });
    const { operationId: id } = (
        await start({
            primary: { ...once, elevated: true },
            reuseElevation: true,
            timeouts: { release: 60 },
        })
    ).result;
    expect(await until(id, 'failed')).toMatchObject({
        authorization: 'release-failed',
        retrySafe: false,
        releaseFailure: { code: 'RELEASE_TIMEOUT' },
    });
    expect(abort).toHaveBeenCalledTimes(1);
});

const posixTest = ['darwin', 'linux'].includes(process.platform) ? test : test.skip;

posixTest(
    'an inherited blocked SIGTERM cannot force an elevated sleep into SIGKILL',
    async () => {
        const launcher = ([perl, ...args]) =>
            spawn(
                perl,
                [
                    '-MPOSIX',
                    '-e',
                    'sigprocmask(SIG_BLOCK, POSIX::SigSet->new(SIGTERM)) or die $!; exec @ARGV or die $!;',
                    '--',
                    perl,
                    ...args,
                ],
                { stdio: ['ignore', 'ignore', 'pipe'] },
            );
        const signals = [];
        approval.mockImplementation(async (entries, prompt, signal) => {
            const ticket = await openPosixApproval(entries, prompt, signal, launcher);
            const launch = ticket.launch;
            ticket.launch = (slot) => {
                const child = launch(slot);
                const send = child.kill;
                child.kill = (name) => {
                    signals.push(name);
                    return send(name);
                };
                return child;
            };
            return ticket;
        });
        setHostSharedProcessScopes([
            {
                scope: 'fixture',
                allowedExecutables: ['/bin/sleep'],
                allowedCwdRoots: [os.tmpdir()],
                reuseElevation: true,
                requireConfirmation: false,
            },
        ]);
        const { operationId: id } = (
            await start({
                primary: { scopeId: 'fixture', command: '/bin/sleep', args: ['10'], cwd: os.tmpdir(), elevated: true },
                reuseElevation: true,
                timeouts: { stop: 1600 },
            })
        ).result;
        await until(id, 'running');
        await Promise.all([stop(id), stop(id)]);
        const final = await until(id, 'stopped');
        expect(signals).toEqual(['SIGTERM']);
        expect(final).toMatchObject({ signal: 'SIGTERM', terminationConfirmed: true, authorization: 'released' });
        expect(audit).toHaveBeenCalledWith(expect.objectContaining({ operationId: id, inheritedTermBlocked: true }));
    },
    10000,
);

test('a cooperative process has time to finish cleanup after the first second of the stop budget', async () => {
    const child = Object.assign(new EventEmitter(), {
        kill: jest.fn((signal) => {
            if (signal === 'SIGTERM') setTimeout(() => child.emit('close', 0, null), 1300);
            else child.emit('close', null, signal);
        }),
    });
    approval.mockResolvedValue({
        launch() {
            setImmediate(() => child.emit('spawn'));
            return child;
        },
        release: async () => {},
    });
    const { operationId: id } = (await start({ primary: { ...once, elevated: true }, reuseElevation: true })).result;
    await until(id, 'running');
    await stop(id);
    const final = await until(id, 'stopped');
    expect(child.kill.mock.calls).toEqual([['SIGTERM']]);
    expect(final).toMatchObject({ exitCode: 0, signal: null, retrySafe: true });
});

posixTest('release completes after helper acknowledgement and EOF even when the launcher lingers', async () => {
    const launcher = ([perl, ...args]) => {
        const child = spawn(perl, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        // Deliberately withhold the wrapper's close event.
        return Object.assign(new EventEmitter(), { stderr: child.stderr, kill: () => child.kill() });
    };
    const ticket = await openPosixApproval(
        [{ plan: once, elevated: true }],
        'Test',
        new AbortController().signal,
        launcher,
    );
    await ticket.release();
    expect(() => ticket.launch(0)).toThrow();
});

posixTest('a successful launcher exit cannot substitute for a missing release acknowledgement', async () => {
    const launcher = ([perl, flag, program, ...args]) =>
        spawn(perl, [flag, program.replace('print $socket "RELEASED\\n";', ''), ...args], {
            stdio: ['ignore', 'ignore', 'pipe'],
        });
    const ticket = await openPosixApproval(
        [{ plan: once, elevated: true }],
        'Test',
        new AbortController().signal,
        launcher,
    );
    await expect(ticket.release()).rejects.toMatchObject({ code: 'RELEASE_FAILED' });
});
