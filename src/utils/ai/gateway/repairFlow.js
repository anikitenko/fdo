import {startAttribution} from './repairAttribution';
import {classifyProposal} from './proposalFailure.cjs';
import {diagnosisFeedback, diagnosisInput, shouldDiagnose} from './repairDiagnosis';
import {collectRepairObservations} from './repairObservations';
import {allowsReview} from './independentVerification';
import {rankStrategies} from './repairRanking';
import {budgetDelta, repairOptions, strategyInstruction} from './adaptiveRepair';
import {semanticTrace,semanticAdvice} from './semanticRepair.cjs';
import {identifyDomain, exploreDomain} from './domainRepair';
import {exploreRepair} from './repairCandidates';
import {behaviorFeedback} from './repairBehavior';
import {focusedFailure, focusEdit, publicControls} from './repairExamples';
import {proposalRevision, workspaceRevision} from './coreTasks';
import {testExecutionFingerprint} from '../../../components/editor/utils/aiTestRepairProgress';
import {hasPausedDraft, hasPausedCorrection, comparablePublicChecks, presentationFor, appendRepairAttempt, approvedMigration, measuredTests, retainedProposal, revisionOf, testIdentity, testRevision, preservesVerification} from './repairHistory';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';

// Only the host owns the checkpoint. Neither the renderer nor the provider
// supplies a verdict. This module has no dependency on Apply or issue writes.
const cleanFiles = files => files.map(({path, content}) => ({path, content}));
const unavailable = observation => ['unavailable','cancelled','stale','skipped'].includes(observation.outcome)
    || observation.reason === 'missing-evidence';
const zero = {retained:0, fixed:0, broken:0, remaining:0};
const summary = ({staged, destination, dispatch, ...publicState}) => publicState;

function evidenceReport(focus) {
    const example = focus.examples?.[0];
    return {mode:focus.verified ? 'replayed' : focus.reason || 'uncertain',
        ...(focus.contract && {contract:{samples:focus.contract.samples, checked:focus.contract.checked,
            conflict:!!focus.contract.contrast}}),
        before:focus.before, bytes:focus.bytes, start:example?.start, end:example?.end, measured:!!example?.measured};
}

function difference(baseline, current) {
    const before = new Map(baseline);
    const counts = {...zero};
    for (const [key, passed] of current || []) {
        if (!passed) counts.remaining++;
        if (!before.has(key)) continue;
        if (before.get(key)) counts[passed ? 'retained' : 'broken']++;
        else if (passed) counts.fixed++;
    }
    return counts;
}

// Use only host-enumerated stages, compiler locations and measured numbers.
// Do not include arbitrary diagnostics, stack traces, test names or model prose.
export function recoveryFacts(flow, observations) {
    const failure = observations.filter(row => row.outcome === 'failed').flatMap(row => {
        if (row.diagnostic) {
            const {code, line, column} = row.diagnostic;
            return ['TS' + code + (line ? ' at ' + line + ':' + (column || 1) : '')];
        }
        const pair = row.comparison;
        if (pair?.actual.type === 'number' && pair.expected.type === 'number') {
            return ['Expected ' + pair.expected.value + ', observed ' + pair.actual.value];
        }
        return [row.stage + ' failed'];
    });
    return [
        'Local verification data for attempt ' + flow.round + '. Preserve the approved scope, tests and passing behavior.',
        flow.fixed + ' fixed, ' + flow.broken + ' newly failing, ' + flow.remaining + ' still failing.',
        ...new Set(failure),
    ].join('\n').slice(0, 2048);
}

export async function runRepairFlow({task, onAttribution, workspace, destination, assertActive, authorize,
    selection, references, budget, rankingEvidence, checkKnowledge, fieldFeedback, independent, diagnose, review, consensus, focusBaseline=false, probeDomain, reproduce, propose, validate, canRecover, publish = () => {}, receipt = () => undefined}) {
    const saved = task.record.repair;
    const attribution = startAttribution(task,onAttribution);
    const pausedDraft = hasPausedDraft(saved);
    const pausedCorrection = hasPausedCorrection(saved);
    let waitingForRetry = false;
    let flow = saved.flow || {round:0, destination, baseline:'pending', gates:[], ...zero};
    // Failed publication must leave the last durable flow intact. In
    // particular, do not overwrite staged bytes with a failed transition.
    let publishing = false;
    const commit = (next, repair) => {
        publishing = true;
        const diagnostic=attribution?.snapshot();
        task.save({...repair, flow:next, ...(diagnostic && {attribution:diagnostic})});
        publishing = false;
        flow = next;
    };
    const transition = (phase, patch = {}, repair = {}) => {
        const transition = revisionOf([task.record.id, task.record.sequence + 1, phase]);
        const previous = flow;
        const next = {...flow, phase, transition, reason:undefined, pendingCorrection:undefined, ...patch};
        // Keep the evidence for the discarded round out of the presented
        // draft's suite and independent receipt. Strategy selection still
        // operates on the just-measured attempt.
        if (patch.rolledBack) {
            next.rejected = {candidate:patch.measuredCandidate, gates:patch.gates, suite:patch.suite, independent:patch.independent};
            next.gates = patch.presented && patch.presented.attempt===previous.presented?.attempt ? previous.gates : [];
            next.suite = patch.presented?.suite;
            next.independent = repair.history.attempts.find(row=>row.id===patch.presented?.attempt)?.independent;
        } else if (patch.rolledBack === false) next.rejected = undefined;
        if (!next.staged) {
            next.stagedRevision = undefined;
            next.response = undefined;
        }
        if (phase!=='recover' && next.diagnosis?.status==='pending') {
            Object.assign(next,{diagnosis:{...next.diagnosis,status:'interrupted'}},
                decision({action:'pause',cause:'uncertain'},next,task.record.repair.history));
        }
        commit(next, repair);
        if (['validate','paused','failed','blocked','ready'].includes(phase) && task.record.repair.attribution)
            attribution?.emit(task.record.repair.attribution);
        publish(summary(flow));
    };
    const checked = run => budget ? budget.verify(run) : run();
    const decision = ({action,cause,ranking}, measurements, history, forecast) => {
        const balance = budget?.balance();
        const delta = budgetDelta(flow.balance,balance);
        const checkpoint = history?.best && [...history.retired,...history.attempts.map(row=>row.id)].indexOf(history.best.id);
        const latest=history?.attempts.at(-1);
        const checks=latest?.executed;
        const original=history?.baselineChecks;
        const comparable=checks?.length && checks.length===original?.length &&
            checks.every(([id],index)=>id===original[index][0]);
        // Preserve an attempt's own measurements even after restoring an earlier draft.
        const observation=latest && measurements.measured!==undefined && cause!=='rejected' ? {
            ...(comparable && {passed:checks.filter(([,ok])=>ok).length,total:checks.length}),
            candidate:latest.candidate,discarded:!!measurements.rolledBack,model:latest.model,omitted:latest.omitted,unstable:!!latest.unstable,
        } : undefined;
        const entry = {round:flow.round, action,cause,observation,...(ranking && {ranking}),remaining:measurements.remaining,broken:measurements.broken,
            independentFailures:(measurements.rejected?.independent || measurements.independent)?.criteria.filter(row=>row.status==='failed').length,
            checkpoint:checkpoint>=0 && checkpoint!=null ? checkpoint+1 : undefined,
            behavior:history?.attempts.at(-1)?.behavior,delta,forecast};
        return {balance,admissions:budget?.audit(),decisions:[...(flow.decisions || []),entry].slice(-64)};
    };
    const guard = async action => {
        assertActive();
        if (!await authorize(action)) throw Object.assign(new Error('Repair inputs or permissions changed. Review the task again.'), {pause:true});
        assertActive();
    };
    const finish = () => {
        const partial=saved.issueAttempt && flow.phase!=='ready' && flow.remaining && flow.presented;
        return {files:partial ? [] : task.record.repair.completed, report:summary(flow)};
    };
    const baselineVerification = saved.verification || testRevision(workspace);
    const requireVerification = (files, local=false) => {
        if (!preservesVerification(workspace, files, baselineVerification,
            (before,after)=>attribution?.verification(before,after,local && files))) {
            transition('blocked', {reason:'scope', staged:undefined});
            throw new Error('Protected verification inputs changed. Review test maintenance separately.');
        }
        if (!local) attribution?.verified();
    };
    const hasTests = workspace.some(file => isGeneratedTestFile(file.path));
    if (flow.destination !== destination) throw new Error('The approved destination changed. Review a fresh repair.');
    const stopCorrection = reason => {
        transition('blocked',{reason,...decision({action:'stop',cause:reason},flow,task.record.repair.history)});
        return {files:[],report:summary(flow)};
    };
    if (flow.pendingCorrection && !pausedCorrection) return stopCorrection('stale');
    if (!pausedCorrection && saved.flow && !flow.staged && !saved.pending.length && (saved.completed.length || saved.history)) {
        await guard('read');
        // Recovery may have been interrupted after recording the earlier
        // candidate. Never turn reopening Review into a new provider request.
        if (flow.phase === 'recover') transition('paused', {reason:'interrupted'});
        return finish();
    }
    try {
        let feedback, focus, baselineFocus, domain, rankingValid;
        const trace = semanticTrace();
        const explored = new Set();
        const failedOperations = new Set();
        const rejectedKinds = new Set();
        if (pausedCorrection) {
            // Recheck the same bytes locally without appending a second
            // measurement or reusing the previous turn's retry permission.
            const {history,completed,paths,interactionPaths}=saved;
            const last=history.attempts.at(-1);
            const requirements={requiredInteractionPaths:interactionPaths,requiredTestRuns:[]};
            await guard('read');
            if (canRecover()) return stopCorrection('permission');
            if (!budget || budget.forecast().limit) return stopCorrection('budget');
            if (last.id!==revisionOf([task.record.id,flow.dispatch]) ||
                history.criteria!==revisionOf(requirements) || history.tests!==testRevision(workspace) ||
                completed.length!==paths.length || !paths.every(path=>completed.some(file=>file.path===path)) ||
                proposalRevision(completed,requirements)!==last.candidate ||
                workspaceRevision(history.best.files)!==workspaceRevision(completed) ||
                revisionOf(presentationFor(task.record,last))!==revisionOf(flow.presented))
                return stopCorrection('stale');
            requireVerification(completed);
            await guard('checks');
            const result=await checked(()=>validate(cleanFiles(completed),guard,flow.dispatch));
            await guard('read');
            const checks=comparablePublicChecks(workspace,completed,result,history.best);
            if (!checks || revisionOf(checks)!==flow.presented.execution ||
                testExecutionFingerprint(result.results)!==last.suite) return stopCorrection('stale');
            focus=focusedFailure({workspace,files:completed,results:result.results,selection,references,
                coverageByTest:result.coverageByTest});
            const forecast=budget.forecast();
            if (forecast.limit) return stopCorrection('budget');
            const restricted=paths.some(path=>isGeneratedTestFile(path) || path==='/package.json' ||
                (path==='/SKILL.md' && !approvedMigration(saved,workspace,completed)));
            const {baseline}=repairOptions({history,focus,restricted,forecast,denied:canRecover()});
            if (baseline.action!=='correct' || baseline.reason) return stopCorrection('checks');
            feedback=[recoveryFacts(flow,result.observations.filter(row=>row.origin!=='runner')),
                strategyInstruction('correct'),behaviorFeedback(last,history.best,focus),
                'Preserve all '+checks.filter(([,pass])=>pass).length+' passing cases.'].filter(Boolean).join('\n');
        }
        if (flow.baseline === 'pending') {
            transition('reproduce');
            await guard('read');
            let baselineChecks = saved.baselineChecks;
            if (hasTests && !baselineChecks) {
                await guard('checks');
                let result;
                try { result = await checked(()=>reproduce(cleanFiles(workspace))); }
                catch (error) { if (error.code==='AI_RECOVERY_LIMIT') throw error; /* No reliable baseline. Leave the pending scope intact. */ }
                assertActive();
                if (result?.results && !result.runnerUnavailable && !result.skipped) {
                    baselineChecks = measuredTests(workspace, result.results);
                    if (focusBaseline && baselineChecks?.some(([,pass])=>!pass)) {
                        if (probeDomain && !result.timedOut && !references?.length) {
                            domain = identifyDomain({workspace,paths:saved.paths,results:result.results,selection});
                        }
                        const draft = workspace.filter(file=>saved.paths.includes(file.path));
                        const measured = focusedFailure({workspace,files:draft,results:result.results,selection,
                            references,coverageByTest:result.coverageByTest});
                        flow = {...flow, evidence:evidenceReport(measured)};
                        if (measured.verified) {
                            baselineFocus = focus = measured;
                            trace(measured,collectRepairObservations({}, {tests:{results:result.results}}));
                        }
                    }
                }
                if (!baselineChecks) {
                    throw Object.assign(new Error('Baseline tests unavailable. Restore the test environment and resume.'), {unavailable:true});
                }
            }
            const baseline = !baselineChecks ? 'unavailable' : baselineChecks.some(([,pass]) => !pass) ? 'failing' : 'passing';
            commit({...flow, baseline}, {baselineChecks:baselineChecks || undefined});
        }
        while (true) {
            const resumed = !!flow.staged;
            let files = flow.staged;
            if (files && flow.stagedRevision && flow.stagedRevision !== workspaceRevision(files))
                throw Object.assign(new Error('The staged repair changed. Review a fresh repair.'), {pause:true});
            if (!files) {
                const previousSend = task.record.repair.usage?.dispatch?.id;
                waitingForRetry=!!feedback && !!saved.issueAttempt && !!flow.measured && !flow.staged &&
                    (flow.phase==='recover' || !!flow.pendingCorrection);
                await guard(feedback ? 'retry' : 'draftFiles');
                waitingForRetry=false;
                if (rankingValid && !rankingValid()) {
                    transition('paused',{reason:'stale'});
                    return finish();
                }
                const measuredFlow = flow;
                const round = flow.round + 1;
                attribution?.begin(round);
                const dispatch = revisionOf([task.record.id, round, task.record.sequence]);
                if (feedback) {
                    if (flow.pendingCorrection) transition('recover',{dispatch,round});
                    else commit({...flow, dispatch, round});
                } else transition('propose', {dispatch, round});
                const base = new Map(workspace.map(file => [file.path, file]));
                for (const file of task.record.repair.history?.best?.files || []) base.set(file.path, file);
                try {
                    files = cleanFiles(await propose({workspace:cleanFiles([...base.values()]), feedback, focus, dispatch, guard, rankingValid,
                        initialRetry:!!feedback && !measuredFlow.round,
                        baselinePasses:task.record.repair.baselineChecks?.filter(([,pass])=>pass).length}));
                } catch (error) {
                    // An invalid correction has no measurable candidate. Keep the
                    // last checked result available without starting a nested loop.
                    const reason = error.code==='REPAIR_RETRY_REJECTED' ? 'rejected'
                        : error.code==='CONTEXT_LIMIT' || error.limit==='context' ? 'context'
                        : error.limit==='permission' ? 'permission'
                        : error.code==='AI_RECOVERY_LIMIT' ? 'budget' : undefined;
                    const measured = !!measuredFlow.round && !!task.record.repair.history?.attempts.length;
                    if (!reason || (reason !== 'rejected' && (!feedback || !measured))) throw error;
                    await guard('read');
                    flow = measuredFlow;
                    if (reason === 'rejected') {
                        // No attempt, learned evidence or staged files for rejected
                        // bytes. Only a fresh failure class can earn an admission.
                        const issue = classifyProposal(error.correctionIssue,rejectedKinds);
                        const compilerHint = ['types','identifier'].includes(issue.kind) ? error.compilerAdvice : undefined;
                        const hint = [issue.hint, compilerHint].filter(Boolean).join('\n');
                        const forecast = issue.hint && budget?.forecastExtra?.(Buffer.byteLength(hint) + 1);
                        const action = issue.stop || (canRecover() ? 'permission'
                            : !forecast || forecast.limit ? 'budget' : 'retry');
                        const rejection = {round,kind:issue.kind,action};
                        flow = {...flow, rejections:[...(flow.rejections || []),rejection].slice(-64),
                            balance:budget?.balance(), admissions:budget?.audit()};
                        if (action === 'retry') {
                            rejectedKinds.add(issue.key);
                            const passes = task.record.repair.baselineChecks?.filter(([,pass])=>pass).length || 0;
                            feedback = (feedback || 'Baseline failure. Preserve ' + passes + ' passing checks.') + '\n' + hint;
                            transition('recover');
                            continue;
                        }
                        if (!measured) {
                            // A partial checkpoint (e.g. a reviewed guide) cannot
                            // become a reviewable proposal on its own.
                            transition('paused',{reason:issue.kind==='scope' ? 'scope' :
                                action==='budget' || action==='permission' ? action : 'rejected'});
                            throw error;
                        }
                    }
                    transition('blocked', {reason,...decision({action:'stop',cause:reason},flow,
                        task.record.repair.history,error.limit ? {limit:error.limit} : undefined)});
                    return finish();
                }
                assertActive();
                await guard('read');
                const {paths, direct, approvedManifest} = task.record.repair;
                const stagedRevision = workspaceRevision(files);
                const supplemental = direct && approvedManifest === stagedRevision;
                const scope = supplemental ? [...paths,'/package.json'] : paths;
                attribution?.staged(files,scope);
                if (files.length !== scope.length || new Set(files.map(file => file.path)).size !== scope.length ||
                    files.some(file => !scope.includes(file.path))) {
                    attribution?.paths(files,scope);
                    transition('blocked', {reason:'scope'});
                    throw new Error('The proposed scope changed. Review the approved files.');
                }
                requireVerification(files);
                rejectedKinds.clear();
                // A crash here resumes validation of these exact bytes.
                const sent = task.record.repair.usage?.dispatch;
                const responseRevision = supplemental ? workspaceRevision(files.filter(f=>paths.includes(f.path))) : stagedRevision;
                const comparison = consensus?.();
                const response = sent?.status === 'completed' && sent.outcome === 'response' &&
                    sent.id !== previousSend && (consensus
                        ? comparison?.id === sent.id && comparison.revision === responseRevision
                        : paths.includes(sent.step)) ? {id:sent.id, revision:responseRevision,
                            ...(sent.generation && {generation:sent.generation})} : undefined;
                if (consensus && !response) throw new Error('The selected comparison changed. Review a fresh proposal.');
                if (saved.direct && !response) throw new Error('The Fix response is no longer current. Start a fresh repair.');
                transition('validate', {staged:files, stagedRevision, response}, {
                    pending:[], receipt:receipt(), ...(response && {capturedDispatch:response.id}),
                });
            } else {
                if (saved.direct && (!flow.response || flow.response.revision !== workspaceRevision(files.filter(f=>saved.paths.includes(f.path))) ||
                    (files.length !== 1 && saved.approvedManifest !== workspaceRevision(files)) ||
                    flow.response.id !== saved.capturedDispatch || saved.capturedDispatch !== saved.usage?.dispatch?.id))
                    throw new Error('The staged Fix response changed. Start a fresh repair.');
                requireVerification(files);
                transition('validate');
            }
            await guard('checks');
            let result = await checked(()=>validate(cleanFiles(files), guard, flow.dispatch));
            await guard('read');
            let search;
            if (!resumed && (domain || baselineFocus?.verified) && !focus?.controlsOnly && budget && !canRecover() &&
                !task.record.repair.questions.length && (result.testTimedOut || result.results?.some(row=>row.passed===false))) {
                const authorizeSearch = async () => {
                    await guard('retry');
                    await guard('checks');
                    if (rankingValid && !rankingValid()) throw Object.assign(new Error('Repair inputs changed.'),{pause:true});
                };
                const runChecked = async run => {
                    await authorizeSearch();
                    const report = await checked(run);
                    await guard('read');
                    await authorizeSearch();
                    return report;
                };
                const options = {workspace,files,result,budget,state:task.record.repair,seen:explored,
                    validate:proposal=>{
                        requireVerification(proposal,true);
                        return runChecked(()=>validate(cleanFiles(proposal),guard,flow.dispatch));
                    }};
                if (domain) {
                    search = await exploreDomain({...options,domain,probe:contents=>runChecked(()=>probeDomain(contents))});
                } else {
                    const failure = result.testTimedOut ? baselineFocus : focusedFailure({workspace,files,results:result.results,selection,references,
                        coverageByTest:result.coverageByTest});
                    if (failure.symbol===baselineFocus.symbol && failure.path===baselineFocus.path) {
                        search = await exploreRepair({...options,focus:baselineFocus});
                    }
                }
                if (search?.evaluated || search?.probes) {
                    const counts = {evaluated:(flow.search?.evaluated || 0)+search.evaluated,
                        selected:(flow.search?.selected || 0)+Number(!!search.best),
                        gained:(flow.search?.gained || 0)+search.gained,
                        timedOutDrafts:(flow.search?.timedOutDrafts || 0)+Number(!!result.testTimedOut),
                        synthesized:(flow.search?.synthesized || 0)+search.synthesized,
                        algorithmSelections:(flow.search?.algorithmSelections || 0)+Number(!!search.best?.algorithm),
                        ...(search.probes || flow.search?.probes ? {
                            probes:(flow.search?.probes || 0)+(search.probes || 0),
                            ambiguous:(flow.search?.ambiguous || 0)+Number(!!search.ambiguous),
                            counterexamples:(flow.search?.counterexamples || 0)+(search.counterexamples || 0),
                        } : {}),
                        lastAlgorithm:search.best?.algorithm ?? flow.search?.lastAlgorithm};
                    if (search.best) {
                        ({files,result}=search.best);
                        attribution?.local(files);
                    }
                    // A local transformation is not evidence for ranking a model's
                    // response. Persist the exact bytes before independent review.
                    const receipt = task.record.repair.receipt;
                    transition('validate',{staged:files,stagedRevision:workspaceRevision(files),search:counts},
                        search.best && receipt ? {receipt:{...receipt,localEdit:true}} : {});
                }
            }
            const state = task.record.repair;
            const requirements = {requiredInteractionPaths:state.interactionPaths, requiredTestRuns:[]};
            const candidate = proposalRevision(files, requirements);
            // The private challenge is never a substitute for a protected
            // run. Validate identities as well as totals before executing it.
            const gates = result.checks.map(({id,status})=>[id,status]);
            const visible = measuredTests(workspace,result.results);
            const suitePassed = !!state.baselineChecks?.length && visible?.length===state.baselineChecks.length &&
                visible.every(([key,ok],i)=>ok && state.baselineChecks[i][0]===key) &&
                !result.errors.length && !gates.some(([,status])=>status==='failed') && result.observations.length>0 && !result.observations.some(unavailable) &&
                ['source','contracts','publishing','types','build','tests'].every(id=>gates.some(([name,status])=>name===id && status==='passed'));
            const evidence = independent && await checked(()=>independent({
                files:workspace,proposal:files,sdk:state.sdk,policy:state.policy,suitePassed,guard,
                remainingMs:budget?.balance().remainingMs,
            }));
            await guard('read');
            const prior = new Map(state.history?.best?.executed ?? state.baselineChecks ?? state.history?.reference?.executed);
            focus = suitePassed && evidence?.status==='failed'
                ? publicControls(baselineFocus,files) || {reason:'missing'}
                : focusedFailure({workspace,files,results:result.results,selection,references,
                    previousPass:row=>prior.get(testIdentity(row)),coverageByTest:result.coverageByTest});
            const history = appendRepairAttempt(task.record, workspace, {
                proposal:files, requirements, dispatchId:flow.dispatch, results:result.results, independent:evidence, focus,
                // A pause while validating staged bytes is not a new method.
                method:flow.decisions?.findLast(row=>['correct','change','restore','decompose'].includes(row.action))?.action,
                observations:result.observations, receipt:state.receipt,
            }, candidate, state.baselineChecks);
            const attempt = history.attempts.at(-1);
            const application = !resumed && checkKnowledge ? checkKnowledge({files,evidence,suitePassed,
                publicFailure:!!visible?.some(([,ok])=>!ok)}) : undefined;
            const measurements = {
                application,
                ...difference(state.baselineChecks, attempt.executed), independent:evidence, gates, rolledBack:false,
                measured:Boolean(attempt.executed), suite:attempt.suite, measuredCandidate:candidate,
            };
            const invalidEvidence = attempt.executed && state.baselineChecks && (
                attempt.executed.length!==state.baselineChecks.length ||
                attempt.executed.some(([key],i)=>key!==state.baselineChecks[i][0]) ||
                (suitePassed && evidence?.status==='failed' && attempt.strategy!=='unchanged' && !attempt.behavior));
            const missing = invalidEvidence || !result.observations.length || result.observations.some(unavailable) || (hasTests && !attempt.executed && !result.errors.length);
            const guide = files.find(file => file.path === '/SKILL.md');
            const migrated = guide && approvedMigration(state, workspace, files);
            const changedGuide = guide && !migrated && guide.content !== workspace.find(file => file.path === guide.path)?.content;
            if (guide) attribution?.guide(migrated,changedGuide);
            const comparable = !hasTests || ['unchanged','improved'].includes(attempt.verdict);
            const timedOut = budget?.balance().remainingMs===0;
            const reviewable = allowsReview(evidence,state.contract);
            // A local edit with no test suite can retain an existing registry
            // diagnostic. Keep the failed publishing check visible. Never
            // relax a protected suite or infer a pass from a missing gate.
            const baselineOnly = !hasTests && result.baselinePublishingFailure === true &&
                gates.some(([id,status]) => id === 'publishing' && status === 'failed');
            const ready = reviewable && (!hasTests || suitePassed) && !timedOut && !missing && !changedGuide && !result.errors.length && comparable &&
                !gates.some(([id,status]) => status === 'failed' && !(baselineOnly && id === 'publishing')) &&
                ['source','contracts','types','build', ...(hasTests ? ['tests'] : []), ...(baselineOnly ? [] : ['publishing'])]
                    .every(id => gates.some(([name,status]) => name === id && status === 'passed'));
            const retained = retainedProposal(task.record, history, files, ready);
            measurements.presented = retained.presented;
            measurements.rolledBack = retained.presented?.attempt !== attempt.id;
            const repair = {history, completed:retained.files, pending:[]};
            if (ready) {
                if (review) {
                    // While review is outstanding, persist the attempt as
                    // evidence only. A crash, refusal or unavailable reviewer
                    // must leave the previous checkpoint in place.
                    const held = {...history, best:state.history?.best ?? null, reference:state.history?.reference ?? null,
                        attempts:[...history.attempts.slice(0,-1), {...attempt,verdict:'blocked'}]};
                    const previous = retainedProposal(task.record,held,files);
                    const waiting = {...measurements,presented:previous.presented,rolledBack:true};
                    transition('recover',{...waiting,staged:undefined},{history:held,completed:previous.files,pending:[]});
                    try {
                        await guard('send');
                        const beforeReview = task.record.repair.usage?.dispatch?.id;
                        await review(cleanFiles(files),result);
                        const reviewer = task.record.repair.usage?.dispatch;
                        if (reviewer?.outcome==='response' && reviewer.id!==beforeReview) {
                            repair.capturedDispatch = reviewer.id;
                            measurements.reviewer = {id:reviewer.id, revision:retained.presented.revision};
                        }
                        await guard('read');
                    } catch (error) {
                        assertActive();
                        if (error.pause) throw error;
                        const reason=error.code==='AI_RECOVERY_LIMIT' ? 'budget' : 'checks';
                        transition('blocked',{reason,...decision({action:'stop',cause:reason},waiting,held)});
                        return finish();
                    }
                }
                if (!measurements.rolledBack) attribution?.presented(measurements.presented, flow.stagedRevision);
                transition('ready', {...measurements, staged:undefined,
                    ...decision({action:'review',cause:'passed'},measurements,history)}, repair);
                return finish();
            }
            focus.discarded = history.best?.id!==attempt.id;
            if (focus.discarded && focus.symbol && baselineFocus?.symbol===focus.symbol &&
                baselineFocus.path===focus.path && !focus.controlsOnly) {
                // These are original constraints, not results for the restored draft.
                focus.baselineControls = baselineFocus.examples;
            }
            measurements.evidence = evidenceReport(focus);
            const restricted = state.questions.length || state.paths.some(path =>
                isGeneratedTestFile(path) || path === '/package.json' || (path === '/SKILL.md' && !migrated));
            // Only verified, comparable public executions can influence the
            // next repair. Never promote a regression or regrade a private case.
            if (!restricted && !missing && attempt.behavior && !attempt.behavior.independentOnly) {
                focus.semantic = trace(focus,result.observations);
            }
            const forecast = budget?.forecast();
            const unsupported = !reviewable && !['suite','measured'].includes(evidence?.reason);
            const {baseline,alternatives}=repairOptions({history,focus,missing,restricted,forecast,
                restored:!!saved.flow?.staged && !pausedDraft,denied:timedOut ? 'budget' : unsupported ? 'unavailable' : canRecover()});
            const plan={...baseline};
            rankingValid=undefined;
            // Never add or skip a diagnostic, change the checkpoint, or use
            // a historical success to override a permission or a stop.
            const diagnostic=option=>!!(diagnose && !flow.diagnosis && shouldDiagnose(option,history,measurements,focus));
            if (!plan.reason && plan.action!=='restore' && !diagnostic(plan)) {
                const compatible=alternatives.filter(option=>!diagnostic(option));
                const admitted=compatible.map(option=>({
                    ...option,forecast:budget?.forecastExtra?.(Buffer.byteLength(strategyInstruction(option.action))),
                })).filter(option=>option.forecast && !option.forecast.limit);
                const input={baseline,alternatives:admitted,excluded:compatible[0]?.action,history,forecast,now:Date.now()};
                let samples;
                let reason=!compatible.length || !attempt.behavior ? 'incompatible' :
                    !admitted.length ? 'limited' : !rankingEvidence ? 'disabled' : undefined;
                if (!reason) {
                    // Check the live grant before reading any strategy history.
                    // Keep the candidate if permission changed during validation.
                    try { await guard('retry'); }
                    catch (error) {
                        waitingForRetry=!!saved.issueAttempt && error.intentionalPause;
                        transition('recover',{...measurements,staged:undefined,
                            ...decision(plan,measurements,history,forecast)},repair);
                        throw error;
                    }
                    try {
                        samples=await rankingEvidence();
                        reason=samples?.reason || (!samples?.valid?.() ? 'unavailable' : undefined);
                    } catch { reason='unavailable'; }
                    assertActive();
                }
                const ranking=rankStrategies({...input,reason,sources:samples?.rows});
                if (ranking.selected!==baseline.action) {
                    const selected=admitted.find(option=>option.action===ranking.selected);
                    rankingValid=samples.valid;
                    Object.assign(plan,{action:selected.action,cause:selected.cause});
                }
                plan.ranking=ranking;
            }
            let advice;
            if (diagnose && !flow.diagnosis && shouldDiagnose(plan,history,measurements,focus)) {
                // A private failure can contradict a clean visible run. Give
                // it one local ID without exporting cases, labels or seed.
                const aggregate=suitePassed && evidence?.status==='failed'
                    ? collectRepairObservations({taskId:task.record.id,attemptId:flow.dispatch,workspaceFiles:workspace,files},
                        {checks:[{id:'acceptance',status:'failed'}]}) : [];
                const input=diagnosisInput([...result.observations,...aggregate],focus,flow.round);
                if (input) {
                    transition('recover',{...measurements,staged:undefined,diagnosis:input.report,
                        ...decision({action:'diagnose',cause:'uncertain'},measurements,history,forecast)},repair);
                    const diagnosis=await diagnose({...input,guard,save:record=>transition('recover',{diagnosis:record})});
                    assertActive();
                    await guard('read');
                    measurements.diagnosis=diagnosis;
                    if (diagnosis.status==='proposed') {
                        advice=diagnosisFeedback(diagnosis);
                        if (plan.action==='diagnose') Object.assign(plan,{action:'change',cause:'stalled',reason:undefined});
                    } else if (diagnosis.status!=='budget' || diagnosis.calls.length || plan.reason) {
                        Object.assign(plan,{action:'pause',cause:'uncertain',reason:'diagnosis'});
                    }
                }
            }
            Object.assign(measurements,decision(plan,measurements,history,forecast));
            if (plan.reason) {
                transition(plan.action==='stop' || plan.reason==='checks' ? 'blocked' : 'paused',
                    {...measurements, staged:undefined, reason:plan.reason}, repair);
                return finish();
            }
            // Save the measured result before asking for the next step. A
            // transport retry stays inside propose() and cannot count as progress.
            transition('recover', {...measurements, staged:undefined}, repair);
            // Never forward test output or operands from unrelated checks.
            const facts = result.observations.filter(row=>row.origin!=='runner');
            const rejected = history.attempts.filter(row=>row.verdict!=='improved')
                .slice(-4).map(row => row.strategy + ' ' + row.verdict + ' (' + row.failures.length + ' failures)');
            if (focus.operations?.length) failedOperations.add(focus.operations.join(' '));
            // Preserve partial progress as evidence only. Never promote a
            // regressing draft or let it displace the base used by the host.
            if (focus.symbol && focus.discarded && (focus.controlsOnly || attempt.behavior?.lost || (measurements.fixed && measurements.broken)) && !changedGuide) {
                const rejectedFile = files.find(file=>file.path===focus.path);
                const excerpt = rejectedFile && focusEdit(rejectedFile,focus)?.source;
                if (excerpt && Buffer.byteLength(excerpt)<=4096) focus.rejectedSource=excerpt;
            }
            const runtimeFailure = attempt.behavior && !focus.controlsOnly && focus.examples?.some(example=>
                result.observations.some(row=>row.origin==='runner' && row.category==='runtime' && row.check===example.check));
            feedback = [recoveryFacts(flow,facts), strategyInstruction(plan.action),
                search?.fromCheckpoint && 'The submitted draft exceeded the test time limit. All local comparisons use the retained checkpoint.',
                search?.evaluated && 'Locally checked ' + search.evaluated + ' alternatives including ' + search.synthesized + ' whole algorithms. ' +
                    (search.best ? 'Selected a variant passing ' + search.gained + ' more public checks than the comparison base.' :
                        'None improved both the draft and checkpoint without a regression.'),
                search?.contrast && !search.best && 'Best public comparison against the draft used ' +
                    search.contrast.kind + '. Checks gained ' + search.contrast.gained + ', lost ' + search.contrast.lost +
                    '. This is a discarded experiment, not a proposed fix.',
                !focus.semantic && runtimeFailure && semanticAdvice('runtime exception'),
                !restricted && !missing && visible?.some(([,ok])=>!ok) && fieldFeedback?.(files),
                behaviorFeedback(attempt,history.best,focus), advice,
                evidence?.status==='failed' && 'The visible tests passed but independent ' +
                    [...new Set(evidence.criteria.filter(row=>row.status==='failed').map(row=>row.kind))].join(' and ') +
                    ' checks failed. Generalize the implementation against the approved behavior. Do not special-case the visible examples.',
                failedOperations.size && 'Operations seen in failing implementations (cause uncertain): ' +
                    [...failedOperations].slice(-3).join(' | ') + '. Check the counterexamples before reusing an approach.',
                'Preserve all ' + (state.baselineChecks?.filter(([,ok])=>ok).length || 0) + ' original passing cases.',
                rejected.length && 'Previous rejected approaches: ' + rejected.join(', '),
                'Measurements describe the last attempt. The retained source may be an earlier draft.',
                !focus.symbol && 'Failure attribution uncertain. Preserve the full approved test suite.',
                // Standalone and edited briefs retain their full instructions.
                // Carry measured facts there even when no compact brief is eligible.
                ...(!focusBaseline ? focus.examples || [] : []).filter(item=>item.expected!==undefined).map(item=>
                    'Expected ' + item.expected + ', observed ' + item.actual +
                    (item.input ? ' for replayed input ' + item.input : ' (input unverified)')),
                ...(!focus.symbol ? focus.comparisons || [] : []).map(pair=>
                    'Unattributed check. Expected ' + pair.expected + ', observed ' + pair.actual),
            ].filter(Boolean).join('\n');
        }
    } catch (error) {
        if (publishing) throw error;
        let stopped = false;
        try { assertActive(); } catch { stopped = true; }
        // A transport failure can end a step without another grant check.
        // Observe Pause here too, without masking the provider outcome or
        // consuming reconciliation consent.
        if (!stopped && saved.issueAttempt && !error.pause && flow.phase !== 'blocked') {
            try { await authorize('settle'); }
            catch (signal) {
                if (signal.intentionalPause) {
                    transition('paused',{reason:'intentional'});
                    throw error;
                }
                assertActive();
            }
        }
        if (stopped) transition('stopped', {reason:'cancelled'});
        else if (error.intentionalPause) {
            const pendingCorrection=waitingForRetry ? flow.presented?.revision : flow.pendingCorrection;
            if (waitingForRetry || pendingCorrection) {
                const next={...flow,phase:'paused',reason:'intentional',pendingCorrection};
                if (!hasPausedCorrection({...task.record.repair,flow:next})) return stopCorrection('checks');
            }
            transition('paused',{reason:'intentional',pendingCorrection});
            return {files:[],report:summary(flow),paused:true};
        }
        else if (flow.pendingCorrection && (error.pause || error.code==='AI_RECOVERY_LIMIT'))
            return stopCorrection(error.pause ? 'permission' : 'budget');
        else if (error.code === 'AI_RECOVERY_LIMIT') {
            const reason = ['context','permission'].includes(error.limit) ? error.limit : 'budget';
            transition('paused', {reason,...decision({action:'pause',cause:reason},flow,task.record.repair.history,{limit:error.limit})});
        }
        else if (error.unavailable) transition('paused', {reason:'unavailable'});
        else if (task.record.repair.questions.length) transition('paused', {reason:'question'});
        else if (error.code === 'CONTEXT_LIMIT') transition('paused', {reason:'context'});
        else if (error.code==='REPAIR_RETRY_REJECTED' && flow.phase==='paused') throw error;
        else if (error.pause) transition('paused', {reason:'stale'});
        else if (flow.phase !== 'blocked') transition('failed', {reason:'interrupted'});
        throw error;
    }
}
