import React, {useLayoutEffect, useRef, useState} from 'react';
import {FdoActionBar} from '../common/FdoActionBar';
import {FdoButton, FdoStatusBadge} from '../common/FdoControls';
import {FdoIconButton} from '../common/FdoIconButton';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoNotification} from '../common/FdoFeedback';
import {priorityPreview, queueEligibility, queueProgress} from './utils/pluginIssueQueue';
import {pluginIssuePriorityLabel} from './utils/pluginIssuesWorkspace';
import * as styles from './PluginIssueQueue.module.css';

const ref = ({id,revision}) => ({id,revision});
const pending = 'pending';
const labels = {verified:'verified', pending:'waiting', interrupted:'interrupted', skipped:'skipped'};

export default function PluginIssueQueue({issues, queue, priority, pluginName, command, reload, open, proceed, onPreview}) {
    const [error,setError] = useState('');
    const [busy,setBusy] = useState(false);
    const submitting = useRef(false);
    const panel = useRef(null);
    const heading = useRef(null);
    const [restore, setRestore] = useState(null);
    const [announcement, announce] = useState('');
    // Busy controls lose focus when disabled. Return to the affected title,
    // unless the developer deliberately moved to another control meanwhile.
    useLayoutEffect(() => {
        if (busy || !restore || !panel.current) return;
        setRestore(null);
        const doc = panel.current.ownerDocument;
        if (doc.activeElement !== doc.body && doc.activeElement !== restore.origin) return;
        const target = restore.id && Array.from(panel.current.querySelectorAll('[data-queue-issue]'))
            .find(node => node.dataset.queueIssue === restore.id && !node.disabled);
        (target || heading.current)?.focus();
    }, [busy, restore]);
    const [draft,setDraft] = useState(() => priority && !queueProgress(queue,issues)?.active ?
        priorityPreview(issues,priority).selected.map(ref) : null);
    useLayoutEffect(() => {
        onPreview?.(draft);
        return () => onPreview?.(null);
    }, [draft, onPreview]);
    const [newRun,setNewRun] = useState(false);
    const progress = queueProgress(queue,issues);
    const active = progress?.active;
    const summary = progress && !active && !newRun && !draft;
    const planning = !active && !summary;
    const queued = issues.filter(issue => issue.status === 'queued');
    const byId = new Map(issues.map(issue => [issue.id,issue]));
    const rows = planning ? (draft || (queue?.status === 'draft' ? queue.entries : queued)) : queue.entries;
    const selected = new Set(rows.map(item => item.id));
    const others = issues.filter(issue => !selected.has(issue.id));
    const stale = planning && rows.some(row => {
        const issue = byId.get(row.id);
        return queueEligibility(issue) || issue.revision !== row.revision;
    });
    const update = async (action, fields, advance = false, focusId) => {
        if (submitting.current) return;
        const origin = panel.current?.ownerDocument.activeElement;
        const focused = panel.current?.contains(origin);
        submitting.current = true;
        announce('');
        setBusy(true);
        setError('');
        try {
            const result = await command({op:'queue',action,expectedRevision:queue?.revision || 0,...fields});
            const latest = await reload({quiet:true});
            if (!result?.ok) return setError(result?.error || 'Could not save queue. Review the latest order.');
            setDraft(null);
            setNewRun(false);
            if (focusId && action === 'save' && fields.selection.length === rows.length &&
                latest?.queue && latest.queue.revision === result.queue?.revision) {
                const index = latest.queue.entries.findIndex(row => row.id === focusId);
                if (index >= 0) announce('Issue #' + byId.get(focusId)?.number + ' moved to position ' +
                    (index + 1) + ' of ' + latest.queue.entries.length + '.');
            }
            if (advance && result.queue?.status === 'running' && latest?.queue?.revision === result.queue.revision) {
                const current = queueProgress(latest.queue,latest.issues)?.current;
                if (current) proceed(current);
            }
        } catch (failure) {
            setError(failure.message || 'Could not refresh queue. Reopen Issues to retry.');
        } finally {
            if (focused && !advance) setRestore({origin, id:focusId});
            submitting.current = false;
            setBusy(false);
        }
    };
    const save = list => update('save',{selection:list.map(ref)});
    const move = (index, offset) => {
        const reordered = rows.slice();
        reordered.splice(index + offset, 0, ...reordered.splice(index, 1));
        return update('save',{selection:reordered.map(ref)}, false, rows[index].id);
    };
    const add = priority => save([...rows,...priorityPreview(others,priority).selected]);
    const refresh = () => save(rows.map(item => byId.get(item.id)).filter(issue => !queueEligibility(issue)));
    const paused = queue?.status === 'paused';
    const current = progress?.current;
    const resume = () => update('resume',{id:current.id, issueRevision:current.revision},true);
    const start = () => update('start',{selection:rows.map(ref)},true);
    const remove = row => planning ? update('save',{
        selection:rows.filter(item => item.id !== row.id).map(ref),
        ...(byId.get(row.id)?.status === 'queued' && {id:row.id, issueRevision:row.revision}),
    }, false, (rows[rows.indexOf(row) + 1] || rows[rows.indexOf(row) - 1])?.id) :
        update('remove',{id:row.id,issueRevision:byId.get(row.id)?.revision},false,row.id);
    return <section ref={panel} className={styles.queue} aria-label="Repair queue">
        <span className={styles.announcement} role="status" aria-atomic="true">{announcement}</span>
        <div className={styles.line}>
            <h2 ref={heading} tabIndex={-1}>{planning ? 'Review queue' : summary ? 'Queue summary' : progress.label}</h2>
            <FdoStatusBadge tone="review" icon="list">
                {planning ? rows.length + ' selected' : progress.verified + ' verified · ' + progress.remaining + ' pending'}
            </FdoStatusBadge>
        </div>
        <small>{pluginName}</small>
        {error && <FdoNotification intent="warning">{error}</FdoNotification>}
        {planning ? <>
            <p>Start in this order. Each issue gets a fresh brief and needs your approval. New issues stay out of this run.</p>
            <div className={styles.line}>
                {['high','normal','low'].map(value => <FdoButton key={value} disabled={busy || stale ||
                    !priorityPreview(others,value).selected.length} onClick={() => add(value)}>Add {value} priority</FdoButton>)}
            </div>
            {stale && <FdoNotification intent="warning">An issue changed. Refresh to keep its current revision and drop unavailable items.
                <FdoButton disabled={busy} onClick={refresh}>Refresh selection</FdoButton>
            </FdoNotification>}
        </> : <div className={styles.progress} role="status">
            <strong>{progress.reason}</strong>
            {active && current && <span>Current · #{current.number} {current.title}</span>}
            {active && progress.next && <span>Next · #{progress.next.number} {progress.next.title}</span>}
            <small>{progress.skipped} skipped · {rows.filter(row => row.result === 'interrupted').length} interrupted
                {!!progress.historical && ' · ' + progress.historical + ' historical'}
            </small>
        </div>}
        <ol aria-label="Queue order">
            {rows.map((row,index) => {
                const issue = byId.get(row.id);
                const isCurrent = active && progress.row?.id === row.id;
                const historical = row.result === 'verified' && (issue?.status !== 'closed' || issue.revision !== row.revision);
                const changed = issue && row.revision !== issue.revision && row.result === pending && !row.attemptId;
                const missing = !issue || row.attemptId ? '' :
                    !issue.relativePaths?.length ? 'Files required' : !issue.expected ? 'Clarification required' : '';
                const label = '#' + (issue?.number || row.number);
                return <li key={row.id} className={styles.line} aria-current={isCurrent ? 'step' : undefined}>
                    <span className={styles.index} aria-hidden="true">{index + 1}</span>
                    <button data-queue-issue={row.id} className={styles.title} type="button" disabled={!issue || busy} onClick={() => open(issue)}>
                        <span className={styles.announcement}>Position {index + 1} of {rows.length}. </span>
                        {label} {issue?.title || 'Unavailable issue'}
                        <small>{issue && pluginIssuePriorityLabel(issue.priority)}
                            {!planning && ' · ' + (isCurrent ? 'Current' : historical ? 'Historical verification' : labels[row.result])}
                            {missing && (planning || row.result === pending) && ' · ' + missing}
                            {changed && ' · Revision changed'}
                            {row.reason && ' · ' + row.reason}
                        </small>
                    </button>
                    <div className={styles.line}>
                        {planning && <>
                            <FdoIconButton icon="arrow-up" label={'Move ' + label + ' up'} disabled={busy || stale || index === 0}
                                onClick={() => move(index,-1)}/>
                            <FdoIconButton icon="arrow-down" label={'Move ' + label + ' down'} disabled={busy || stale || index === rows.length - 1}
                                onClick={() => move(index,1)}/>
                        </>}
                        {(planning || (active && row.result === pending && !row.attemptId)) &&
                            <FdoIconButton icon="cross" label={'Remove ' + label} disabled={busy} onClick={() => remove(row)}/>}
                    </div>
                </li>;
            })}
        </ol>
        {planning && others.length > 0 && <FdoDisclosure variant="compact" summary={'Skipped · ' + others.length}>
            {others.map(issue => <div key={issue.id} className={styles.line}>
                <span className={styles.title}>#{issue.number} {issue.title}
                    <small>{queueEligibility(issue) || (priority && priority !== 'all' && issue.priority !== priority ?
                        'Different priority' : 'Not selected')}</small>
                </span>
                {!queueEligibility(issue) && <FdoButton disabled={busy || stale} onClick={() => save([...rows,issue])}>
                    Add #{issue.number}
                </FdoButton>}
            </div>)}
        </FdoDisclosure>}
        {planning ? <FdoActionBar label="Confirm queue" primary={
            <FdoButton primary disabled={busy || stale || !rows.length} onClick={start}>Start queue</FdoButton>
        }/> : active ? <FdoActionBar label="Queue controls" primary={
            <FdoButton primary disabled={busy || !current} onClick={() => paused ? resume() : proceed(current)}>
                {paused ? 'Resume queue' : 'Open current issue'}
            </FdoButton>
        }>
            {!paused && <FdoButton disabled={busy} onClick={() => update('pause')}>Pause queue</FdoButton>}
            <FdoButton disabled={busy} onClick={() => update('stop')}>Stop queue</FdoButton>
        </FdoActionBar> : <FdoButton onClick={() => setNewRun(true)}>Plan another queue</FdoButton>}
    </section>;
}
