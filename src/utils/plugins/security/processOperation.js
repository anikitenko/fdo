import { ensure } from '../../hostServices/contracts.cjs';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { ScopedProcessError } from '@anikitenko/fdo-sdk';
import { launchElevated } from './elevatedProcess';
import { fault } from './processOperationPlan';

const deferred = () => {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });
    return { promise, resolve };
};
const elapsed = (start) => Math.max(0, Date.now() - start);
const safeIssue = (stage, error, fields = {}) => {
    const { code, reason } = new ScopedProcessError(error?.code || 'UNAVAILABLE', error);
    return { stage, code, ...(reason ? { reason } : {}), ...fields };
};

async function bounded(work, ms, code, signal) {
    if (signal?.aborted) throw signal.reason;
    let timer, cancel;
    try {
        return await Promise.race([
            work,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(fault(code)), Math.max(1, ms));
                cancel = () => reject(signal.reason);
                signal?.addEventListener('abort', cancel, { once: true });
            }),
        ]);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
    }
}

// Recognize complete lines before applying output queue limits. Keep bounded
// suffixes independently so a marker can span packets but never streams.
function readiness(marker, ready) {
    if (!marker) return undefined;
    const streams = {};
    return (stream, chunk) => {
        const state = (streams[stream] ||= { decoder: new StringDecoder('utf8'), tail: '', matched: false });
        const parts = state.decoder.write(Buffer.from(chunk)).split('\n');
        for (const [i, part] of parts.entries()) {
            const text = state.tail + part;
            state.matched ||= text.includes(marker);
            if (i < parts.length - 1) {
                if (state.matched) ready.resolve();
                state.matched = false;
                state.tail = '';
            } else state.tail = text.slice(-marker.length);
        }
    };
}

export function createOperation(operationId, spec, context, createSession) {
    const { limits, entries, primary, elevated, reuseElevation } = spec;
    const created = Date.now();
    const sessionId = spec.output ? randomUUID() : undefined;
    const ready = deferred(),
        end = deferred();
    const controller = new AbortController();
    const succeeded = new Set();
    const state = {
        operationId,
        phase: 'accepted',
        revision: 0,
        steps: [],
        cleanupFailures: [],
        authorization: elevated ? 'pending' : 'not-required',
        retrySafe: false,
        orphaned: false,
    };
    let finishedAt,
        target,
        ticket,
        cause,
        pendingRead,
        approved = false,
        subscribed = !!sessionId,
        watchdog;
    const snapshot = () => structuredClone({ ...state, elapsedMs: Math.max(0, (finishedAt ?? Date.now()) - created) });
    function change(phase, stepIndex) {
        state.phase = phase;
        state.revision++;
        if (stepIndex === undefined) delete state.stepIndex;
        else state.stepIndex = stepIndex;
        context.log('operation', {
            operationId,
            phase,
            revision: state.revision,
            elapsedMs: elapsed(created),
            ...(stepIndex === undefined ? {} : { stepIndex }),
            ...(state.failure ? { failure: state.failure } : {}),
        });
    }
    function record(stage, start, outcome, fields = {}) {
        state.steps.push({ stage, elapsedMs: elapsed(start), outcome, ...fields });
        state.revision++;
    }
    function interrupt(why, error = fault('CANCELLED')) {
        if (cause || finishedAt) return;
        cause = why;
        controller.abort(error);
        end.resolve();
    }
    const verifyAll = () => {
        const grants = context.getGrants();
        for (const entry of entries) entry.verify(grants);
    };
    function launch(entry, onClose, capture) {
        if (entry.stage !== 'cleanup' && !context.current()) throw fault('WORKER_LOST');
        entry.verify();
        const elevate = !entry.elevated
            ? undefined
            : () =>
                  ticket
                      ? ticket.launch(entry.slot)
                      : launchElevated(
                            entry.plan,
                            'FDO plugin ' +
                                context.pluginId +
                                ' requests administrator access to run ' +
                                entry.plan.command +
                                (spec.explanation ? '\nPlugin explanation: ' + spec.explanation : ''),
                            entry.verify,
                        );
        return createSession(
            entry.plan,
            (entry === primary && sessionId) || randomUUID(),
            entry === primary && subscribed,
            onClose,
            elevate,
            {
                capture,
                stopMs: limits.stop,
                onStopTimeout: entry === primary ? end.resolve : undefined,
                onStopSignal: (signal) => context.log('stop-signal', {
                    operationId, signal, stage: entry === primary ? 'stop' : entry.stage,
                    ...(entry === primary ? {} : {stepIndex: entry.index}),
                }),
            },
        );
    }
    async function runSteps(stage, steps) {
        const cleanup = stage === 'cleanup';
        const deadline = Date.now() + limits[stage];
        for (const entry of steps) {
            const { index: stepIndex, ifSetupSucceeded, ignoreNonzeroExit } = entry;
            const since = Date.now();
            if (!cleanup && cause) break;
            if (ifSetupSucceeded !== undefined && !succeeded.has(ifSetupSucceeded)) {
                record(stage, since, 'skipped', { stepIndex });
                continue;
            }
            change(stage, stepIndex);
            let child, result;
            if (
                cleanup &&
                since >= deadline &&
                state.cleanupFailures.some((issue) => issue.code === 'CLEANUP_TIMEOUT')
            ) {
                record(stage, since, 'skipped', { stepIndex });
                continue;
            }
            const closed = deferred();
            try {
                if (since >= deadline) throw fault(cleanup ? 'CLEANUP_TIMEOUT' : 'SETUP_TIMEOUT');
                const signal = cleanup ? undefined : controller.signal;
                child = launch(entry, (value) => closed.resolve(value));
                result = await bounded(
                    child.started.then(() => closed.promise),
                    deadline - since,
                    cleanup ? 'CLEANUP_TIMEOUT' : 'SETUP_TIMEOUT',
                    signal,
                );
                if (result.reason === 'timeout') throw fault('TIMEOUT');
                if (result.signal) throw fault('SIGNALLED');
                if (result.exitCode === null) {
                    if (!child.spawnFailed) state.orphaned = true;
                    throw fault(child.spawnFailed ? 'PROCESS_SPAWN_FAILED' : 'TERMINATION_UNCONFIRMED');
                }
                if (result.exitCode !== 0 && !ignoreNonzeroExit) throw fault('NONZERO_EXIT');
                if (!cleanup) succeeded.add(stepIndex);
                record(stage, since, result.exitCode ? 'ignored' : 'succeeded', {
                    stepIndex,
                    exitCode: result.exitCode,
                });
            } catch (error) {
                if (child) {
                    result = child.result || (await child.stop('stopped'));
                    if (!result || (!child.spawnFailed && result.exitCode === null && !result.signal)) {
                        state.orphaned = true;
                        state.stopFailure ||= safeIssue(
                            'stop',
                            fault(result ? 'TERMINATION_UNCONFIRMED' : 'STOP_TIMEOUT'),
                        );
                    }
                    // A setup command may commit immediately before cancellation.
                    if (!cleanup && result?.exitCode === 0 && !result.signal) succeeded.add(stepIndex);
                }
                const issue = safeIssue(stage, error, {
                    stepIndex,
                    elapsedMs: elapsed(since),
                    ...(result ? { exitCode: result.exitCode, signal: result.signal } : {}),
                });
                record(stage, since, issue.code === 'CANCELLED' ? 'cancelled' : 'failed', issue);
                if (cleanup) state.cleanupFailures.push(issue);
                else {
                    if (!cause || cause === 'revoked') state.failure ||= issue;
                    break;
                }
            }
        }
    }
    async function activate() {
        let stage = 'approval',
            since = Date.now();
        try {
            controller.signal.throwIfAborted();
            if (spec.needsConfirmation) {
                change('authorizing');
                const permit = await bounded(
                    Promise.resolve(
                        context.confirm({
                            title: 'Review scoped process operation',
                            message: 'Allow this fixed set of commands?',
                            detail: spec.detail,
                        }),
                    ),
                    limits.approval,
                    'APPROVAL_TIMEOUT',
                    controller.signal,
                );
                if (permit !== true) throw fault('CANCELLED');
                verifyAll();
                controller.signal.throwIfAborted();
                if (reuseElevation) {
                    if (elapsed(since) >= limits.approval) throw fault('APPROVAL_TIMEOUT');
                    const opening = context.openApproval(
                        entries,
                        'FDO plugin ' +
                            context.pluginId +
                            ' requests approval for one operation.' +
                            (spec.explanation ? '\n' + spec.explanation : ''),
                        controller.signal,
                    );
                    ticket = await bounded(
                        opening,
                        limits.approval - elapsed(since),
                        'APPROVAL_TIMEOUT',
                        controller.signal,
                    );
                    if (typeof ticket.inheritedTermBlocked === 'boolean') {
                        context.log('supervisor-ready', { operationId, inheritedTermBlocked: ticket.inheritedTermBlocked });
                    }
                    state.authorization = 'active';
                }
                verifyAll();
                record(stage, since, 'succeeded');
            }
            approved = true;
            controller.signal.throwIfAborted();
            stage = 'start';
            since = Date.now();
            change('starting');
            target = launch(primary, () => end.resolve(), readiness(spec.readyWhen, ready));

            await bounded(
                target.started,
                primary.elevated && !ticket ? limits.approval : limits.start,
                primary.elevated && !ticket ? 'APPROVAL_TIMEOUT' : 'START_TIMEOUT',
                controller.signal,
            );
            if (elevated) state.authorization = 'active';
            record(stage, since, 'succeeded');
            if (spec.readyWhen) {
                stage = 'readiness';
                since = Date.now();
                change('waiting-ready');
                await bounded(
                    Promise.race([
                        ready.promise,
                        end.promise.then(() => {
                            throw fault('UNEXPECTED_EXIT');
                        }),
                    ]),
                    limits.readiness,
                    'READINESS_TIMEOUT',
                    controller.signal,
                );
                record(stage, since, 'succeeded');
            }
            if (!cause && !target.closed) {
                if (spec.setup.length) {
                    // An exit during setup must interrupt the in-flight command.
                    end.promise.then(() => {
                        if (state.phase === 'setup') interrupt('exit', fault('UNEXPECTED_EXIT'));
                    });
                    await runSteps('setup', spec.setup);
                }
                if (!cause && !state.failure && !target.closed) {
                    change('running');
                    await end.promise;
                }
            }
        } catch (error) {
            const issue = safeIssue(stage, error, { elapsedMs: elapsed(since) });
            if (issue.code === 'CANCELLED') cause ||= 'cancel';
            else if (!cause || cause === 'revoked') state.failure ||= issue;
            record(stage, since, issue.code === 'CANCELLED' ? 'cancelled' : 'failed', issue);
        }
    }
    async function stopAndClean() {
        if (!controller.signal.aborted) controller.abort(fault('CANCELLED'));
        if (target) {
            const since = Date.now(),
                natural = target.closed && (!cause || cause === 'exit');
            change('stopping');
            const result = target.result || (await target.stop('stopped'));
            if (result) {
                const { exitCode, signal } = result;
                Object.assign(state, { exitCode, signal });
                const unconfirmed = exitCode === null && signal === null && !target.spawnFailed;
                if (unconfirmed) state.stopFailure = safeIssue('stop', fault('TERMINATION_UNCONFIRMED'));
                const code = target.spawnFailed
                    ? state.failure?.code || 'PROCESS_SPAWN_FAILED'
                    : result.reason === 'timeout'
                      ? 'TIMEOUT'
                      : cause === 'exit'
                        ? 'UNEXPECTED_EXIT'
                        : signal
                          ? 'SIGNALLED'
                          : exitCode
                            ? 'NONZERO_EXIT'
                            : null;
                if (natural && code) state.failure ||= { stage: 'runtime', code, exitCode, signal };
                record(
                    natural ? 'runtime' : 'stop',
                    natural ? target.spawnTime || since : since,
                    (natural && code) || unconfirmed ? 'failed' : 'succeeded',
                    natural
                        ? { exitCode, signal, ...(code ? { code } : {}) }
                        : unconfirmed
                          ? { code: 'TERMINATION_UNCONFIRMED' }
                          : {},
                );
            } else {
                state.stopFailure = { stage: 'stop', code: 'STOP_TIMEOUT', elapsedMs: elapsed(since) };
                record('stop', since, 'failed', state.stopFailure);
            }
            if (state.stopFailure) state.orphaned = true;
            if (approved && target.spawnTime) await runSteps('cleanup', spec.cleanup);
        }
    }
    async function finish() {
        try {
            await stopAndClean();
        } catch (error) {
            state.orphaned = true;
            state.stopFailure = safeIssue('stop', error);
        }
        if (ticket) {
            const since = Date.now();
            change('releasing');
            try {
                await bounded(ticket.release(), limits.release, 'RELEASE_TIMEOUT');
                state.authorization = 'released';
                record('release', since, 'succeeded');
            } catch (error) {
                ticket.abort?.();
                state.authorization = 'release-failed';
                state.releaseFailure = safeIssue('release', error);
                record('release', since, 'failed', state.releaseFailure);
            }
        } else if (elevated) state.authorization = target?.spawnTime ? 'released' : 'denied';
        if (cause === 'revoked' && elevated && !state.releaseFailure) state.authorization = 'revoked';
        if (state.failure?.code === 'APPROVAL_EXPIRED' && !state.releaseFailure) state.authorization = 'expired';
        state.terminationConfirmed = !state.orphaned;
        state.failure ||= state.stopFailure || state.cleanupFailures[0] || state.releaseFailure;
        if (!state.failure) delete state.failure;
        state.retrySafe =
            !state.orphaned && !state.stopFailure && !state.cleanupFailures.length && !state.releaseFailure;
        finishedAt = Date.now();
        change(state.failure ? 'failed' : cause === 'stop' ? 'stopped' : cause ? 'cancelled' : 'exited');
        context.log('outcome', snapshot());
    }
    const run = async () => {
        watchdog = setInterval(() => {
            if (!context.current()) return interrupt('unload');
            try {
                verifyAll();
            } catch (error) {
                state.failure ||= safeIssue('runtime', error);
                interrupt('revoked', error);
            }
        }, 1000);
        try {
            await activate();
        } finally {
            clearInterval(watchdog);
            try {
                await finish();
            } finally {
                // An unacknowledged event stream must never keep the command plan alive.
                ticket = undefined;
                for (const entry of entries) {
                    entry.plan.args.length = 0;
                    entry.verify = undefined;
                }
            }
        }
    };
    return {
        sessionId,
        snapshot,
        interrupt,
        run,
        get finishedAt() {
            return finishedAt;
        },
        async stream(action) {
            if (action === 'process.unsubscribe') {
                subscribed = false;
                target?.unsubscribe();
                return {};
            }
            if (action === 'process.stop') interrupt('stop');
            if (!target && !finishedAt) {
                ensure(action !== 'process.ack');
                if (action !== 'process.stop') {
                    ensure(action === 'process.next' || action === 'process.exited');
                    // Share a short poll while OS consent is pending. Do not tie a worker
                    // transport request to the (potentially much longer) approval deadline.
                    pendingRead ||= new Promise((resolve) => setTimeout(resolve, 500)).finally(() => {
                        pendingRead = undefined;
                    });
                    await pendingRead;
                    ensure(context.current(), 'SESSION_NOT_FOUND');
                    if (!target && !finishedAt) return { pending: true };
                }
            }
            const session = target;
            const result = { sessionId, reason: 'stopped', exitCode: null, signal: null };
            if (action === 'process.ack') {
                ensure(!session || session.closed);
                session?.unsubscribe();
                return {};
            }
            if (action === 'process.stop') {
                const terminal = session ? await session.stop('stopped') : result;
                ensure(terminal, 'PROCESS_STOP_FAILED');
                return { ok: true, result: terminal };
            }
            ensure(action === 'process.next' || action === 'process.exited');
            if (session) return session.read(action === 'process.exited', context.current);
            return action === 'process.exited' ? { result } : { event: { type: 'terminal', sessionId, result } };
        },
    };
}
