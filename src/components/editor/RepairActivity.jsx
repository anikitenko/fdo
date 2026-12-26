import React, {useEffect, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoElapsedTime} from '../common/FdoActivityTimer';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoField} from '../common/FdoField';
import {AssistantInput} from './AssistantInput';
import {RepairChecks} from './RepairChecks';
import {lastMeasurement,repairAction,workspaceState} from './utils/repairPresentation';
import * as s from './RepairActivity.module.css';

function Clock({elapsed,started}) {
    const [now,tick]=useState(Date.now);
    useEffect(()=>{
        if (!started) return;
        const timer=setInterval(()=>tick(Date.now()),1000);
        return ()=>clearInterval(timer);
    },[started]);
    if (!Number.isFinite(elapsed) && !started) return null;
    return <FdoElapsedTime elapsedMs={(elapsed || 0)+(started ? Math.max(0,now-started) : 0)}/>;
}

export function RepairActivity({run,report,title,running,elapsed,applied,closed,historical,stale,
    onExecution,onReview,onPause,onStop,onResume,onBack,onContext,onAnswer,onDiscard,onFresh,waiting}) {
    const [answer,setAnswer]=useState('');
    const lastFocus=React.useRef(null);
    const status=React.useRef(null);
    // Resume and Pause can disappear while focused. Announce the new state
    // only when focus would fall back to the document, never across tasks.
    React.useLayoutEffect(()=>{
        const previous=lastFocus.current;
        if (!previous || (previous.isConnected && !previous.disabled)) return;
        lastFocus.current=null;
        const node=status.current;
        if (node?.isConnected && !node.closest('[hidden],[inert]') &&
            node.ownerDocument.activeElement===node.ownerDocument.body) node.focus();
    });
    const step=lastMeasurement(report);
    const checks=step?.observation;
    const question=run?.pendingQuestion;
    const resume=run && !run.noProposal && ['interrupted','paused','failed','stopped'].includes(run.status) && !run.stale;
    const issue=run?.issueNumber;
    const action=waiting || repairAction(report,run,{applied,closed,historical,stale}) || 'Preparing a repair';
    const state=workspaceState({report,closed,applied,historical,stale:stale || run?.stale});
    const inspect=!running && !question && !!onReview && !run?.stale;
    const primary=run?.noProposal ? <FdoButton primary data-repair-execution="" onClick={onExecution}>View execution</FdoButton> :
        question && onAnswer ? <FdoButton primary disabled={!answer.trim()} onClick={()=>{
        onAnswer(answer.trim()); setAnswer('');
    }}>Submit answer</FdoButton> : run?.stale ? <FdoButton primary onClick={onFresh}>Start fresh brief</FdoButton> :
        resume && onResume ? <FdoButton primary onClick={()=>onResume({reviewGuide:run.error?.kind==='guide'})}>
            {run.error?.kind==='guide' ? 'Review SKILL.md and resume' : 'Resume'}</FdoButton> :
        inspect ? <FdoButton primary onClick={onReview}>{applied || closed ? 'Open review' : 'Review changes'}</FdoButton> : null;
    const count=checks && ('Attempt '+step.round+' · '+checks.passed+' of '+checks.total+' tests passing'+
        (checks.discarded ? ' · discarded draft' : ''));
    return <section className={s.card} onFocusCapture={event=>{lastFocus.current=event.target;}} aria-label={issue ? 'Linked repair' : 'Repair activity'}>
        <header className={s.header}>
            <span className={s.label}><Icon icon="wrench" size={14} aria-hidden="true"/>
                {issue ? 'Repair #'+issue : 'Workspace repair'}</span>
            <Clock elapsed={elapsed} started={running ? run?.dispatchStartedAt : undefined}/>
        </header>
        <strong className={s.title}>{title || 'Repair the reported behavior'}</strong>
        <div ref={status} tabIndex={-1} role="status" aria-atomic="true" className={s.status}
            aria-label={[action,count,state].filter(Boolean).join('. ')}>
            <span>{action}</span>
            {count && <span>{count}</span>}
            <span>{state}</span>
        </div>
        {run?.stale ? <FdoNotification intent="warning">{run.stale}</FdoNotification> :
            run?.error ? <FdoNotification intent={run.error.kind==='guide' ? 'warning' : 'danger'}>
                {run.error.explanation} {run.error.nextStep}
            </FdoNotification> : run?.interrupted && <span>Check the saved context before resuming. Previous consent has expired.</span>}
        {run?.noProposal && <FdoNotification intent="warning">
            Inspect the failed checks, then return to issue #{issue} to start a fresh brief.
        </FdoNotification>}
        {question && onAnswer && <FdoField label={question.question}>
            <AssistantInput as="textarea" rows={2} value={answer} placeholder="Your answer" onChange={e=>setAnswer(e.target.value)}/>
        </FdoField>}
        <FdoActionBar label="Repair actions" primary={primary}>
            {!run?.noProposal && <FdoButton data-repair-execution="" onClick={onExecution}>View execution</FdoButton>}
            {running && onPause && <FdoButton disabled={run?.pauseRequested} onClick={onPause}>Pause</FdoButton>}
            {running && onStop && <FdoButton variant="danger" onClick={onStop}>Stop</FdoButton>}
            {resume && onContext && <FdoButton onClick={onContext}>Review context</FdoButton>}
            {onBack && <FdoButton variant="quiet" onClick={onBack}>Back to issue #{issue}</FdoButton>}
        </FdoActionBar>
        {onDiscard && !applied && !closed && run?.proposal && <FdoDisclosure summary="Proposal options" variant="compact">
            <FdoButton variant="danger" onClick={onDiscard}>Discard proposal</FdoButton>
        </FdoDisclosure>}
    </section>;
}

export function RepairExecution({report,run,title,elapsed,running,applied,closed,historical,stale,
    onStop,onPause,onReview,onContext}) {
    const last=report?.decisions?.at(-1);
    const pending=report?.gates?.filter(([,state])=>['blocked','stale'].includes(state)) || [];
    const step=lastMeasurement(report);
    const outcome=step?.observation;
    return <section aria-label="Agent execution" className={s.card}>
        <header className={s.header}>
            <strong className={s.title}>{title || 'Repair execution'}</strong>
            <Clock elapsed={elapsed} started={running ? run?.dispatchStartedAt : undefined}/>
        </header>
        <div className={s.status} role="status" aria-atomic="true">
            <span>{repairAction(report,run,{applied,closed,historical,stale})}</span>
            {outcome && <span>Attempt {step.round} · {outcome.passed} of {outcome.total} tests passing{outcome.discarded && ' · discarded draft'}</span>}
            <span>{workspaceState({report,applied,closed,historical,stale:stale || run?.stale})}</span>
        </div>
        {run?.noProposal && <span>Return to issue #{run.issueNumber} and choose Start fresh brief to revise the repair.</span>}
        {report?.reason==='checks' && run?.repairPolicy?.[0]?.retry===false &&
            <FdoNotification intent="warning">Retry permission was not granted. Review Agent settings before starting a fresh repair.</FdoNotification>}
        {running && <span>Pending · {report?.phase==='validate' ? 'Validation results' : 'Next candidate and checks'}</span>}
        {!!pending.length && <span>Outstanding checks · {pending.map(([id])=>id).join(', ')}</span>}
        {!!run?.pending?.length && <span>Pending files · {run.pending.join(', ')}</span>}
        {last?.ranking?.reason==='verified' && <FdoStatusBadge tone="review">Verified history changed the strategy</FdoStatusBadge>}
        {report ? <RepairChecks report={report} execution/> :
            <p>{run?.error?.explanation || 'Waiting for the first measured checks.'}</p>}
        {run?.error?.nextStep && <span>{run.error.nextStep}</span>}
        {!!run?.history?.length && <FdoDisclosure variant="compact" summary="File activity">
            <ol>{run.history.map((row,i)=><li key={i}>{row.label || 'Repair update'} {row.path}</li>)}</ol>
        </FdoDisclosure>}
        <FdoActionBar label="Execution actions" primary={!running && onReview && <FdoButton primary onClick={onReview}>Open review</FdoButton>}>
            {onContext && <FdoButton onClick={onContext}>Inspect context</FdoButton>}
            {running && onPause && <FdoButton disabled={run?.pauseRequested} onClick={onPause}>Pause</FdoButton>}
            {running && onStop && <FdoButton variant="danger" onClick={onStop}>Stop</FdoButton>}
        </FdoActionBar>
    </section>;
}
