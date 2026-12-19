import {AssistantInput} from './AssistantInput';
import React, {useId, useState} from 'react';
import {Button, Icon, InputGroup} from '@blueprintjs/core';
import * as styles from './AiValidationRecoveryPanel.module.css';
import WorkspaceDiff from './WorkspaceDiff';

export default function AiValidationRecoveryPanel({
    recovery, repairLabel, help, additionalPaths, compact, busy, hasAssistant, error,
    onRepair, onRecheck, onDiscard,
}) {
    const id = useId();
    const [expanded, setExpanded] = useState(false);
    const [review, setReview] = useState(null);
    const [draft, setDraft] = useState(null);
    const observation = draft?.checkpoint === recovery.diagnosisCheckpoint ? draft?.text || '' : '';
    const needsEvidence = !!recovery.diagnosisCheckpoint?.needsEvidence;
    const missingEvidence = needsEvidence && (!observation.trim() || observation.trim() === recovery.diagnosisCheckpoint.lastInput);
    const canRepair = recovery.paths.length > 0 || recovery.needsDiagnosis;
    const canRecheck = recovery.protectTests && !recovery.needsGuideReview;
    const title = recovery.runnerUnavailable ? 'Test runner unavailable'
        : recovery.appliedWorkspace ? 'Workspace tests need repair' : 'Validation failed';
    const scope = recovery.paths.length === 1 ? recovery.paths[0]
        : recovery.paths.length > 1 ? `${recovery.paths.length} files in repair scope` : recovery.needsDiagnosis ? 'Assistant will identify the source' : '';
    const diagnostics = recovery.diagnostics.join('\n');
    return <section className={styles.panel} aria-labelledby={id + '-title'} data-testid="validation-recovery">
        <div className={styles.toolbar}>
            <div className={styles.status}>
                <Icon icon="warning-sign" size={16} className={styles.statusIcon} aria-hidden="true"/>
                <div className={styles.caption}>
                    <strong id={id + '-title'}>{title}</strong>
                    {scope && <span className={styles.scope} title={scope}>{scope}{recovery.paths.length === 1 && ` · ${recovery.fileOrigins[scope]}`}</span>}
                </div>
            </div>
            <div className={styles.actions}>
                {canRepair && <Button intent="primary" text={repairLabel} icon="wrench" size="small"
                    loading={busy} disabled={busy || (!hasAssistant && !recovery.testPreview) || missingEvidence} onClick={() => recovery.testPreview ? setReview(recovery.testPreview) : onRepair(undefined, needsEvidence ? observation : '')}/>}
                {canRecheck && <Button className={canRepair ? styles.secondaryRecheck : undefined} text="Re-run" aria-label="Re-run validation" icon="refresh" size="small"
                    variant={canRepair ? 'minimal' : 'solid'} intent={canRepair ? 'none' : 'primary'} disabled={busy}
                    title={recovery.appliedWorkspace ? 'Run the tests against the current workspace' : 'Validate the saved proposal locally and apply it if all checks pass'} onClick={onRecheck}/>}
                <Button variant="minimal" size="small" text="Details" endIcon={expanded ? 'chevron-up' : 'chevron-down'}
                    aria-expanded={expanded} aria-controls={id + '-details'} onClick={() => setExpanded(!expanded)}/>
            </div>
        </div>
        {recovery.reviewTestSetup ? <p className={styles.note}>{recovery.fixtureExplanation || 'The SDK returns a source descriptor. This fixture expects handler options.'} {!recovery.testPreview && 'Review the proposed test changes before running validation.'}</p>
            : (!compact || recovery.runnerUnavailable) && <p className={styles.note}>{help}</p>}
        {review && review === recovery.testPreview && <WorkspaceDiff diff={review} onClose={() => setReview(null)}
            onApprove={() => {setReview(null); onRepair(review);}}/>}
        {recovery.diagnosisFailure && <p className={styles.note} role="status">{recovery.diagnosisFailure}</p>}
        {needsEvidence && <div className={styles.note}><label htmlFor={id + '-observation'}>The last attempt found no new evidence. Add an observation to continue.</label>
            <AssistantInput as={InputGroup} id={id + '-observation'} maxLength={1500} value={observation} onChange={event => setDraft({checkpoint: recovery.diagnosisCheckpoint, text: event.target.value})}
                placeholder="For example, the first failing assertion or an observed event" disabled={busy}/></div>}
        {additionalPaths.length > 0 && <div className={styles.notice}>
            <p>The repair needs permission to edit {additionalPaths.length === 1 ? 'one more file' : 'these additional files'}.</p>
            <ul>{additionalPaths.map(path => <li key={path}><code>{path}</code> · {recovery.fileOrigins[path]}
                {recovery.findings?.filter(finding => finding.file === path).map((finding, index) => <p key={index}>{finding.evidence}</p>)}
            </li>)}</ul>
        </div>}
        {recovery.needsGuideReview && <p className={styles.note}>Review SKILL.md against the installed SDK. Approval resumes the saved repair.</p>}
        <div id={id + '-details'} hidden={!expanded} className={styles.details}>
            <strong>Diagnostics</strong>
            {recovery.repairRecoveryPath && <p>Continue the repair in <code>{recovery.repairRecoveryPath}</code>.</p>}
            {recovery.paths.length > 0 && <ul>{recovery.paths.map(path => <li key={path}><code>{path}</code> · {recovery.fileOrigins[path]}
                {recovery.findings?.filter(finding => finding.file === path).map((finding, i) => <p key={i}>{finding.issue} {finding.evidence}</p>)}
            </li>)}</ul>}
            <pre>{error && !error.includes(diagnostics) && !diagnostics.includes(error) ? error + '\n\n' : ''}{diagnostics}</pre>
            <div className={styles.footer}>
                <small>{recovery.attempts ? `Repair attempts: ${recovery.attempts}. ` : ''}AI repairs use your selected provider.</small>
                <Button variant="minimal" size="small" icon="trash" text="Discard retained proposal" disabled={busy} onClick={onDiscard}/>
            </div>
        </div>
    </section>;
}
