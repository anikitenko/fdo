import React from 'react';
import RecoveryDecisions, {RepairDiagnosis} from './RecoveryDecisions';
import * as styles from './RecoveryDecisions.module.css';
import {FdoMetric} from '../common/FdoMetric';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoVerificationSummary} from '../common/FdoVerificationSummary';

const labels = {
    source: 'Source', contracts: 'SDK contracts', types: 'TypeScript', build: 'Build',
    publishing: 'Publishing', acceptance: 'Acceptance', deployment: 'Deployment',
    tests: 'Workspace tests', security: 'Security',
};
const reasons = {
    context: 'Review the attachments or narrow the task to fit the available context.',
    checks: 'Review the check results before another repair.',
    budget: 'The remaining budget cannot cover another repair. Review the saved checks or narrow the task.',
    diagnosis: 'Review the diagnosis and clarify the expected behavior before another repair.',
    unavailable: 'Some checks could not run. Restore the test environment and try again.',
    repeat: 'The repair stopped improving. Inspect the saved checks before another repair.',
    scope: 'Review the repair scope and protected tests before continuing.',
    stale: 'Review the workspace, assistant and permissions again.',
    question: 'Answer the pending question to continue.',
    permission: 'Review the task permissions before continuing.',
    cancelled: 'Repair stopped.',
    interrupted: 'Validation was interrupted.',
    rejected: 'The correction failed local validation. Review the previous checks before trying again.',
};

const rejectionLabels = {
    format:'Unreadable JSON or source lines', shape:'Invalid response fields', identifier:'Undeclared or renamed identifier',
    syntax:'Invalid function syntax', declaration:'Missing function export', types:'TypeScript mismatch',
    scope:'Changed file or declaration scope', source:'Invalid source file', unknown:'Unclassified validation failure',
};
const recoveryActions = {
    retry:'Requested a correction using the retained source.', repeat:'Stopped because the same problem returned.',
    unsupported:'Stopped for review.', permission:'Retry permission required.', budget:'Insufficient recovery capacity.',
};
function ProposalRejections({report}) {
    if (!report.rejections?.length) return null;
    return <FdoDisclosure variant="compact" summary={'Rejected proposals · ' + report.rejections.length}
        defaultOpen={report.phase !== 'ready'}>
        <div className={styles.content}>
            <span>Rejected replies never enter the test results or replace a checked draft.</span>
            <ol aria-label="Rejected proposals">
                {report.rejections.map(({round,kind,action},index)=><li key={index}>
                    <strong>Attempt {round} · {rejectionLabels[kind]}</strong>
                    <span>{recoveryActions[action]}</span>
                </li>)}
            </ol>
        </div>
    </FdoDisclosure>;
}

const explanations = {
    replayed: 'The smaller example reproduced the same measured failure.',
    mismatch: 'The replay differed from the test result. The original evidence was retained.',
    unsupported: 'The check could not be replayed safely. The original evidence was retained.',
    limit: 'Replay reached its resource limit. The original evidence was retained.',
    missing: 'No comparable input was available for replay.',
    uncertain: 'The failing check could not be tied to one function.',
    omitted: 'The failing test was outside the selected context. Review the test selection.',
};

function RepairEvidence({evidence}) {
    if (!evidence) return null;
    const {mode, start, end, before, bytes, measured} = evidence;
    return <FdoDisclosure variant="compact" summary="Failure evidence">
        <p>{mode === 'replayed' && before === bytes ? 'The original input reproduced the failure.' : explanations[mode]}</p>
        {start && <p>Candidate lines {start}–{end} · {measured ? 'Test coverage and direct call' : 'Direct call, cause uncertain'}</p>}
        {before > bytes && <p>Reproduction input · {before} → {bytes} bytes</p>}
        {evidence.contract && <p>Inferred from {evidence.contract.samples} public examples · {evidence.contract.checked} additional
            {evidence.contract.checked === 1 ? ' comparison' : ' comparisons'}.
            {evidence.contract.conflict ? ' A prediction differed from the observed result.' : ' No disagreement observed.'}
            {' '}These predictions are advisory.</p>}
        <p>The complete test suite is still required.</p>
    </FdoDisclosure>;
}

const explanationsByReason = {
    absent:'No trusted reference cases are installed. Check the expected behavior manually before accepting this repair.',
    outside:'The installed contract covers another file. Review the scope and run the matching checks.',
    suite:'The protected suite must pass unchanged before independent checks can run.',
    invalid:'The local verification contract is invalid. Repair it and request a fresh check.',
    runtime:'A run exceeded its limits or could not run in isolation. Review the contract and retry.',
    changed:'The reference cases changed. Request fresh verification.',
};

function IndependentChecks({evidence}) {
    if (!evidence) return null;
    const checks=evidence.criteria.map(({name,kind,count,baseline,status})=>({
        id:name,label:name,status,detail:kind+' · '+count+(count===1 ? ' case' : ' cases')+' · Original '+baseline,
    }));
    return <FdoDisclosure variant="compact" summary={'Independent checks · '+evidence.status}
        defaultOpen={evidence.status!=='passed'} resetKey={evidence.staged}>
        <div className={styles.content}>
            {explanationsByReason[evidence.reason] && <span>{explanationsByReason[evidence.reason]}</span>}
            {evidence.source && <>
                <strong>{evidence.source}</strong>
                {evidence.reason==='measured' && <div className={styles.metrics}>
                    <FdoMetric label="Original passes"
                        value={evidence.criteria.filter(row=>row.baseline==='passed').length+' / '+checks.length}/>
                    <FdoMetric label="Proposal passes"
                        value={checks.filter(row=>row.status==='passed').length+' / '+checks.length}/>
                    <FdoMetric label="Cases per run" value={evidence.criteria.reduce((n,row)=>n+row.count,0)}/>
                </div>}
                <FdoVerificationSummary report={{checks}} attemptLabel="Independent results"/>
                <span className={styles.reference}>Revision {evidence.revision.slice(0,8)} · Seed {evidence.seed}
                    {' · '}{evidence.timeoutMs} ms per run</span>
            </>}
        </div>
    </FdoDisclosure>;
}

export function repairFeedback(report) {
    if ((report.rejected?.independent || report.independent)?.status==='failed') return 'The visible suite passed but independent checks failed. Preserve passing behavior and address the full acceptance criteria.';
    const failed = (report.rejected?.gates || report.gates).filter(([, status]) => status === 'failed').map(([id]) => labels[id] || id);
    return 'Fix ' + (failed.length ? failed.join(', ') : 'the remaining verification failures') +
        '. Preserve passing behavior and all existing test assertions.';
}

export function RepairChecks({report,execution=false}) {
    if (!report) return null;
    const checks = (report.rejected?.gates || report.gates || []).map(([id, status]) => ({id, label: labels[id] || id, status}));
    const registryWarning=report.phase==='ready' && checks.some(check=>check.id==='publishing' && check.status==='failed');
    const content=<>
        <p>Baseline tests {report.baseline} · Attempt {report.round}</p>
        {report.search && <p>Local search across attempts · {report.search.evaluated} checked · {report.search.selected} selected
            {' · '}No extra model requests</p>}
        {!!report.search?.ambiguous && <p>More than one repair matched the targeted checks. Add a test that distinguishes the intended behavior before retrying.</p>}
        {!!report.search?.probes && <p>Generated checks · {report.search.probes} plans tested · {report.search.counterexamples} counterexamples found</p>}
        {!!report.search?.timedOutDrafts && <p>Tests timed out on a draft. Local search restarted from the saved checkpoint.</p>}
        {!!report.search?.synthesized && <p>Whole-function alternatives · {report.search.synthesized} checked · {report.search.algorithmSelections} selected
            {report.search.lastAlgorithm && <> · Last selection used {report.search.lastAlgorithm}</>}</p>}
        {!execution && report.presented && <p>Draft <code>{report.presented.candidate.slice(0,12)}</code></p>}
        {!execution && report.rolledBack && <p>{report.presented ? 'An earlier draft is shown.' : 'The original workspace was retained.'}
            {' '}These checks describe the discarded attempt <code>{report.rejected?.candidate.slice(0,12)}</code>.</p>}
        {!execution && report.measured && <p>{report.retained} still passing · {report.fixed} fixed · {report.broken} newly failing · {report.remaining} failing in total</p>}
        {execution && reasons[report.reason] && <p>{reasons[report.reason]}</p>}
        {report.application && <FdoDisclosure variant="compact" summary="Reviewed knowledge">
            <p>{{matched:'The checked draft resembles the reviewed technique.',
                different:'The checked draft uses a different technique.',
                unknown:'FDO could not recognize the technique in this draft.'}[report.application.technique]}</p>
            <p>{{passed:'The draft passed the current tests and independent checks.',
                failed:'Current checks found a failure. Review the evidence before retrying.',
                unverified:'Verification is incomplete.'}[report.application.checks]}</p>
        </FdoDisclosure>}
        <ProposalRejections report={report}/>
        <RepairEvidence evidence={report.evidence}/>
        <IndependentChecks evidence={report.rejected ? report.rejected.independent : report.independent}/>
        <RepairDiagnosis report={report}/>
        <RecoveryDecisions report={report} execution={execution}/>
        <FdoVerificationSummary report={{checks}} attemptLabel="Pre-apply checks" showUnverified/>
        {!execution && reasons[report.reason] && <p>{reasons[report.reason]}</p>}
    </>;
    return execution ? content : <FdoDisclosure variant="compact" defaultOpen={report.phase !== 'ready' || registryWarning} resetKey={report.transition}
        summary={registryWarning ? 'Ready for local review · existing registry issue' : report.phase === 'ready' ? 'Validated proposal · ready for review' : 'Repair needs attention'}>
        {content}
    </FdoDisclosure>;
}
