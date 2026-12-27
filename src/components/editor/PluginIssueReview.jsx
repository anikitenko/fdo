import React, {useEffect, useMemo, useRef, useState} from 'react';
import {IssueLearningStatus} from './PluginIssueLearning';
import {RepairChecks, repairFeedback} from './RepairChecks';
import {FdoApprovalPanel} from '../common/FdoApprovalPanel';
import {FdoButton} from '../common/FdoControls';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoField} from '../common/FdoField';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoSectionGroup, FdoSectionHeader} from '../common/FdoSections';
import {FdoVerificationSummary} from '../common/FdoVerificationSummary';
import {AssistantInput} from './AssistantInput';
import {
    checkStatusLabel,
    hasRecordedChange,
    mapCriteriaToChecks,
    parseAcceptanceCriteria,
    relatedIssueChecks,
} from './utils/pluginIssueVerification';
import * as styles from './PluginIssueReview.module.css';

function proposalStateLabel(session) {
    const state = session?.proposalState;
    if (!state || (['applied', 'corrected'].includes(state) && !hasRecordedChange(session))) return 'No change recorded';
    if (state === 'applied') return 'Applied';
    if (state === 'discarded') return 'Discarded';
    if (state === 'restored') return 'Restored';
    if (state === 'corrected') return 'Independently corrected';
    return 'Proposed';
}

export default function PluginIssueReview({
    repairPolicy,
    issue,
    session,
    controller,
    attempt,
    nextIssue,
    onBackToIssue,
    onReviewNext,
    queueLabel,
    onViewQueue,
    getFiles,
    onChanged,
    onApply,
    repairReport,
    verifyIndependent,
    onUndo,
    onDiscard,
}) {
    const heading = useRef(null);
    const decisionOrigin = useRef(null);
    const id = React.useId();
    const [feedback, setFeedback] = useState('');
    const [failedChecks, setFailedChecks] = useState('');
    const [manualNotes, setManualNotes] = useState({});
    const [confirmNote, setConfirmNote] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const current = session || controller?.snapshot?.() || null;
    const criteria = useMemo(() => parseAcceptanceCriteria(issue, current?.suppliedCriteria), [issue, current?.suppliedCriteria]);
    const checks = relatedIssueChecks(current?.checks || [], issue);
    const mapped = mapCriteriaToChecks(criteria, checks, current?.manuals || {});
    const blockers = current?.blockers || [];
    const closed = issue?.status === 'closed';
    const applied = hasRecordedChange(current);
    // Standalone issues can still be verified manually without an AI attempt.
    const canDocument = applied || (!current?.attemptId && current?.proposalState === 'corrected');
    const proposed = current?.proposalState === 'proposed';
    const staleProposal = current?.staleProposal === true;
    const canClose = current?.canClose === true && !closed;
    const closeReason = closed
        ? 'This issue is closed. Reopen it to record a new decision.'
        : blockers[0] || '';
    const applyReason = staleProposal
        ? 'The workspace changed. Request a fresh proposal before applying. Intervening edits stay in place.'
        : repairReport && repairReport.phase !== 'ready'
            ? 'Resolve the pre-apply checks before applying.'
        : !proposed
            ? 'Apply is available while the proposal is still staged.'
            : '';
    const undoReason = !applied
        ? 'Undo is available after a change is applied.'
        : '';
    const requestReason = feedback.trim().length > 2000
        ? 'Keep feedback within 2,000 characters.'
        : feedback.trim().length < 8 ? 'Request changes requires actionable feedback.' : '';

    useEffect(() => {
        heading.current?.focus?.({preventScroll: true});
        setFailedChecks('');
        // Earlier feedback is visible in its disclosure. A fresh attempt
        // must not resubmit it or suppress a repeated failure.
        setFeedback('');
        setManualNotes({});
        setConfirmNote('');
        setError('');
    }, [issue?.id, current?.attemptId]);

    const refresh = result => {
        if (decisionOrigin.current && result?.ok && (result.closed || result.historical)) {
            // The issue record may arrive one render after its verification session.
            decisionOrigin.current.changed = true;
        }
        setFailedChecks(result?.failedChecks || '');
        if (result?.error && !result.failedChecks && result.ok === false) setError(result.error);
        else setError('');
        onChanged?.(result);
        return result;
    };

    // A disabled decision loses native focus. Return to the same control, or
    // read the new state when Apply, closure or reopening replaces it.
    React.useLayoutEffect(() => {
        const origin = decisionOrigin.current;
        if (busy || !origin || !heading.current) return;
        decisionOrigin.current = null;
        const doc = heading.current.ownerDocument;
        if (doc.activeElement !== doc.body && doc.activeElement !== origin.node) return;
        const same = !origin.changed && origin.node.isConnected && !origin.node.disabled &&
            origin.node.textContent === origin.label && origin.closed === closed;
        (same ? origin.node : heading.current).focus();
    }, [busy, closed]);

    const run = async work => {
        const node = heading.current?.ownerDocument.activeElement;
        if (node && heading.current.closest('section')?.contains(node)) {
            decisionOrigin.current = {node, label:node.textContent, closed};
        }
        setBusy(true);
        try { return refresh(await work()); }
        catch (failure) { return refresh({ok: false, error: failure.message || 'Review could not be saved.'}); }
        finally { setBusy(false); }
    };

    if (!issue) return null;

    const report = {
        attempt: attempt?.id || current?.attemptId,
        checks: checks.map(check => ({
            id: check.id,
            label: check.label || check.id,
            status: check.status === 'not-run' ? 'never-run' : check.status,
            detail: check.detail,
        })),
    };

    const primary = current?.pendingRevision && !closed && onBackToIssue
        ? <FdoButton primary onClick={onBackToIssue}>Review revised brief</FdoButton>
        : closed
        ? <FdoButton primary disabled={busy} onClick={() => run(() => controller.reopen({issue}))}>Reopen issue</FdoButton>
        : proposed
            ? <FdoButton primary disabled={busy || !!applyReason} aria-describedby={applyReason ? id + '-apply' : undefined}
                onClick={() => run(async () => {
                    if (onApply) {
                        const applied = await onApply();
                        if (!applied || applied.ok !== true) {
                            return applied?.ok === false
                                ? applied
                                : {ok: false, error: 'The proposal was not applied. Approval may have been cancelled or the write was rejected.'};
                        }
                        const recorded = controller.recordApplied({issue, files: applied.files});
                        if (!recorded.ok || !applied.checks) return recorded;
                        return controller.recordChecks(applied.checks, {issue, workspaceRevision: applied.fingerprint});
                    }
                    return controller.applyProposal({issue});
                })}>Apply proposed changes</FdoButton>
            : <FdoButton primary disabled={busy || !canClose} aria-describedby={closeReason ? id + '-close' : undefined}
                onClick={() => run(async () => {
                    if (current?.proposalState==='applied') await verifyIndependent?.();
                    return controller.verifyAndClose({issue,confirmed:true,commandId:'close-'+issue.id+'-'+issue.revision});
                })}>Verify and close</FdoButton>;

    return <section className={styles.review} aria-label={'Review issue ' + issue.number}>
        <div className={styles.nav}>
            {onBackToIssue && <FdoButton onClick={onBackToIssue}>Back to issue #{issue.number}</FdoButton>}
            {queueLabel && onViewQueue && <FdoButton onClick={() => onViewQueue()}>{queueLabel}</FdoButton>}
            {!queueLabel && nextIssue && onReviewNext &&
                <FdoButton onClick={() => onReviewNext(nextIssue)}>Review next · #{nextIssue.number}</FdoButton>}
        </div>
        <FdoSectionHeader title={'Review issue #' + issue.number}/>
        <h2 ref={heading} tabIndex={-1} className={styles.title} aria-describedby={id + '-attempt'}>{issue.title}</h2>
        <p className={styles.meta} id={id + '-attempt'} aria-live="polite" aria-atomic="true">
            Current attempt {Math.max(1, issue.attempts?.length || 1)}
            {issue.status ? ' · ' + issue.status.replaceAll('_', ' ') : ''}
            {current?.verificationHistorical ? ' · Previous verification is historical' : ''}
        </p>
        {closed && <IssueLearningStatus repairPolicy={repairPolicy} issue={issue} getFiles={getFiles}/>}
        <div className={styles.together}>
            <FdoSectionGroup title="Original reproduction" icon="bug" className={styles.section}>
                <p>{issue.observed || 'No reproduction text was saved.'}</p>
                {(issue.relativePaths || []).map(path => <p key={path} className={styles.path}>{path}</p>)}
            </FdoSectionGroup>
            <FdoSectionGroup title="Expected outcome" icon="target" className={styles.section}>
                <p>{issue.expected || 'No expected outcome was saved.'}</p>
            </FdoSectionGroup>
            <FdoSectionGroup title="Current attempt" icon="history" className={styles.section}>
                <p>{attempt?.status ? 'Attempt ' + attempt.status : 'No linked attempt is active.'}</p>
                <p className={styles.state} role="status">Proposal state: {proposalStateLabel(current)}</p>
                {!staleProposal && !current?.verificationHistorical && <small>{closed ? 'Verified and closed' :
                    applied ? 'Workspace updated · verification pending' :
                    proposed ? repairReport?.phase==='ready' ? 'Validated draft · awaiting Apply' :
                        'Saved draft · workspace unchanged' : null}</small>}
            </FdoSectionGroup>
        </div>
        {proposed && !staleProposal && repairReport && <FdoSectionGroup title="Repair validation" icon="diagnosis">
            <RepairChecks report={repairReport}/>
            {repairReport.phase !== 'ready' && <FdoButton disabled={busy || feedback.includes(repairFeedback(repairReport))}
                onClick={() => setFeedback([feedback.trim(), repairFeedback(repairReport)].filter(Boolean).join('\n\n'))}>
                Add check results to feedback
            </FdoButton>}
        </FdoSectionGroup>}
        <FdoSectionGroup title="Acceptance criteria" icon="tick-circle" aria-label="Acceptance criteria mapping">
            <ul className={styles.criteria}>
                {mapped.map(item => <li key={item.id} data-result={item.status}>
                    <strong>{item.text}</strong>
                    <span>{item.kind === 'manual' ? 'Manual verification step' : item.label} · {checkStatusLabel(item.status)}</span>
                    {item.kind === 'manual' && canDocument && !closed && <FdoField label={'Manual check for ' + item.text}>
                        <AssistantInput value={manualNotes[item.id] || ''} disabled={busy}
                            onChange={event => setManualNotes(previous => ({...previous, [item.id]: event.target.value}))}/>
                    </FdoField>}
                    {item.kind === 'manual' && canDocument && !closed && <FdoButton disabled={busy}
                        onClick={() => run(() => controller.recordManualCheck({
                            criterionId: item.id, note: manualNotes[item.id], confirmed: true, issue,
                        }))}>Record manual check</FdoButton>}
                </li>)}
            </ul>
        </FdoSectionGroup>
        <FdoSectionGroup className={styles.checks}>
            <FdoVerificationSummary report={report} showUnverified attemptLabel="Current checks"/>
        </FdoSectionGroup>
        <FdoSectionGroup aria-label="File changes">
            <FdoDisclosure variant="compact" summary={'Changed files · ' + (current?.diffs?.length || 0)} defaultOpen>
                {(current?.diffs || []).map(file => <article key={file.path} className={styles.diff} aria-label={'Diff ' + file.path}>
                    <p className={styles.path}>{file.path}</p>
                    <pre>{(file.lines || []).map(([type,line],index)=>
                        <span key={index} data-change={type}>{line}{'\n'}</span>)}</pre>
                </article>)}
                {!(current?.diffs || []).length && <p>No file changes are staged.</p>}
            </FdoDisclosure>
        </FdoSectionGroup>
        <FdoSectionGroup title="Review decision" icon="endorsed">
            {staleProposal && <FdoNotification intent="danger">
                The proposal is stale. Applying or undoing will not overwrite intervening edits.
            </FdoNotification>}
            {current?.verificationHistorical && <FdoNotification intent="warning">
                Previous verification is historical. New evidence is required before this issue can close again.
            </FdoNotification>}
            {current?.pendingRevision && <FdoNotification intent="warning">
                A linked revision is ready for confirmation. Earlier evidence stays inspectable. No provider request was sent.
            </FdoNotification>}
            {!!current?.requestFeedback && <FdoDisclosure variant="compact" summary="Earlier review feedback" defaultOpen>
                <p>{current.requestFeedback}</p>
            </FdoDisclosure>}
            {!closed && canDocument && <FdoField label="Expected behavior confirmation"
                description="Confirm the original reproduction now meets the expected outcome.">
                <AssistantInput value={confirmNote} disabled={busy}
                    onChange={event => setConfirmNote(event.target.value)}/>
            </FdoField>}
            {!closed && canDocument && <FdoButton disabled={busy} onClick={() => run(() => controller.confirmExpectedBehavior({
                confirmed: true, note: confirmNote, issue,
            }))}>Confirm expected behavior</FdoButton>}
            {failedChecks && proposed && !closed && !staleProposal && <FdoNotification intent="danger">
                <strong>Checks blocked Apply. Your workspace is unchanged.</strong>
                <p className={styles.failedChecks}>{failedChecks}</p>
                <FdoButton disabled={busy || feedback.includes(failedChecks)} onClick={() => {
                    const draft = [feedback.trim(), failedChecks, 'Fix these failures while preserving passing cases and existing assertions.']
                        .filter(Boolean).join('\n\n');
                    setFeedback(draft);
                }}>Add failed checks to feedback</FdoButton>
                <p>Review the feedback before requesting changes. No retry starts automatically.</p>
            </FdoNotification>}
            {!closed && <FdoField label="Request changes feedback"
                description="Describe the remaining problem. Earlier evidence stays inspectable."
                error={requestReason && feedback ? requestReason : ''}>
                <AssistantInput as="textarea" rows={failedChecks ? 6 : 2} value={feedback} disabled={busy}
                    onChange={event => setFeedback(event.target.value)}/>
            </FdoField>}
            {closeReason && !closed && <p id={id + '-close'} className={styles.reason}>{closeReason}</p>}
            {applyReason && proposed && <p id={id + '-apply'} className={styles.reason}>{applyReason}</p>}
            {undoReason && <p id={id + '-undo'} className={styles.reason}>{undoReason}</p>}
            {canClose && !closed && <p className={styles.reason}>Current required checks passed and expected behavior is confirmed.</p>}
            {error && <FdoNotification intent="danger">{error}</FdoNotification>}
            {current?.confirmation && <p className={styles.meta}>
                Verified by {current.confirmation.actor} · {new Date(current.confirmation.at).toISOString()} · {current.confirmation.how}
            </p>}
            <FdoApprovalPanel className={styles.decision} bodyClassName={styles.guidance} label="Issue review decision"
                scope={'Issue #' + issue.number + ' · revision ' + issue.revision + ' · local evidence stays private'}
                primary={primary}
                actions={<>
                    {!closed && proposed && <FdoButton disabled aria-describedby={closeReason ? id + '-close' : undefined}>Verify and close</FdoButton>}
                    {!closed && <FdoButton disabled={busy || !!requestReason} aria-describedby={requestReason ? id + '-request' : undefined}
                        onClick={() => run(() => controller.requestChanges({issue, feedback}))}>Request changes</FdoButton>}
                    {!closed && proposed && <FdoButton disabled={busy} onClick={() => run(async () => {
                        if (onDiscard) await onDiscard();
                        return controller.discard({issue});
                    })}>
                        Discard proposal
                    </FdoButton>}
                    {!closed && current?.proposalState === 'discarded' &&
                        <FdoButton disabled={busy} onClick={() => run(() => controller.restoreDiscarded({issue}))}>
                            Restore discarded proposal
                        </FdoButton>}
                    {!closed && <FdoButton disabled={busy || !!undoReason} aria-describedby={undoReason ? id + '-undo' : undefined}
                        onClick={() => run(async () => {
                            if (onUndo) {
                                const undone = await onUndo();
                                if (!undone?.ok) return undone || {ok: false, error: 'The workspace was not restored.'};
                            }
                            if (onUndo) return controller.recordRestored({issue});
                            return controller.undo({issue});
                        })}>Undo</FdoButton>}
                    {!closed && <FdoButton disabled={busy} onClick={() => run(() => controller.stop({issue}))}>Stop review</FdoButton>}
                </>}>
                <p className={styles.hint}>
                    Passing checks alone cannot approve changes or close the issue.
                </p>
                {requestReason && !closed &&
                    <p id={id + '-request'} className={styles.reason}>{requestReason}</p>}
            </FdoApprovalPanel>
        </FdoSectionGroup>
    </section>;
}
