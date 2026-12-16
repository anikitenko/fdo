import React from 'react';
import * as styles from './FallbackRouting.module.css';

export default function CandidateReport({report}) {
    return <section className={styles.report} aria-label="Candidate checks">
        {report.reviewer && <strong>{report.reviewer} · {report.findings.length ? 'Findings' : 'No findings'}</strong>}
        {report.findings.map(({path, message, severity}, i) =>
            <div key={i} className={styles.finding}><strong>{path} · {severity}</strong><p>{message}</p></div>)}
        {!!report.conflicts.length && <p>Conflicting edits in {report.conflicts.join(', ')}</p>}
        {report.candidates.map(item => <details key={item.name}>
            <summary>{item.name} · {item.errors.length ? 'Blocked' : 'Checked'}</summary>
            {item.checks.map(check => <div key={check.label}>{check.label} · {check.status}</div>)}
            {item.errors.map((error, index) => <p key={index} className={styles.finding}>{error}</p>)}
            {item.diff?.map(edit => <details key={edit.path}>
                <summary>{edit.path} · line {edit.start + 1} · +{edit.added.length} −{edit.removed.length}</summary>
                <pre>{edit.removed.map(line => '− ' + line + '\n')}{edit.added.map(line => '+ ' + line + '\n')}</pre>
            </details>)}
        </details>)}
        {report.selected && <strong>Rechecked · {report.selected}</strong>}
        {report.provenance?.map(({path, line, authors}) =>
            <div key={path + ':' + line}>{path} · line {line} · {authors.join(', ')}</div>)}
        {report.final?.errors.map((error, index) => <p key={index}>{error}</p>)}
    </section>;
}
