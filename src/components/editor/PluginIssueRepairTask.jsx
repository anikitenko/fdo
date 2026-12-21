import React, {useEffect, useRef, useState} from 'react';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoButton} from '../common/FdoControls';
import {FdoNotification, FdoProgress} from '../common/FdoFeedback';
import {FdoSectionHeader} from '../common/FdoSections';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import * as styles from './PluginIssueRepairTask.module.css';

export default function PluginIssueRepairTask({
    run,
    issue,
    onPause,
    onStop,
    onResume,
    onReviewContext,
    onAnswer,
    onDiscard,
    onFreshBrief,
    applied = false,
    onBackToIssue,
    onOpenCurrent,
    onReviewProposal,
    blocked,
}) {
    const historyBox = useRef(null);
    const [answer, setAnswer] = useState('');
    const [following, setFollowing] = useState(true);
    const history = run?.history || [];

    useEffect(() => {
        if (!following || !historyBox.current) return;
        historyBox.current.scrollTop = historyBox.current.scrollHeight;
    }, [following, history.length, run?.progress]);

    if (blocked) {
        return <section className={styles.task} aria-label="Linked repair">
            <FdoSectionHeader title="Repair already running" meta={'Issue #' + blocked.currentIssueNumber}/>
            <FdoNotification intent="warning">
                A repair is already running for this plugin. Open the current repair instead of starting a second attempt.
            </FdoNotification>
            <FdoActionBar label="Current repair" primary={
                <FdoButton primary onClick={() => onOpenCurrent?.(blocked)}>Open current repair</FdoButton>
            }>
                {onBackToIssue && <FdoButton onClick={onBackToIssue}>Back to issue #{issue?.number}</FdoButton>}
            </FdoActionBar>
        </section>;
    }

    if (!run) return null;

    if (['closed', 'revised'].includes(run.status)) {
        return <section className={styles.task} aria-label="Linked repair">
            <FdoSectionHeader title={'Repair #' + run.issueNumber} meta={run.progress}/>
            <FdoButton onClick={onBackToIssue}>Back to issue #{run.issueNumber}</FdoButton>
        </section>;
    }

    const completed = run.completed?.length || 0;
    const total = run.scope?.length || 0;
    const pending = run.pendingQuestion
        ? 'Pending question'
        : run.pending?.[0]
            ? 'Pending file · ' + run.pending[0]
            : run.status === 'needs_review'
                ? applied ? 'Applied · Verify the expected behavior in Review' : 'Proposal ready for review'
                : 'No pending file';
    const canResume = ['interrupted', 'paused', 'failed', 'stopped'].includes(run.status) && !run.stale;
    const showReview = run.interrupted || run.stale || run.status === 'failed' || run.status === 'paused';

    return <section className={styles.task} aria-label="Linked repair">
        <FdoSectionHeader title={'Repair #' + (run.issueNumber || issue?.number)} meta={run.status.replace('_', ' ')}/>
        <p className={styles.progress} role="status">{run.progress}</p>
        <p className={styles.meta}>
            {completed} of {total} {total === 1 ? 'file' : 'files'} saved
            {run.elapsedMs ? ' · ' + formatElapsedDuration(run.elapsedMs, {compact: true}) + ' elapsed' : ''}

        </p>
        {run.status === 'running' && <FdoProgress label={run.progress} value={completed} max={Math.max(total, 1)}
            valueText={completed + ' of ' + total + ' files saved'}/>}
        <p className={styles.pending}>{pending}</p>
        {run.interrupted && <FdoNotification intent="warning">
            Needs you · This repair was interrupted. Resume or review context before another provider request. FDO will not resend, reapply or reuse earlier consent.
        </FdoNotification>}
        {run.stale && <FdoNotification intent="warning">
            {run.stale} The saved checkpoint will not be reused.
        </FdoNotification>}
        {run.error && <FdoNotification intent={run.error.kind === 'guide' ? 'warning' : 'danger'}>
            <strong>{run.error.title}</strong>
            <p>{run.error.explanation}</p>
            <p>{run.error.nextStep}</p>
            {run.error.kind !== 'guide' && <p>Workspace writes: {run.writes || 0}.</p>}
        </FdoNotification>}
        {run.pendingQuestion && <div className={styles.question}>
            <p>{run.pendingQuestion.question}</p>
            <label>
                Your answer
                <input value={answer} onChange={event => setAnswer(event.target.value)}/>
            </label>
            <FdoButton primary disabled={!answer.trim()} onClick={() => {onAnswer?.(answer.trim()); setAnswer('');}}>
                Submit answer
            </FdoButton>
        </div>}
        {!applied && run.status === 'needs_review' && <FdoNotification intent="warning">
            The proposal is staged for Needs review. A provider response or passed build cannot close this issue.
        </FdoNotification>}
        {!applied && !!run.proposal?.length && <section className={styles.proposal} aria-label="Staged proposal">
            <h3>Staged files</h3>
            {run.proposal.map(file => <article key={file.path}>
                <p className={styles.meta}>{file.path}</p>
                <pre>{file.content}</pre>
            </article>)}
            <p className={styles.hint}>Inspect changes and verification in Review.</p>
        </section>}
        <div className={styles.historyWrap}>
            <ol ref={historyBox} className={styles.history} aria-label="Repair history"
                onScroll={event => {
                    const node = event.currentTarget;
                    setFollowing(node.scrollHeight - node.scrollTop - node.clientHeight < 24);
                }}>
                {history.map((entry, index) => <li key={index}>
                    <strong>{entry.label || ({
                        file: 'File staged', question: 'Question', error: 'Repair paused', cancelled: 'Repair stopped',
                    })[entry.type] || 'Repair update'}</strong>
                    {entry.path ? ' · ' + entry.path : ''}
                    {entry.question ? ' · ' + entry.question : ''}
                </li>)}
            </ol>
            {!following && <FdoButton onClick={() => {
                setFollowing(true);
                if (historyBox.current) historyBox.current.scrollTop = historyBox.current.scrollHeight;
            }}>Jump to latest</FdoButton>}
        </div>
        <FdoActionBar label="Repair actions" primary={
            canResume ? <FdoButton primary onClick={() => onResume?.({reviewGuide: run.error?.kind === 'guide'})}>
                {run.error?.kind === 'guide' ? 'Review SKILL.md and resume' : 'Resume'}
            </FdoButton> :
            run.status === 'running' ? <FdoButton primary onClick={onPause}>Pause</FdoButton> :
            run.stale ? <FdoButton primary onClick={onFreshBrief}>Start fresh brief</FdoButton> :
            run.status === 'needs_review' ? <FdoButton primary onClick={() => onReviewProposal?.(run)}>Review changes</FdoButton> :
            <FdoButton primary onClick={onReviewContext}>Review context</FdoButton>
        }>
            {run.status === 'running' && <FdoButton onClick={onStop}>Stop</FdoButton>}
            {showReview && !run.stale && <FdoButton onClick={onReviewContext}>Review context</FdoButton>}
            {!applied && run.proposal && <FdoButton onClick={onDiscard}>Discard proposal</FdoButton>}
            {onBackToIssue &&
                <FdoButton onClick={onBackToIssue}>Back to issue #{run.issueNumber || issue?.number}</FdoButton>}
        </FdoActionBar>
        <p className={styles.hint}>Proposed changes stay staged until host approval. This repair never grants write authority from a report, queue or saved answer.</p>
    </section>;
}
