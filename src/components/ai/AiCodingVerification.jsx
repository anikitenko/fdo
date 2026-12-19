import React from 'react';
import {FdoVerificationSummary, displayableVerificationChecks as recognizedChecks} from '../common/FdoVerificationSummary';

// The validator includes an unplanned dedicated audit even for local previews.
// Show that limitation separately from the checks scoped to this proposal.
const unplannedAudit = check => check.id === 'security' && check.status === 'not-run';

export function displayableVerificationChecks(report) {
    return recognizedChecks(report).filter(check => !unplannedAudit(check));
}

export default function AiCodingVerification({report, ...props}) {
    const checks = displayableVerificationChecks(report);
    const audit = !props.onOpen && checks.length > 0 && report?.checks?.find(unplannedAudit);
    return <>
        <FdoVerificationSummary report={{...report, checks}} {...props}/>
        {audit && <small>{audit.label} was not run. It is excluded from the check count.</small>}
    </>;
}
