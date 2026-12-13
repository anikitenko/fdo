import {operationRegistry} from './processOperationBroker';
import {openProcessApproval} from './processApproval';
import {launchElevated} from './elevatedProcess';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {validateHostPrivilegedActionRequest} from '@anikitenko/fdo-sdk';
import {buildProcessExecutionPlan, buildScopedProcessEnvironment, validateProcessExecutionPlan} from './hostPrivilegedActions';
import {getHostProcessScopePolicy} from './privilegedProcessScopeRegistry';
import {ScopedProcessQueue} from './scopedProcessQueue.cjs';
import {ensure, failure, record} from '../../hostServices/contracts.cjs';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
const success = (correlationId, result) => ({ok: true, correlationId, result});
const denied = (code, correlationId) => ({
    ok: false, correlationId, code, error: `Scoped process request failed (${code}).`,
});

function createSession(plan, sessionId, output, onClose, elevate, {capture: observe, stopMs = 2000, onStopTimeout, onStopSignal} = {}) {
    const queue = new ScopedProcessQueue();
    const environment = buildScopedProcessEnvironment(plan.env, plan.allowedEnvKeys);
    if (plan.scope === 'git') {
        environment.GIT_TERMINAL_PROMPT = '0';
        environment.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes';
    }
    const child = elevate ? elevate() : spawn(plan.command, plan.args, {
        cwd: plan.cwd, env: environment, shell: false, stdio: 'pipe',
    });
    let subscribed = output, reason, result, stopFailed = false, stopping;
    let spawnTime, spawnFailed = false;
    let timeout, escalation, deadline, reading = false, closed = false;
    const waiters = new Set();
    const sequence = {stdout: 0, stderr: 0};
    const wake = () => {for (const done of [...waiters]) done();};
    const wait = () => new Promise(resolve => {
        const done = () => {clearTimeout(timer); waiters.delete(done); resolve();};
        const timer = setTimeout(done, 25000);
        waiters.add(done);
    });
    let resolveStop, exited = false;
    function stop(why) {
        if (result) return Promise.resolve(result);
        if (stopping) return stopping;
        reason ||= why;
        clearTimeout(timeout);
        stopping = new Promise(resolve => {resolveStop = resolve;});
        const kill = signal => {
            // After exit only stream draining remains. Never signal a departed child.
            if (exited || closed) return;
            onStopSignal?.(signal);
            try {child.kill(signal);} catch { /* Confirmation comes only from close. */ }
        };
        // Give the child the requested stop budget minus a bounded window for
        // confirming a last-resort kill. Short budgets still split evenly.
        const graceMs = stopMs - Math.min(1000, Math.ceil(stopMs / 2));
        if (!exited) escalation = setTimeout(() => kill('SIGKILL'), graceMs);
        deadline = setTimeout(() => {stopFailed = true; resolveStop(null); wake(); onStopTimeout?.();}, stopMs);
        kill('SIGTERM');
        return stopping;
    }
    const capture = stream => chunk => {
        observe?.(stream, chunk);
        if (!subscribed) return;
        const bytes = Buffer.from(chunk);
        for (let offset = 0; offset < bytes.length; offset += 32768) {
            queue.push({type: 'output', sessionId, stream, sequence: sequence[stream]++,
                data: Buffer.from(bytes.subarray(offset, offset + 32768))});
        }
        wake();
    };
    const stdout = capture('stdout'), stderr = capture('stderr');
    const onExit = () => {
        exited = true;
        clearTimeout(escalation);
        reason ||= 'exited';
    };
    let resolveSpawn, rejectSpawn;
    const started = new Promise((resolve, reject) => {resolveSpawn = resolve; rejectSpawn = reject;});
    const onSpawn = () => {
        spawnTime = Date.now();
        if (plan.timeoutMs > 0 && !stopping) timeout = setTimeout(() => {void stop('timeout');}, plan.timeoutMs);
        resolveSpawn();
    };
    const onError = error => {
        spawnFailed = !spawnTime;
        rejectSpawn(failure(elevate ? error?.code : error?.code === 'ENOENT' ? 'PROCESS_SPAWN_ENOENT'
        : ['EPERM', 'EACCES'].includes(error?.code) ? 'PROCESS_SPAWN_PERMISSION_DENIED' : 'PROCESS_SPAWN_FAILED'));
    };
    const onChildClose = (exitCode, signal) => {
        closed = true;
        clearTimeout(timeout); clearTimeout(escalation); clearTimeout(deadline);
        child.stdout?.removeListener('data', stdout); child.stderr?.removeListener('data', stderr);
        child.stdin?.removeListener('error', ignoreInputError);
        child.removeListener('spawn', onSpawn); child.removeListener('error', onError);
        child.removeListener('exit', onExit); child.removeListener('close', onChildClose);
        result = {sessionId, reason: reason || 'exited',
            exitCode: Number.isInteger(exitCode) ? exitCode : null, signal: typeof signal === 'string' ? signal : null};
        if (subscribed) queue.push({type: 'terminal', sessionId, result});
        resolveStop?.(result); wake(); onClose(result);
    };
    const ignoreInputError = () => {};
    child.stdout?.on('data', stdout); child.stderr?.on('data', stderr);
    child.stdin?.on('error', ignoreInputError);
    child.once('spawn', onSpawn); child.on('error', onError);
    child.once('exit', onExit); child.once('close', onChildClose);
    child.stdin?.end(plan.input, 'utf8');
    return {
        started,
        get result() {return result;},
        get spawnTime() {return spawnTime;},
        get spawnFailed() {return spawnFailed;},
        get closed() {return closed;},
        stop,
        unsubscribe() {subscribed = false; queue.clear(); wake();},
        async read(terminalOnly, isCurrent) {
            ensure(!reading, 'BACKPRESSURE');
            reading = true;
            try {
                const poll = () => {
                    ensure(isCurrent(), 'SESSION_NOT_FOUND');
                    if (!terminalOnly && !subscribed) return {unsubscribed: true};
                    if (terminalOnly && result) return {result};
                    const event = !terminalOnly && queue.shift();
                    if (event) return {event};
                    ensure(!stopFailed, 'PROCESS_STOP_FAILED');
                    return null;
                };
                const ready = poll();
                if (ready) return ready;
                await wait();
                return poll() || {pending: true};
            } finally {reading = false;}
        },
        revoke() {subscribed = false; queue.clear(); wake(); return stop('unloaded');},
    };
}

export function createScopedProcessBroker({openApproval = openProcessApproval} = {}) {
    const live = new Set();
    const owners = new Set();
    const registry = operationRegistry(createSession, openApproval, live);
    return {
        bind({pluginId, installation, sessionId, isCurrent, getGrants, confirm, audit = () => {}}) {
            let closed = false;
            const opening = new Set();
            const sessions = new Map(), cached = new Map(), approvals = new Set();
            owners.add(close);
            const current = () => !closed && isCurrent();
            const log = (event, fields = {}) => {
                try {audit({action: 'system.process.start', event, sessionId, ...fields});} catch { /* Audit storage cannot own child cleanup. */ }
            };
            const operations = registry.bind({pluginId,installation,current,getGrants,confirm,log});
            const prune = () => {
                for (const [id, item] of cached) {
                    if (cached.size <= 128 && Date.now() - item.at < 300000) break;
                    cached.delete(id); sessions.delete(id);
                }
            };
            const authorize = value => {
                ensure(current(), 'UNAVAILABLE');
                const grants = getGrants();
                ensure(['system.process.start', 'system.process.exec', `system.process.scope.${value.scopeId}`]
                    .every(capability => grants.includes(capability)), 'CAPABILITY_DENIED');
                if (value.elevated) ensure(grants.includes('system.process.start.elevated'), 'CAPABILITY_DENIED');
                const policy = getHostProcessScopePolicy(value.scopeId, {pluginId});
                ensure(policy, 'SCOPE_DENIED');
                const plan = buildProcessExecutionPlan({...value.payload, scope: value.scopeId}, policy);
                // Exec defaults to the scope ceiling. Sessions opt into a runtime limit.
                if (value.payload.timeoutMs === undefined) plan.timeoutMs = 0;
                const violation = validateProcessExecutionPlan(plan, policy);
                if (violation?.reason === 'CWD_OUTSIDE_ALLOWED_ROOTS') {
                    // Never include command arguments, host paths or environment data in the trace.
                    throw Object.assign(failure('SCOPE_VIOLATION'), {reason: violation.reason,
                        scopeId: value.scopeId, inheritedCwd: !value.payload.cwd});
                }
                if (violation) throw Object.assign(failure('SCOPE_VIOLATION'),{reason:violation.reason});
                if (value.elevated) {
                    ensure(policy.allowedExecutables.includes(value.payload.command), 'SCOPE_VIOLATION');
                }
                return {plan, policy};
            };
            async function start(value) {
                const correlationId = validId(value?.correlationId) ? value.correlationId : randomUUID();
                let reservation;
                try {
                    record(value, ['scopeId', 'payload', 'output', 'elevated', 'elevationMessage', 'correlationId'], ['scopeId', 'payload']);
                    ensure(value.elevated === undefined || typeof value.elevated === 'boolean');
                    if (value.elevationMessage !== undefined) {
                        ensure(value.elevated === true && typeof value.elevationMessage === 'string'
                            && value.elevationMessage.trim() && value.elevationMessage.length <= 240
                            && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value.elevationMessage));
                    }
                    ensure(value.output === undefined || typeof value.output === 'boolean');
                    ensure(value.correlationId === undefined || validId(value.correlationId));
                    record(value.payload, ['command', 'args', 'cwd', 'env', 'timeoutMs', 'input', 'reason'], ['command']);
                    // Clone only after validation; never keep a caller-owned request across approval.
                    validateHostPrivilegedActionRequest({action: 'system.process.exec', payload: {...value.payload, scope: value.scopeId}});
                    value = JSON.parse(JSON.stringify(value));
                    let {plan, policy} = authorize(value);
                    // Elevated sessions require a supervisor that can terminate the privileged child.
                    if (value.elevated) {
                        ensure(['darwin','linux','win32'].includes(process.platform), 'HOST_UNSUPPORTED');
                        ensure(![plan.command, plan.cwd, ...plan.args].some(part => part.includes('\0')));
                        if (process.platform === 'win32') ensure(/\.exe$/i.test(plan.command), 'SCOPE_VIOLATION');
                        ensure(!Object.keys(plan.env).length, 'SCOPE_VIOLATION');
                    }
                    prune();
                    ensure([...sessions.values()].filter(item => !item.acknowledged).length < 8 && live.size < 64, 'SESSION_LIMIT');
                    reservation = {sessionId: randomUUID()};
                    sessions.set(reservation.sessionId, reservation); live.add(reservation);
                    const approvalIdentity = (plan, policy) => JSON.stringify([value.scopeId, policy, plan.command, plan.timeoutMs]);
                    const approvalKey = approvalIdentity(plan, policy);
                    const duration = plan.timeoutMs ? plan.timeoutMs + 'ms' : 'No runtime limit';
                    const nativePreview = value.elevated && process.platform !== 'darwin';
                    if (nativePreview || (policy.requireConfirmation && !approvals.has(approvalKey))) {
                        let timer, cancel;
                        try {
                            const decision = await Promise.race([
                                Promise.resolve().then(() => current() && confirm(value.elevated ? {
                                    title: 'Confirm Elevated Process Session',
                                    message: 'Allow this plugin to request administrator access?',
                                    detail: 'Plugin: ' + pluginId + '\nExecutable: ' + plan.command + '\nTimeout: ' + duration +
                                        (value.elevationMessage ? '\n\nPlugin explanation: ' + value.elevationMessage : ''),
                                } : {
                                    title: 'Confirm Scoped Process Session',
                                    message: 'Plugin requests a foreground process session.',
                                    detail: `Scope: ${policy.title || 'Host-managed scope'}\nExecutable: ${path.basename(plan.command)}\nTimeout: ${duration}\nControls only the foreground child.`,
                                })),
                                new Promise(resolve => {cancel = () => resolve(false); opening.add(cancel);}),
                                new Promise(resolve => {timer = setTimeout(() => resolve(false), 45000);}),
                            ]);
                            ensure(current(), 'UNAVAILABLE');
                            ensure(decision === true, 'CANCELLED');
                        } finally {clearTimeout(timer); opening.delete(cancel);}
                        if (!value.elevated) approvals.add(approvalKey);
                        if (approvals.size > 128) approvals.delete(approvals.values().next().value);
                    }
                    ({plan, policy} = authorize(value));
                    ensure(approvalIdentity(plan, policy) === approvalKey, 'SCOPE_VIOLATION');
                    ensure(current(), 'UNAVAILABLE');
                    const item = reservation;
                    const elevate = value.elevated ? () => launchElevated(plan,
                        `FDO plugin ${pluginId} requests administrator access to run ${plan.command}.` +
                        (value.elevationMessage ? `\nPlugin explanation: ${value.elevationMessage}` : ''), () => {
                            const latest = authorize(value);
                            ensure(approvalIdentity(latest.plan, latest.policy) === approvalKey, 'SCOPE_VIOLATION');
                        }) : undefined;
                    item.session = createSession(plan, item.sessionId, value.output === true, () => {
                        if (closed || item.orphaned) live.delete(item);
                        log('closed', {sessionId: item.sessionId});
                    }, elevate);
                    await item.session.started;
                    ensure(current(), 'UNAVAILABLE');
                    log('started', {sessionId: item.sessionId});
                    return success(correlationId, {sessionId: item.sessionId});
                } catch (error) {
                    const code = failure(error?.code || 'INVALID_REQUEST').code;
                    if (reservation) {
                        reservation.orphaned = true;
                        sessions.delete(reservation.sessionId);
                        if (!reservation.session || reservation.session.closed) live.delete(reservation);
                        else {
                            void reservation.session.revoke().then(() => {
                                if (reservation.session.closed) live.delete(reservation);
                            });
                        }
                    }
                    if (code === 'SCOPE_VIOLATION' && error.reason === 'CWD_OUTSIDE_ALLOWED_ROOTS') {
                        const {reason, scopeId, inheritedCwd} = error;
                        const message = (inheritedCwd ? 'No cwd was supplied. The inherited working directory' : 'The requested working directory')
                            + ' is outside the allowed roots for scope ' + scopeId + '. Set cwd to an allowed directory in the process payload.';
                        log('rejected', {code, reason, scopeId, inheritedCwd, message});
                        return {...denied(code, correlationId), reason, error: message};
                    }
                    if (code === 'SCOPE_VIOLATION' && error.reason) {
                        log('rejected', {code,reason:error.reason});
                        return {...denied(code,correlationId), reason:error.reason};
                    }
                    log('rejected', {code});
                    return denied(code, correlationId);
                }
            }
            function close() {
                if (closed) return;
                closed = true;
                operations.close();
                for (const cancel of opening) cancel();
                opening.clear(); owners.delete(close); approvals.clear(); cached.clear();
                for (const item of sessions.values()) {
                    if (!item.session || item.session.closed) live.delete(item);
                    else void item.session.revoke().then(() => {
                        if (item.session.closed) live.delete(item);
                    });
                }
                sessions.clear();
            }
            return {
                close,
                diagnostics: operations.diagnostics,
                async operation(operation, value) {
                    if (operation === 'process.operation.v1') return operations.control(value);
                    if (operation === 'process.start') return start(value);
                    record(value, ['sessionId']);
                    ensure(validId(value.sessionId));
                    prune();
                    const stream = operations.stream(value.sessionId,operation);
                    if (stream) return stream;
                    const item = sessions.get(value.sessionId);
                    ensure(current() && item?.session, 'SESSION_NOT_FOUND');
                    switch (operation) {
                        case 'process.stop': {
                            const result = await item.session.stop('stopped');
                            ensure(current(), 'SESSION_NOT_FOUND');
                            return result ? success(randomUUID(), result) : denied('PROCESS_STOP_FAILED', randomUUID());
                        }
                        case 'process.next': return item.session.read(false, current);
                        case 'process.exited': return item.session.read(true, current);
                        case 'process.unsubscribe': item.session.unsubscribe(); return {};
                        case 'process.ack':
                            ensure(item.session.result, 'INVALID_REQUEST');
                            if (!item.acknowledged) {
                                item.acknowledged = true; live.delete(item);
                                item.session.unsubscribe();
                                cached.set(item.sessionId, {at: Date.now()}); prune();
                            }
                            return {};
                        default: throw failure('INVALID_REQUEST');
                    }
                },
            };
        },
        async close() {
            for (const close of [...owners]) close();
            await Promise.all([registry.drain(), ...[...live].map(item => item.session?.stop('unloaded'))]);
        },
    };
}
