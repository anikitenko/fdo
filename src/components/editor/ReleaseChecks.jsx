import React, {useEffect, useRef, useState} from 'react';
import {Callout} from '@blueprintjs/core';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoConfirmation} from '../common/FdoConfirmation';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoSectionGroup} from '../common/FdoSections';
import * as s from './KnowledgeWorkspace.module.css';

const phases = {
    suggested:'Release suggested', linked:'Release linked', eligible:'Ready to recheck',
    retired:'Workaround retired', unresolved:'Unresolved', unsupported:'Unavailable',
};

function ReleaseCheck({item,workspace,run,disabled,view,target}) {
    const [review,confirm] = useState(false);
    const [progress,setProgress] = useState('');
    const cancel = useRef(null);
    const {id,revision,operation,phase,action,release,installed,artifact,oracle,issue,criteria} = item;
    const trigger = useRef(null);
    const returnFocus = useRef(false);
    const block = useRef(null);
    const history = view.entries.find(e=>e.id===id && e.history.at(-1).revision===revision)?.release;
    const update = view.releaseUpdate;
    const link = action === 'link';
    React.useLayoutEffect(()=>{
        if (target === id) block.current?.focus();
    }, [target,id]);
    React.useLayoutEffect(()=>{
        if (!review && returnFocus.current) {
            returnFocus.current = false;
            trigger.current?.focus();
        }
    },[review]);
    const available = link || action === 'check';
    useEffect(()=>{ if (disabled) confirm(false); },[disabled]);
    useEffect(()=>()=>{ cancel.current?.(); },[]);

    async function start() {
        if (disabled || !available || !review || cancel.current) return;
        confirm(false);
        const command = {op:'improvementRelease',id,request:crypto.randomUUID()};
        cancel.current = () => {
            cancel.current = null;
            void run({...command,action:'cancel'});
        };
        setProgress(link ? 'Checking the affected build…' : 'Checking without the workaround…');
        await run({...command,action,approved:true});
        cancel.current = null;
        setProgress('');
    }
    return <div className={s.opportunity} ref={block} tabIndex={-1}>
        {update?.id === id && update.revision === revision && update.phase === phase &&
            <Callout intent="success" role="status">Release evidence updated. Review the current result below.</Callout>}
        <div className={s.row}>
            <strong>{operation} · Lesson {id.slice(0,8)} v{revision}</strong>
            <FdoStatusBadge tone={phase==='retired'?'success':available?'review':'neutral'}>
                {phases[phase] || 'Unavailable'}
            </FdoStatusBadge>
        </div>
        <p>{item.reason}</p>
        <div className={s.lessonEvidence}>
            {item.synthetic && <strong>Synthetic release control</strong>}
            {item.synthetic && <span>Offline rehearsal of the FDO publishing feature checker. No public release is enrolled.</span>}
            {issue && <span>{history ? 'Linked issue' : 'Issue under review'} · {issue}</span>}
            <span>Fix release · {release || 'Unknown'} · Installed build · {installed || 'Unavailable'}</span>
            <FdoDisclosure summary="Check details" variant="compact">
                <p>Lesson · <code>{id}</code> · Revision {revision}</p>
                {history && <>
                    <p>Original · <code>{history.source}</code></p>
                    <p>Workaround · <code>{history.workaround}</code></p>
                    <p>Reviewed fix · {history.maintainer} · Target <code>{history.targetDigest}</code></p>
                    <p>Affected build · {history.affected.artifact.version} · {new Date(history.affected.at).toLocaleString()}</p>
                    {history.latest && <p>Last measured · {history.latest.artifact.version} · {new Date(history.latest.at).toLocaleString()} · {history.status}</p>}
                </>}
                <p>Artifact · <code>{artifact || 'Unavailable'}</code></p>
                <p>Protected check · <code>{oracle || 'Unavailable'}</code></p>
                {criteria?.length ? <ul>{criteria.map(c=>
                    <li key={c.name}>{c.name} · {c.count} {c.count===1?'case':'cases'} · baseline {c.baseline || 'unknown'}
                        {' · workaround '}{c.workaround || 'not measured'} · release {c.status || 'not measured'}</li>
                )}</ul> : <small>Original criteria unavailable.</small>}
            </FdoDisclosure>
        </div>
        {phase === 'retired' && <p>Local reuse has stopped. A later build needs its own evidence. Source files and public issues stay unchanged.</p>}
        {progress ? <div className={s.row}>
            <span role="status">{progress}</span>
            <FdoButton disabled={!cancel.current} onClick={()=>{
                setProgress('Requesting cancellation…');
                cancel.current?.();
            }}>Cancel check</FdoButton>
        </div> : phase !== 'retired' && <FdoButton ref={trigger} disabled={disabled || !available} onClick={()=>confirm(true)}>
            {link ? 'Review release link' : 'Review recheck'}
        </FdoButton>}
        {review && !disabled && <FdoConfirmation isOpen onCancel={()=>{returnFocus.current=true; confirm(false);}} onConfirm={start}
            title={link?'Check and link this release?':'Check the original behavior?'}
            confirm={link?'Link release and check baseline':'Run local recheck'}>
            <p>{workspace || 'Current workspace'} · {operation} · Lesson {id.slice(0,8)} v{revision}</p>
            <p>{item.synthetic && 'Synthetic release control · '}{issue && issue + ' · '}Installed build {installed} · Fix release {release}</p>
            <p>{link ?
                'Run the protected baseline check locally. Linking this fix pauses reuse of the workaround. Checking the fixed build requires separate approval.' :
                'Run the original protected checks once on this build without the workaround. If every criterion passes, FDO retires this workaround locally for the measured build.'}</p>
            <p>Source files, repair history and public issues stay unchanged. No data leaves this device.</p>
        </FdoConfirmation>}
    </div>;
}

export default function ReleaseChecks({snapshot, ...props}) {
    const {releaseChecks,releaseReason,evaluations} = snapshot;
    if (!releaseChecks?.length && !(releaseReason && evaluations?.length)) return null;
    if (!releaseChecks?.length) return <div className={s.localNote}>
        <div><strong>Release checks unavailable</strong>
            <p>{releaseReason}</p>
            <small>An issue closing or a newer version alone cannot retire a workaround.</small>
        </div>
    </div>;
    return <FdoSectionGroup title="Release checks" icon="history" className={s.opportunities}>
        {releaseChecks.map(item=><ReleaseCheck key={item.id} item={item} {...props}/>)}
    </FdoSectionGroup>;
}
