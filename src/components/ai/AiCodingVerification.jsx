import React from 'react';
import * as styles from './AiCodingVerification.module.css';

const labels = {pending: 'Pending', running: 'Running', passed: 'Passed',
    failed: 'Failed', 'not-run': 'Skipped', blocked: 'Skipped'};

export function displayableVerificationChecks(report) {
    return (report?.checks || []).filter(check => labels[check.status]
        && !(check.id === 'security' && check.status === 'not-run'));
}

export default function AiCodingVerification({report, showUnverified = false}) {
    const checks = displayableVerificationChecks(report);
    if (!checks.length) return showUnverified ? <p className={styles.unverified}>Verification not performed.</p> : null;
    const details = checks.filter(check => String(check.detail || '').trim());
    const failed = checks.some(check => check.status === 'failed');
    const nonePerformed = checks.every(check => ['not-run', 'blocked'].includes(check.status));
    return <section className={styles.verification} aria-label="Verification">
        <strong>Verification</strong>
        {showUnverified && nonePerformed && <p className={styles.unverified}>Verification not performed.</p>}
        <ul>{checks.map(check => <li key={check.id} data-status={check.status}>
            <span>{check.label}</span><span className={styles.status}>{labels[check.status]}</span>
        </li>)}</ul>
        {details.length > 0 && <details open={failed || undefined}>
            <summary>{failed ? 'Failed checks and verification details' : 'Verification details'}</summary>
            {details.map(check => <div key={check.id}>
                <strong>{check.label} · {labels[check.status]}</strong>
                <pre>{check.detail}</pre>
            </div>)}
        </details>}
    </section>;
}
