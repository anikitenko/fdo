import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoStatusBadge} from '../common/FdoControls';
import React from 'react';
import {Icon} from '@blueprintjs/core';
import * as styles from './CandidateReport.module.css';

function FileChange({edit, expanded}) {
    return <FdoDisclosure defaultOpen={expanded} className={styles.file} summary={<>{edit.path} · line {edit.start + 1} · +{edit.added.length} −{edit.removed.length}</>}>
        <pre tabIndex={0} aria-label={'Line changes in ' + edit.path}>
            {edit.removed.length > 0 && <span data-change="removed">{edit.removed.map(line => '− ' + line).join('\n')}</span>}
            {edit.added.length > 0 && <span data-change="added">{edit.added.map(line => '+ ' + line).join('\n')}</span>}
        </pre>
    </FdoDisclosure>;
}

export default function CandidateReport({report, options, selected, onSelect, busy}) {
    return <section className={styles.report} aria-label="Candidate checks">
        {report.reviewer && <strong>{report.reviewer} · {report.findings.length ? 'Findings' : 'No findings'}</strong>}
        {report.findings.map(({path, message, severity}, i) =>
            <div key={i} className={styles.finding}><strong>{path} · {severity}</strong><p>{message}</p></div>)}
        {!!report.conflicts.length && <div className={styles.conflict}><Icon icon="git-branch" size={14}/>
            <span>Conflicting edits in {report.conflicts.join(', ')}</span></div>}
        {report.candidates.map((item, index) => {
            // The gateway may omit duplicate or blocked proposals and put a merged option first.
            const option = options?.find(value => value === 'Use ' + item.name);
            const selectable = option && !item.errors.length;
            const chosen = selectable ? selected === option : report.selected === item.name;
            const failures = item.checks.filter(check => check.status === 'failed');
            const status = item.errors.length ? 'Blocked' : failures.length ? 'Review checks' : item.checks.length ? 'Checked' : 'No checks reported';
            const name = String.fromCharCode(65 + index) + ' · ' + item.name.replace(/^(Primary|Candidate \d+) · /, '');
            const header = <><strong>{name}</strong>
                <FdoStatusBadge tone={status === 'Checked' ? 'success' : item.errors.length ? 'danger' : 'warning'}
                    icon={status === 'Checked' ? 'tick-circle' : 'warning-sign'}>{status}</FdoStatusBadge></>;
            return <article key={index} className={styles.candidate} data-selected={!!chosen} aria-label={name}>
                {selectable ? <button className={styles.pick} type="button" aria-pressed={chosen} disabled={busy}
                    onClick={() => onSelect(option)} aria-label={'Select ' + name}>
                    <Icon icon={chosen ? 'tick-circle' : 'circle'} size={15}/>{header}
                </button> : <div className={styles.pick}>{header}</div>}
                {item.errors.map((error, i) => <p key={i} role="alert">{error}</p>)}
                {item.diff?.map((edit, i) => <FileChange key={edit.path} edit={edit} expanded={!!options && i === 0}/>)}
                {!!item.checks.length && <FdoDisclosure className={styles.checks} summary={<>{item.checks.filter(check => check.status === 'passed').length} of {item.checks.length} checks passed
                        {failures.length > 0 && ' · ' + failures.map(check => check.label).join(', ') + ' failed'}</>}>
                    {item.checks.map(check => <div key={check.label} data-result={check.status}>{check.label} · {check.status}</div>)}
                </FdoDisclosure>}
            </article>;
        })}
        {report.selected && <strong>Rechecked · {report.selected}</strong>}
        {report.provenance?.map(({path, line, authors}) =>
            <div key={path + ':' + line}>{path} · line {line} · {authors.join(', ')}</div>)}
        {report.final?.errors.map((error, index) => <p key={index}>{error}</p>)}
    </section>;
}
