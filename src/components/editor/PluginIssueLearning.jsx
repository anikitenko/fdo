import {RecoveryAnalytics} from './RecoveryAnalytics';
import {FdoEmptyState} from '../common/FdoSections';
import {VerifiedLesson} from './VerifiedLesson';
import React, {useEffect, useState} from 'react';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoMetric} from '../common/FdoMetric';
import {fingerprintWorkspaceFiles} from './utils/workspaceFingerprint';
import * as s from './KnowledgeWorkspace.module.css';

const missing = {reason:'Learning evidence unavailable'};

// A live view of retained outcomes. Checks and evidence remain revocable
// in the host, even if this screen is never visited again.
export function useIssueLearning(getFiles, version, repairPolicy, onSourceInvalidated) {
    const agent = window.electron?.aiCodingAgent;
    const [view, setView] = useState();
    const [refresh, reload] = useState(0);
    const revision = getFiles && JSON.stringify([fingerprintWorkspaceFiles(getFiles()),repairPolicy]);
    useEffect(() => {
        setView(null);
        if (!getFiles || !agent?.pluginIssues || !agent?.memory) return;
        let active = true;
        let retired = false;
        const discard = () => {
            retired = true;
            if (active) setView(null);
        };
        const invalidate = () => {
            if (!active) return;
            discard();
            reload(n => n + 1);
        };
        const subscriptions = [agent.onPluginIssuesChanged, agent.onPluginIssueEvidenceChanged,
            agent.onMemoryChanged].map(subscribe => subscribe?.(invalidate));
        subscriptions.push(agent.onMemoryInspectionInvalidated?.(discard), onSourceInvalidated?.(discard));
        void (async () => {
            const state = await agent.memory({op:'captureState'});
            if (!active || retired) return;
            const report = state?.capture ? await agent.memory({op:'issueLearning', repairPolicy, files:
                getFiles().map(({path, content}) => ({path,content}))}) :
                state?.error ? missing : {reason:'Repair learning is off'};
            if (active && !retired) setView({version, revision, result:report?.error ? missing : report});
        })().catch(() => {if (active && !retired) setView({version,revision,result:missing});});
        return () => {
            active = false;
            subscriptions.forEach(unsubscribe => {if (typeof unsubscribe === 'function') unsubscribe();});
        };
    }, [version, revision, refresh, agent]);
    return view?.version === version && view?.revision === revision ? view?.result : null;
}

export function IssueLearningStatus({issue, getFiles,repairPolicy}) {
    const view = useIssueLearning(getFiles, issue.id + '/' + issue.revision,repairPolicy);
    if (!view) return null;
    const evidence = view.lessons?.filter(row => row.issueId === issue.id && row.attempt === issue.attempts.at(-1)?.id);
    const note = evidence?.find(row => row.verified) || evidence?.at(-1);
    if (['restricted','rejected'].includes(note?.engineering?.decision))
        return <small role="status">Verified repair · Lesson reuse paused in Memory & Knowledge.</small>;
    return <small role="status">{note?.verified
        ? 'Verified repair · Local test guidance available in Memory & Knowledge.'
        : 'Learning skipped · ' + (view.reason || note?.reason || view.skipped || 'No retained repair evidence for this attempt.')}</small>;
}

export function IssueLearning({getFiles, token, repairPolicy, onOpenPluginIssue, go, analytics = false, busy, submit}) {
    const view = useIssueLearning(getFiles, token,repairPolicy);
    return <IssueEvidence {...{view, token, analytics, go, busy, submit, onOpenPluginIssue}}/>;
}

export function IssueEvidence({view, token, analytics, go, busy, submit, onOpenPluginIssue,target,read}) {
    const [expanded,setExpanded]=useState(()=>target ? {[target]:true} : {});
    const selected=React.useRef(null);
    const focus=React.useRef(null);
    useEffect(()=>{
        if (!target) { focus.current=null; return; }
        if (focus.current===target || !selected.current) return;
        setExpanded(prev=>({...prev,[target]:true}));
        selected.current.querySelector('[data-fdo-trigger]')?.focus();
        focus.current=target;
    },[target,view]);
    if (!view) return null;
    const {counts, lessons, reason} = view;
    if (analytics && reason==='Repair learning is off') return <FdoEmptyState variant="block" icon="lock" title={reason}
        description="Turn on recording in Workspace memory to inspect checked repairs. Automatic recovery still works without learning."
        action={<FdoButton onClick={()=>go('memory')}>Open workspace memory</FdoButton>}/>;
    if (reason || !counts?.issues) return <small>{reason || 'No plugin repair attempts yet.'}</small>;
    const pending=lessons.filter(row=>row.engineering?.decision==='pending').length;
    return <section aria-label="Plugin repair evidence" className={s.fact}>
        <div className={s.row}><strong>Plugin repairs</strong><FdoStatusBadge tone="review">Local</FdoStatusBadge></div>
        <p>Repeated failures · {counts.recurring} of {counts.issues} {counts.issues === 1 ? 'issue' : 'issues'} · {counts.reopened} reopened</p>
        {analytics ? <>
            <div className={s.stats}>
                <FdoMetric label="Unique issues" value={counts.issues} tone="knowledge"/>
                <FdoMetric label="Repair attempts" value={counts.attempts}/>
                <FdoMetric label="Failed attempts" value={counts.failed}/>
                <FdoMetric label="Stopped attempts" value={counts.stopped}/>
            </div>
            <RecoveryAnalytics {...{view,read,go}}/>
            <p>Issues with current verified lessons · {counts.verified} of {counts.issues}</p>
            <small>Counts include linked attempts and retained rejections. Repeated failures do not establish success.</small>
            <FdoButton variant="quiet" onClick={() => go('inbox')}>Inspect repair evidence</FdoButton>
        </> : <>
            <small>Verified repairs prioritize related tests in this plugin. Each repair still needs fresh checks.</small>
            {!lessons.length && <p>{view.skipped || 'No retained repair evidence.'}</p>}
            {!!pending && <p role="status">{pending} engineering {pending===1 ? 'lesson' : 'lessons'} awaiting review</p>}
            {lessons.map(row => <FdoDisclosure variant="compact" key={row.entryId} data-memory={row.entryId}
                ref={target===row.entryId ? selected : undefined}
                expanded={!!expanded[row.entryId]}
                onExpandedChange={open=>setExpanded(prev=>({...prev,[row.entryId]:open}))}
                summary={(row.number ? 'Issue #' + row.number : 'Unavailable issue') + ' · ' + (row.reason || 'Verified repair')}>
                {row.engineering && <VerifiedLesson key={token} {...{row,submit,busy}}/>}
                <p>{row.criteria || 'Original criteria unavailable.'}</p>
                <small>Attempt {row.attempt.slice(0,8)} · {row.verified ? 'Verified revision ' + row.verifiedRevision : 'Historical evidence'}</small>
                {!!row.paths?.length && <p>{row.paths.join(' · ')}</p>}
                <p>FDO {row.host} · SDK fingerprint {row.sdk?.slice(0,12) || 'unavailable'} · {row.tests} related test {row.tests === 1 ? 'file' : 'files'} passed</p>
                <p>{Object.entries(row.checks).filter(([,result]) => result !== 'not-run').map(([id,result]) => id + ' ' + result).join(' · ')}</p>
                <div className={s.row}>
                    {row.number && onOpenPluginIssue && <FdoButton onClick={() => onOpenPluginIssue(row.issueId, row.closed)}>Open issue #{row.number}</FdoButton>}
                    <FdoButton onClick={() => go('memory', row.entryId)}>Inspect memory</FdoButton>
                    {row.verified && <FdoButton disabled={busy} onClick={() => submit({op:'status', id:row.entryId, disabled:true})}>Disable lesson</FdoButton>}
                </div>
            </FdoDisclosure>)}
        </>}
    </section>;
}
