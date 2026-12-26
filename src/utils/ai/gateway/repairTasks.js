import {newTask, assertTask, workspaceRevision, sourceReferences, proposalRevision} from './coreTasks';
import {appendRepairAttempt, historyBlocker} from './repairHistory';
import {answerPaths} from '../generation/repairDecision';
import {sanitizeVirtualWorkspacePath} from '../../../components/editor/utils/aiCodingAgentWorkspacePath';

const owner = workspace => ['editor', workspace];
const unique = values => [...new Set(values)];
const checks = ['types', 'build', 'tests'];
const filesOnly = files => files.map(({path, content}) => ({path, content}));
const token = ({id, sequence}) => ({id, sequence});

function blocker(task, {workspace, files, snapshot, sdk, policy, contract}) {
    if (task.repair.contract !== contract) return 'Independent checks changed. Review a fresh repair.';
    if (task.repair.applying) return 'Application already started. Inspect the workspace and recovery snapshot before starting another repair.';
    if (task.workspace !== workspace || task.revision !== workspaceRevision(files)) return 'Workspace source changed. Start a fresh repair with the current files.';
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
    let task = store.inspect(key);
    const save = fields => {
        const state = {...task.repair, ...fields};
        // Bind result capture to the same atomic write as the host's candidate
        // or saved decision. A ledger write alone never acknowledges a result.
        const sent = state.usage?.dispatch;
        if (sent?.outcome === 'response' && (fields.flow?.staged || fields.questions?.length ||
            fields.completed?.some(file => file.path === sent.step || state.direct || fields.flow?.phase === 'ready'))) {
            state.capturedDispatch = sent.id;
        }
        task = store.save(key, {...task, repair: state, steps: state.completed.map(file => file.path),
            pending: state.pending}, task);
    };
    if (options.resume) {
        assertTask(task, options.resume);
        if (task.repair.issueAttempt !== options.issueAttempt) throw new Error('Return to the linked issue to resume this repair.');
        const reason = blocker(task, context) || historyBlocker(task, options.requirements, options.paths);
        if (reason) throw new Error(reason);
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
        task = store.save(key, {...newTask({workspace, revision: workspaceRevision(files), request, answers, findings, pending: paths}),
            repair: {issueAttempt:options.issueAttempt, direct: options.direct === true, snapshot, sdk, policy:context.policy, contract:context.contract,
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
            task = {...task, answers: [...task.answers, ...questions.map(({question}, i) => ({question, answer: answers[i]}))]};
            save({questions: [], paths: [...paths, ...extra], added: [...added, ...extra], pending: [...pending, ...extra]});
        },
        checkpoint({completed, pending}) {
            const paths = [...completed, ...pending].map(file => file.path);
            if (paths.length !== task.repair.paths.length || new Set(paths).size !== paths.length ||
                paths.some(path => !task.repair.paths.includes(path))) throw new Error('Saved repair order mismatch.');
            save({completed: filesOnly(completed), pending: pending.map(file => file.path)});
        },
    };
}

export function repairCommand(store, context, command) {
    const key = owner(context.workspace);
    if (command.op === 'discard') return store.discard(key, command.token);
    const task = store.inspect(key);
    if (command.op === 'inspect' && task?.repair?.issueAttempt) return null;
    const lostBaseline = task?.repair?.history && !task.repair.flow?.staged && !task.repair.completed.length && !task.repair.pending.length;
    const review = lostBaseline ? 'The proposal broke a passing workspace test. Review a fresh repair.' : '';
    if (command.op === 'inspect') return task && {...task, reason: blocker(task, context) || review};
    assertTask(task, command.token);
    const reason = blocker(task, context) || historyBlocker(task, command.requirements, command.paths);
    if (reason) throw new Error(reason);
    const state = task.repair;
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
    const candidate = proposalRevision(proposal, requirements);
    const stale = historyBlocker(task, requirements ?? null);
    if (stale) throw new Error(stale);
    if (command.op === 'validate') {
        if (state.flow && state.flow.phase !== 'ready') throw new Error('Review the failed checks before applying.');
        if (state.flow && workspaceRevision(proposal) !== workspaceRevision(state.completed)) {
            throw new Error('The validated proposal changed. Review a fresh repair.');
        }
        if (!state.flow && candidate === state.candidate) return {...token(task), passed: state.checks};
        // Keep the latest normalized drafts, including corrections from a
        // validation retry. A supplemental manifest is host-derived on resume.
        const completed = filesOnly(proposal.filter(file => state.paths.includes(file.path)));
        // Never replace the recovery source with an unmeasured retry.
        return {...update({candidate, completed:state.history?.best || state.history?.reference ? state.completed : completed, checks: [], outstanding: checks}), passed: []};
    }
    if (command.op === 'issueEvidence' && state.issueAttempt) {
        if (workspaceRevision(proposal) !== workspaceRevision(state.completed)) throw new Error('The issue proposal changed.');
        const history = appendRepairAttempt(task, context.files, command, candidate, state.baselineChecks);
        return history === state.history ? token(task) : update({history});
    }
    if (command.op === 'observe') {
        const history = appendRepairAttempt(task, context.files, command, candidate, state.baselineChecks);
        if (history === state.history) {
            const retained = history.best || history.reference;
            return {...token(task), replay:true, retained:!!retained && retained.candidate !== candidate};
        }
        if (candidate !== state.candidate) throw new Error('The validation candidate changed.');
        const best = history.best;
        const completed = best ? best.files.filter(file=>state.paths.includes(file.path)) : state.completed;
        const current = history.attempts.at(-1);
        // A first regression has no earlier proposal to restore. The original
        // workspace is the protected baseline. Keep only the rejection facts.
        if (!best && !history.reference && current.verdict === 'regressed') {
            const next = update({history, completed:[], candidate:undefined, checks:[], outstanding:checks});
            return {...next, verdict:current.verdict, baselineRetained:true};
        }
        // Check receipts only ever belong to the exact proposal that earned them.
        const retained = best || history.reference;
        const rollback = retained && retained.candidate !== candidate;
        const next = update({history, completed, ...(rollback && {candidate:undefined, checks:[], outstanding:checks})});
        return {...next, verdict:current.verdict, retained:!!rollback};
    }
    if (candidate !== state.candidate) throw new Error('The validation candidate changed.');
    if (command.op === 'passed' && state.outstanding.includes(command.check)) {
        return update({checks: [...state.checks, command.check], outstanding: state.outstanding.filter(step => step !== command.check)});
    }
    if (command.op === 'apply' && !state.outstanding.length && state.completed.length) return update({applying: true});
    throw new Error('Finish validation before applying a saved repair.');
}
