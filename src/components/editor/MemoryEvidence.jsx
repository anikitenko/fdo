import React, {useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoEmptyState, FdoSectionGroup} from '../common/FdoSections';
import {AssistantInput} from './AssistantInput';
import {latest, ref, sourceTitle} from './utils/assistantKnowledge';
import * as s from './KnowledgeWorkspace.module.css';

// Labels describe the host assessment of one exact revision. A dependency
// match alone says nothing about the result of an earlier repair.
const states = {
    confirmed: ['Current check', 'success', 'An independent receipt matches. Review permissions still apply.'],
    historical: ['Matching history', 'review', 'The recorded conditions match. No new test was run.'],
    required: ['Needs revalidation', 'warning', 'Conditions changed. The old result cannot establish a fix.'],
    unresolved: ['Unresolved', 'warning', 'Review the missing evidence before relying on this repair.'],
    contradicted: ['Contradicted', 'danger', 'Conflicting evidence blocks reuse. Compare the linked observations.'],
    superseded: ['Superseded', 'neutral', 'A newer revision replaced this evidence.'],
    withdrawn: ['Withheld', 'neutral', 'Reuse is paused. Review the source, local decisions and later checks.'],
    expired: ['Expired', 'neutral', 'The retention deadline has passed.'],
    retired: ['Workaround retired', 'success', 'The original passed without the workaround on the measured build.'],
    unavailable: ['Unavailable', 'neutral', 'Reload memory to inspect the current revision.'],
};
const date = time => time ? new Date(time).toLocaleString() : 'Unknown';
const same = (entry, row) => row.id === entry.id && row.revision === latest(entry).revision;
function repairs(view, snapshot) {
    return view.entries.filter(entry => latest(entry).outcome).map(entry => {
        const result = snapshot.evaluations.find(row => same(entry, row));
        const release = snapshot.releaseChecks?.find(row => same(entry, row));
        const key = entry.release ? (release?.phase === 'retired' ? 'retired' : 'withdrawn') : result?.revalidation;
        const state = Object.hasOwn(states, key) ? key : 'unavailable';
        return {entry, state, result, release, attention: ['required', 'unresolved', 'contradicted', 'unavailable'].includes(state)
            || !!release?.action};
    });
}

function Path({icon, title, children, action, onClick}) {
    return <div className={s.pathRow}>
        <Icon icon={icon} size={16} aria-hidden="true"/>
        <div><h3>{title}</h3>{children}</div>
        <FdoButton onClick={onClick}>{action}<Icon icon="chevron-right" size={13} aria-hidden="true"/></FdoButton>
    </div>;
}

export function Overview({view, snapshot, go}) {
    const rows = repairs(view, snapshot);
    const active = snapshot.candidates.filter(c => !c.dismissed && !(c.snoozeUntil > Date.now()));
    const ready = active.filter(c => c.included);
    const matching = rows.filter(row => ['historical','confirmed'].includes(row.state)).length;
    const rejected = rows.filter(({entry}) => latest(entry).outcome.rejected).length;
    const attention = rows.filter(row => row.attention).length;
    return <div className={s.overview}>
        <div className={s.paths}>
            <Path icon="database" title="Saved in this workspace" action="Manage memory" onClick={()=>go('memory')}>
                <strong>{view.entries.length} retained {view.entries.length === 1 ? 'entry' : 'entries'}</strong>
                <small>Notes, decisions and repair history · {view.count} of {view.limits.entries} slots used</small>
            </Path>
            <Path icon="history" title="Repair evidence" action="Inspect repairs" onClick={()=>go('evidence')}>
                {rows.length ? <>
                    <strong>Matching conditions · {matching} of {rows.length} {rows.length === 1 ? 'repair' : 'repairs'}</strong>
                    <small>Needs review · {attention} of {rows.length} · {rejected} rejected · {rows.filter(r=>r.state==='retired').length} retired on this build</small>
                </> : <small>Checked repairs will appear here with the conditions they depend on.</small>}
            </Path>
            <Path icon="lightbulb" title="Recurring problems" action="Review opportunities" onClick={()=>go('opportunities')}>
                {active.length ? <strong>Threshold met · {ready.length} of {active.length} active {active.length === 1 ? 'family' : 'families'}</strong> :
                    <strong>{snapshot.candidates.length ? 'All families are dismissed or snoozed' : 'No recurring problems yet'}</strong>}
                <small>Minimum {snapshot.threshold} independent {snapshot.threshold === 1 ? 'root' : 'roots'} · Single cases can be reviewed manually</small>
            </Path>
        </div>
        <div className={s.localNote}>
            <Icon icon="lock" size={14} aria-hidden="true"/>
            <div><strong>Local inspection</strong>
                <p>Reading these records works offline. Sharing a report, contacting GitHub and running a release check each require a separate decision.</p>
            </div>
        </div>
    </div>;
}

function CheckHistory({entry, expires}) {
    const {outcome:o} = latest(entry);
    const d = o.dependencies;
    return <FdoDisclosure summary="Check history">
        <p>Recorded checks cover the original repair. Revision dates show local updates, which can include review decisions.</p>
        <ol className={s.checks}>
            {[...entry.history].reverse().map(({outcome, revision, updated})=><li key={revision}>
                <strong>v{revision} · {date(updated)}</strong>
                <div>{outcome?.checked ? Object.entries(outcome.checks).map(([test, status])=>test+' '+status).join(' · ') ||
                    'No individual checks recorded' : 'No completed check recorded'}</div>
            </li>)}
        </ol>
        <dl className={s.identities}>
            <dt>Case</dt><dd>{entry.id}</dd>
            <dt>Original</dt><dd>{o.before}</dd>
            <dt>Candidate</dt><dd>{o.candidate}</dd>
            {o.verifiedRepair && <>
                <dt>Test revision</dt><dd>{o.verifiedRepair.tests}</dd>
                <dt>Repair evidence</dt><dd>{o.verifiedRepair.evidence}</dd>
            </>}
            <dt>SDK identity</dt><dd>{o.sdk || 'Unavailable'}</dd>
            <dt>Policy</dt><dd>{o.policy || 'Unavailable'}</dd>
            <dt>Assigned skills</dt><dd>{d?.skills?.join(' · ') || (d?.complete ? 'None recorded' : 'Unknown')}</dd>
            <dt>Dependencies</dt><dd>{d ? 'v'+d.version+' · '+(d.complete ? 'complete' : 'incomplete') : 'Unknown'}</dd>
            <dt>Expires</dt><dd>{date(expires)}</dd>
        </dl>
    </FdoDisclosure>;
}

function Detail({row, view, target, go}) {
    const {entry, state, result, release} = row;
    const heading = React.useRef(null);
    React.useLayoutEffect(()=>{
        if (row.entry.id === target) heading.current?.focus();
    },[target]);
    const {outcome:o} = latest(entry);
    const record = view.capacity?.records?.find(r => same(entry,r));
    const evidence = entry.release;
    return <FdoSectionGroup title="Repair evidence" icon="history" className={s.detail}>
        <div>
            <strong ref={heading} tabIndex={-1}>{latest(entry).text}</strong>
            <p>{states[state][2]}</p>
            {result?.reason && <p>Host assessment · {result.reason}</p>}
            {o.feedback && <p>Developer feedback · {o.feedback}</p>}
            {o.reversal && <p>Later evidence · {o.reversal}</p>}
        </div>
        <div className={s.lessonEvidence}>
            <strong>Recorded on FDO {o.host || 'unknown'} · SDK {o.evolution?.sdkVersion || 'unknown'}</strong>
            <span>{o.applied ? 'Applied' : o.rejected ? 'Rejected' : 'Application unconfirmed'} · {o.initial} → {o.remaining} registry findings</span>
            {o.verifiedRepair ? <span>Independent repair evidence · {o.verifiedRepair.kind} · {o.verifiedRepair.repaired} repaired · {o.verifiedRepair.criteria} criteria</span> :
                <span>Registry checks alone cannot establish runtime behavior.</span>}
            {o.appliedAt && <small>Applied {date(o.appliedAt)}</small>}
        </div>
        <CheckHistory entry={entry} expires={record?.expires}/>
        {evidence && <div>
            <strong>Release history · {evidence.status}</strong>
            <p>{evidence.repository}#{evidence.issue} · Target {evidence.targetVersion}</p>
            {evidence.latest && <p>Last measured {date(evidence.latest.at)} · Build {evidence.latest.artifact.version}</p>}
            <p>{release?.reason || 'No current check is available for this linked repair. Reuse stays paused.'}</p>
        </div>}
        <div className={s.row}>
            <FdoButton onClick={()=>go('memory',entry.id)}>Inspect source</FdoButton>
            {release && <FdoButton onClick={()=>go('opportunities',entry.id)}>View release check</FdoButton>}
            {o.issue && <FdoButton onClick={()=>go('inbox',entry.id)}>Review lesson</FdoButton>}
        </div>
        <small>Use Inspect source to compare revisions, disable or forget this entry. Forgetting local evidence leaves published issues unchanged.</small>
    </FdoSectionGroup>;
}

export function MemoryEvidence({view, snapshot, target, go}) {
    const [filter, setFilter] = useState('all');
    const [selection, select] = useState(target);
    const rows = repairs(view,snapshot);
    if (!rows.length) return <FdoEmptyState icon="history" title="No retained repair evidence"
        description="Recording is on. After a repair, open this inspector to compare its checks and current conditions."
        action={<FdoButton onClick={()=>go('memory')}>Manage memory</FdoButton>}/>;
    const visible = rows.filter(r => filter === 'all' || (filter === 'attention' ? r.attention : filter === r.state));
    return <>
        <div className={s.row}>
            <label>Show <AssistantInput as="select" value={filter} onChange={e=>{setFilter(e.target.value); select(null);}}>
                <option value="all">All repair evidence</option>
                <option value="attention">Needs review</option>
                {Object.entries(states).filter(([key])=>rows.some(r=>r.state===key))
                    .map(([key,[label]])=><option key={key} value={key}>{label}</option>)}
            </AssistantInput></label>
            <small role="status">{visible.length} of {rows.length} retained repairs</small>
        </div>
        <p>Needs review includes changed, conflicting or incomplete evidence and available release actions. An update alone cannot retire a workaround.</p>
        {!visible.length && <small>No repairs match this filter.</small>}
        {selection && !rows.some(r=>r.entry.id===selection) && <p role="alert">This source is no longer retained.</p>}
        {visible.map(row=>{
            const {entry, state, result} = row;
            const [title, tone] = states[state];
            const open = selection === entry.id;
            return <div className={s.opportunity} key={entry.id}>
                <div className={s.row}>
                    <strong>{sourceTitle(entry)} · {ref(entry)}</strong>
                    <FdoStatusBadge tone={tone}>{title}</FdoStatusBadge>
                    <FdoButton aria-expanded={open} onClick={()=>select(open ? null : entry.id)}>
                        {open ? 'Close evidence' : 'Inspect evidence'}
                    </FdoButton>
                </div>
                {!open && <small>{entry.release ? 'Release review · reuse paused' : result?.reason || states[state][2]}</small>}
                {open && <Detail {...{row,view,target,go}}/>}
            </div>;
        })}
    </>;
}
