import {createHash} from 'node:crypto';
import {z} from 'zod';
import {workspaceRevision} from '../ai/gateway/coreTasks';
import {fingerprintWorkspaceFiles} from '../../components/editor/utils/workspaceFingerprint';
import {dependencyIndex} from './memoryDependencies';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const issueSourceSchema = z.strictObject({
    id: z.uuid(), attempt: z.uuid(), assistant: z.string().max(256).optional(),
    revision: z.int().positive(), criteria: hash, evidence: hash.nullable(),
    workspace: z.string().max(128),
});

function evidenceStamp(issue, receipt) {
    const revisions = [];
    for (const ref of issue.evidenceRefs) {
        const current = receipt?.evidence?.(ref.id);
        if (!current) return null;
        revisions.push([ref, current]);
    }
    return digest(revisions);
}

function criteriaStamp(issue) {
    return digest([issue.expected, issue.relativePaths]);
}

// Keep only a small reference inside the encrypted repair case. Local issue
// details remain in the issue store, never in an export or provider prompt.
export function issueSource(data, after, receipt) {
    try {
        const issue = receipt?.issues?.()?.find(item => item.id === data.issueId);
        const attempt = issue?.attempts.at(-1);
        if (issue?.status !== 'needs_review' || !issue.expected?.trim() || attempt?.id !== data.attemptId ||
            attempt.status !== 'completed' || attempt.taskLink !== 'linked') return;
        return {
            id: issue.id, attempt: attempt.id, assistant: data.assistantId,
            revision: issue.revision, criteria: criteriaStamp(issue), evidence: evidenceStamp(issue, receipt),
            workspace: fingerprintWorkspaceFiles(after),
        };
    } catch { /* Unavailable evidence must never interfere with Apply. */ }
}

function unavailable(issue, outcome, entry, context) {
    const {receipt, services, files, assistantId, policy, lookup} = context;
    if (!issue) return 'Source issue unavailable';
    const ref = outcome.issue;
    if (entry.history.at(-1).status !== 'curated') return 'Memory disabled';
    if (outcome.reversal || outcome.claim === 'stale' || entry.attribution === 'wrong') return 'Evidence withdrawn';
    if (outcome.rejected) return 'Rejected proposal';
    if (!outcome.applied) return 'Not applied';
    if (issue.status !== 'closed') return issue.activity.some(a => a.toStatus === 'closed')
        ? 'Reopened · previous evidence is historical' : 'Awaiting developer verification';
    const event = issue.activity.at(-1);
    const latest = issue.attempts.at(-1);
    if (latest?.id !== ref.attempt || latest.status !== 'completed' || latest.taskLink !== 'linked' ||
        !issue.verifiedRevision || issue.verifiedRevision < ref.revision || event?.toStatus !== 'closed' ||
        event.revision !== issue.revision || event.actor !== 'developer' || event.attemptId !== ref.attempt ||
        event.workspaceRevision !== ref.workspace || ref.criteria !== criteriaStamp(issue)) return 'Verification changed';
    if (!outcome.checked || outcome.checks.tests !== 'passed' || outcome.checks.types !== 'passed' ||
        outcome.checks.build !== 'passed' || Object.values(outcome.checks).some(s => ['blocked','failed','unavailable'].includes(s)))
        return 'Incomplete check evidence';
    if (!ref.evidence || ref.evidence !== evidenceStamp(issue, receipt)) return 'Supporting evidence changed or unavailable';
    if (!files?.length || lookup.revision !== outcome.candidate) return 'Workspace changed · recheck required';
    if (!outcome.sdk || outcome.sdk !== lookup.sdk || services.host() !== outcome.host || outcome.policy !== policy)
        return 'SDK, FDO or policy changed';
    const index = lookup.skills(ref.assistant);
    if (!index || !outcome.dependencies?.complete) return 'Dependencies unavailable';
    if (!index.sameSkills(outcome.dependencies.skills)) return 'Assigned skills changed';
    if (assistantId && assistantId !== ref.assistant && !lookup.skills(assistantId)?.sameSkills(outcome.dependencies.skills))
        return 'Destination skills differ';
}

// Derive eligibility on demand. No second catalog can survive deletion,
// retention, disabled capture or loss of the host-authorized source.
export function issueLearning(state, context) {
    if (state.error) return {reason:'Protected memory unavailable'};
    if (!state.enabled || !state.capture) return {reason:'Repair learning is off'};
    let issues;
    try { issues = context.receipt?.issues?.(); } catch { /* Fail closed. */ }
    if (!issues) return {reason:'Plugin issue history unavailable'};
    const records = new Map(issues.map(issue => [issue.id, issue]));
    // Limit expensive SDK validation and workspace hashing to one pass per
    // lookup. Keep no cache across requests, editors or skill changes.
    const {services, files} = context;
    const assignments = new Map();
    let revision, sdk;
    const lookup = {
        get revision() { return revision ??= workspaceRevision(files); },
        get sdk() { return sdk ??= services.sdk(files) || false; },
        skills(id) {
            if (!assignments.has(id)) {
                const skills = id ? services.skills?.(id) : [];
                assignments.set(id, skills && dependencyIndex({files, targets:[], skills}));
            }
            return assignments.get(id);
        },
    };
    const lessons = [];
    const used = new Set();
    for (const entry of state.entries) {
        const outcome = entry.history.at(-1).outcome;
        if (!outcome?.issue) continue;
        const {id, attempt} = outcome.issue;
        const issue = records.get(id);
        let reason;
        try { reason = unavailable(issue, outcome, entry, {...context, lookup}); }
        catch { reason = 'Evidence unavailable'; }
        if (!reason && used.has(id)) reason = 'Duplicate verification';
        if (!reason) used.add(id);
        lessons.push({
            entryId: entry.id, issueId: id, attempt, number: issue?.number, closed: issue?.status === 'closed',
            revision: issue?.revision, verifiedRevision: issue?.verifiedRevision,
            criteria: issue && criteriaStamp(issue) === outcome.issue.criteria ? issue.expected : undefined,
            paths: issue?.relativePaths, host: outcome.host, sdk: outcome.sdk, checks: outcome.checks,
            tests: outcome.regression?.tests.filter(test => test.passed).length || 0,
            reason, verified: !reason,
        });
    }
    const observed = issues.filter(issue => issue.attempts.length);
    const attempts = observed.flatMap(issue => issue.attempts);
    const failed = new Set(attempts.filter(a => a.status === 'failed').map(a => a.id));
    for (const lesson of lessons) if (lesson.reason === 'Rejected proposal') failed.add(lesson.attempt);
    const repeated = observed.filter(i => i.attempts.filter(a => failed.has(a.id)).length > 1);
    const rolledBack = observed.filter(i => i.activity.some(event => event.fromStatus === 'closed' && event.toStatus === 'open'));
    return {
        lessons,
        skipped: state.capacity?.skipped,
        counts: {
            issues: observed.length, attempts: attempts.length, verified: used.size,
            failed: attempts.filter(a => failed.has(a.id)).length,
            stopped: attempts.filter(a => a.status === 'stopped').length,
            recurring: repeated.length, reopened: rolledBack.length,
        },
    };
}
