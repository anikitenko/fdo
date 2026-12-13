import { ScopedProcessError } from '@anikitenko/fdo-sdk';
import { ensure, record } from '../../hostServices/contracts.cjs';
import { fault, prepareOperation } from './processOperationPlan';
import { createOperation } from './processOperation';

const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
export function operationRegistry(createSession, openApproval, live) {
    const jobs = new Map();
    const prune = () => {
        for (const [id, job] of jobs) {
            if (job.finishedAt && Date.now() - job.finishedAt > 300000 && !job.snapshot().orphaned) jobs.delete(id);
        }
    };
    return {
        bind(context) {
            const owner = JSON.stringify([context.pluginId, context.installation]);
            const owned = () => [...jobs.values()].filter((job) => job.owner === owner);
            const worker = Symbol();
            const streams = new Map();
            function control(value) {
                const correlationId = validId(value?.correlationId) ? value.correlationId : '';
                try {
                    ensure(context.current(), 'UNAVAILABLE');
                    record(value, ['request', 'correlationId']);
                    ensure(correlationId);
                    const { request } = value;
                    const { action, operationId } = request || {};
                    record(
                        request,
                        action === 'list'
                            ? ['action']
                            : action === 'start'
                              ? ['action', 'operationId', 'plan']
                              : ['action', 'operationId'],
                    );
                    prune();
                    const success = (result) => ({ ok: true, correlationId, result });
                    if (action === 'list') return success(owned().map((job) => job.snapshot()));
                    ensure(validId(operationId));
                    if (action === 'start') {
                        ensure(operationId === correlationId);
                        if (jobs.has(operationId)) throw fault('OPERATION_CONFLICT');
                        const local = owned();
                        ensure(local.filter((job) => !job.finishedAt).length < 8 && live.size < 64, 'SESSION_LIMIT');
                        if (local.length >= 64 || jobs.size >= 512) {
                            const stale = local.find((job) => job.finishedAt && !job.snapshot().orphaned);
                            ensure(stale, 'SESSION_LIMIT');
                            jobs.delete(stale.id);
                        }
                        const spec = prepareOperation(structuredClone(request.plan), { ...context, openApproval });
                        const key = spec.primary.plan.scope;
                        if (local.some((job) => job.key === key && (!job.finishedAt || !job.snapshot().retrySafe)))
                            throw fault('OPERATION_CONFLICT');
                        for (const [id, old] of streams) if (!jobs.has(old.id)) streams.delete(id);
                        if (spec.output) ensure(streams.size < 64, 'SESSION_LIMIT');
                        const job = createOperation(operationId, spec, { ...context, openApproval }, createSession);
                        Object.assign(job, { worker, owner, key, id: operationId });
                        jobs.set(operationId, job);
                        live.add(job);
                        if (job.sessionId) {
                            streams.set(job.sessionId, job);
                        }
                        // Store the reservation before returning. Authorization runs outside the UI dispatch.
                        job.done = new Promise((resolve) => setImmediate(resolve)).then(job.run).finally(() => {
                            live.delete(job);
                            const final = job.snapshot();
                            if (streams.has(job.sessionId)) {
                                // Bound the lifetime of unconsumed session output even on an idle worker.
                                setTimeout((id) => streams.delete(id), 300000, job.sessionId).unref?.();
                            }
                            // Never retain a finished plan (including credentials) in the history.
                            if (jobs.get(operationId) === job)
                                jobs.set(operationId, {
                                    id: operationId,
                                    owner,
                                    key,
                                    finishedAt: Date.now(),
                                    snapshot: () => structuredClone(final),
                                });
                        });
                        void job.done.catch(() => context.log('operation-failed', { operationId }));
                        return success({ operationId, ...(job.sessionId ? { sessionId: job.sessionId } : {}) });
                    }
                    ensure(['status', 'stop', 'cancel'].includes(action));
                    const job = jobs.get(operationId);
                    if (!job || job.owner !== owner) throw fault('OPERATION_NOT_FOUND');
                    if (action !== 'status' && !job.finishedAt) {
                        if (job.worker !== worker) throw fault('OPERATION_NOT_FOUND');
                        job.interrupt(action);
                    }
                    return success(job.snapshot());
                } catch (error) {
                    const { code, reason } = new ScopedProcessError(error?.code || 'INVALID_REQUEST', error);
                    context.log('operation-rejected', { correlationId, code, ...(reason ? { reason } : {}) });
                    return { ok: false, correlationId, code, ...(reason ? { reason } : {}) };
                }
            }
            return {
                control,
                stream(id, action) {
                    const job = streams.get(id);
                    if (!job) return null;
                    ensure(context.current(), 'SESSION_NOT_FOUND');
                    const reply = job.stream(action);
                    if (action !== 'process.ack') return reply;
                    return reply.then((value) => {
                        streams.delete(id);
                        return value;
                    });
                },
                close() {
                    streams.clear();
                    for (const job of owned()) if (job.worker === worker) job.interrupt('unload');
                },
                diagnostics() {
                    prune();
                    return owned().map((job) => job.snapshot());
                },
            };
        },
        async drain() {
            await Promise.allSettled([...jobs.values()].map((job) => job.done));
        },
    };
}
