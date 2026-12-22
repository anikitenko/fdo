import React from 'react';
import RecoveryDecisions from './RecoveryDecisions';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoVerificationSummary} from '../common/FdoVerificationSummary';

const labels = {
    source: 'Source', contracts: 'SDK contracts', types: 'TypeScript', build: 'Build',
    publishing: 'Publishing', acceptance: 'Acceptance', deployment: 'Deployment',
    tests: 'Workspace tests', security: 'Security',
};
const reasons = {
    context: 'Review the attachments or narrow the task to fit the available context.',
    checks: 'Review the check results and request changes to try another repair.',
    budget: 'The remaining budget cannot cover another repair. Review the saved checks or narrow the task.',
    diagnosis: 'Review the failing checks and request a diagnosis before changing the implementation.',
    unavailable: 'Some checks could not run. Restore the test environment and try again.',
    repeat: 'The repair stopped improving. Inspect the saved checks and request changes.',
    scope: 'Review the repair scope and protected tests before continuing.',
    stale: 'Review the workspace, assistant and permissions again.',
    question: 'Answer the pending question to continue.',
    permission: 'Review the task permissions before continuing.',
    cancelled: 'Repair stopped.',
    interrupted: 'Validation was interrupted.',
    rejected: 'The correction failed local validation. Review the previous checks and request changes to try again.',
};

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
        <p>The complete test suite is still required.</p>
    </FdoDisclosure>;
}

export function repairFeedback(report) {
    const failed = report.gates.filter(([, status]) => status === 'failed').map(([id]) => labels[id] || id);
    return 'Fix ' + (failed.length ? failed.join(', ') : 'the remaining verification failures') +
        '. Preserve passing behavior and all existing test assertions.';
}

export function RepairChecks({report}) {
    if (!report) return null;
    const checks = report.gates.map(([id, status]) => ({id, label: labels[id] || id, status}));
    return <FdoDisclosure variant="compact" defaultOpen={report.phase !== 'ready'} resetKey={report.transition}
        summary={report.phase === 'ready' ? 'Validated proposal · ready for review' : 'Repair needs attention'}>
        <p>Baseline tests {report.baseline} · Attempt {report.round}</p>
        {report.rolledBack && <p>An earlier draft is shown. These checks describe the discarded attempt.</p>}
        {report.measured && <p>{report.retained} still passing · {report.fixed} fixed · {report.broken} newly failing · {report.remaining} failing in total</p>}
        <RepairEvidence evidence={report.evidence}/>
        <RecoveryDecisions report={report}/>
        <FdoVerificationSummary report={{checks}} attemptLabel="Pre-apply checks" showUnverified/>
        {reasons[report.reason] && <p>{reasons[report.reason]}</p>}
    </FdoDisclosure>;
}
