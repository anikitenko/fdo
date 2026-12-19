import React, {useEffect, useRef, useState} from 'react';
import {Button, Callout, HTMLSelect} from '@blueprintjs/core';
import {applyGuidance} from './utils/applyGuidance';
import * as styles from './CodingMemory.module.css';

const audience = {
    workspace: 'Workspace contributors and assistants · shared development rule',
    plugin: 'This plugin only · behavior covered by the approved guide',
    skill: 'Reusable technique for other projects · review separately in AI Extensions',
};

export default function GuidanceReview({draft, editor, token, invoke, busy, cancel, done, keepPrivate}) {
    const [destination, choose] = useState(draft.destination);
    const [detailed, setDetailed] = useState(false);
    const [proposal, show] = useState(null);
    const [approved, approve] = useState(false);
    const [error, setError] = useState('');
    const [working, setWorking] = useState(false);
    const sequence = useRef(0);
    const latest = useRef();
    latest.current = {busy, editor};
    const {reverse, id} = draft;
    const request = async () => {
        const result = await invoke({op: 'guidance', token, id, destination, detailed, reverse,
            assistantId: editor.assistantId, files: editor.getFiles()});
        if (!result?.proposal) throw new Error(result?.error || 'Guidance is unavailable.');
        return result.proposal;
    };
    const preview = useRef();
    useEffect(() => {
        const n = ++sequence.current;
        const scope = editor.scope();
        const baseline = editor.baseline();
        const current = () => n === sequence.current && !latest.current.busy &&
            editor.scope() === scope && latest.current.editor.assistantId === editor.assistantId &&
            editor.baseline() === baseline;
        preview.current = current;
        show(null);
        approve(false);
        setError('');
        setWorking(false);
        if (busy) return;
        request().then(value => {
            if (current()) show(value);
            else if (n === sequence.current) setError('The editor changed. Start another review.');
        }).catch(failure => { if (n === sequence.current) setError(failure.message); });
        return () => { sequence.current++; };
    }, [destination, detailed, token, editor.assistantId, id, reverse, busy]);
    const skill = destination === 'skill';
    const evidence = proposal?.evidence;
    const existing = proposal?.existing;
    async function apply() {
        if (!approved || working || !preview.current()) return setError('Review the current workspace again.');
        setWorking(true);
        const current = preview.current;
        try {
            if (skill) {
                const fresh = await request();
                if (!current() || JSON.stringify(fresh) !== JSON.stringify(proposal)) throw new Error('The skill draft changed.');
                await navigator.clipboard.writeText(proposal.delta);
                done('Draft copied. Review it in AI Extensions before installing, assigning or enabling it.');
            } else {
                const write = () => applyGuidance({proposal, editor, approvedPath: proposal.path, refresh: request, current});
                const version = await (editor.withWrite ? editor.withWrite(write) : write());
                const source = reverse ? proposal.sourceId : id;
                const linked = !source || await invoke({op: 'linkGuidance', id: source, token}).catch(() => null);
                done((reverse ? 'Reversed ' : 'Applied ') + proposal.path + ' · Restore point ' + version +
                    (!linked || linked.error ? ' · Source link unavailable. Check the current guide before reuse.' : ''));
            }
        } catch (failure) {
            setError(failure.message);
            approve(false);
            setWorking(false);
        }
    }
    return <div className={styles.proposal} data-reverse={reverse}>
        <strong>{reverse ? 'Review reversal' : 'Review guidance'}</strong>
        {busy && <small>Review will refresh when the workspace is idle.</small>}
        {!reverse && draft.destination === 'workspace' && <HTMLSelect aria-label="Guidance destination"
            value={destination} disabled={working} onChange={e => { approve(false); choose(e.target.value); }}>
            <option value="workspace">Workspace rule</option>
            <option value="skill">Reusable skill draft</option>
        </HTMLSelect>}
        <p>{audience[destination]}</p>
        {error && <Callout intent="warning">{error}</Callout>}
        {proposal && <>
            <strong>{proposal.path}</strong>
            {evidence && <>
                <small>Source revision v{evidence.revision} · FDO {evidence.host} · SDK {evidence.sdk.slice(0, 12)} · policy {evidence.policy.slice(0, 12)}</small>
                <small>{evidence.shortcut ? 'Reviewed workspace decision' :
                    evidence.successes.length + ' independent local source ' + (evidence.successes.length === 1 ? 'pass' : 'passes') + ' · ' + evidence.successes.join(', ')}</small>
                {!evidence.shortcut && <small>{evidence.uses} observed {evidence.uses === 1 ? 'task' : 'tasks'} · {evidence.validations} distinct behavioral checks</small>}
                <small>{evidence.failed} failed or rejected attempts · {evidence.exceptions.join(', ') || 'No recorded exceptions'}</small>
            </>}
            {reverse && <small>SDK {proposal.sdk.slice(0, 12)} · Remove only the unchanged addition shown below.</small>}
            {existing ? <Callout intent={existing.conflict ? 'warning' : 'none'}>
                {existing.conflict ? 'Resolve conflicting guidance' : 'Already covered'} · {existing.location}
                <p>{existing.rule}</p>
            </Callout> : <>
                {!reverse && <label><input type="checkbox" checked={detailed} disabled={working}
                    onChange={e => { approve(false); setDetailed(e.target.checked); }}/> Include the verification step</label>}
                <pre aria-label="Proposed diff">{proposal.delta.split('\n').slice(0, -1)
                    .map(line => (reverse ? '- ' : '+ ') + line).join('\n')}</pre>
                {proposal.criteria && <small>Preserves {proposal.criteria} approved acceptance criteria.</small>}
                {proposal.draftOnly && !skill ? <small>Draft only. The target is missing or needs guide approval.</small> : <>
                    <label><input type="checkbox" checked={approved} disabled={working}
                        onChange={e => approve(e.target.checked)}/> {skill ? 'I reviewed this draft for use across workspaces.' :
                            'I approve only this change to ' + proposal.path + '.'}</label>
                    <Button disabled={!approved || working} intent="primary" onClick={apply}>
                        {working ? 'Checking…' : skill ? 'Copy skill draft' : reverse ? 'Validate and reverse' :
                            destination === 'plugin' ? 'Validate and approve guide' : 'Validate and apply rule'}
                    </Button>
                </>}
            </>}
        </>}
        <Button onClick={() => {
            if (!reverse && !working && keepPrivate) return keepPrivate();
            sequence.current++;
            cancel();
        }}>{reverse || working ? 'Cancel' : 'Keep private'}</Button>
    </div>;
}
