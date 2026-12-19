import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useState} from 'react';
import {Button, HTMLSelect} from '@blueprintjs/core';

const date = value => new Date(value).toLocaleString();
const ref = item => item.id.slice(0, 8) + ' v' + item.revision;

export default function MemoryCapacity({view, submit, expanded}) {
    const {capacity, count, limits, entries, failures, policy} = view;
    const [rules, setRules] = useState(policy);
    const [preview, setPreview] = useState(null);
    if (!capacity) return null;
    const {records, bytes, bundles, offers, skipped} = capacity;
    const near = records.filter(r => r.soon);
    const cleanup = records.filter(r => r.removable);
    const ids = cleanup.map(r => r.id);
    const changed = records.filter(r => rules[r.kind] !== policy[r.kind]);
    const selected = preview?.ids && records.filter(r => preview.ids.includes(r.id));
    const full = count >= limits.entries || records.length >= limits.sources;
    return <FdoDisclosure data-memory="capacity" defaultOpen={expanded} summary={<>Manage memory · {count}/{limits.entries} slots · {near.length} expiring within a week</>}>
        <p>{records.length}/{limits.sources} sources · {Math.ceil(bytes / 1024)} KiB of protected history ·
            {entries.filter(e => e.strategy).length} strategies · {failures.length} failure groups ·
            {records.filter(r => r.decision).length} reviewed decisions</p>
        <p>{Object.keys(policy).map(kind => kind + ' ' + records.filter(r => r.kind === kind).length).join(' · ')}</p>
        <p>Automatic captures allow {limits.attempts} unverified attempts and reserve {limits.reserved} slots for developer entries.
            Strategies expire with their cases. Groups use no extra slots.</p>
        {skipped && <p role="status">Last capture skipped · {skipped}</p>}
        {full && <p>Full. Existing cases remain available. Pending checks can finish. Coding continues without new entries.</p>}
        <FdoDisclosure summary="Source expiry dates">
            {records.map(r => <p key={r.id}>{ref(r)} · {r.kind}{r.disabled && ' · disabled'} · {date(r.expires)}</p>)}
        </FdoDisclosure>
        {preview ? <>
            {preview.op === 'retention' && <>
                <p>{Object.keys(rules).map(k => k + ' ' + rules[k] + ' days').join(' · ')}</p>
                <p>{changed.length} existing sources affected. Past deadlines delete all revisions immediately.
                    New settings also apply to future entries.</p>
                {changed.map(r => <p key={r.id}>{ref(r)} · {date(r.expires)} → {date(r.updated + rules[r.kind] * 86400000)}</p>)}
            </>}
            {preview.op === 'cleanup' && <p>Delete {selected.length} rejected or unfinished attempts and all their revisions. This cannot be undone.</p>}
            {preview.op === 'combine' && <>
                <p>Supporting evidence · {entries.find(e => e.id === selected[0].id)?.history.at(-1)?.text}</p>
                <p>Free {selected.length - 1} slots. All supporting sources, independent origins and expiry dates remain intact.
                    Disk size stays the same.</p>
                <p>Other cases for this claim · {preview.exceptions.map(e => ref(e) +
                    (e.contrary ? ' (conflict)' : ' (excluded)')).join(', ') || 'none'}</p>
            </>}
            {selected?.map(r => <p key={r.id}>{ref(r)} · {r.kind} · {date(r.expires)}</p>)}
            <Button size="small" intent={['cleanup', 'retention'].includes(preview.op) ? 'danger' : 'primary'}
                onClick={() => submit({op: preview.op, confirmed: true,
                    ...(preview.ids ? {ids: preview.ids} : {policy: rules})})}>Confirm changes</Button>
            <Button size="small" onClick={() => setPreview(null)}>Cancel preview</Button>
        </> : <>
            {Object.keys(policy).map(kind => <label key={kind}>Days for {kind} · currently {policy[kind]}
                <HTMLSelect value={rules[kind]} options={[7, 30, 60, 90].map(String)}
                    onChange={e => setRules({...rules, [kind]: Number(e.target.value)})}/>
            </label>)}
            <Button size="small" disabled={Object.keys(policy).every(k => rules[k] === policy[k])}
                onClick={() => setPreview({op: 'retention'})}>Preview retention</Button>
            <Button size="small" disabled={!ids.length}
                onClick={() => setPreview({op: 'cleanup', ids})}>Preview cleanup ({ids.length})</Button>
            {offers.map(offer => <Button size="small" key={offer.ids[0]} onClick={() => setPreview({op: 'combine', ...offer})}>
                Preview consolidation · {offer.ids.length} repairs · {offer.ids[0].slice(0, 8)}</Button>)}
            {bundles.map(group => <Button size="small" key={group[0]} onClick={() => submit({op: 'separate', ids: group, confirmed: true})}>
                Undo consolidation · {group.map(id => id.slice(0, 8)).join(', ')}</Button>)}
        </>}
    </FdoDisclosure>;
}
