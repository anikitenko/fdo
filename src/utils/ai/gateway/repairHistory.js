import {verificationInputs} from './protectedVerification';
import {behaviorSchema, describeFailure} from './repairBehavior';
import {independentSchema, allowsReview, matchesIndependent} from './independentVerification';
import {stampSkillFingerprint} from '../../sdk/pluginGuideFingerprint';
import {starterGuideWithCriteria} from '../../plugins/authoring/starterGuideMigration';
import {readPluginAcceptanceCriteria} from '../../plugins/authoring/pluginAcceptanceCriteria';
import {parse} from '@babel/parser';
import generatorModule from '@babel/generator';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {compareTestExecutions, indexTestExecutions, testExecutionFingerprint} from '../../../components/editor/utils/aiTestRepairProgress';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {fingerprintWorkspaceFiles} from '../../../components/editor/utils/workspaceFingerprint';
import {collectRepairObservations, RepairObservation, verificationFingerprint} from './repairObservations';

export const revisionOf = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Only the deliberately paused, durably captured response can continue
// into a correction. Ordinary staged crash recovery stays validation-only.
export function hasPausedDraft(state) {
    const sent = state?.usage?.dispatch;
    return !!state?.issueAttempt && state.flow?.phase === 'paused' && state.flow.reason === 'intentional' &&
        !!state.flow.stagedRevision && state.flow.stagedRevision === state.flow.response?.revision && !!state.flow.staged &&
        sent?.status === 'completed' && sent.outcome === 'response' &&
        sent.id === state.capturedDispatch && sent.id === state.flow.response?.id;
}

// A settled measurement can fund a forecast, never an approval. Only the
// current improved draft may resume its own outstanding correction.
export function hasPausedCorrection(state) {
    const flow=state?.flow;
    if (!state?.issueAttempt || state.direct || flow?.phase!=='paused' || flow.reason!=='intentional' ||
        !flow.pendingCorrection || flow.staged || flow.rolledBack || !flow.remaining ||
        state.pending.length || state.questions.length) return false;
    const {history,usage}=state;
    const last=history?.attempts.at(-1);
    const step=flow.decisions?.at(-1);
    const sent=usage?.dispatch;
    return last?.verdict==='improved' && history.best?.id===last.id && last.id===flow.presented?.attempt &&
        flow.pendingCorrection===flow.presented.revision && flow.measuredCandidate===last.candidate &&
        step?.round===flow.round && step.action==='correct' && step.observation?.candidate===last.candidate &&
        sent?.status==='completed' && sent.outcome==='response' && sent.id===state.capturedDispatch &&
        sent.id===last.response?.id && sent.number===usage.requests;
}

const key = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.int().nonnegative();
const checks = z.array(z.tuple([key, z.boolean()]));
const strategy = z.enum(['single-file','multi-file','fixture','unchanged']);
const verdict = z.enum(['reference','improved','regressed','unchanged','incomparable','blocked']);
export const repairReceipt = z.strictObject({
    model:z.string().regex(/^[a-z0-9_@./:~+-]{1,160}$/i).optional(),omitted:count.optional(),
    respondent:key.nullable().optional(), unstable:z.boolean().optional(), localEdit:z.boolean().optional(),
    route:key.nullable(), cost:z.number().nonnegative().nullable(), elapsed:count.nullable(), requests:count.nullable(),
});
// Only hashes cross the dispatch boundary. Keep the stamp on the response
// even when a subsequent reviewer or correction replaces the latest receipt.
export const generationStamp = z.strictObject({skills:key, owner:key});
export const capturedResponse = z.strictObject({id:z.uuid(), revision:key, generation:generationStamp.optional()});
export const presentation = z.strictObject({
    attempt:key, candidate:key, revision:key, tests:key, execution:key, suite:z.string().optional(),
    response:capturedResponse.optional(),
});
const protectedChecks = {presentation:presentation.optional(), id:key, candidate:key, executed:checks, passedGates:z.array(RepairObservation.shape.stage)};
const repairMethod = z.enum(['initial','correct','change','restore','decompose']);
const attempt = z.strictObject({
    id:key, parent:key.nullable(), candidate:key, tests:key, strategy, verdict,
    suite:z.string().optional(), response:capturedResponse.optional(),
    independent:independentSchema.optional(), shape:key.optional(), family:key.optional(),
    method:repairMethod.optional(), behavior:behaviorSchema.optional(),
    executed:checks.nullable(), gates:z.array(z.tuple([RepairObservation.shape.stage, RepairObservation.shape.outcome])),
    failures:z.array(key), recurrence:count, ...repairReceipt.shape,
});

// Only the best proposal retains file contents. All other attempts contain
// bounded local measurements. History is part of the same atomic task file.
export const repairHistorySchema = proposal => z.strictObject({
    version:z.literal(1), baseline:key, tests:key, scope:key, criteria:key, sdk:key,
    baselineChecks:checks.nullable(), reference:z.strictObject(protectedChecks).nullable(),
    best:z.strictObject({...protectedChecks, files:z.array(proposal)}).nullable(),
    attempts:z.array(attempt), retired:z.array(key), total:count,
    // Keep only the current checkpoint's cycle evidence after large test
    // matrices have been evicted. Never retain the implementation here.
    compacted:z.array(z.strictObject({parent:key.nullable(),candidate:key,shape:key.optional(),
        method:repairMethod.optional(), behavior:behaviorSchema.optional(), family:key.optional(), executed:z.boolean()})).optional(),
});

export const testRevision = (files, roles) => revisionOf(verificationInputs(files,roles));

export function preservesVerification(files, proposal, baseline, rejected) {
    const before = verificationInputs(files);
    if (baseline !== revisionOf(before)) {
        rejected?.();
        return false;
    }
    const merged = new Map(files.map(file=>[file.path,file]));
    for (const file of proposal) merged.set(file.path,file);
    const after = verificationInputs([...merged.values()]);
    const matches = baseline === revisionOf(after);
    if (!matches) rejected?.(before,after);
    return matches;
}

// Review SKILL.md and resume authorizes only the installed SDK stamp and
// the starter's own test mapping. An arbitrary model-authored guide, even
// one with the right fingerprint, cannot redefine what counts as progress.
export function approvedMigration(state, files, proposal) {
    if (!state.migrateGuide) return false;
    const before = files.find(file => file.path === '/SKILL.md')?.content;
    const after = proposal.find(file => file.path === '/SKILL.md')?.content;
    const fingerprint = state.sdk.split('/').at(-1);
    if (!before || !after || !/^[0-9a-f]{64}$/.test(fingerprint)) return false;
    try {
        const guide = readPluginAcceptanceCriteria(before).length ? before : starterGuideWithCriteria(before, files);
        return !!guide && after.trimEnd() === stampSkillFingerprint(guide, fingerprint).trimEnd();
    } catch { return false; }
}

const scopeRevision = state => revisionOf([[...state.paths].sort(), [...state.interactionPaths].sort(),
    ...(state.range ? [state.range] : [])]);
export const testIdentity = row => revisionOf([row.file,row.name]);

// Only the ordinary workspace test command can seed a baseline. Never infer
// a pass from a process exit code, or substitute results from a staged edit.
export function measuredTests(files, results) {
    const index = indexTestExecutions(results, testIdentity);
    if (!index) return null;
    const expected = new Set(files.map(file=>file.path).filter(isGeneratedTestFile));
    const reported = new Set(results.map(row=>row.file));
    if (!expected.size || expected.size !== reported.size || [...expected].some(path=>!reported.has(path))) return null;
    return [...index].sort(([a],[b]) => a.localeCompare(b));
}

export function historyBlocker(task, requirements, paths) {
    const history = task.repair.history;
    if (!history) return '';
    if (paths && revisionOf([...paths].sort()) !== revisionOf([...task.repair.paths].sort()))
        return 'Approved repair scope changed. Review a fresh proposal.';
    if (task.repair.verification && history.tests !== task.repair.verification)
        return 'Verification inputs changed. Review a fresh repair.';
    if (history.baseline !== task.revision || history.scope !== scopeRevision(task.repair) ||
        history.sdk !== revisionOf(task.repair.sdk)) return 'Repair inputs changed. Review a fresh proposal.';
    if (requirements !== undefined && history.criteria !== revisionOf(requirements ?? null))
        return 'Required checks changed. Review a fresh repair.';
    return '';
}

function compare(history, executed) {
    const reference = history.best?.executed ?? history.baselineChecks ?? history.reference?.executed;
    if (!executed) return 'incomparable';
    if (!reference) return 'reference';
    const current = new Map(executed);
    if (history.baselineChecks) {
        const againstBaseline = compareTestExecutions(new Map(history.baselineChecks), current);
        if (againstBaseline === 'regressed' || againstBaseline === 'incomparable') return againstBaseline;
    }
    return compareTestExecutions(new Map(reference), current);
}

function validationGates(measured) {
    return measured.filter(item=>['validator','checkpoint'].includes(item.origin) && !item.reason)
        .map(({stage,outcome})=>[stage,outcome]);
}

// Local search and stored attempts must accept exactly the same evidence.
// A dedicated security audit may be absent. A required workspace check may not.
export function comparablePublicChecks(files, proposal, {results,observations}, previous) {
    if (!observations?.length) return;
    const merged = [...new Map([...files,...proposal].map(file=>[file.path,file])).values()];
    const executed = measuredTests(merged,results);
    if (!executed || testRevision(files)!==testRevision(merged)) return;
    const gates = validationGates(observations);
    if (passesRequiredGates(gates,executed,observations,results,files,merged,previous)) return executed;
}

function passesRequiredGates(gates, executed, measured, results, files, merged, previous) {
    const status = new Map(gates);
    if (status.size !== gates.length || !['source','contracts','types','build','publishing'].every(id=>status.get(id)==='passed')) return false;
    if (previous?.passedGates.some(id=>status.get(id)!=='passed')) return false;
    if (gates.some(([id, result]) => id !== 'tests' && result !== 'passed' &&
        !(result === 'never-run' && ['security','deployment','acceptance'].includes(id)))) return false;
    const failures = executed?.some(([,passed])=>!passed);
    const baseline = fingerprintWorkspaceFiles(files), candidate = fingerprintWorkspaceFiles(merged);
    const tests = verificationFingerprint(merged);
    if (!tests || measured.some(item=>item.testRevision !== tests || item.baseline !== baseline || item.candidate !== candidate ||
        item.reason === 'missing-evidence' || ['stale','cancelled','unavailable','skipped'].includes(item.outcome))) return false;
    // Match every individual result to the same validation batch. Equal
    // totals do not establish that the same checks actually passed.
    const rows = new Map(measured.filter(item=>item.origin==='runner').map(item=>[item.check,item.outcome]));
    const expected = collectRepairObservations({}, {tests:{results}});
    return status.get('tests') === (failures ? 'failed' : 'passed') && rows.size === executed.length &&
        expected.length === rows.size && expected.every(item=>rows.get(item.check)===item.outcome);
}

// Only canonicalize syntax we can parse. Preserve literals and execution
// order. A parse failure falls back to exact identity, never a guessed match.
export function repairShape(files) {
    const generate = generatorModule.default || generatorModule;
    return revisionOf(files.map(({path,content})=>{
        if (/\.[cm]?[jt]sx?$/i.test(path)) {
            try {
                const tree = parse(content,{sourceType:'module',plugins:['typescript','jsx']});
                content = generate(tree,{minified:true,comments:false}).code;
            } catch { /* An invalid draft can still match exactly. */ }
        }
        return [path,content];
    }).sort(([a],[b])=>a.localeCompare(b)));
}

// The attempt describes the measured bytes. A rollback can present a different
// attempt, or no draft at all when only the workspace baseline is safe.
export function presentationFor(task, item) {
    const {sdk, policy, contract} = task.repair;
    const {id, candidate, tests, executed, suite, response, independent, gates, verdict} = item;
    const execution = revisionOf(executed);
    const revision = revisionOf([task.id, task.revision, task.request, task.answers, scopeRevision(task.repair),
        task.repair.baselineChecks, sdk, policy, contract, id, item.parent, candidate, tests,
        execution, suite, gates, verdict, response, independent && independentSchema.parse(independent)]);
    return {attempt:id, candidate, revision, tests, execution, suite, response};
}

export function retainedProposal(task, history, proposal, ready = false) {
    const latest = history.attempts.at(-1);
    if (ready || latest.verdict === 'reference' || latest.verdict === 'improved') {
        return {files:proposal, presented:presentationFor(task, latest)};
    }
    if (history.best) return {files:history.best.files, presented:history.best.presentation};
    if (history.reference) return {files:task.repair.completed, presented:history.reference.presentation};
    return {files:[], presented:undefined};
}

export function appendRepairAttempt(task, files, command, candidate, baselineChecks) {
    const {proposal, requirements, dispatchId, observations, results, receipt} = command;
    if (typeof dispatchId !== 'string' || !dispatchId) throw new Error('A repair dispatch identifier is required.');
    const state = task.repair;
    const currentTests = testRevision(files);
    if (state.history && state.history.tests!==currentTests)
        throw new Error('Verification inputs changed. Review a fresh repair.');
    const history = state.history || {
        version:1, baseline:task.revision, scope:scopeRevision(state), criteria:revisionOf(requirements ?? null),
        sdk:revisionOf(state.sdk), tests:currentTests, baselineChecks:baselineChecks ?? null,
        reference:null, best:null, attempts:[], retired:[], total:0,
    };
    const id = revisionOf([task.id,dispatchId]);
    if (history.retired.includes(id)) throw new Error('This repair result has already been processed.');
    const replay = history.attempts.find(item=>item.id===id);
    if (replay) {
        if (replay.candidate !== candidate) throw new Error('The repair dispatch already has a different candidate.');
        return history;
    }
    const source = new Map(files.map(file=>[file.path,file.content]));
    const changed = proposal.filter(file=>source.get(file.path)!==file.content);
    const merged = [...new Map([...files,...proposal].map(file=>[file.path,file])).values()];
    const tests = testRevision(merged);
    const executed = measuredTests(merged,results);
    const measured = observations.map(item=>RepairObservation.parse(item));
    const gates = validationGates(measured);
    const failures = [...new Set(measured.filter(item=>item.signature).map(item=>revisionOf(item.signature)))].sort();
    const feature = tests !== history.tests ? 'fixture' : changed.length > 1 ? 'multi-file' : changed.length ? 'single-file' : 'unchanged';
    const comparable = tests===history.tests && (!state.verification || tests===state.verification) && !!executed && !!changed.length &&
        !(changed.some(file=>file.path==='/SKILL.md') && !approvedMigration(state,files,proposal));
    const verified = comparable && passesRequiredGates(gates,executed,measured,results,files,merged,history.best || history.reference);
    // Pending private checks may retain partial public progress only while
    // the protected suite itself still has failures.
    const evidence = command.independent;
    const waitingForSuite = evidence?.reason==='suite' && evidence.status==='blocked' && executed?.some(([,ok])=>!ok);
    const bound = !state.contract || (evidence?.revision===state.contract &&
        matchesIndependent({workspace:task.workspace,files,sdk:state.sdk,policy:state.policy},evidence,proposal));
    const allowed = bound && (waitingForSuite || allowsReview(evidence,state.contract));
    const decision = !comparable ? 'incomparable' : !allowed || !verified ? 'blocked' : compare(history,executed);
    const repeated = failures.length > 0 && history.attempts.findLast(item=>item.strategy===feature &&
        item.failures.length===failures.length && item.failures.every((value,i)=>value===failures[i]));
    const dispatch = receipt || (!history.total && state.receipt);
    const item = {
        id, parent:history.best?.id ?? history.reference?.id ?? null, candidate, tests, strategy:feature,
        suite:testExecutionFingerprint(results) || undefined, response:state.flow?.response,
        independent:command.independent, shape:repairShape(proposal), method:command.method || 'initial',
        family:revisionOf(command.independent?.status==='failed'
            ? command.independent.criteria.map(row=>row.status) : measured.filter(row=>row.outcome==='failed').map(row=>
            revisionOf([row.stage,row.category,row.origin==='runner' ? row.check : row.diagnostic?.code])).sort()),
        executed, gates, failures, verdict:decision, recurrence:repeated ? repeated.recurrence+1 : 1,
        ...(dispatch ? repairReceipt.parse(dispatch) : {route:null,cost:null,elapsed:null,requests:null}),
    };
    if (verified && command.focus && (executed.some(([,ok])=>!ok) || command.independent?.status==='failed')) {
        item.behavior = describeFailure(history,item,command.focus);
    }
    const passedGates = gates.filter(([id,status])=>id!=='tests' && status==='passed').map(([id])=>id);
    const checkpoint = {id,candidate,executed,passedGates,presentation:presentationFor(task,item)};
    const best = decision === 'improved' ? {...checkpoint,files:proposal.map(({path,content})=>({path,content}))} : history.best;
    const attempts = [...history.attempts,item];
    // Bound rejection data by serialized size independently of the retry budget.
    let bytes = Buffer.byteLength(JSON.stringify(attempts));
    const retired = [...history.retired];
    const compacted = (history.compacted || []).filter(row=>row.parent===item.parent);
    while (bytes > 512 * 1024 && attempts.length > 1) {
        const oldest = attempts.shift();
        if (oldest.parent===item.parent) {
            const {parent,candidate,shape,method,family,behavior,executed} = oldest;
            compacted.push({parent,candidate,shape,method,family,behavior,executed:!!executed});
        }
        bytes -= Buffer.byteLength(JSON.stringify(oldest)) + 1;
        retired.push(oldest.id); // Keep replay protection within the existing task size limit.
    }
    return {...history, total:history.total+1, best, attempts, retired, compacted,
        reference:decision==='reference' ? checkpoint : history.reference};
}
