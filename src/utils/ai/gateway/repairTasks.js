import {verificationPaths} from './protectedVerification';
import {newTask, assertTask, workspaceRevision, sourceReferences, proposalRevision} from './coreTasks';
import {appendRepairAttempt, historyBlocker, preservesVerification, measuredTests, presentationFor, retainedProposal, revisionOf, testRevision} from './repairHistory';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {answerPaths} from '../generation/repairDecision';
import {sanitizeVirtualWorkspacePath} from '../../../components/editor/utils/aiCodingAgentWorkspacePath';

const owner = workspace => ['editor', workspace];
const unique = values => [...new Set(values)];
const checks = ['types', 'build', 'tests'];
const filesOnly = files => files.map(({path, content}) => ({path, content}));
const token = ({id, sequence}) => ({id, sequence});

// Pre-upgrade records could copy a failed first attempt into completed.
// Never expose those bytes on inspection or claim them on resume.
function safeSnapshot(task) {
    const state = task?.repair;
    const flow = state?.flow;
    const history = state?.history;
    if (!history || !flow || flow.staged || flow.phase === 'ready' || state.pending.length ||
        history.best || history.reference || !state.completed.length) return task;
    return {...task,steps:[],repair:{...state,completed:[],candidate:undefined,checks:[],outstanding:checks}};
}

function blocker(task, {workspace, files, snapshot, sdk, policy, contract}) {
    if (task.repair.contract !== contract) return 'Independent checks changed. Review a fresh repair.';
    if (task.repair.applying) return 'Application already started. Inspect the workspace and recovery snapshot before starting another repair.';
    if (task.workspace !== workspace || task.revision !== workspaceRevision(files)) return 'Workspace source changed. Start a fresh repair with the current files.';
    if (task.repair.verification && task.repair.verification !== testRevision(files))
        return 'Verification inputs changed. Review a fresh repair.';
    if (task.repair.snapshot !== snapshot) return 'Snapshot switched. Restore the original snapshot or start a fresh repair.';
    if (task.repair.sdk !== sdk) return 'SDK or host changed. Start a fresh request to revalidate the proposal.';
    if (task.repair.policy && task.repair.policy !== policy) return 'Permissions or routing changed. Review a fresh repair.';
    return historyBlocker(task);
}

// Only the request sent to the provider is compacted. The checkpoint remains
// authoritative for scope, completed files, interaction checks and approvals.
export function resumedRepairPrompt(record, summarized = false) {
    const findings = record.findings.map(text => {
        if (!summarized) return text;
        let finding;
        try { finding = JSON.parse(text); } catch { return text; }
        if (typeof finding?.issue !== 'string' || !record.repair.paths.includes(finding.file)
            || record.repair.interactionPaths.includes(finding.file)) return text;
        const {file, code, issue, severity} = finding;
        return JSON.stringify({file, code, issue, severity});
    });
    return [record.request, ...findings].join('\n');
}

export function openRepair(store, context, options) {
    const {workspace, files, sdk, snapshot} = context;
    const key = owner(workspace);
    let task = safeSnapshot(store.inspect(key));
    const protectedPaths = context.guarded && verificationPaths(files);
    const requireImplementation = paths => {
        if (protectedPaths && paths.some(path=>protectedPaths.has(path)))
            throw new Error('Protected verification inputs cannot be repaired. Review test maintenance separately.');
    };
    const save = fields => {
        const state = {...task.repair, ...fields};
        // Re-saving a flow (including a stale staged draft) is not evidence
        // that the latest provider response was consumed.
        const sent = state.usage?.dispatch;
        if (sent?.outcome === 'response' && fields.questions?.length) state.capturedDispatch = sent.id;
        task = store.save(key, {...task, repair: state, steps: state.completed.map(file => file.path),
            pending: state.pending}, task);
    };
    if (options.resume) {
        assertTask(task, options.resume);
        if (task.repair.issueAttempt !== options.issueAttempt) throw new Error('Return to the linked issue to resume this repair.');
        const reason = blocker(task, context) || historyBlocker(task, options.requirements, options.paths);
        if (reason) throw new Error(reason);
        if (!!task.repair.verification !== !!context.guarded)
            throw new Error('Repair permissions changed. Start a fresh repair.');
        requireImplementation(task.repair.paths);
        const validationOnly = !!task.repair.flow?.staged;
        if (!validationOnly && (task.repair.imageFingerprint || '') !== (context.imageFingerprint || '')) {
            throw new Error('Reattach the original screenshot to resume this repair.');
        }
        if (!validationOnly && (task.repair.contextFingerprint || '') !== (context.contextFingerprint || '')) {
            throw new Error('Reattach the same message references in the original order to resume this repair.');
        }
        save({}); // Claim this exact revision before restoring a decision or dispatching.
    } else {
        const {paths, interactionPaths = [], answers, request, findings, recoveryPath, migrateGuide = false} = options;
        if (!paths.length || paths.length !== new Set(paths).size || paths.some(path =>
            sanitizeVirtualWorkspacePath(path) !== path || !files.some(file => file.path === path))) throw new Error('Invalid task scope.');
        requireImplementation(paths);
        task = store.save(key, {...newTask({workspace, revision: workspaceRevision(files), request, answers, findings, pending: paths}),
            repair: {issueAttempt:options.issueAttempt, direct: options.direct === true, snapshot, sdk, policy:context.policy, contract:context.contract,
                verification:protectedPaths ? testRevision(files,protectedPaths) : undefined, range:options.direct ? options.range : undefined,
                baselineChecks:context.contract ? undefined : context.baselineChecks || undefined, imageFingerprint: context.imageFingerprint || undefined,
                contextFingerprint: context.contextFingerprint || undefined, sources: sourceReferences(files), paths, added: [], interactionPaths,
                recoveryPath, migrateGuide, completed: [], pending: paths, questions: [], checks: [], outstanding: checks, applying: false}}, task);
    }
    return {
        get record() { return task; },
        get token() { return token(task); },
        save,
        accept(answers) {
            const {questions, paths, pending, added} = task.repair;
            if (!questions.length || questions.length !== answers.length) throw new Error('No matching saved decision.');
            const extra = unique(questions.flatMap((question, i) => answerPaths(question, answers[i]))).filter(path => !paths.includes(path));
            requireImplementation(extra);
            if (task.repair.direct && extra.length) throw new Error('A Fix cannot add files to its scope.');
            task = {...task, answers: [...task.answers, ...questions.map(({question}, i) => ({question, answer: answers[i]}))]};
            save({questions: [], paths: [...paths, ...extra], added: [...added, ...extra], pending: [...pending, ...extra]});
        },
        checkpoint({completed, pending}) {
            if (task.repair.verification && !preservesVerification(files,completed,task.repair.verification))
                throw new Error('Protected verification inputs changed. Review test maintenance separately.');
            const paths = [...completed, ...pending].map(file => file.path);
            if (paths.length !== task.repair.paths.length || new Set(paths).size !== paths.length ||
                paths.some(path => !task.repair.paths.includes(path))) throw new Error('Saved repair order mismatch.');
            const {usage, direct, pending:previous} = task.repair;
            const sent = usage?.dispatch;
            const captured = sent?.outcome === 'response' && completed.some(file =>
                previous.includes(file.path) && (direct || file.path === sent.step));
            save({completed: filesOnly(completed), pending: pending.map(file => file.path),
                ...(captured && {capturedDispatch:sent.id})});
        },
    };
}

export function repairCommand(store, context, command) {
    const key = owner(context.workspace);
    if (command.op === 'discard') return store.discard(key, command.token);
    const task = safeSnapshot(store.inspect(key));
    if (command.op === 'inspect' && task?.repair?.issueAttempt) return null;
    const lostBaseline = task?.repair?.history && !task.repair.flow?.staged && !task.repair.completed.length && !task.repair.pending.length;
    const review = !lostBaseline ? '' : task.repair.history.attempts.at(-1)?.verdict === 'regressed'
        ? 'The proposal broke a passing workspace test. Review a fresh repair.'
        : 'No verified draft was retained. The workspace is unchanged. Review a fresh repair.';
    if (command.op === 'inspect') return task && {...task, reason: blocker(task, context) || review};
    assertTask(task, command.token);
    const reason = blocker(task, context) || historyBlocker(task, command.requirements, command.paths);
    if (reason) throw new Error(reason);
    const state = task.repair;
    if (!state.flow && (state.verification || (state.direct && state.policy)))
        throw new Error('This repair has no validation evidence. Start a fresh repair.');
    if (review && command.op === 'resume') throw new Error(review);
    const update = fields => token(store.save(key, {...task,
        steps:(fields.completed || state.completed).map(file=>file.path),
        repair: {...state, ...fields}}, task));
    if (state.issueAttempt && (command.op !== 'issueEvidence' || command.issueAttempt !== state.issueAttempt)) {
        throw new Error('Return to the linked issue to review this repair.');
    }
    if (command.op === 'verify') return token(task);
    if (command.op === 'resume' && !state.pending.length) return update({});
    if (command.op === 'snapshot') return update({snapshot: command.next});
    if (state.pending.length || state.questions.length) throw new Error('Finish the pending repair steps first.');
    // The same manifest bytes can enable a different set of calls in a revised proposal.
    if (['manifest', 'approved'].includes(command.op) && command.file?.path === '/package.json') {
        if (state.direct && state.flow && command.op === 'manifest')
            throw new Error('Review a fresh Fix for a different manifest.');
        const changes = command.proposal || state.completed;
        const approval = workspaceRevision([...changes.filter(file => file.path !== '/package.json'), command.file]);
        return command.op === 'manifest' ? update({approvedManifest: approval}) : {approved: state.approvedManifest === approval};
    }
    if (command.op === 'approved') return {approved: false};
    const {proposal, requirements} = command;
    if (!proposal.length || proposal.some(file => !state.paths.includes(file.path) &&
        !(file.path === '/package.json' && state.approvedManifest === workspaceRevision(proposal)))) {
        throw new Error('The proposal exceeds the authorized paths.');
    }
    if (new Set(proposal.map(file=>file.path)).size !== proposal.length) throw new Error('Duplicate proposal file.');
    if (state.verification && !preservesVerification(context.files,proposal,state.verification))
        throw new Error('Protected verification inputs changed. Review test maintenance separately.');
    const candidate = proposalRevision(proposal, requirements);
    const stale = historyBlocker(task, requirements ?? null);
    if (stale) throw new Error(stale);
    if (state.flow) {
        const {flow, history} = state;
        if (flow.phase !== 'ready') throw new Error('Review the failed checks before applying.');
        const current = history?.attempts.at(-1);
        const presented = flow.presented;
        if (!current || !presented || flow.rolledBack || current.candidate !== candidate ||
            flow.measuredCandidate !== candidate || workspaceRevision(proposal) !== workspaceRevision(state.completed) ||
            revisionOf(presented) !== revisionOf(presentationFor(task,current)) ||
            (flow.reviewer && flow.reviewer.revision !== presented.revision) ||
            (state.usage?.dispatch && (state.usage.dispatch.id !== state.capturedDispatch ||
                state.capturedDispatch !== (flow.reviewer?.id ?? presented.response?.id))) ||
            current.tests !== testRevision(context.files) || flow.suite !== current.suite ||
            revisionOf(flow.independent ?? null) !== revisionOf(current.independent ?? null) ||
            (state.direct && (!presented.response || presented.response.revision !== workspaceRevision(proposal.filter(f=>state.paths.includes(f.path))))) ||
            ((state.direct || command.reviewRevision) && command.reviewRevision !== presented.revision)) {
            throw new Error('The validated proposal changed. Review a fresh repair.');
        }
        if (command.op === 'observe' || command.op === 'issueEvidence')
            throw new Error('The checked repair already has a validation record.');
        if (command.op === 'apply' && (command.reviewRevision !== presented.revision ||
            revisionOf(measuredTests(context.files, command.results)) !== presented.execution)) {
            throw new Error('The validation evidence changed since Review. Check the complete suite again.');
        }
    }
    if (command.op === 'validate') {
        if (!state.flow && candidate === state.candidate) return {...token(task), passed: state.checks};
        // Keep the latest normalized drafts, including corrections from a
        // validation retry. A supplemental manifest is host-derived on resume.
        const completed = filesOnly(proposal.filter(file => state.paths.includes(file.path)));
        // Never replace the recovery source with an unmeasured retry.
        return {...update({candidate, completed:state.history ? state.completed : completed, checks: [], outstanding: checks}), passed: []};
    }
    if (command.op === 'issueEvidence' && state.issueAttempt) {
        if (workspaceRevision(proposal) !== workspaceRevision(state.completed)) throw new Error('The issue proposal changed.');
        const history = appendRepairAttempt(task, context.files, command, candidate, state.baselineChecks);
        if (history === state.history) return token(task);
        const retained = retainedProposal(task,history,proposal);
        return update({history, completed:filesOnly(retained.files)});
    }
    if (command.op === 'observe') {
        const history = appendRepairAttempt(task, context.files, command, candidate, state.baselineChecks);
        if (history === state.history) {
            const retained = history.best || history.reference;
            return {...token(task), replay:true, retained:!!retained && retained.candidate !== candidate};
        }
        if (candidate !== state.candidate) throw new Error('The validation candidate changed.');
        const current = history.attempts.at(-1);
        // Ordinary (non-adaptive) editor repairs can have no test suite.
        // They still need a complete validation before manual Apply.
        const validated = !state.outstanding.length && !state.contract &&
            (current.verdict === 'unchanged' && current.executed?.every(([,passed])=>passed) ||
             current.verdict === 'incomparable' && ![...context.files,...proposal].some(f=>isGeneratedTestFile(f.path)) &&
             ['source','contracts','publishing','types','build'].every(id=>current.gates.some(([name,status])=>name===id && status==='passed')));
        const retained = retainedProposal(task,history,proposal,validated);
        const completed = filesOnly(retained.files.filter(file=>state.paths.includes(file.path)));
        const rollback = retained.presented?.candidate !== candidate;
        const next = update({history, completed, ...(rollback && {candidate:undefined, checks:[], outstanding:checks})});
        return {...next, verdict:current.verdict, retained:rollback && !!completed.length,
            baselineRetained:!completed.length};
    }
    if (candidate !== state.candidate) throw new Error('The validation candidate changed.');
    if (command.op === 'passed' && state.outstanding.includes(command.check)) {
        return update({checks: [...state.checks, command.check], outstanding: state.outstanding.filter(step => step !== command.check)});
    }
    if (command.op === 'apply' && !state.outstanding.length && state.completed.length) {
        const scoped = state.flow ? proposal : proposal.filter(file=>state.paths.includes(file.path));
        if (workspaceRevision(scoped) !== workspaceRevision(state.completed))
            throw new Error('The retained proposal changed. Review a fresh repair.');
        return update({applying:true, approvedRevision:state.flow?.presented?.revision ?? candidate});
    }
    throw new Error('Finish validation before applying a saved repair.');
}
