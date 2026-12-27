import {FdoButton} from '../common/FdoControls';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useState} from 'react';

const scopes = ['AWS', 'FinOps', 'Global'];
const label = scope => scope === 'Global' ? 'Global' : 'Domain · ' + scope;

function Record({record}) {
    return <>
        <strong>{label(record.audience)} · current and future subscribers on this profile</strong>
        <p>{record.text}</p>
        <small>Expires {new Date(record.expires).toLocaleString()} or earlier if withdrawn or invalidated.</small>
    </>;
}

function Contribution({entry, current, submit}) {
    const [audience, select] = useState(current?.audience || 'Private');
    const [detailed, change] = useState(current?.detailed ?? true);
    const [preview, show] = useState(null);
    const id = entry.id;
    const fields = {id, audience, detailed};
    function cancel() {
        if (preview) submit({op: 'cancelLesson', preview: preview.preview});
        show(null);
    }
    return <FdoDisclosure summary={<>{entry.strategy.technique} · case {id.slice(0,8)} · {current ? label(current.audience) : 'Private'}</>}>
        {current && <>
            {current.stale ? <p>Contract changed. Sharing stopped. Withdraw this lesson and review a new repair.</p> :
                <Record record={current}/>}
            <button type="button" onClick={() => submit({op: 'withdrawLesson', id})}>Withdraw to private</button>
            {!current.stale && <p>The published version stays available until replaced or withdrawn.</p>}
        </>}
        <label>Proposed audience
            <select value={audience} onChange={e => {cancel(); select(e.target.value);}}>
                {!current && <option>Private</option>}
                {scopes.map(s => <option key={s} value={s}>{label(s)}</option>)}
            </select>
        </label>
        <label>Lesson wording
            <select value={String(detailed)} onChange={e => {cancel(); change(e.target.value === 'true');}}>
                <option value="true">Include evidence limits in excerpt</option>
                <option value="false">Concise</option>
            </select>
        </label>
        {!current?.stale && audience !== 'Private' && !preview && <button type="button" onClick={async () => {
            const result = await submit({op: 'lessonPreview', ...fields});
            if (result?.preview) show(result);
        }}>Preview lesson</button>}
        {preview && <>
            <Record record={preview}/>
            <p>One historical repair with local checks. No independent verification in receiving workspaces.</p>
            <button type="button" onClick={() => {
                show(null);
                submit({op: 'publishLesson', ...fields, preview: preview.preview, approved: true});
            }}>Approve this exact lesson and audience</button>
            <button type="button" onClick={cancel}>Cancel preview</button>
        </>}
    </FdoDisclosure>;
}

export default function EngineeringLibrary({view, submit, expanded}) {
    const {audiences, outgoing} = view.library;
    const reviewed = view.entries.filter(e => e.strategy?.status === 'reviewed' &&
        ['timer', 'pagination', 'retry', 'coalescing'].includes(e.strategy.technique));
    return <FdoDisclosure defaultOpen={expanded} summary={<>Engineering library · {audiences.length} subscription{audiences.length !== 1 && 's'} · {outgoing.length} contribution{outgoing.length !== 1 && 's'}</>}>
        <p>Private by default. Subscribe to receive matching lessons in this workspace. Each provider dispatch needs permission.</p>
        {scopes.map(scope => {
            const active = audiences.includes(scope);
            return <button key={scope} type="button" aria-pressed={active} onClick={() => submit({op: 'subscribe',
                audiences: active ? audiences.filter(a => a !== scope) : [...audiences, scope]})}>
                {active ? 'Unsubscribe from ' : 'Subscribe to '}{label(scope)}
            </button>;
        })}
        <p>Contributing is separate. Review a tested timer, pagination, retry or coalescing strategy to preview a fixed lesson.
            Editing the source case, changing retention or disabling memory withdraws affected lessons.
            Withdrawal cannot recall content already sent to a provider.</p>
        <p>Review verified decimal and text normalization repairs in the review inbox. Keep the source editor open for evidence checks.</p>
        {outgoing.filter(row=>!reviewed.some(entry=>entry.id===row.id)).map(row=>
            <FdoDisclosure variant="compact" key={row.id} summary={'Repair lesson · '+label(row.audience)}>
                {row.stale ? <p>Guidance changed. Sharing stopped.</p> : <Record record={row}/>}
                <FdoButton onClick={()=>submit({op:'withdrawLesson',id:row.id})}>Withdraw to private</FdoButton>
            </FdoDisclosure>)}
        {reviewed.map(entry => <Contribution key={entry.id} entry={entry} submit={submit}
            current={outgoing.find(record => record.id === entry.id)}/>)}
    </FdoDisclosure>;
}
