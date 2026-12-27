import React, {useState} from 'react';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoField} from '../common/FdoField';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoApprovalPanel} from '../common/FdoApprovalPanel';
import {FdoConfirmation} from '../common/FdoConfirmation';
import {lessonDetails} from '../../utils/persistence/lessonText';
import {AssistantInput} from './AssistantInput';
import * as s from './KnowledgeWorkspace.module.css';

const titles={decimal:'Decimal precision',normalization:'String normalization'};
const states={pending:'Review needed',reviewed:'Reviewed',restricted:'Correction saved · reuse paused',rejected:'Rejected'};

export function VerifiedLesson({row,submit,busy}) {
    const {entryId:id,engineering:e}=row;
    const details=lessonDetails(e.kind);
    const [editing,edit]=useState(false);
    const [note,change]=useState(e.correction || '');
    const [audience,select]=useState('Private');
    const [preview,show]=useState();
    const [forget,confirm]=useState(false);
    const decide=(decision,correction='')=>submit({op:'reviewRepairLesson',id,verification:e.verification,decision,correction});
    const fields={id,audience,detailed:true};
    function cancel() {
        if (preview) submit({op:'cancelLesson',preview:preview.preview});
        show(undefined);
    }
    return <section aria-label="Verified engineering lesson" className={s.lesson}>
        <div className={s.row}>
            <strong>{titles[e.kind]} · v{e.version}</strong>
            <FdoStatusBadge tone={e.decision==='rejected' ? 'neutral' : 'review'}>{states[e.decision]}</FdoStatusBadge>
        </div>
        <p>{details.technique} {details.invariants}</p>
        <FdoDisclosure variant="compact" summary="When to use it and what to recheck">
            <p>{details.conditions}</p>
            <p>{details.checks}</p>
            <small>Only matching source, tests, contract, SDK, policy and skill revisions qualify.</small>
        </FdoDisclosure>
        <div className={s.lessonEvidence}>
            <strong>{e.assisted ? 'Assisted repair' : !e.support ? 'Excluded from reuse' : e.support>1 ? e.support+' independent repairs' : 'One local repair'}</strong>
            <span>{e.repaired} newly passing · {e.criteria} independent {e.criteria===1 ? 'criterion' : 'criteria'} passed</span>
            <small>Contract {e.contract} · Public check {e.evidence}{e.lineage && ' · Evidence '+e.lineage}</small>
            {!e.assisted && e.measuredSteps>0 && <small>Approval allows {e.measuredSteps} checked {e.measuredSteps===1 ? 'step' : 'steps'} to inform local strategy comparisons.</small>}
            {!!e.failures.length && <FdoDisclosure variant="compact" summary={'Prior failed approaches · '+e.failures.length}>
                <ul>{e.failures.map((f,i)=><li key={i}>{f.technique==='unknown' ? 'Unclassified' : f.technique}
                    {f.independentOnly ? ' · independent check failed' : ' · '+f.lost+' lost · '+f.unresolved+' unresolved'}
                    {f.repeated && ' · repeated'}</li>)}</ul>
                <small>These observations apply only to this repair.</small>
            </FdoDisclosure>}
        </div>
        {e.correction && <p>Private correction · {e.correction}</p>}
        {editing ? <>
            <FdoField label="What needs correcting?" description="A private note pauses reuse and withdraws any contribution. Only the verified wording can be shared.">
                <AssistantInput as="textarea" rows={3} maxLength={320} value={note} onChange={event=>change(event.target.value)}/>
            </FdoField>
            <FdoActionBar label="Correction" primary={<FdoButton primary disabled={busy || !note.trim()}
                onClick={()=>decide('restricted',note.trim())}>Save correction</FdoButton>}>
                <FdoButton disabled={busy} onClick={()=>edit(false)}>Cancel</FdoButton>
            </FdoActionBar>
        </> : <FdoActionBar label="Lesson decision" primary={e.decision!=='reviewed' &&
            <FdoButton primary disabled={busy} onClick={()=>decide('reviewed',e.correction)}>{e.decision==='restricted' ? 'Approve original guidance' : 'Approve locally'}</FdoButton>}>
            <FdoButton disabled={busy} onClick={()=>edit(true)}>Correct</FdoButton>
            {e.decision!=='rejected' && <FdoButton disabled={busy} onClick={()=>decide('rejected',e.correction)}>Reject lesson</FdoButton>}
            <FdoButton disabled={busy} variant="quiet" onClick={()=>confirm(true)}>Forget lesson</FdoButton>
        </FdoActionBar>}
        {e.decision==='reviewed' && !e.assisted && !editing &&
            <FdoDisclosure variant="compact" summary={e.outgoing ? 'Shared on this device · '+e.outgoing : 'Review broader reuse'}>
                <p>Only matching subscribed workspaces on this profile can request this text. The source must remain available. Sending to an assistant requires separate permission.</p>
                {e.outgoing && <FdoButton disabled={busy} onClick={()=>submit({op:'withdrawLesson',id})}>Withdraw sharing</FdoButton>}
                <FdoField label="Audience">
                    <select value={audience} disabled={busy} onChange={event=>{cancel();select(event.target.value);}}>
                        {['Private','AWS','FinOps','Global'].map(label=><option key={label}>{label}</option>)}
                    </select>
                </FdoField>
                {!preview && audience!=='Private' && <FdoButton disabled={busy} onClick={async()=>{
                    const result=await submit({op:'lessonPreview',...fields});
                    if (result?.preview) show(result);
                }}>Preview exact guidance</FdoButton>}
                {preview && <FdoApprovalPanel label="Approve broader reuse" scope={'Audience · '+preview.audience+' · expires '+new Date(preview.expires).toLocaleDateString()}
                    primary={<FdoButton primary disabled={busy} onClick={()=>submit({op:'publishLesson',...fields,approved:true,preview:preview.preview})}>Approve sharing</FdoButton>}
                    actions={<FdoButton disabled={busy} onClick={cancel}>Cancel preview</FdoButton>}>
                    <p>{preview.text}</p>
                    {e.measuredSteps>0 && <p>Matching workspaces can also compare measured outcomes, time, requests and costs on this device. No source code or test inputs are shared.</p>}
                </FdoApprovalPanel>}
            </FdoDisclosure>}
        {forget && <FdoConfirmation isOpen destructive title="Forget this lesson?" confirm="Forget lesson"
            onCancel={()=>confirm(false)} onConfirm={()=>{confirm(false);submit({op:'forget',id});}}>
            Delete this repair memory and all its revisions. Sharing stops. The issue and its local activity remain available.
        </FdoConfirmation>}
    </section>;
}
