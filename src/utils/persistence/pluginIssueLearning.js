import {lessonText} from './lessonText';
import {attemptKey} from './evidenceIdentity';
import {evidenceGraph} from './evidenceLineage';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {workspaceRevision} from '../ai/gateway/coreTasks';
import {fingerprintWorkspaceFiles} from '../../components/editor/utils/workspaceFingerprint';
import {revisionLinks, dependencyIndex, skillRevisions} from './memoryDependencies';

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
    if (['wrong','obsolete'].includes(outcome.feedback) || outcome.reversal || outcome.claim === 'stale' || entry.attribution === 'wrong') return 'Evidence withdrawn';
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
    if (!index || !outcome.dependencies?.complete || outcome.dependencies.version !== 2) return 'Dependencies unavailable';
    if (!index.sameSkills(outcome.dependencies.skills)) return 'Assigned skills changed';
    const problem = index.checkSdk(outcome.dependencies);
    if (problem) return problem;
    if (outcome.verifiedRepair && outcome.verifiedRepair.generation?.skills!==digest(outcome.dependencies.skills))
        return 'Generation skill evidence unavailable or changed';
    if (outcome.verifiedRepair && (!outcome.protectedTests || !outcome.scoped ||
        !outcome.regression?.tests.some(test=>test.passed) || !context.receipt?.independent?.(outcome,files) ||
        outcome.verifiedRepair.wording!==digest(lessonText(outcome.verifiedRepair.kind,true))))
        return 'Independent evidence expired or conditions changed';
    if (assistantId && assistantId !== ref.assistant && !lookup.skills(assistantId)?.sameSkills(outcome.dependencies.skills))
        return 'Destination skills differ';
}

// Keep the live grant tied to a host-bound editor. The callback captures
// hashes and revisions only. An edit, lost receipt or closed window revokes it.
export function verificationKey(issue, outcome) {
    return digest([issue?.id,issue?.revision,issue?.verifiedRevision,outcome.issue.attempt,
        outcome.verifiedRepair.contract,outcome.verifiedRepair.evidence,outcome.verifiedRepair.generation]);
}

export function watchVerification(services,receipt,outcome,verification) {
    const ref=outcome.issue;
    const skills=outcome.verifiedRepair.generation?.skills;
    const sdk=outcome.sdk;
    const host=outcome.host;
    const current=receipt.watch?.(outcome);
    return ()=>{
        try {
            if (!current?.() || services.host()!==host || !sdk) return false;
            const issue=receipt.issues()?.find(item=>item.id===ref.id);
            const assigned=ref.assistant ? services.skills(ref.assistant) : [];
            return !!issue && issue.status==='closed' && issue.attempts.at(-1)?.id===ref.attempt &&
                verificationKey(issue,outcome)===verification && ref.evidence===evidenceStamp(issue,receipt) &&
                criteriaStamp(issue)===ref.criteria && !!assigned && digest(skillRevisions(assigned))===skills;
        } catch { return false; }
    };
}

export function memoryLookup(context) {
    // Limit expensive SDK validation and workspace hashing to one pass per
    // lookup. Keep no cache across requests, editors or skill changes.
    const {services, files} = context;
    const assignments = new Map();
    let revision, sdk, capabilities;
    return {
        get revision() { return revision ??= workspaceRevision(files); },
        get sdk() {
            if (sdk === undefined) {
                try {
                    capabilities = services.validator?.(files)?.capabilities;
                    sdk = capabilities?.fingerprint || services.sdk(files) || false;
                } catch { sdk = false; }
            }
            return sdk;
        },
        skills(id) {
            if (!assignments.has(id)) {
                const skills = id ? services.skills?.(id) : [];
                assignments.set(id, skills && dependencyIndex({files, targets:[], skills, capabilities}));
            }
            return assignments.get(id);
        },
    };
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
    const lookup = context.lookup || memoryLookup(context);
    // Resolve live issue receipts before traversing any chain. Storage order
    // (newest first) must not let a descendant outrun a reopened ancestor.
    const observations = new Map();
    for (const entry of state.entries) {
        const {outcome, revision} = entry.history.at(-1);
        if (!outcome?.issue) continue;
        const issue = records.get(outcome.issue.id);
        let reason;
        try { reason = unavailable(issue, outcome, entry, {...context, lookup}); }
        catch { reason = 'Evidence unavailable'; }
        const verification = outcome.verifiedRepair && !reason && verificationKey(issue, outcome);
        const review = entry.lessonReview;
        const decision = review?.verification === verification && review?.revision === revision ? review : undefined;
        observations.set(entry.id, {entry, issue, outcome, reason, verification, decision});
    }
    const graph = evidenceGraph(state.entries, {capacity: state.capacity, now: context.now,
        derived: revisionLinks(state.entries), currentIssue(parent) {
            const prior = observations.get(parent.id);
            return !!prior && !prior.reason && !['restricted','rejected'].includes(prior.decision?.decision);
        }});
    // Select only after all aliases and live ancestry are known. The issue
    // store admits only its latest verified attempt, irrespective of task ID.
    const representatives = new Map();
    function prefer(candidate, prior) {
        if (!prior) return true;
        // A restricted original still takes precedence over its replay.
        for (const key of ['independent', 'permitted', 'reviewed', 'traced', 'verified']) {
            if (candidate[key] !== prior[key]) return candidate[key];
        }
        return candidate.id < prior.id;
    }
    for (const observation of observations.values()) {
        const {entry, outcome, verification, decision} = observation;
        if (observation.reason) continue;
        if (!graph.available(entry)) {
            observation.reason = 'Supporting evidence unavailable';
            continue;
        }
        const key = attemptKey(outcome.issue);
        const candidate = {
            id: entry.id, independent: !!verification && graph.independent(entry),
            permitted: !['restricted','rejected'].includes(decision?.decision),
            reviewed: decision?.decision === 'reviewed', traced: !!outcome.lineage?.complete,
            verified: !!verification,
        };
        if (prefer(candidate, representatives.get(key))) representatives.set(key, candidate);
    }
    const lessons = [];
    for (const observation of observations.values()) {
        const {entry, issue, outcome, verification, decision} = observation;
        const {id, attempt} = outcome.issue;
        let {reason} = observation;
        const duplicate = !reason && representatives.get(attemptKey(outcome.issue)).id !== entry.id;
        if (duplicate) reason = 'Duplicate verification';
        const proof=outcome.verifiedRepair;
        // A current duplicate may still be restricted by its exact receipt.
        // Never use it for positive review, sharing or independent support.
        const reviewable = !reason || (duplicate && context.restrictId === entry.id);
        const engineering=reviewable && verification && {
            version:proof.version,kind:proof.kind,verification,text:lessonText(proof.kind,true),
            failures:proof.failures,criteria:proof.criteria,repaired:proof.repaired,
            decision:decision?.decision || 'pending',correction:decision?.correction,
            assisted:proof.assisted || !!outcome.lineage?.external ||
                !!outcome.lineage?.edges.some(edge=>edge.stages.includes('included')),contract:proof.contract.slice(0,12),evidence:proof.evidence.slice(0,12),
            lineage:proof.lineage.slice(0,12),measuredSteps:proof.ranking?.steps.length || 0,
            outgoing:state.library?.outgoing.find(row=>row.id===entry.id)?.audience,
        };
        lessons.push({
            ...(engineering && {engineering}),
            entryId: entry.id, issueId: id, attempt, number: issue?.number, closed: issue?.status === 'closed',
            revision: issue?.revision, verifiedRevision: issue?.verifiedRevision,
            criteria: issue && criteriaStamp(issue) === outcome.issue.criteria ? issue.expected : undefined,
            paths: issue?.relativePaths, host: outcome.host, sdk: outcome.sdk, checks: outcome.checks,
            tests: outcome.regression?.tests.filter(test => test.passed).length || 0,
            reason, verified: !reason,
        });
    }
    // Count distinct experiments. A duplicate issue, inherited guidance
    // or a second observation of the same dispatch never raises confidence.
    const groups=new Map();
    for (const row of lessons) {
        const lesson=row.engineering;
        if (!row.verified || !lesson || lesson.assisted || ['restricted','rejected'].includes(lesson.decision)) continue;
        const {entry, outcome} = observations.get(row.entryId);
        if (!graph.independent(entry)) continue;
        const proof=outcome.verifiedRepair;
        const key=digest([lesson.kind,proof.scope,proof.contract,proof.policy,proof.tests,
            outcome.dependencies.skills,outcome.sdk,outcome.host]);
        if (!groups.has(key)) groups.set(key,new Set());
        groups.get(key).add(graph.component(entry));
        lesson.origins=groups.get(key);
    }
    for (const {engineering} of lessons) if (engineering) {
        engineering.support=engineering.origins?.size || 0;
        delete engineering.origins;
    }
    const observed = issues.filter(issue => issue.attempts.length);
    const attempts = observed.flatMap(issue => issue.attempts);
    const failed = new Set(attempts.filter(a => a.status === 'failed').map(a => a.id));
    for (const lesson of lessons) if (lesson.reason === 'Rejected proposal') failed.add(lesson.attempt);
    const repeated = observed.filter(i => i.attempts.filter(a => failed.has(a.id)).length > 1);
    const rolledBack = observed.filter(i => i.activity.some(event => event.fromStatus === 'closed' && event.toStatus === 'open'));
    return {
        lessons,
        // Allow the workspace to join only its own surviving linked attempts.
        // Renderer checkpoints are for display and never enter verified ranking.
        attempts:observed.flatMap(issue=>issue.attempts.filter(a=>a.taskLink==='linked')
            .map(a=>({id:a.id,issueId:issue.id,number:issue.number,status:a.status}))),
        skipped: state.capacity?.skipped,
        counts: {
            issues: observed.length, attempts: attempts.length, verified: representatives.size,
            failed: attempts.filter(a => failed.has(a.id)).length,
            stopped: attempts.filter(a => a.status === 'stopped').length,
            recurring: repeated.length, reopened: rolledBack.length,
        },
    };
}
