import {repairObserver} from './repairAttribution';
import {verificationRoles} from './protectedVerification';
import {newTask, assertTask, workspaceRevision, sourceReferences, proposalRevision} from './coreTasks';
import {hasPausedDraft, appendRepairAttempt, historyBlocker, preservesVerification, measuredTests, presentationFor, retainedProposal, revisionOf, testRevision} from './repairHistory';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {answerPaths} from '../generation/repairDecision';
import {sanitizeVirtualWorkspacePath} from '../../../components/editor/utils/aiCodingAgentWorkspacePath';

// The workspace slot is for standalone work. Switching the active issue
// never moves a ledger, draft or token into another attempt's record.
export function repairOwner({workspace, generation}, attempt) {
    const key = ['editor', workspace];
    if (generation) key.push(generation);
    if (attempt === undefined) return key;
    if (typeof attempt !== 'string' || !attempt || attempt.trim() !== attempt || attempt.length > 500)
        throw new Error('Invalid linked issue attempt.');
    return [...key, 'attempt', attempt];
}

export function readRepair(store, context, attempt) {
    const key = repairOwner(context, attempt);
    let task = store.inspect(key);
    if (!task && attempt) {
        const legacy = ['editor', context.workspace];
        // The old name alone does not identify a generation. Only adopt an
        // attempt attested by the editor's bound issue store.
        const previous = store.inspect(legacy, attempt);
        if (previous?.repair?.issueAttempt === attempt) {
            if (context.generation && !context.ownsAttempt?.(attempt))
                throw new Error('The saved repair belongs to a different workspace generation.');
            task = store.migrate(legacy, key, previous);
        }
    }
    if (task?.retired) throw new Error('This linked repair was retired. Start a fresh brief.');
    if (task && (task.workspace !== context.workspace || task.repair?.issueAttempt !== attempt))
        throw new Error('Return to the linked issue to review this repair.');
    return safeSnapshot(task);
}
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
    const key = repairOwner(context, options.issueAttempt);
    let task = readRepair(store, context, options.issueAttempt);
    let guideScope;
    // A lost IPC response loses the renderer token, never the host ledger.
    // Explicit stale tokens still go through compare-and-swap unchanged.
    if (task && options.issueAttempt && !options.resume) {
        const state = task.repair;
        if (state.flow?.pendingCorrection)
            throw new Error('Resume the paused correction from its saved task or start a fresh brief.');
        const original = state.paths.filter(path => !state.added.includes(path));
        // Guide review can add just the guide after a host-observed SDK
        // preflight failure. Keep the same claim, policy and ledger.
        if (state.guidePreflight && options.migrateGuide && !state.usage?.requests && !state.direct &&
            !state.history && !state.completed.length && !state.questions.length && !state.added.length &&
            !state.flow?.staged && files.some(file => file.path === '/SKILL.md') &&
            revisionOf(options.paths) === revisionOf(unique(['/SKILL.md', ...original]))) {
            guideScope = options.paths;
        }
        if (task.request !== options.request || !guideScope && ![original, state.paths].some(paths =>
            revisionOf(paths) === revisionOf(options.paths))) {
            throw new Error('The linked repair scope or request changed. Review the saved task before continuing.');
        }
        options = {...options, paths:task.repair.paths, resume:token(task)};
    }
    // Validate the request against the unclaimed record. The workspace
    // revision is checked by blocker below, before advancing the sequence.
    if (options.direct && context.guarded) {
        const [start,end]=options.range || [];
        const targets=files.filter(file=>file.path===options.paths?.[0]);
        if (options.paths?.length!==1 || targets.length!==1 || !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) || start<0 || end<=start || end>targets[0].content.length ||
            targets[0].content.slice(start,end)!==options.selection)
            throw new Error('Invalid saved Fix selection.');
    }
    const roles = context.guarded && verificationRoles(files);
    const requireImplementation = paths => {
        if (!roles) return;
        const path = paths.find(path=>roles.has(path) && roles.get(path).role!=='subject');
        if (path) throw new Error('Protected verification inputs cannot be repaired ('+path+', '+roles.get(path).role+'). Review test maintenance separately.');
    };
    const save = (fields, answers = task.answers) => {
        const state = {...task.repair, ...fields};
        // Re-saving a flow (including a stale staged draft) is not evidence
        // that the latest provider response was consumed.
        const sent = state.usage?.dispatch;
        if (sent?.outcome === 'response' && fields.questions?.length) state.capturedDispatch = sent.id;
        task = store.save(key, {...task, answers, repair: state, steps: state.completed.map(file => file.path),
            pending: state.pending}, task);
    };
    if (options.resume) {
        assertTask(task, options.resume);
        const saved=task.repair;
        if (options.direct===false && saved.direct)
            throw new Error('Resume the saved Fix request from its original file.');
        if (options.direct && (!saved.direct || saved.paths.length!==1 || saved.paths[0]!==options.paths[0] ||
            (context.guarded && revisionOf(saved.range ?? null)!==revisionOf(options.range))))
            throw new Error('Invalid saved Fix target.');

        if (task.repair.issueAttempt !== options.issueAttempt) throw new Error('Return to the linked issue to resume this repair.');
        const reason = blocker(task, context) || historyBlocker(task, options.requirements, options.paths);
        if (reason) throw new Error(reason);
        if (!!task.repair.verification !== !!context.guarded)
            throw new Error('Repair permissions changed. Start a fresh repair.');
        requireImplementation(guideScope || task.repair.paths);
        const validationOnly = !!task.repair.flow?.staged && !hasPausedDraft(task.repair);
        if (!validationOnly && (task.repair.imageFingerprint || '') !== (context.imageFingerprint || '')) {
            throw new Error('Reattach the original screenshot to resume this repair.');
        }
        if (!validationOnly && (task.repair.contextFingerprint || '') !== (context.contextFingerprint || '')) {
            throw new Error('Reattach the same message references in the original order to resume this repair.');
        }
        // Claim this exact revision before restoring a decision or dispatching.
        save(guideScope ? {paths:guideScope, pending:guideScope, migrateGuide:true, guidePreflight:undefined, flow:undefined} : {});
    } else {
        const {paths, interactionPaths = [], answers, request, findings, recoveryPath, migrateGuide = false} = options;
        if (!paths.length || paths.length !== new Set(paths).size || paths.some(path =>
            sanitizeVirtualWorkspacePath(path) !== path || !files.some(file => file.path === path))) throw new Error('Invalid task scope.');
        requireImplementation(paths);
        task = store.save(key, {...newTask({workspace, revision: workspaceRevision(files), request, answers, findings, pending: paths}),
            repair: {issueAttempt:options.issueAttempt, direct: options.direct === true, snapshot, sdk, policy:context.policy, contract:context.contract,
                verification:roles ? testRevision(files,roles) : undefined, range:options.direct ? options.range : undefined,
                baselineChecks:context.contract ? undefined : context.baselineChecks || undefined, imageFingerprint: context.imageFingerprint || undefined,
                contextFingerprint: context.contextFingerprint || undefined, sources: sourceReferences(files), paths, added: [], interactionPaths,
                recoveryPath, migrateGuide, completed: [], pending: paths, questions: [], checks: [], outstanding: checks, applying: false}}, task);
    }
    return {
        get record() { return task; },
        get receiptOwner() { return {workspace, generation:context.generation, taskId:task.id}; },
        get token() { return token(task); },
        save,
        accept(answers, presented = task.repair.questions) {
            const {questions, paths, pending, added} = task.repair;
            if (!questions.length || questions.length !== answers.length || revisionOf(questions) !== revisionOf(presented))
                throw new Error('No matching saved decision.');
            const extra = unique(questions.flatMap((question, i) => answerPaths(question, answers[i]))).filter(path => !paths.includes(path));
            if (extra.some(path => !files.some(file => file.path === path) || sanitizeVirtualWorkspacePath(path) !== path))
                throw new Error('The approved files changed. Review the repair scope again.');
            requireImplementation(extra);
            if (task.repair.direct && extra.length) throw new Error('A Fix cannot add files to its scope.');
            const accepted = [...task.answers, ...questions.map(({question}, i) => ({question, answer: answers[i]}))];
            save({questions: [], paths: [...paths, ...extra], added: [...added, ...extra], pending: [...pending, ...extra]}, accepted);
        },
        checkpoint({completed, pending}) {
            if (task.repair.verification && !preservesVerification(files,completed,task.repair.verification,repairObserver(this)?.verification))
                throw new Error('Protected verification inputs changed. Review test maintenance separately.');
            const paths = [...completed, ...pending].map(file => file.path);
            if (paths.length !== task.repair.paths.length || new Set(paths).size !== paths.length ||
                paths.some(path => !task.repair.paths.includes(path))) {
                repairObserver(this)?.paths([...completed,...pending],task.repair.paths);
                throw new Error('Saved repair order mismatch.');
            }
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
    const key = repairOwner(context, command.issueAttempt);
    if (command.op === 'discard' && !command.issueAttempt) return store.discard(key, command.token);
    const task = readRepair(store, context, command.issueAttempt);
    if (command.issueAttempt && command.op === 'retire') {
        if (command.token) assertTask(task, command.token);
        else if (!context.ownsAttempt?.(command.issueAttempt)) throw new Error('Review the linked issue before retirement.');
        const retired = newTask({workspace:context.workspace, revision:task?.revision || 'retired', request:'Retired repair'});
        return token(store.save(key, {...retired, id:task?.id || retired.id, retired:true}, task));
    }
    if (command.issueAttempt && !task) throw new Error('Return to the linked issue to review this repair.');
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
