import {AssistantInput} from './AssistantInput';
import React, {useEffect, useRef, useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {FdoButton} from '../common/FdoControls';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoNotification} from '../common/FdoFeedback';
import {FdoApprovalFooter} from '../common/FdoSections';
import {applyGuidance} from './utils/applyGuidance';
import * as styles from './KnowledgeWorkspace.module.css';

const audience = {
    workspace: 'Workspace contributors and assistants · shared development rule',
    plugin: 'This plugin only · behavior covered by the approved guide',
    skill: 'Reusable technique for other projects · review separately in AI Extensions',
};

// Show the instruction first, keeping the exact revision marker and skill
// metadata available for inspection. Validation and writes use the original delta.
function ProposedChange({proposal, skill, reverse}) {
    const {delta, path} = proposal;
    const prefix = reverse ? '- ' : '+ ';
    const diff = text => text.replace(/\r?\n$/, '').split(/\r?\n/).map(line => prefix + line).join('\n');
    const addition = !skill && delta.match(/^\r?\n\r?\n<!-- fdo-guidance-v1 [a-f0-9]{64} -->\r?\n- ([^\r\n]+)\r?\n$/);
    const draft = skill && delta.match(/^---\r?\n(name: [^\r\n]+)\r?\ndescription: [^\r\n]+\r?\n---\r?\n\r?\n([\s\S]+)$/);
    const instruction = addition?.[1] || draft?.[2];
    return <div className={styles.change} aria-label="Proposed diff" role="group">
        <div className={styles.path}><Icon icon="document-code" size={14} aria-hidden="true"/>{path}</div>
        <pre>{diff(instruction || delta)}</pre>
        {draft && <small>{draft[1]}</small>}
        {instruction && <FdoDisclosure variant="compact" summary="Exact file change">
            <pre aria-label="Full diff">{diff(delta)}</pre>
        </FdoDisclosure>}
    </div>;
}

function Evidence({evidence, source}) {
    if (!evidence && !source) return null;
    return <div className={styles.evidence}>
        {source}
        {evidence && <>
            <p>{evidence.shortcut ? 'Reviewed workspace decision' : <>
                {evidence.successes.length} independent local source {evidence.successes.length === 1 ? 'pass' : 'passes'}
                {' · '}{evidence.uses} observed {evidence.uses === 1 ? 'task' : 'tasks'}
                {' · '}{evidence.validations} distinct behavioral {evidence.validations === 1 ? 'check' : 'checks'}
            </>}</p>
            <small data-warning={!!(evidence.failed || evidence.exceptions.length)}>
                {evidence.failed} failed or rejected {evidence.failed === 1 ? 'attempt' : 'attempts'} · {evidence.exceptions.join(', ') || 'No recorded exceptions'}
            </small>
            <FdoDisclosure variant="compact" summary="Source details">
                <small>Source revision v{evidence.revision} · FDO {evidence.host} · SDK {evidence.sdk.slice(0, 12)} · policy {evidence.policy.slice(0, 12)}</small>
                {!!evidence.successes.length && <small>Passing sources · {evidence.successes.join(', ')}</small>}
            </FdoDisclosure>
        </>}
    </div>;
}

export default function GuidanceReview({draft, editor, token, invoke, busy, cancel, done, keepPrivate, source}) {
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
        if (!approved || working) return;
        if (!preview.current()) {
            approve(false);
            return setError('Review the current workspace again.');
        }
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
                const sourceId = reverse ? proposal.sourceId : id;
                const linked = !sourceId || await invoke({op: 'linkGuidance', id: sourceId, token}).catch(() => null);
                done((reverse ? 'Reversed ' : 'Applied ') + proposal.path + ' · Restore point ' + version +
                    (!linked || linked.error ? ' · Source link unavailable. Check the current guide before reuse.' : ''));
            }
        } catch (failure) {
            setError(failure.message);
            approve(false);
            setWorking(false);
        }
    }
    const canApprove = proposal && !existing && (!proposal.draftOnly || skill);
    const title = reverse ? 'Review removal' : skill ? 'Proposed skill draft' : existing ? 'Existing guidance' : 'Proposed addition';
    return <div className={styles.proposal} data-reverse={reverse}>
        <div className={styles.destination}>
            <h3>{title}</h3>
            <small>{audience[destination]}</small>
            {!reverse && draft.destination === 'workspace' && <select aria-label="Guidance destination"
                value={destination} disabled={working || busy} onChange={e => { approve(false); choose(e.target.value); }}>
                <option value="workspace">Workspace rule</option>
                <option value="skill">Reusable skill draft</option>
            </select>}
        </div>
        {busy ? <small role="status">Review will refresh when the workspace is idle.</small> :
            !proposal && !error && <small role="status">Checking the current workspace…</small>}
        {error && <FdoNotification intent="warning" role="alert">{error}</FdoNotification>}
        {proposal && (existing ? <FdoNotification intent={existing.conflict ? 'warning' : 'none'}>
            <strong>{existing.conflict ? 'Resolve conflicting guidance' : 'Already covered'} · {existing.location}</strong>
            <p>{existing.rule}</p>
            <small>No change proposed to {proposal.path}.</small>
        </FdoNotification> : <>
            <ProposedChange proposal={proposal} skill={skill} reverse={reverse}/>
            {reverse && <small>Remove only the unchanged addition shown above. SDK {proposal.sdk.slice(0, 12)}</small>}
            {!!proposal.criteria && <small>Preserves {proposal.criteria} approved acceptance {proposal.criteria === 1 ? 'criterion' : 'criteria'}.</small>}
            {proposal.draftOnly && !skill && <FdoNotification intent="warning">
                Draft only. The target is missing or needs guide approval.
            </FdoNotification>}
        </>)}
        {!reverse && !existing && (!error || proposal) && <label>
            <AssistantInput type="checkbox" checked={detailed} disabled={!proposal || working || busy}
                onChange={e => { approve(false); setDetailed(e.target.checked); }}/> Include the verification step
        </label>}
        <Evidence evidence={evidence} source={source}/>
        <FdoApprovalFooter className={styles.decision} label="Guidance decision"
            scope={canApprove && <label><AssistantInput type="checkbox" checked={approved} disabled={working || busy}
                onChange={e => approve(e.target.checked)}/> {skill ? 'I reviewed this draft for use across workspaces.' :
                (reverse ? 'I approve only this removal from ' : 'I approve only this change to ') + proposal.path + '.'}</label>}
            primary={canApprove && <FdoButton primary loading={working} disabled={!approved || busy} onClick={apply}>
                {working ? 'Checking…' : skill ? 'Copy skill draft' : reverse ? 'Validate and reverse' :
                    destination === 'plugin' ? 'Validate and approve guide' : 'Validate and apply rule'}
            </FdoButton>}>
            <FdoButton onClick={() => {
                if (!reverse && !working && keepPrivate) return keepPrivate();
                sequence.current++;
                cancel();
            }}>{reverse || working || !keepPrivate ? 'Cancel' : 'Keep private'}</FdoButton>
        </FdoApprovalFooter>
    </div>;
}
