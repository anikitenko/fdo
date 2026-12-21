import React from 'react';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoVerificationSummary} from '../common/FdoVerificationSummary';

const labels = {
    source: 'Source', contracts: 'SDK contracts', types: 'TypeScript', build: 'Build',
    publishing: 'Publishing', acceptance: 'Acceptance', deployment: 'Deployment',
    tests: 'Workspace tests', security: 'Security',
};
const reasons = {
    checks: 'Review the check results and request changes to try another repair.',
    budget: 'The recovery budget is exhausted.',
    unavailable: 'Some checks could not run. Restore the test environment and try again.',
    repeat: 'Further attempts stopped because the repair stopped improving.',
    scope: 'Review the repair scope and protected tests before continuing.',
    stale: 'Review the workspace, assistant and permissions again.',
    question: 'Answer the pending question to continue.',
    permission: 'Review the task permissions before continuing.',
    cancelled: 'Repair stopped.',
    interrupted: 'Validation was interrupted.',
};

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
        <FdoVerificationSummary report={{checks}} attemptLabel="Pre-apply checks" showUnverified/>
        {reasons[report.reason] && <p>{reasons[report.reason]}</p>}
    </FdoDisclosure>;
}
