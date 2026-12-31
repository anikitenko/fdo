import {AssistantInput} from './AssistantInput';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useEffect, useRef, useState} from 'react';
import {Button, Callout, HTMLSelect, TextArea} from '@blueprintjs/core';
import {DecisionDetails, DecisionForm, ExportDecision, ImportDecision, PersonalDefault} from './DecisionMemory';
import ImprovementOpportunities from './ImprovementOpportunities';
import EngineeringLibrary from './EngineeringLibrary';
import MemoryHealth from './MemoryHealth';
import MemoryCapacity from './MemoryCapacity';
import StrategyReview from './StrategyReview';
import GuidanceReview from './GuidanceReview';
import KnowledgeWorkspace from './KnowledgeWorkspace';
import {proposals} from './utils/assistantKnowledge';
import * as styles from './CodingMemory.module.css';

function Remove({label, onConfirm}) {
    const [confirm, setConfirm] = useState(false);
    return confirm ? <div className={styles.buttons}>
        <span>Delete all affected revisions?</span>
        <Button size="small" intent="danger" onClick={onConfirm}>Confirm deletion</Button>
        <Button size="small" onClick={() => setConfirm(false)}>Cancel</Button>
    </div> : <Button size="small" variant="minimal" intent="danger" onClick={() => setConfirm(true)}>{label}</Button>;
}

function Outcome({value}) {
    const {initial, remaining, symptoms, before, candidate, alternatives, sdk, host, policy, feedback, correction, reversal} = value;
    return <>
        <small>Reply accepted · {value.step} {value.checked ? 'checked' : 'awaiting checks'} · {value.applied ? 'change applied' : 'no confirmed application'}</small>
        <small>{symptoms.join(', ') || 'No prior registry findings'} · {initial} → {remaining}</small>
        {value.lineage?.external && <small>Library assisted · no new discovery · {value.validations?.length || 0} independent local behavior checks</small>}
        <small>{value.scoped ? 'Scoped repair' : 'Workspace edit'}{value.protectedTests && ' · tests protected'}</small>
        {!!value.resolved.length && <small>Findings cleared in candidate · {value.resolved.join(', ')}</small>}
        {value.replaces && <small>Follows repair {value.replaces.slice(0, 12)}</small>}
        <small>Source {before.slice(0, 12)} → {candidate.slice(0, 12)}</small>
        <small>FDO {host} · SDK {sdk?.slice(0, 12) || 'unavailable'} · policy {policy.slice(0, 12)}</small>
        {!!alternatives.length && <small>Rejected alternatives · {alternatives.map(id => id.slice(0, 12)).join(', ')}</small>}
        {reversal && <small>Later evidence · {reversal === 'reverted' ? 'snapshot restored' : reversal + ' failed'}</small>}
        {feedback && <small>Developer marked {feedback}{correction && ' · ' + correction}</small>}
    </>;
}

function Revision({item}) {
    return <div className={styles.revision}>
        <strong>{item.kind} · v{item.revision}{item.status === 'disabled' && ' · disabled'}</strong> · {new Date(item.updated).toLocaleString()}
        {item.restoredFrom && <small>Restored from v{item.restoredFrom}</small>}
        <p>{item.text}</p>
        {item.supersedes && <small>Supersedes v{item.supersedes}</small>}
        {item.outcome && <Outcome value={item.outcome}/>}
        {item.decision && <DecisionDetails value={item.decision}/>}
        {!item.decision && item.evidence && <small>Evidence · {item.evidence}</small>}
    </div>;
}

function Entry({entry, submit, edit, guidance, go, selected}) {
    const {history, id} = entry;
    const current = history.at(-1);
    const disabled = current.status === 'disabled';
    const [correction, setCorrection] = useState('');
    const [compare, setCompare] = useState('');
    const earlier = history.find(item => item.revision === Number(compare));
    return <FdoDisclosure resetKey={selected} defaultOpen={selected || undefined} data-memory={id} className={styles.entry} summary={<>{disabled && 'Disabled · '}{current.text.slice(0, 72)}{current.text.length > 72 && '…'}</>}>
        <Revision item={current}/>
        {current.outcome && <small>Case {id.slice(0, 8)} v{current.revision}</small>}
        {(current.decision || current.outcome) && !(current.outcome || current.constraints)?.dependencies?.complete &&
            <small>Unverified dependencies · review the decision or repeat the repair checks before reuse.</small>}
        {entry.links?.map(link => <small key={link.id}>{link.relation} · {
            link.id.slice(0, 8)} v{link.revision}</small>)}
        {entry.evidenceSummary && <FdoDisclosure summary={<>{entry.evidenceSummary.uses} uses · {entry.confirmations} independent discoveries · {entry.evidenceSummary.validations.length} behavioral checks</>}>
            {['roots', 'unresolved', 'contrary'].map(key => <small key={key}>{key} · {entry.evidenceSummary[key]
                .map(ref => ref.id.slice(0, 8) + ' v' + ref.revision).join(', ') || 'none'}</small>)}
            {entry.evidenceSummary.validations.map(v => <small key={v.claim + v.test}>
                Behavior {v.claim.slice(0, 8)} · test {v.test.slice(0, 8)}</small>)}
        </FdoDisclosure>}
        {current.outcome && <FdoDisclosure summary="Evidence history for this attempt">
            <small>{current.outcome.lineage?.complete ? 'Recorded at dispatch' : 'Incomplete or legacy record'} · Inclusion indicates possible influence only.</small>
            {current.outcome.validations?.map(v => <small key={v.claim + v.test}>
                Checked locally · behavior {v.claim.slice(0, 8)} · test {v.test.slice(0, 8)}</small>)}
            {current.outcome.lineage?.edges.map((link, i) => <small key={i}>
                {link.kind} · {link.id.slice(0, 8)} v{link.revision} · {link.stages.join(', ')}
                {link.derived && ' · revision ' + link.derived.slice(0, 10)}
                {link.strategy && ' · strategy ' + link.strategy.id.slice(0, 8) + ' v' + link.strategy.revision}
            </small>)}
        </FdoDisclosure>}
        {!disabled && current.decision && ['decision', 'workflow'].includes(current.kind) && <ExportDecision current={current}/>}
        {go && <Button size="small" variant="minimal" icon="diagram-tree" onClick={() => go('map', id)}>View on map</Button>}
        {go && current.outcome && <Button size="small" variant="minimal" onClick={() => go('evidence', id)}>Why this status?</Button>}
        {entry.release && <small>Historical repair · reuse withheld by release review. See Improvement opportunities for current eligibility.</small>}
        {!entry.release && !disabled && guidance && (!go || proposals([entry]).length > 0) && (current.outcome?.claim === 'local source pass' ||
            (current.decision?.kind === 'decision' && current.decision.shortcut)) &&
            <Button size="small" onClick={() => go ? go('inbox', id) : edit({guidance: {id, reverse: false,
                destination: current.outcome ? 'workspace' : 'plugin'}})}>Review guidance</Button>}
        {!entry.release && !disabled && entry.confirmations > 1 && <Button size="small" onClick={() => edit({decision: {
            kind: 'workflow', text: current.text, evidence: entry.confirmations + ' independent local source passes',
        }})}>Review as workflow</Button>}
        {entry.failure && <small>Attribution · {entry.failure.kind} · {entry.failure.attribution}</small>}
        {!disabled && current.outcome?.rejected && <div className={styles.buttons}>
            {Object.entries({split: 'Split from group', wrong: 'Attribution wrong', automatic: 'Restore grouping'})
                .filter(([key]) => key !== entry.attribution && (key !== 'automatic' || entry.attribution))
                .map(([attribution, label]) => <Button size="small" key={attribution}
                    onClick={() => submit({op: 'attribute', id, attribution})}>{label}</Button>)}
        </div>}
        {entry.strategy && <StrategyReview entry={entry} submit={submit} Remove={Remove}/>}
        {current.outcome && <>
            <label>Correction (optional)
                <AssistantInput as={TextArea} fill rows={2} value={correction} maxLength={500} placeholder="Leave out private source and credentials"
                    onChange={event => setCorrection(event.target.value)}/>
            </label>
            <div className={styles.buttons}>
                {['helpful', 'wrong', 'obsolete'].map(feedback => <Button size="small" key={feedback}
                    onClick={() => submit({op: 'feedback', id, feedback, correction})}>Mark {feedback}</Button>)}
            </div>
        </>}
        {history.length > 1 && <HTMLSelect fill aria-label="Compare with revision" value={compare}
            onChange={event => setCompare(event.target.value)}>
            <option value="">Compare with an older revision</option>
            {history.slice(0, -1).reverse().map(item =>
                <option key={item.revision} value={item.revision}>v{item.revision} · {new Date(item.updated).toLocaleString()}</option>)}
        </HTMLSelect>}
        {earlier && <>
            <Revision item={earlier}/>
            {!current.outcome && <Button size="small" onClick={() => submit({op: 'rollback', id, revision: earlier.revision})}>
                Restore v{earlier.revision} as a new revision
            </Button>}
        </>}
        <div className={styles.buttons}>
            {!current.outcome && <Button size="small" onClick={() => edit(current.decision || current.kind === 'workflow'
                ? {id, decision: current.decision || {kind: current.kind, text: current.text, evidence: current.evidence}}
                : {op: 'edit', id, kind: current.kind, text: current.text, evidence: current.evidence})}>Edit</Button>}
            <Button size="small" onClick={() => submit({op: 'status', id, disabled: !disabled})}>{disabled ? 'Enable entry' : 'Disable entry'}</Button>
            <Remove label="Forget" onConfirm={() => submit({op: 'forget', id})}/>
        </div>
    </FdoDisclosure>;
}

export default function CodingMemory({onOpenPluginIssue, draftStore, context, busy, choices, getFiles, onChanged, guidance, expanded = false, workspace, back, startPage, revision, attention}) {
    // The ref lives only for this editor workspace. No private text goes to storage.
    const localDraft = useRef(null);
    const reportEdits = useRef(null);
    const pendingRelease = useRef(null);
    const store = draftStore || localDraft;
    const [page, setPage] = useState(startPage || (store.current ? 'memory' : revision ? 'map' : 'overview'));
    const inspection = ['overview', 'evidence', 'opportunities'].includes(page);
    const [target, setTarget] = useState(revision ? {revision} : null);
    const [view, setView] = useState(null);
    const [draft, setDraft] = useState(() => store.current?.form || null);
    const revisionOf = (state, id) => id && state?.entries?.find(entry => entry.id === id)?.history.at(-1)?.revision;
    function edit(form) {
        const saved = store.current;
        // Keep only editable notes and decisions. Approvals never survive a refresh.
        store.current = form && (form.decision || form.op === 'edit' || form.op === 'create') ?
            {form, revision: saved?.form.id === form.id ? saved?.revision : revisionOf(view, form.id)} : null;
        setDraft(form);
    }
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [loading, setLoading] = useState(false);
    const sequence = useRef(0);
    const invoke = window.electron?.aiCodingAgent?.memory;
    const section = useRef(null);
    useEffect(() => {
        if (expanded && invoke) reload();
        return () => { sequence.current++; };
    }, [expanded, invoke]);
    function go(next, id) {
        if (page === next && !id) return;
        if (!store.current) setDraft(null);
        setNotice('');
        if (view?.releaseUpdate) setView({...view, releaseUpdate: undefined});
        setPage(next);
        setTarget(id);
    }
    useEffect(() => {
        if (!target || !section.current) return;
        const record = [...section.current.querySelectorAll('[data-memory]')].find(el => el.dataset.memory === target);
        record?.querySelector('[data-fdo-trigger]')?.focus();
    }, [target, page]);
    useEffect(() => window.electron?.aiCodingAgent?.onMemoryChanged?.(() => {
        if (!expanded && section.current?.dataset.expanded !== 'true') return;
        reset();
        setError('Memory changed in another editor or during repair. Reload to see the current entries.');
    }), []);
    useEffect(() => {
        const expires = Math.min(...(view?.capacity?.records || []).map(r => r.expires));
        if (!Number.isFinite(expires)) return;
        let timer;
        function checkExpiry() {
            const remaining = expires - Date.now();
            if (remaining > 0) timer = setTimeout(checkExpiry, Math.min(remaining, 2147483647));
            else { reset(); reload(); }
        }
        checkExpiry();
        return () => clearTimeout(timer);
    }, [view]);
    if (!invoke) return expanded ? <Callout>Local memory is unavailable. <Button onClick={back}>Back to task</Button></Callout> : null;

    function reset() {
        sequence.current++;
        pendingRelease.current = null;
        setView(null);
        setNotice('');
        setError('');
        setDraft(store.current?.form || null);
        setLoading(false);
    }

    const conflict = !!draft?.id && revisionOf(view, draft.id) !== store.current?.revision;
    async function submit(command, releaseUpdate) {
        if (conflict && (command.op === 'edit' || command.op === 'review')) return;
        const request = ++sequence.current;
        setLoading(true);
        setError('');
        // Drop the prior inspector (and any approval) before awaiting a fresh read.
        if (command.op === 'read') {
            if (expanded && inspection) setView(null);
        } else setNotice('');
        try {
            if (['reviewRepairLesson','strategyReview', 'strategyCheck', 'lessonPreview', 'publishLesson'].includes(command.op)) {
                command.files = getFiles().map(({path, content}) => ({path, content}));
                if (command.op!=='reviewRepairLesson') command.assistantId = guidance?.assistantId;
                if (['reviewRepairLesson','lessonPreview','publishLesson'].includes(command.op)) command.repairPolicy=guidance?.repairPolicy;
            }
            if (command.op === 'review') {
                const files = getFiles?.() || [];
                command.manifest = files.find(file => file.path === '/package.json')?.content;
                command.guides = files.filter(file => file.path.endsWith('/AGENTS.md') || file.path === '/SKILL.md')
                    .map(({path, content}) => ({path, content}));
            }
            const result = await invoke(command.op === 'read' ? command : {...command, token: view.token});
            if (request !== sequence.current) return;
            if (result.reusable) setNotice('Strategy evidence matched the checked workspace snapshot.');
            if (command.op === 'strategyReview' && result.limits && !result.error)
                setNotice('Strategy reviewed locally. Recheck applicability before reuse.');
            if (command.op === 'read' && !result.limits) setView(null);
            if (result.limits) {
                if (command.op !== 'read') onChanged?.();
                setView({...result, refreshed: Date.now(), releaseUpdate});
                const saved = store.current;
                if (saved?.form.id && !result.error && result.enabled && !revisionOf(result, saved.form.id)) {
                    edit(null);
                    setNotice('The source is no longer available. Its draft was removed.');
                } else if (!result.error && !result.reason &&
                    (command === draft || (draft?.decision && command.op === 'review') || command.op === 'clear')) {
                    edit(null);
                } else if (!saved) setDraft(null);
            }
            setError(result.error || result.reason || '');
            return result;
        } catch {
            if (request === sequence.current) {
                if (command.op === 'read') setView(null);
                setError('Memory is unavailable. Reload memory to try again. You can continue coding.');
            }
        } finally {
            if (request === sequence.current) setLoading(false);
        }
    }

    const reload = () => submit({op: 'read'});
    const limits = view?.limits;
    const done = message => {
        setNotice(message);
        onChanged?.();
        if (!store.current) setDraft(null);
        reload();
    };
    const feedback = <>
        {loading && <small role="status">Opening workspace memory…</small>}
        {error && <Callout intent="warning" role="alert">{error}</Callout>}
        {notice && !draft && <Callout intent="success" role="status">{notice}</Callout>}
    </>;
    const groups = view?.failures?.map(group => <FdoDisclosure key={group.revision} defaultOpen={expanded || undefined} summary={<>{group.kind} · {group.operation} · {group.occurrences} tasks · {group.discoveries} independent discoveries</>}>
        <small>{group.diagnostic} · host {group.host} · SDK {group.sdk.slice(0, 10)} · policy {group.policy.slice(0, 10)}</small>
        {group.cases.map(ref => <small key={ref.id}>Case {ref.id.slice(0, 8)} v{ref.revision}
            {ref.strategy && ' · strategy ' + ref.strategy.id.slice(0, 8) + ' v' + ref.strategy.revision}</small>)}
        {group.counterexamples.map(ref => <small key={ref.id}>Review successful repair {ref.id.slice(0, 8)} v{ref.revision}
            {ref.changed && ' · conditions changed'}</small>)}
    </FdoDisclosure>);
    const controls = <>
        <fieldset disabled={busy || loading} aria-label="Workspace memory controls">
            <p>Notes and corrections stay on this device. FDO asks before sharing a shortcut preset or verified repair reference with an assistant.</p>
            {!expanded && feedback}
            {view && <label><AssistantInput type="checkbox" checked={view.enabled}
                onChange={event => submit({op: 'configure', enabled: event.target.checked})}/> Enable memory for this workspace</label>}
            {view?.enabled && <label><AssistantInput type="checkbox" role="switch" checked={!!view.capture}
                onChange={event => submit({op: 'learning', enabled: event.target.checked})}/> Record checked AI repairs
                <small>Save check results and source hashes locally. A local source pass covers registry source rules only.</small>
            </label>}
            {limits && <small>{view.count} of {limits.entries} slots · Last {limits.revisions} revisions per entry ·
                Retention continues while memory is off.</small>}
            {view && !draft && <MemoryHealth key={'health-' + view.token} view={view} context={context}
                section={section} navigate={expanded ? go : undefined} refreshed={view.refreshed}/>}
            {!expanded && view?.library && !draft && <EngineeringLibrary key={'library-' + view.token} view={view} submit={submit}/>}
            {view?.capacity?.skipped && <small>Last capture skipped · {view.capacity.skipped}</small>}
            {!expanded && view?.capacity && !draft && <MemoryCapacity key={view.token} view={view} submit={submit}/>}
            {view?.enabled && !view.error && (conflict ? <Callout intent="warning">
                This entry changed while you were editing. Compare the current revision with your draft before saving.
                <p>Current revision · {view.entries.find(entry => entry.id === draft.id)?.history.at(-1)?.text}</p>
                <p>Your draft · {draft.text || draft.decision?.text}</p>
                <div className={styles.buttons}>
                    <Button onClick={() => {
                        store.current = null;
                        edit({...draft});
                    }}>Continue editing my draft</Button>
                    <Button onClick={() => edit(null)}>Discard draft</Button>
                </div>
            </Callout> : draft?.guidance ?
                <GuidanceReview draft={draft.guidance} editor={guidance} token={view.token} invoke={invoke} busy={busy}
                    cancel={() => edit(null)} done={done}/> : draft?.decision ?
                <DecisionForm draft={draft} edit={edit} submit={submit} choices={choices}/> :
                draft?.importing ? <ImportDecision edit={edit}/> : draft ? <>
                <HTMLSelect aria-label="Memory type" value={draft.kind}
                    onChange={event => edit({...draft, kind: event.target.value})}
                    options={['fact', 'case', 'preference', 'decision']}/>
                <label>Note
                    <AssistantInput as={TextArea} fill rows={4} maxLength={limits.text} value={draft.text}
                        onChange={event => edit({...draft, text: event.target.value})}/>
                </label>
                <label>Evidence (optional)
                    <AssistantInput as={TextArea} fill rows={2} maxLength={limits.evidence} placeholder="File, symbol, test or commit" value={draft.evidence}
                        onChange={event => edit({...draft, evidence: event.target.value})}/>
                </label>
                <small>Leave out credentials and private source.</small>
                <div className={styles.buttons}>
                    <Button size="small" intent="primary" disabled={!draft.text.trim()} onClick={() => submit(draft)}>Save note</Button>
                    <Button size="small" onClick={() => {edit(null); setError('');}}>Cancel</Button>
                </div>
            </> : <>
                <div className={styles.buttons}>
                    <Button size="small" intent="primary" disabled={view.count >= limits.entries}
                        onClick={() => edit({decision: {kind: 'decision'}})}>Remember this decision</Button>
                    <Button size="small" disabled={view.count >= limits.entries}
                        onClick={() => edit({op: 'create', kind: 'fact', text: '', evidence: ''})}>Add note</Button>
                    <Button size="small" disabled={view.count >= limits.entries}
                        onClick={() => edit({importing: true})}>Import JSON</Button>
                </div>
                {!expanded && guidance && ['workspace', 'plugin'].map(destination => {
                    const path = destination === 'workspace' ? '/AGENTS.md' : '/SKILL.md';
                    return getFiles().some(file => file.path === path && file.content.includes('<!-- fdo-guidance-v1 ')) &&
                        <Button key={path} size="small" onClick={() => edit({guidance: {destination, reverse: true}})}>
                            Review reversal of {path}
                        </Button>;
                })}
                <PersonalDefault edit={edit} invoke={invoke}/>
                {!expanded && groups}
                {view.entries.map(entry => <Entry key={entry.id + view.token} entry={entry} submit={submit} edit={edit} guidance={guidance}
                    go={expanded ? go : undefined} selected={expanded && target === entry.id}/>)}
            </>)}
            <div className={styles.buttons}>
                {!expanded && <Button size="small" variant="minimal" icon="refresh" onClick={reload}>Reload memory</Button>}
                {!!view?.count && !draft && <Remove key={view.token} label="Clear workspace memory" onConfirm={() => submit({op: 'clear'})}/>}
            </div>
        </fieldset>
    </>;
    if (!expanded) {
        return <FdoDisclosure ref={section} defaultOpen={expanded} className={styles.memory} onKeyDown={event => event.stopPropagation()} onExpandedChange={open => open ? reload() : reset()} summary={<>Workspace memory{choices?.length > 0 && !busy && " · Remember this decision"}{view && <span>{view.enabled ? 'On' : 'Off'}</span>}</>}>
            {controls}
        </FdoDisclosure>;
    }
    const patterns = view?.entries?.filter(e => e.strategy) || [];
    const failures = view?.entries?.filter(e => e.failure || e.attribution) || [];
    return <KnowledgeWorkspace {...{onOpenPluginIssue, getFiles, page, target, go, back, workspace, attention, view, context, guidance, invoke, submit, done, feedback, reload}}
        busy={busy || loading}>
        <div className={inspection ? undefined : styles.memory} ref={section}>
            {inspection && view ? <ImprovementOpportunities key={view.token + '/' + view.refreshed}
                {...{view, workspace, getFiles, guidance, go, invoke, reportEdits, page, target}} busy={busy || loading}
                save={async command => {
                    const release = command.op === 'improvementRelease';
                    if (release && command.action === 'cancel') {
                        if (pendingRelease.current !== command.request) return;
                        pendingRelease.current = null;
                        return invoke(command);
                    }
                    if (release) pendingRelease.current = command.request;
                    let result;
                    try { result = await invoke(command); }
                    finally {
                        if (release && pendingRelease.current === command.request) pendingRelease.current = null;
                    }
                    // A successful review also notifies this editor, retiring
                    // its previous inspector before the reply arrives.
                    if (result?.changed) {
                        if (release) {
                            // Only the inspection following this write can announce its result.
                            void submit({op:'read'}, {id:command.id, revision:revisionOf(view, command.id),
                                phase:command.action === 'link' ? 'linked' : 'retired'});
                        } else {
                            setNotice(command.op === 'improvementSettings' ? 'Updated opportunity settings for this workspace.' :
                                'Updated local review. Check the current evidence.');
                            reload();
                        }
                    }
                    return result;
                }}/> : page === 'memory' ? controls : view?.enabled && !view.error && <fieldset disabled={busy || loading}>
                {page === 'capacity' && <MemoryCapacity key={view.token} view={view} submit={submit} expanded/>}
                {page === 'patterns' && <>
                    <p>Review local strategies against the current workspace, SDK, policy and assigned skills before reuse.</p>
                    {view.library && <EngineeringLibrary key={view.token} view={view} submit={submit} expanded/>}
                    {!patterns.length && <p>No checked repairs have produced a local strategy yet.</p>}
                    {patterns.map(entry => <div key={entry.id + view.token}>
                        <strong>{entry.history.at(-1).text}</strong>
                        <small>{entry.confirmations || 0} independent publishing discoveries</small>
                        <StrategyReview entry={entry} submit={submit} Remove={Remove} expanded={entry.id === target || patterns.length === 1}/>
                        <Button size="small" onClick={() => go('map', entry.id)}>View on map</Button>
                    </div>)}
                </>}
                {page === 'failures' && <>
                    <p>Groups match recorded SDK, policy, environment, tests, guidance and complete skill revisions. Check current eligibility before reuse.</p>
                    {groups?.length ? groups : <p>No matching failure groups yet.</p>}
                    {failures.map(entry => <Entry key={entry.id + view.token} {...{entry, submit, go}}
                        selected={entry.id === target} edit={edit}/>)}
                </>}
            </fieldset>}
        </div>
    </KnowledgeWorkspace>;
}
