import {readKind, verifiedRead} from './readContracts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {workspaceRevision} from '../ai/gateway/coreTasks';
import {evidenceGraph} from './evidenceLineage';
import {revisionLinks, dependencyIndex} from './memoryDependencies';
import {registryPolicyRevision} from './repairOutcomes';

// The version fixes the meaning of each technique and its checklist. Only
// these identifiers and a reference to the protected case survive capture.
const technique = z.enum([...readKind.options, 'pagination', 'timer', 'feature', 'object', 'binding', 'array', 'registry']);
const restriction = z.enum(['contract', 'source']);
const cause = z.enum(['unknown', 'forbidden-global', 'feature-declaration']);
export const strategySchema = z.strictObject({
    version: z.literal(1), id: z.uuid(), revision: z.int().positive(),
    caseId: z.uuid(), caseRevision: z.int().positive(),
    technique, restriction, cause, status: z.enum(['draft', 'reviewed', 'disabled']),
});

const registryPass = o => o.claim === 'local source pass' && o.initial > 0 && o.remaining === 0 &&
    o.checks.publishing === 'passed';

export function techniques(o) {
    if (o?.lineage?.external || !o?.applied || !o.checked || o.rejected || o.reversal || o.claim === 'stale' ||
        Object.values(o.checks).some(s => s === 'failed' || s === 'blocked')) return [];
    const options = [];
    const read = verifiedRead(o);
    if (read) options.push(read);
    if (o.pagination && o.checks.types === 'passed' && o.checks.tests === 'passed') options.push('pagination');
    const registry = registryPass(o);
    for (const {kind} of o.patterns || []) {
        if (kind === 'timer') {
            if (registry && o.timerSubstitution && o.resolved.includes('window references')) options.push(kind);
        } else if (kind !== 'cache' && o.checks.types === 'passed') options.push(kind);
    }
    if (registry && o.resolved.includes('feature declarations')) options.push('feature');
    if (registry) options.push('registry');
    return [...new Set(options)];
}

export function draftStrategy(entry, outcome) {
    const [kind] = techniques(outcome);
    if (!kind) return;
    return {version: 1, id: randomUUID(), revision: 1, caseId: entry.id,
        caseRevision: entry.history.at(-1).revision, technique: kind, restriction: 'contract',
        cause: 'unknown', status: 'draft'};
}

// A strategy never supplies a verification result. Re-read the current
// revision and validate the *applied* snapshot, not the failing baseline.
export function strategyProblem(entry, entries, files, assistantId, services) {
    const {outcome, revision, status} = entry.history.at(-1);
    const record = entry.strategy;
    if (!record || record.caseId !== entry.id || record.caseRevision !== revision ||
        status !== 'curated' || !techniques(outcome).includes(record.technique))
        return 'The supporting case changed or no longer supports this strategy.';
    if (!evidenceGraph(entries, {derived: revisionLinks(entries)}).available(entry))
        return 'Supporting evidence is unavailable or contradicted.';
    if (!outcome.dependencies?.complete || workspaceRevision(files) !== outcome.candidate)
        return 'The applied workspace changed or its dependencies are unverified.';
    try {
        const {capabilities} = services.validator(files);
        if (!capabilities.fingerprint || capabilities.fingerprint !== outcome.sdk ||
            services.host() !== outcome.host || registryPolicyRevision !== outcome.policy)
            return 'SDK, host or registry policy changed.';
        const skills = assistantId ? services.skills(assistantId) : [];
        if (!skills) return 'Assigned skills are unavailable.';
        const index = dependencyIndex({files, targets: [], skills, capabilities});
        if (!index.sameSkills(outcome.dependencies.skills)) return 'Assigned skills changed.';
        // The full candidate digest above covers applied files. The stored
        // source refs describe their pre-repair bytes (as in guidance review).
        const reason = index.checkSdk(outcome.dependencies);
        if (reason) return reason;
        if (registryPass(outcome) && !services.publish(files).valid) return 'The registry check no longer passes.';
    } catch {
        return 'Current evidence is unavailable.';
    }
}

export function strategyCommands(target, files) {
    const ref = {...target, strategyId: z.uuid(), strategyRevision: z.int().positive()};
    const snapshot = {files, assistantId: z.string().min(1).max(256).optional()};
    return [
        z.strictObject({op: z.literal('strategyCheck'), ...ref, ...snapshot}),
        z.strictObject({op: z.literal('strategyReview'), ...ref, ...snapshot, reviewed: z.literal(true)}),
        z.strictObject({op: z.literal('strategyEdit'), ...ref, technique, restriction, cause}),
        z.strictObject({op: z.literal('strategyDisable'), ...ref, disabled: z.boolean()}),
        z.strictObject({op: z.literal('strategyForget'), ...ref}),
    ];
}

export function changeStrategy(entry, entries, data, services) {
    const record = entry.strategy;
    const {outcome, revision, status} = entry.history.at(-1);
    const conflict = 'Strategy or evidence changed. Reload memory and review the current case.';
    if (!record || record.id !== data.strategyId || record.revision !== data.strategyRevision ||
        record.caseId !== entry.id) return {error: conflict};
    if (data.op === 'strategyForget') {
        delete entry.strategy;
        return;
    }
    const next = {...record, revision: record.revision + 1, status: 'draft'};
    if (data.op === 'strategyDisable') {
        if (data.disabled) next.status = 'disabled';
    } else {
        if (record.status === 'disabled' || status !== 'curated') return {error: conflict};
        if (data.op === 'strategyEdit') {
            if (!techniques(outcome).includes(data.technique) ||
                (data.cause === 'forbidden-global' && data.technique !== 'timer') ||
                (data.cause === 'feature-declaration' && data.technique !== 'feature')) return {error: conflict};
            Object.assign(next, {technique: data.technique, restriction: data.restriction,
                cause: data.cause, caseRevision: revision});
        } else {
            const reason = strategyProblem(entry, entries, data.files, data.assistantId, services);
            if (data.op === 'strategyCheck') return {reason: reason || null, reusable: !reason && record.status === 'reviewed'};
            if (reason) return {error: reason};
            next.status = 'reviewed';
        }
    }
    entry.strategy = next;
}
