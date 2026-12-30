import {z} from 'zod';
import limits from './codingMemoryLimits.cjs';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const threshold = z.int().positive().max(limits.sources);
const cause = z.enum(['unknown','fdo','sdk','documentation','model','project','preference']);
const severity = z.enum(['unknown','low','medium','high','critical']);
const decision = z.strictObject({
    version:z.literal(1), variants:z.array(digest).min(1).max(limits.sources),
    stamps:z.array(digest).min(1).max(limits.sources),
    reviewed:z.boolean(), cause, severity, dismissed:z.boolean(), snoozeUntil:z.int().nonnegative(),
});

// Contained in the protected workspace. No text, report, source or new
// authority over repairs. Capture rotation also retires export permission.
export const discoveryState = z.strictObject({
    version:z.literal(1), scope:z.string(), capture:z.uuid(), threshold, sharing:z.boolean(),
    decisions:z.array(decision).max(limits.sources),
}).refine(({decisions}) => {
    const keys = decisions.flatMap(d => d.variants);
    return keys.length <= limits.sources && keys.length === new Set(keys).size &&
        decisions.every(d => d.variants.length === d.stamps.length);
});

export function discoveryCommands(files) {
    const bound = {token:z.uuid(), inspection:z.uuid(), files, assistantId:z.string().min(1).max(256).optional(),
        repairPolicy:z.array(z.unknown()).max(3).optional()};
    const selected = {...bound, id:digest};
    const report = {...selected, op:z.literal('improvementPublication'), reportId:z.uuid()};
    const route = {...report, repo:z.enum(['anikitenko/fdo','anikitenko/fdo-sdk']),
        purpose:z.enum(['submit','lookup','link','reconcile']), number:z.string().regex(/^[1-9]\d{0,9}$/).optional()};
    const publication = z.discriminatedUnion('action', [
        z.strictObject({...report, action:z.literal('inspect')}),
        z.strictObject({...report, action:z.literal('cancel'), approval:z.uuid()}),
        z.strictObject({...route, action:z.literal('prepare'), replaces:z.uuid().optional()}),
        z.strictObject({...route, action:z.literal('execute'), approval:z.uuid(), approved:z.literal(true)}),
    ]).refine(data => ['link','reconcile'].includes(data.purpose) === (data.number !== undefined));
    const release = {...bound, op:z.literal('improvementRelease'), id:z.uuid(), request:z.uuid()};
    return z.union([publication,
        z.strictObject({...release,action:z.enum(['link','check']),approved:z.literal(true)}),
        z.strictObject({...release,action:z.literal('cancel')}), z.discriminatedUnion('op', [
        z.strictObject({...bound, op:z.literal('improvementSettings'), threshold, sharing:z.boolean()}),
        z.strictObject({...selected, op:z.literal('improvementReview'),
            action:z.enum(['review','withdraw','dismiss','snooze','restore','equivalent']),
            cause:cause.optional(),severity:severity.optional(),other:digest.optional()}),
        z.strictObject({...selected, op:z.literal('improvementDraft'), manual:z.uuid().optional(), draft:z.uuid().optional(),
            edits:z.strictObject({description:z.string().max(512).optional(),reproduction:z.string().max(512).optional()}).optional()}),
        z.strictObject({...selected,op:z.literal('improvementExport'),draft:z.uuid(),approved:z.literal(true),
            recovery:z.uuid().optional()}),
    ])]);
}

export function updateDiscovery(state, candidates, input, now = Date.now()) {
    if (input.op === 'improvementSettings')
        return {...state, threshold:input.threshold, sharing:input.sharing};
    const selected = candidates.find(c => c.id === input.id);
    if (!selected || input.op !== 'improvementReview') return;
    const versions = [...selected.versions];
    const {action} = input;
    if (action === 'equivalent') {
        const other = candidates.find(c => c.id === input.other);
        if (!other || other === selected || other.seed !== selected.seed) return;
        versions.push(...other.versions);
    }
    versions.sort((a,b) => a.key.localeCompare(b.key));
    const variants = versions.map(v => v.key);
    // Inventory includes all retained variants. Stamps also describe the
    // inspecting assistant's applicability. Only the projection may use
    // that temporary verdict to withhold another family's decision.
    const retained = new Set(candidates.flatMap(c => c.versions.map(v => v.key)));
    const decisions = state.decisions.filter(d => d.variants.every(key =>
        !variants.includes(key) && retained.has(key)));
    if (action !== 'withdraw') {
        // Joining two variants cannot adopt one side's diagnosis or dismissal.
        const reset = action === 'equivalent';
        if (action === 'review' && (!input.cause || !input.severity)) return;
        decisions.push({
            version:1, variants, stamps:versions.map(v => v.stamp),
            reviewed:!reset && (action === 'review' || selected.reviewed),
            cause:reset ? 'unknown' : action === 'review' ? input.cause : selected.cause,
            severity:reset ? 'unknown' : action === 'review' ? input.severity : selected.severity,
            dismissed:action === 'dismiss',
            snoozeUntil:action === 'snooze' ? Math.min(selected.expiry, now + 86400000) : 0,
        });
    }
    return {...state, decisions};
}
