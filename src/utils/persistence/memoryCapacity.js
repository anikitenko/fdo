import {z} from 'zod';
import limits from './codingMemoryLimits.cjs';
import {sameClaim} from './evidenceLineage';

const day = 86400000;
const duration = z.union([7, 30, 60, 90].map(n => z.literal(n)));
export const retention = z.strictObject({attempts: duration, verified: duration, authored: duration});
export const defaults = {attempts: limits.days, verified: limits.days, authored: limits.days};
const selection = z.array(z.uuid()).min(1).max(limits.sources).refine(ids => new Set(ids).size === ids.length);
export function capacityCommands(version) {
    const confirmed = {...version, confirmed: z.literal(true)};
    return [
        z.strictObject({op: z.literal('retention'), ...confirmed, policy: retention}),
        ...['cleanup', 'combine', 'separate'].map(op => z.strictObject({op: z.literal(op), ...confirmed, ids: selection})),
    ];
}
const last = entry => entry.history.at(-1);
export function category(entry) {
    const o = last(entry).outcome;
    if (!o) return 'authored';
    if (o.applied && !o.reversal && o.claim !== 'stale' &&
        (o.claim === 'local source pass' || (o.checks.types === 'passed' && o.checks.tests === 'passed' &&
            !Object.values(o.checks).includes('failed')))) return 'verified';
    return 'attempts';
}

export function captureLimit(state) {
    if (state.count >= limits.entries || state.entries.length >= limits.sources) return 'Workspace memory is full';
    if (state.count >= limits.entries - limits.reserved || state.entries.length >= limits.sources - limits.reserved)
        return 'Remaining capacity is reserved for developer entries';
    if (state.entries.filter(e => category(e) === 'attempts').length >= limits.attempts)
        return 'Automatic attempt limit reached';
}

function signature(entry) {
    const {outcome: o, status} = last(entry);
    if (status !== 'curated' || o?.claim !== 'local source pass' || !o.sdk || !o.dependencies?.complete ||
        !o.applied || o.rejected || o.reversal || entry.attribution === 'wrong') return;
    return JSON.stringify([o.change, o.sourceRevision, o.candidate, o.host, o.sdk, o.policy, o.dependencies,
        o.resolved, o.symptoms, o.checks, o.scoped, o.protectedTests, o.approach, o.patterns, o.observation]);
}

// Slot membership is accounting metadata. The underlying encrypted sources
// stay independently addressable for expiry, reversal and lineage traversal.
export function capacityView(entries, rows, now) {
    const records = [], grouped = new Map(), matches = new Map();
    let bytes = 0;
    for (const [i, entry] of entries.entries()) {
        const {id, updated, expires, payload} = rows[i];
        const slot = rows[i].slot && rows.some(r => r.id !== id && r.slot === rows[i].slot) ? rows[i].slot : null;
        const {revision, outcome, status, decision} = last(entry);
        const kind = category(entry);
        bytes += payload.byteLength + (rows[i].contribution?.byteLength || 0);
        const removable = kind === 'attempts' && status === 'curated' && !entry.attribution &&
            !entry.strategy && !outcome.feedback && !outcome.applied &&
            (outcome.rejected || updated <= now - day);
        const record = {id, revision, kind, updated, expires, removable, soon: expires <= now + 7 * day,
            disabled: status === 'disabled', decision: !!decision};
        records.push(record);
        const key = slot || signature(entry);
        if (!key) continue;
        const index = slot ? grouped : matches;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(id);
    }
    const bundles = [...grouped.values()].filter(ids => ids.length > 1);
    const offers = [...matches.values()].filter(ids => ids.length > 1).map(ids => {
        const claim = last(entries.find(e => e.id === ids[0])).outcome;
        const exceptions = entries.filter(e => sameClaim(last(e).outcome, claim) && !ids.includes(e.id))
            .map(e => ({id: e.id, revision: last(e).revision, contrary: last(e).outcome.rejected ||
                last(e).outcome.claim === 'stale'}));
        return {ids, exceptions};
    });
    return {records, bundles, offers, bytes};
}

export function planMaintenance(state, data) {
    const {records, bundles, offers} = state.capacity;
    const {op, ids, policy} = data;
    if (op === 'retention') return {deadlines: records.map(r => ({
        id: r.id, expires: r.updated + policy[r.kind] * day,
    }))};
    const equal = group => group.length === ids.length && group.every(id => ids.includes(id));
    if (op === 'cleanup' && ids.every(id => records.some(r => r.id === id && r.removable))) return {ids};
    if (op === 'combine' && offers.some(o => equal(o.ids))) return {ids};
    if (op === 'separate' && bundles.some(equal)) return {ids};
}
