import {verifiedProof} from '../ai/gateway/verifiedLessons';
import {issueSource, issueSourceSchema} from './pluginIssueLearning';
import {regressionGraph, relatedTests} from '../plugins/validation/regressionContext';
import {readRepair, readRepairSchema} from './readContracts';
import {pageRepair} from './pageContract';
import {observationKeys} from './evidenceIdentity';
import {checkedBehavior, combineEvidence, evidenceGraph, lineageSchema, validationSchema} from './evidenceLineage';
import {environment, observationSchema, observeFindings} from './failureGroups';
import {learnedPatterns, patternSchema, timerSubstitution} from './repairPatterns';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {workspaceRevision as fingerprint} from '../ai/gateway/coreTasks';
import {captureDependencies, dependencySchema, revisionLinks} from './memoryDependencies';
import provenance from '../plugins/publishing/registryPolicy/provenance.json';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.int().nonnegative();
const sdkLabel = z.string().max(80).regex(/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?$/);
export const outcomeFiles = z.array(z.strictObject({path: z.string().startsWith('/').max(4096), content: z.string()})).max(4096)
    .refine(items => new Set(items.map(item => item.path)).size === items.length);
const testKey = file => hash([file.path, file.content]);
const step = z.enum(['workspace', 'edit', 'repair']);
const check = z.enum(['source', 'contracts', 'publishing', 'types', 'build', 'tests', 'acceptance', 'deployment', 'security']);
const status = z.enum(['passed', 'failed', 'blocked', 'not-run', 'unavailable']);
const feedback = z.enum(['helpful', 'wrong', 'obsolete']);
const capture = z.uuid();
export const outcomeCommands = [
    z.strictObject({op: z.literal('captureState')}),
    z.strictObject({op: z.literal('regressionHints'), targets: z.array(z.string()).max(4096), tests: outcomeFiles,
        repairPolicy:z.array(z.unknown()).max(3).optional(), files: outcomeFiles.optional(), assistantId: z.string().max(256).optional()}),
    z.strictObject({op: z.literal('issueLearning'), repairPolicy:z.array(z.unknown()).max(3).optional(), files: outcomeFiles}),
    z.strictObject({op: z.literal('accepted'), capture, issueId: z.uuid().optional(), attemptId: z.string().max(256).optional(), task: z.string().min(1).max(256), step,
        assistantId: z.string().max(256).optional(), before: outcomeFiles, changes: outcomeFiles, scoped: z.boolean(), protectedTests: z.boolean()}),
    z.strictObject({op: z.literal('checked'), capture, id: z.uuid(), revision: count,
        checks: z.partialRecord(check, status), rejected: z.boolean(),
        runs: z.array(z.strictObject({path:z.string(), passed:z.boolean()})).max(4096).optional()}),
    z.strictObject({op: z.literal('applied'), capture, id: z.uuid(), revision: count, files: outcomeFiles}),
    z.strictObject({op: z.literal('regression'), capture, files: outcomeFiles, reason: z.enum(['tests', 'editor', 'reverted']),
        id: z.uuid().optional(), restored: outcomeFiles.optional()}),
];
export const feedbackCommand = {feedback, correction: z.string().trim().max(500)};

// Keep the durable allowlist separate from the transient editor payload.
// Neither paths nor diagnostic strings (which can contain source) go to SQLite.
export const outcomeSchema = z.strictObject({
    issue: issueSourceSchema.optional(), verifiedRepair:verifiedProof.optional(),
    regression: z.strictObject({owners:z.array(digest), tests:z.array(z.strictObject({
        file:digest, version:digest, passed:z.boolean().optional(),
    }))}).optional(),
    lineage: lineageSchema.optional(), validations: validationSchema.optional(),
    observation: observationSchema.optional(),
    evolution: z.strictObject({
        version: z.literal(1), environment: digest, manifest: digest, assistant: digest.optional(),
        sdkVersion: sdkLabel.optional(),
        retryOf: z.strictObject({id: z.uuid(), revision: z.int().positive()}).optional(),
    }).optional(),
    readRepair: readRepairSchema.optional(),
    pagination: z.literal(true).optional(), timerSubstitution: z.boolean().optional(),
    dependencies: dependencySchema.optional(), patterns: z.array(patternSchema).max(8).optional(),
    task: digest, step, before: digest, candidate: digest, change: digest,
    scoped: z.boolean(), protectedTests: z.boolean(), replaces: digest.optional(),
    resolved: z.array(z.enum(['window references', 'navigator references', 'feature declarations'])),
    sourceRevision: digest.optional(), host: z.string().max(80), sdk: digest.nullable(), policy: digest,
    approach: z.enum(['manifest', 'source', 'source and manifest']),
    symptoms: z.array(z.enum(['DANGEROUS_RUNTIME_API', 'MISSING_FEATURE', 'MISPLACED_FEATURES',
        'INVALID_FEATURES', 'UNKNOWN_FEATURE', 'registry finding'])),
    initial: count, remaining: count, checks: z.record(check, status),
    alternatives: z.array(digest).max(5),
    checked: z.boolean(), rejected: z.boolean(), applied: z.boolean(), appliedAt: count.optional(),
    claim: z.enum(['candidate', 'local source pass', 'stale']),
    feedback: feedback.optional(), correction: feedbackCommand.correction.optional(),
    reversal: z.enum(['tests', 'editor', 'reverted']).optional(),
});
export const registryPolicyRevision = hash(provenance);
// A documentation change need not invalidate a source repair. Include all
// other files, including manifests, locks, tests and ignored dependencies.
export const sourceRevision = files => fingerprint(files.filter(file => !/\.md$/i.test(file.path)));
const current = entry => entry.history.at(-1);
const active = entry => current(entry).status !== 'disabled';

const results = (checks = {}) => Object.fromEntries(check.options.map(id => [id, checks[id] || 'not-run']));

function accepted(data, entries, services, trace, receipt) {
    const {before, changes, step} = data;
    const merged = new Map(before.map(file => [file.path, file]));
    for (const file of changes) merged.set(file.path, file);
    const after = [...merged.values()];
    const issue = data.issueId && issueSource(data, after, receipt);
    if (data.issueId && !issue) return;
    const candidate = fingerprint(after);
    const baseline = fingerprint(before);
    if (candidate === baseline) return;
    const task = hash(data.task);
    const siblings = entries.filter(entry => {
        const item = current(entry).outcome;
        return item?.task === task && item.step === step;
    });
    const entry = siblings.find(item => current(item).outcome.candidate === candidate);
    if (entry && (!active(entry) || current(entry).outcome.applied || current(entry).outcome.claim === 'stale')) return;

    // A → B → A must retain what B used, even if A arrives again without
    // a receipt. Keep the original origin first on reacceptance.
    const prior = entry && current(entry).outcome;
    const receipts = [trace, ...siblings.filter(e => e !== entry).map(e => current(e).outcome.lineage)];
    if (prior) receipts.unshift(prior.lineage);
    const lineage = combineEvidence(receipts);
    if (entry) return {entry, outcome: lineage ? {...prior, lineage} : prior};
    const initial = services.publish(before);
    const remaining = services.publish(after);
    // Describe only differences the registry actually observed. Never copy
    // arbitrary identifiers or infer intent from the assistant's explanation.
    const resolved = [
        ['window references', /^DANGEROUS_RUNTIME_API: .*: Reference to window is forbidden\.$/],
        ['navigator references', /^DANGEROUS_RUNTIME_API: .*: Reference to navigator is forbidden\.$/],
        ['feature declarations', /^(MISSING_FEATURE|MISPLACED_FEATURES|INVALID_FEATURES|UNKNOWN_FEATURE):/],
    ].filter(([, pattern]) => initial.errors.some(error => pattern.test(error))
        && !remaining.errors.some(error => pattern.test(error))).map(([label]) => label);
    const replaces = entries.find(item => {
        const prior = current(item).outcome;
        return active(item) && prior?.applied && prior.candidate === baseline;
    });
    const manifest = changes.some(file => file.path === '/package.json');
    const symptoms = [...new Set(initial.errors.map(error =>
        /^(DANGEROUS_RUNTIME_API|MISSING_FEATURE|MISPLACED_FEATURES|INVALID_FEATURES|UNKNOWN_FEATURE):/.exec(error)?.[1]
        || 'registry finding'))];
    const dependencies = captureDependencies(before, changes.map(file => file.path),
        data.assistantId ? services.skills?.(data.assistantId) ?? null : [], changes);
    // Only the live issue projection may classify a linked repair.
    // Never derive independent lessons that survive reopening its source.
    const patterns = issue ? [] : learnedPatterns(before, after, changes.map(file => file.path));
    const {fingerprint: sdk, sdkVersion} = services.sdkIdentity?.(after) ?? {fingerprint: services.sdk(after)};
    const proof = !issue && readRepair(before, changes, sdk);
    const testFiles = data.protectedTests ? relatedTests({graph:regressionGraph(before),
        targets:changes.map(file => file.path)}).map(row => row.file) : [];
    const lesson=issue && data.protectedTests && data.scoped && receipt?.proof?.(data);
    const verifiedRepair = lesson && lesson.before === baseline && lesson.after === candidate && dependencies.complete &&
        lesson.generation?.skills === hash(dependencies.skills) ? lesson : undefined;
    // Keep the immediate link. Flattening a verified replay to its oldest
    // experiment would bypass withdrawal of intermediate proofs.
    const aliases = new Set(observationKeys({lineage, verifiedRepair}));
    const previousObservation = entries.find(other => observationKeys(current(other).outcome)
        .some(key => aliases.has(key))) || entries.find(other => current(other).outcome?.task === task);
    const retryOf = previousObservation && {id: previousObservation.id, revision: current(previousObservation).revision};
    const outcome = {
        evolution: {version: 1, environment: environment(before), ...(data.assistantId && {assistant: hash(data.assistantId)}),
            ...(sdk && sdkLabel.safeParse(sdkVersion).success && {sdkVersion}),
            manifest: hash(before.find(f => f.path === '/package.json')?.content ?? null), retryOf},
        ...(verifiedRepair && {verifiedRepair}),
        ...(issue && {issue}),
        ...(testFiles.length && {regression: {owners:changes.map(file => hash(file.path)),
            tests:testFiles.map(file => ({file:hash(file.path), version:testKey(file)}))}}),
        ...(proof && {readRepair: proof}),
        ...(lineage && {lineage}), ...(!issue && pageRepair(before, changes) && {pagination: true}),
        observation: observeFindings(before, after, changes.map(file => file.path), initial, remaining),
        ...(patterns.some(p => p.kind === 'timer') && {timerSubstitution: timerSubstitution(before, changes)}),
        ...(patterns.length && {patterns}), dependencies, task, step, before: baseline, candidate, change: fingerprint(changes),
        scoped: data.scoped, protectedTests: data.protectedTests, resolved,
        ...(replaces && {replaces: current(replaces).outcome.candidate}),
        sourceRevision: sourceRevision(before), policy: registryPolicyRevision, host: services.host(), sdk,
        approach: manifest ? changes.length > 1 ? 'source and manifest' : 'manifest' : 'source',
        symptoms, initial: initial.errors.length, remaining: remaining.errors.length,
        checks: results(),
        alternatives: siblings.filter(item => active(item) && current(item).outcome.rejected)
            .slice(0, 5).map(item => current(item).outcome.candidate),
        checked: false, rejected: false, applied: false, claim: 'candidate',
    };
    return {entry, outcome};
}

export function transition(data, entries, services, trace, receipt) {
    if (data.op === 'accepted') return accepted(data, entries, services, trace, receipt);
    if (data.op === 'checked' || data.op === 'applied') {
        const entry = entries.find(item => item.id === data.id);
        if (!entry || !active(entry) || current(entry).revision !== data.revision) return;
        const prior = current(entry).outcome;
        if (!prior || prior.applied || prior.claim === 'stale') return;
        if (data.op === 'checked') {
            const outcome = {...prior, checked:true, checks:results(data.checks), rejected:data.rejected};
            if (prior.regression) {
                const runs = new Map(data.runs?.map(run => [hash(run.path), run.passed]));
                outcome.regression = {...prior.regression, tests:prior.regression.tests
                    .filter(test => runs.has(test.file)).map(test => ({...test, passed:runs.get(test.file)}))};
            }
            return {entry, outcome};
        }
        if (!prior.checked || prior.rejected || fingerprint(data.files) !== prior.candidate) return;
        // A local publishing claim requires a real baseline failure and a clean
        // host check of the exact bytes read back after the editor write.
        const clean = !prior.issue && prior.initial > 0 && prior.remaining === 0 && prior.checks.publishing === 'passed'
            && !Object.values(prior.checks).includes('failed')
            && services.publish(data.files).valid;
        const validations = prior.issue ? [] : checkedBehavior(data.files, prior.checks);
        return {entry, outcome: {...prior, ...(validations.length && {validations}), applied: true, appliedAt: Date.now(), claim: clean ? 'local source pass' : 'candidate'}};
    }
    const source = fingerprint(data.files);
    const restored = data.reason === 'reverted' && data.restored && fingerprint(data.restored);
    // Never walk backwards through identical repairs on a repeated failure.
    const [entry] = entries.filter(item => {
        const prior = current(item).outcome;
        return prior?.applied && prior.candidate === source && (!data.id || data.id === item.id)
            && (data.reason !== 'reverted' || prior.before === restored);
    }).sort((a, b) => current(b).outcome.appliedAt - current(a).outcome.appliedAt);
    if (!entry || !active(entry) || current(entry).outcome.reversal) return;
    return {entry, outcome: {...current(entry).outcome, reversal: data.reason, claim: 'stale'}};
}

// Ranking signals only. Never confer verification or sharing authority on a later attempt.
export function regressionHints(state, {targets, tests}, verified = new Set()) {
    if (!state.enabled || !state.capture || state.error) return {};
    const owners = new Set(targets.map(hash));
    const currentTests = new Map(tests.map(file => [testKey(file), file.path]));
    const graph = evidenceGraph(state.entries, {capacity: state.capacity, derived: revisionLinks(state.entries),
        currentIssue: parent => verified.has(parent.id)});
    const hints = {};
    const counted = new Map();
    for (const entry of state.entries) {
        const outcome = current(entry).outcome;
        if (!active(entry) || !outcome?.checked || outcome.reversal || outcome.claim === 'stale'
            || ['wrong','obsolete'].includes(outcome.feedback) || !outcome.regression?.owners.some(owner => owners.has(owner))) continue;
        for (const test of outcome.regression.tests) {
            const path = currentTests.get(test.version);
            if (!path) continue;
            const passed = (!outcome.issue || verified.has(entry.id)) && outcome.applied && !outcome.rejected && outcome.checks.tests === 'passed' && test.passed;
            const failed = outcome.rejected && outcome.checks.tests === 'failed' && test.passed === false;
            if (!passed && !failed) continue;
            if (passed ? !graph.available(entry) || outcome.dependencies?.version !== 2 || !outcome.dependencies.complete
                : !graph.availableCounterexample(entry)) continue;
            // Opposing outcomes remain visible even within one task.
            const key = test.version + (passed ? '/pass' : '/fail');
            if (!counted.has(key)) counted.set(key, new Set());
            const identity = graph.component(entry);
            if (counted.get(key).has(identity)) continue;
            counted.get(key).add(identity);
            const hint = hints[path] ||= {passes:0, failures:0};
            hint[passed ? 'passes' : 'failures']++;
        }
    }
    return hints;
}

export function outcomeNote(outcome) {
    const {applied, claim, approach, rejected, initial, remaining, checks} = outcome;
    const stage = applied ? 'applied' : rejected ? 'rejected' : outcome.checked ? 'checked' : 'reply accepted';
    const runs = outcome.regression?.tests.filter(test => test.passed !== undefined) || [];
    const testSummary = runs.length ? ' · ' + runs.filter(test => !test.passed).length + ' of ' + runs.length + ' test files failed' : '';
    return {kind: 'case', outcome,
        text: claim + ' · ' + approach + ' ' + stage + ' · registry findings ' + initial + ' → ' + remaining + testSummary,
        evidence: Object.entries(checks).map(([id, result]) => id + ' ' + result).join(' · ')};
}
