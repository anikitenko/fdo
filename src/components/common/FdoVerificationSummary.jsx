import React from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoDisclosure} from './FdoDisclosure';
import * as styles from './FdoVerificationSummary.module.css';

const labels = {pending: 'Pending', running: 'Running', passed: 'Passed',
    failed: 'Failed', 'not-run': 'Not run', 'never-run': 'Never run',
    inconclusive: 'Inconclusive', skipped: 'Skipped', stale: 'Stale', blocked: 'Blocked'};

export function displayableVerificationChecks(report) {
    return (report?.checks || []).filter(check => Object.hasOwn(labels, check.status));
}

export function verificationSummary(checks) {
    const groups = ['failed', 'stale', 'blocked', 'inconclusive', 'running', 'pending', 'passed', 'skipped', 'never-run', 'not-run']
        .map(status => ({status, count: checks.filter(check => check.status === status).length}))
        .filter(group => group.count);
    if (!groups.length) return null;
    const first = groups[0].status;
    const icon = {failed: 'error', blocked: 'warning-sign', passed: 'tick-circle', running: 'refresh'}[first] || 'circle';
    const description = groups.map(({status, count}, i) => count + (i ? ' ' : count === 1 ? ' check ' : ' checks ') +
        labels[status].toLowerCase()).join(' · ');
    return {...groups[0], description, icon};
}

function VerificationLink({checks, onClick, attempt}) {
    const {status, description, icon} = verificationSummary(checks);
    return <button type="button" className={styles.link} data-status={status} onClick={onClick}
        title={attempt != null ? 'Verification attempt ' + attempt : 'View checks'}>
        <Icon icon={icon} size={13}/>{description}
    </button>;
}

export function FdoVerificationSummary({report, showUnverified = false, onOpen, attemptLabel}) {
    const checks = displayableVerificationChecks(report);
    const unverified = <p className={styles.unverified}>Verification not performed.</p>;
    if (!checks.length) return showUnverified ? unverified : null;
    if (onOpen) return <VerificationLink checks={checks} attempt={report.attempt} onClick={onOpen}/>;
    const details = checks.filter(check => String(check.detail || '').trim());
    const failed = checks.some(check => check.status === 'failed');
    const nonePerformed = checks.every(check => ['not-run', 'never-run', 'blocked', 'skipped'].includes(check.status));
    return <section className={styles.verification} aria-label={attemptLabel || 'Verification'}>
        <strong>{attemptLabel || 'Verification'}</strong>
        {showUnverified && nonePerformed && unverified}
        <ul>{checks.map(check => <li key={check.id} data-status={check.status}>
            <span>{check.label}{attemptLabel && ': '}</span>
            <span className={styles.status}>{attemptLabel ? labels[check.status].toLowerCase() : labels[check.status]}</span>
        </li>)}</ul>
        {details.length > 0 && <FdoDisclosure resetKey={failed} defaultOpen={failed}
            summary={failed ? 'Failed checks and verification details' : 'Verification details'}>
            {details.map(check => <div key={check.id}>
                <strong>{check.label} · {labels[check.status]}</strong>
                <pre>{check.detail}</pre>
            </div>)}
        </FdoDisclosure>}
    </section>;
}
