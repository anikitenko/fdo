import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';

// This is evidence, never a receipt or an input to a decision. Even approved
// paths are represented by opaque IDs and an index into the authorized scope.
const id = z.string().regex(/^[a-f0-9]{32}$/);
const count = z.int().nonnegative();
const role = z.enum(['test', 'helper', 'oracle', 'subject', 'ambiguous', 'absent']);
const origin = z.enum([
    'provider',
    'host-migration',
    'mechanical-normalization',
    'local-synthesis',
    'unknown',
]);
const tokens = count.nullable();
const usage = z.strictObject({
    dispatch: count,
    input: tokens,
    output: tokens,
    cached: tokens,
    cacheWrite: tokens,
    reasoning: tokens,
    actualCost: z.null(),
});
const file = z.strictObject({
    path: id,
    approvedIndex: count.nullable(),
    origin,
    restored: z.boolean().optional(),
    launch: z.uuid().optional(),
    fragment: id.optional(),
    decoded: id.optional(),
    normalized: id.optional(),
    staged: id.optional(),
    local: id.optional(),
});
const rejection = z.strictObject({
    boundary: z.enum([
        'path-set',
        'baseline-verification',
        'merged-verification',
        'guide-migration',
        'normalization',
        'local-verification',
    ]),
    category: z.enum([
        'missing-path',
        'duplicate-path',
        'extra-path',
        'wrong-target',
        'invalid-declaration',
        'baseline-mismatch',
        'role-change',
        'protected-content',
        'protected-range',
        'subject-evidence',
        'guide-mismatch',
        'guide-unapproved',
        'rewrite-outside-selection',
        'invalid-path',
        'verification-mismatch',
    ]),
    origin,
    path: id.optional(),
    before: role.optional(),
    after: role.optional(),
});
export const repairAttributionSchema = z.strictObject({
    attempt: z.uuid(),
    epoch: id,
    round: count,
    dispatch: count,
    revisions: z.array(file).max(8),
    expected: count,
    received: count.optional(),
    rejection: rejection.optional(),
    baselineMatch: z.boolean().optional(),
    mergedMatch: z.boolean().optional(),
    guide: z
        .strictObject({
            approved: z.boolean(),
            fingerprint: id.optional(),
            match: z.boolean().optional(),
            contentMatch: z.boolean().optional(),
            trimEndMatch: z.boolean().optional(),
        })
        .optional(),
    responses: z.array(usage).max(12),
    // An exec receipt does not establish physical inference or model identity.
    launches: z
        .array(
            usage.extend({
                id: z.uuid(),
                status: z.enum(['launched', 'completed', 'interrupted']),
                review: z
                    .string()
                    .regex(/^[a-f0-9]{64}$/)
                    .optional(),
            }),
        )
        .max(12)
        .optional(),
});

const valid = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
export function responseUsage(value) {
    return {
        input: valid(value?.input_tokens),
        output: valid(value?.output_tokens),
        cached: valid(value?.cached_input_tokens),
        cacheWrite: valid(value?.cache_write_tokens),
        reasoning: valid(value?.reasoning_tokens),
        actualCost: null,
    };
}

// No diagnostic exception (including a failed observer) can participate in
// authorization, recovery or checkpoint publication.
const observe =
    (fn) =>
    (...args) => {
        try {
            return fn(...args);
        } catch {
            return undefined;
        }
    };
const observers = new WeakMap();
export const repairObserver = (task) => observers.get(task);

export const startAttribution = observe((task, notify) => {
    const key = randomBytes(32);
    const tag = (kind, value) =>
        createHmac('sha256', key).update(kind).update('\0').update(value).digest('hex').slice(0, 32);
    // A restarted process can replay the saved evidence, but cannot compare
    // new tags with a discarded key. Mark the new tag namespace explicitly.
    const epoch = tag('epoch', task.record.id);
    const state = () => task.record.repair;
    const attempt = task.record.id;
    const emit = observe((data, replay = false) => {
        const pending = notify?.(repairAttributionSchema.parse(data), replay);
        pending?.catch?.(() => {});
    });
    let data = repairAttributionSchema.safeParse(state().attribution).data;
    if (data?.attempt === attempt) emit(data, true);
    else data = undefined;
    const fresh = () => {
        if (data.epoch !== epoch) {
            data = {
                attempt,
                epoch,
                round: data.round,
                dispatch: data.dispatch,
                expected: data.expected,
                revisions: [],
                responses: data.responses,
                launches: data.launches,
            };
        }
    };
    const row = (path) => {
        fresh();
        const token = tag('path', path);
        let item = data.revisions.find((entry) => entry.path === token);
        if (!item) {
            const index = state().paths.indexOf(path);
            item = { path: token, approvedIndex: index < 0 ? null : index, origin: 'unknown' };
            if (data.revisions.length < 8) data.revisions.push(item);
        }
        return item;
    };
    const reject = (boundary, category, path, origin, roles) => {
        fresh();
        data.rejection = {
            boundary,
            category,
            origin: origin || (path && row(path).origin) || 'unknown',
            ...(path && { path: tag('path', path) }),
            ...roles,
        };
    };
    const observer = {
        begin(round) {
            data = {
                attempt,
                epoch,
                round,
                dispatch: 0,
                expected: state().paths.length,
                revisions: [],
                responses: data?.responses || [],
                launches: data?.launches,
            };
        },
        launched() {
            const sent = state().usage?.dispatch;
            if (
                !data ||
                !sent ||
                sent.status !== 'pending' ||
                !sent.number ||
                data.launches?.some((l) => l.id === sent.id || l.dispatch === sent.number)
            )
                return;
            fresh();
            data.dispatch = sent.number;
            data.launches = [
                ...(data.launches || []),
                {
                    id: sent.id,
                    dispatch: sent.number,
                    status: 'launched',
                    ...responseUsage(),
                },
            ].slice(-12);
            const snapshot = observer.snapshot();
            task.save({ attribution: snapshot });
            emit(snapshot);
            return sent.id;
        },
        ended(id, value) {
            const sent = state().usage?.dispatch;
            const launch = data?.launches?.find((l) => l.id === id);
            if (!launch || launch.status !== 'launched' || sent?.id !== id || sent.number !== launch.dispatch)
                return;
            const accepted = sent.status === 'completed' && sent.outcome === 'response';
            Object.assign(launch, responseUsage(value), { status: accepted ? 'completed' : 'interrupted' });
            if (accepted) observer.completed(value);
            const snapshot = observer.snapshot();
            task.save({ attribution: snapshot });
            emit(snapshot);
        },
        presented(presentation, stagedRevision) {
            const response = presentation?.response;
            if (!response || response.revision !== stagedRevision || data?.epoch !== epoch) return;
            const launch = data.launches?.find((l) => l.id === response.id && l.dispatch === data.dispatch);
            if (
                launch?.status !== 'completed' ||
                !data.baselineMatch ||
                !data.mergedMatch ||
                data.rejection ||
                data.expected !== data.received ||
                data.received !== data.revisions.length
            )
                return;
            const sources = data.revisions.filter((r) => state().paths[r.approvedIndex] !== '/SKILL.md');
            if (
                sources.some((r) => r.launch === launch.id) &&
                sources.every(
                    (r) =>
                        r.approvedIndex != null &&
                        r.launch &&
                        r.origin === 'provider' &&
                        r.decoded &&
                        !r.restored &&
                        !r.local &&
                        r.decoded === r.normalized &&
                        r.normalized === r.staged,
                )
            )
                launch.review ??= presentation.revision;
        },
        completed(value) {
            delete data.rejection;
            data.dispatch = state().usage?.dispatch?.number || (data.responses.at(-1)?.dispatch || 0) + 1;
            if (data.responses.some((r) => r.dispatch === data.dispatch)) return;
            data.responses = [...data.responses, { dispatch: data.dispatch, ...responseUsage(value) }].slice(
                -12,
            );
        },
        decoded(path, content, migration = false) {
            const item = row(path);
            delete item.restored;
            delete item.launch;
            const sent = state().usage?.dispatch;
            if (
                !migration &&
                sent?.step === path &&
                sent.status === 'completed' &&
                sent.outcome === 'response' &&
                data.launches?.some(
                    (l) => l.id === sent.id && l.dispatch === data.dispatch && l.status === 'completed',
                )
            )
                item.launch = sent.id;
            item.origin = migration ? 'host-migration' : 'provider';
            item.decoded = tag('content', content);
            delete item.normalized;
        },
        fragment(path, content) {
            row(path).fragment = tag('content', content);
        },
        normalized(path, content) {
            const item = row(path);
            item.normalized = tag('content', content);
            if (item.decoded && item.decoded !== item.normalized) item.origin = 'mechanical-normalization';
        },
        restored(path, content, normalized) {
            const item = row(path);
            delete item.launch;
            item.restored = true;
            item.decoded = tag('content', content);
            item.normalized = tag('content', normalized);
            if (item.decoded !== item.normalized) item.origin = 'mechanical-normalization';
        },
        approval(content) {
            const saved = state();
            data.guide = {
                approved: !!saved.guideApproved,
                ...(saved.guideApproved &&
                    typeof saved.guide === 'string' && {
                        fingerprint: tag('approval', saved.sdk),
                        contentMatch: saved.guide === content,
                        trimEndMatch: saved.guide.trimEnd() === content.trimEnd(),
                    }),
            };
        },
        staged(files, scope) {
            data.expected = scope.length;
            data.received = files.length;
            for (const { path, content } of files.slice(0, 8)) {
                const item = row(path);
                item.staged = tag('content', content);
                if (item.normalized && item.normalized !== item.staged && path !== '/SKILL.md')
                    item.origin = 'mechanical-normalization';
                // No decoder observation means no provider attribution. The
                // host may also have assembled, restored or added this file.
            }
            const guide = files.find((f) => f.path === '/SKILL.md');
            if (guide) observer.approval(guide.content);
        },
        paths(files, scope) {
            const seen = new Set();
            for (const { path } of files) {
                if (seen.has(path)) return reject('path-set', 'duplicate-path', path);
                seen.add(path);
                if (!scope.includes(path)) return reject('path-set', 'extra-path', path);
            }
            const missing = scope.find((path) => !seen.has(path));
            reject(
                'path-set',
                'missing-path',
                missing,
                missing && row(missing).normalized ? 'mechanical-normalization' : 'unknown',
            );
        },
        guide(match, changed) {
            if (data.guide) data.guide.match = !!match;
            if (changed)
                reject(
                    'guide-migration',
                    state().migrateGuide ? 'guide-mismatch' : 'guide-unapproved',
                    '/SKILL.md',
                );
        },
        reject,
        verification(before, after, local) {
            fresh();
            delete data.mergedMatch;
            data.baselineMatch = !!before;
            if (!before) return reject('baseline-verification', 'baseline-mismatch');
            data.mergedMatch = false;
            const boundary = local ? 'local-verification' : 'merged-verification';
            const origin = local ? 'local-synthesis' : undefined;
            if (local) observer.local(local);
            const left = new Map(before[1].map(([path, ...parts]) => [path, parts]));
            const right = new Map(after[1].map(([path, ...parts]) => [path, parts]));
            for (const path of new Set([...left.keys(), ...right.keys()])) {
                const a = left.get(path),
                    b = right.get(path);
                if (JSON.stringify(a) === JSON.stringify(b)) continue;
                const roles = { before: a?.[0] || 'absent', after: b?.[0] || 'absent' };
                const category =
                    roles.before !== roles.after
                        ? 'role-change'
                        : roles.before !== 'subject'
                          ? 'protected-content'
                          : JSON.stringify(a[2]) !== JSON.stringify(b[2])
                            ? 'protected-range'
                            : 'subject-evidence';
                return reject(boundary, category, path, origin, roles);
            }
            reject(boundary, 'verification-mismatch', undefined, origin);
        },
        local(files) {
            for (const f of files.slice(0, 8)) row(f.path).local = tag('content', f.content);
        },
        verified() {
            data.baselineMatch = true;
            data.mergedMatch = true;
        },
        snapshot() {
            return data && repairAttributionSchema.parse(data);
        },
        emit,
    };
    const safe = Object.fromEntries(Object.entries(observer).map(([name, fn]) => [name, observe(fn)]));
    observers.set(task, safe);
    return safe;
});
