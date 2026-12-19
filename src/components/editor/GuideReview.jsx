import {AssistantInput} from './AssistantInput';
import React from 'react';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoField} from '../common/FdoField';

// The same evidence must be available when creating a plugin or editing one.
export function GuideReview({guide, busy, onEdit, rows = 9}) {
    if (!guide) return null;
    const {proposal, content, report} = guide;
    return <>
        <FdoField label="Plugin guide" source={proposal ? 'Structured guide draft (JSON)' : 'SKILL.md'}>
            <AssistantInput as="textarea" disabled={busy} value={content || ''} rows={rows}
                maxLength={proposal ? 20000 : 16000} style={{fontFamily: 'var(--fdo-mono)'}}
                onChange={event => onEdit(event.target.value)}/>
        </FdoField>
        {report ? <section aria-label="Guide compatibility report">
            <h4>SDK compatibility</h4>
            <FdoDisclosure summary="Contract details" variant="compact">
                {report.source && <p>Contract source <code>{report.source}</code></p>}
                <p>SDK {report.sdkVersion || 'version unavailable'}
                    {report.migrationRequired && ' · Guide migration or first approval required'}</p>
                {report.fingerprint && <p>Contract fingerprint <code>{report.fingerprint}</code></p>}
            </FdoDisclosure>
            {!!report.acceptanceCriteria?.length && <section aria-label="Acceptance criteria">
                <strong>Approval includes these acceptance criteria</strong>
                <ul>{report.acceptanceCriteria.map(item => <li key={item.id}>
                    {item.description} — {item.testFile}{item.testName && ' · ' + item.testName}
                </li>)}</ul>
            </section>}
            {report.unchecked && <p>{report.unchecked}</p>}
            {!!report.findings?.length && <ul>{report.findings.map((finding, i) => <li key={i}>
                <strong>{finding.status === 'verified' ? 'API exists' : finding.status === 'conflict' ? 'Conflict' : 'Not verified'} · {finding.reference}</strong>
                {finding.line && ' (line ' + finding.line + ')'} — {finding.message} {finding.correction}
            </li>)}</ul>}
        </section> : !guide.note && <p>{proposal ? 'Draft validation checks its structure, planned paths, and SDK contracts.' :
            'Current edits have not been checked. Approval will validate them again.'}</p>}
    </>;
}
