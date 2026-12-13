import path from 'node:path';
import { validateHostPrivilegedActionRequest, ScopedProcessError } from '@anikitenko/fdo-sdk';
import { record, ensure } from '../../hostServices/contracts.cjs';
import { getHostProcessScopePolicy } from './privilegedProcessScopeRegistry';
import { buildProcessExecutionPlan, validateProcessExecutionPlan } from './hostPrivilegedActions';

export const defaults = {
    approval: 90000,
    start: 15000,
    readiness: 60000,
    setup: 90000,
    stop: 5000,
    cleanup: 60000,
    release: 5000,
};
export const fault = (code, reason) => new ScopedProcessError(code, { code, reason });
const line = (value) =>
    typeof value === 'string' && !!value.trim() && value.length <= 240 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
const flag = (value) => value === undefined || typeof value === 'boolean';

export function checkCommand(command, context, reuse) {
    const { scopeId, elevated, ...payload } = command;
    const grants = context.getGrants();
    const needed = ['system.process.start', 'system.process.exec', 'system.process.scope.' + scopeId];
    if (elevated) needed.push('system.process.start.elevated');
    if (elevated && reuse) needed.push('system.process.session.elevated');
    ensure(
        needed.every((grant) => grants.includes(grant)),
        'CAPABILITY_DENIED',
    );
    const policy = getHostProcessScopePolicy(scopeId, { pluginId: context.pluginId });
    ensure(policy, 'SCOPE_DENIED');
    if (elevated && reuse) ensure(policy.reuseElevation === true, 'ACCESS_DENIED');
    const plan = buildProcessExecutionPlan({ ...payload, scope: scopeId }, policy);
    if (payload.timeoutMs === undefined) plan.timeoutMs = 0;
    if (payload.timeoutMs > plan.timeoutMs) throw fault('SCOPE_VIOLATION', 'TIMEOUT_EXCEEDS_SCOPE_CEILING');
    const violation = validateProcessExecutionPlan(plan, policy);
    if (violation) throw fault('SCOPE_VIOLATION', violation.reason);
    if (elevated) {
        if (!policy.allowedExecutables.includes(plan.command))
            throw fault('SCOPE_VIOLATION', 'COMMAND_NOT_ALLOWLISTED');
        ensure(process.platform !== 'win32' || /\.exe$/i.test(plan.command), 'SCOPE_VIOLATION');
    }
    return { plan, policy };
}

// The worker can bypass the SDK. Rebuild and validate the complete plan on the host.
export function prepareOperation(input, context) {
    record(
        input,
        ['primary', 'setup', 'cleanup', 'readyWhen', 'output', 'timeouts', 'reuseElevation', 'elevationMessage'],
        ['primary'],
    );
    const { setup = [], cleanup = [], timeouts = {}, readyWhen, output, reuseElevation, elevationMessage } = input;
    ensure(flag(output) && flag(reuseElevation));
    ensure(readyWhen === undefined || line(readyWhen));
    ensure(elevationMessage === undefined || line(elevationMessage));
    record(timeouts, Object.keys(defaults), []);
    for (const [key, value] of Object.entries(timeouts)) {
        ensure(Number.isSafeInteger(value) && value > 0 && value <= 300000);
        ensure(key !== 'readiness' || readyWhen !== undefined);
    }
    const limits = { ...defaults, ...timeouts };
    for (const steps of [setup, cleanup]) ensure(Array.isArray(steps) && steps.length <= 16);
    const entries = [];
    let remainingBytes = 1024 * 1024;
    const prepare = (raw, stage, index) => {
        const fields = ['scopeId', 'command', 'args', 'cwd', 'timeoutMs', 'elevated'];
        if (stage === 'cleanup') fields.push('ignoreNonzeroExit', 'ifSetupSucceeded');
        record(raw, fields, ['command', 'scopeId']);
        const { ignoreNonzeroExit, ifSetupSucceeded, ...command } = raw;
        ensure(flag(ignoreNonzeroExit) && flag(command.elevated));
        ensure(
            ifSetupSucceeded === undefined ||
                (Number.isInteger(ifSetupSucceeded) && ifSetupSucceeded >= 0 && ifSetupSucceeded < setup.length),
        );
        const { scopeId, command: executable, args = [], cwd, timeoutMs } = command;
        ensure(Array.isArray(args) && args.length <= 1024);
        ensure(timeoutMs === undefined || (Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647));
        for (const part of [executable, cwd ?? '', ...args])
            ensure(typeof part === 'string' && !part.includes('\0') && part.length <= 32768);
        for (const part of [executable, cwd ?? '', ...args]) remainingBytes -= Buffer.byteLength(part);
        ensure(remainingBytes >= 0);
        if (!path.isAbsolute(executable)) throw fault('SCOPE_VIOLATION', 'COMMAND_PATH_NOT_ABSOLUTE');
        if (cwd !== undefined && !path.isAbsolute(cwd)) throw fault('SCOPE_VIOLATION', 'CWD_PATH_NOT_ABSOLUTE');
        ensure(!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(executable));
        validateHostPrivilegedActionRequest({
            action: 'system.process.exec',
            payload: { scope: scopeId, command: executable, args, cwd, timeoutMs },
        });
        const { plan, policy } = checkCommand(command, context, reuseElevation);
        const fingerprint = JSON.stringify(policy);
        // Show only operator-defined words, never free-form values from the plugin.
        const rules =
            policy.argumentPolicy?.rulesByExecutable?.[plan.command.split(/[\\/]/).pop()] || policy.argumentPolicy;
        const words = new Set([...(rules?.allowedFirstArgs || []), ...(rules?.allowedLeadingOptions || [])]);
        const visible = plan.args.filter((word) => words.has(word) && /^[-a-zA-Z][a-zA-Z0-9-]{0,40}$/.test(word));
        const previewArgs = [...new Set(visible)].slice(0, 8).join(' ');
        const hiddenCount = plan.args.length - visible.length;
        const verify = (grants) => {
            const latest = checkCommand(
                command,
                Array.isArray(grants) ? { ...context, getGrants: () => grants } : context,
                reuseElevation,
            );
            if (JSON.stringify(latest.policy) !== fingerprint || latest.plan.cwd !== plan.cwd)
                throw fault('SCOPE_VIOLATION', 'SCOPE_CHANGED');
        };
        if (stage !== 'start') plan.timeoutMs ||= Math.min(limits[stage], policy.timeoutCeilingMs || 30000);
        const entry = {
            stage,
            index,
            plan,
            verify,
            previewArgs,
            hiddenCount,
            elevated: !!command.elevated,
            confirm: policy.requireConfirmation,
            ifSetupSucceeded,
            ignoreNonzeroExit,
            slot: entries.length,
        };
        entries.push(entry);
        return entry;
    };
    const primary = prepare(input.primary, 'start');
    const setupSteps = Array.from(setup, (step, i) => prepare(step, 'setup', i));
    const cleanupSteps = Array.from(cleanup, (step, i) => prepare(step, 'cleanup', i));
    const elevated = entries.some((item) => item.elevated);
    ensure(elevated || (!reuseElevation && elevationMessage === undefined));
    if (reuseElevation && !context.openApproval) throw fault('HOST_UNSUPPORTED');
    const preview = entries
        .map(
            ({ stage, plan, elevated, ifSetupSucceeded, previewArgs, hiddenCount }) =>
                stage +
                ' · ' +
                plan.scope +
                ' · ' +
                plan.command +
                (previewArgs ? ' ' + previewArgs : '') +
                (elevated ? ' (administrator)' : '') +
                ' · ' +
                hiddenCount +
                ' hidden arguments' +
                (ifSetupSucceeded === undefined ? '' : ' · after setup ' + (ifSetupSucceeded + 1)),
        )
        .join('\n');
    const detail = [
        'Plugin: ' + context.pluginId,
        elevationMessage && 'Plugin explanation: ' + elevationMessage,
        preview,
        reuseElevation
            ? 'One administrator approval for this plan only, through cleanup. No password is saved.'
            : elevated
              ? 'Each elevated command requires separate administrator approval.'
              : 'Only these scoped commands may run.',
        'Runtime: ' +
            (primary.plan.timeoutMs ? primary.plan.timeoutMs + ' ms' : 'until stopped or exited') +
            ' · Cleanup: up to ' +
            limits.cleanup +
            ' ms',
    ]
        .filter(Boolean)
        .join('\n\n');
    return {
        entries,
        primary,
        setup: setupSteps,
        cleanup: cleanupSteps,
        limits,
        readyWhen,
        output,
        reuseElevation,
        elevated,
        detail,
        explanation: elevationMessage,
        needsConfirmation: elevated || entries.some((item) => item.confirm),
    };
}
