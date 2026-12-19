import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Button, Callout, Dialog, DialogBody, HTMLSelect, Spinner, Tag} from '@blueprintjs/core';
import {gatewaySummary, modelKey} from '../../../utils/ai/gateway/dashboard';
import * as styles from '../../css/GatewayDashboard.module.css';

const labels = {completed: 'Completed', accepted: 'Accepted', cancelled: 'Cancelled', question: 'Developer question',
    provider: 'Provider failure', parsing: 'Parsing failure', policy: 'Policy stop', workspace: 'Workspace failure'};
const modes = {message: 'Message', file: 'File', selection: 'Edit', workspace: 'Workspace', plan: 'Plan',
    generate: 'Generate', investigation: 'Investigation', reviewer: 'Review', consensus: 'Candidate'};
const checks = {source: 'Source rules', contracts: 'Workspace dependencies', publishing: 'Registry source',
    deployment: 'Deployment', types: 'TypeScript', build: 'Build & SDK', tests: 'Tests', acceptance: 'Acceptance tests',
    security: 'Security audit', file: 'File checks', plan: 'Plan checks'};
const count = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
const number = n => n == null ? '—' : n.toLocaleString();
const duration = n => n == null ? '—' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(2) + ' s';
const dollars = n => n == null ? '—' : n > 0 && n < .000001 ? '<$0.000001' :
    n.toLocaleString('en-US', {style: 'currency', currency: 'USD', maximumFractionDigits: 6});
const date = n => new Date(n).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'});

function Outcome({value}) {
    const intent = ['accepted', 'completed'].includes(value) ? 'success' :
        ['question', 'cancelled'].includes(value) ? 'none' : value === 'policy' ? 'warning' : 'danger';
    return <Tag minimal intent={intent}>{labels[value]}</Tag>;
}

function Checks({items}) {
    if (!items?.length) return null;
    return <div className={styles.row}>
        {items.map(({id, status}) => <Tag minimal key={id} intent={status === 'passed' ? 'success' : status === 'failed' ? 'danger' : 'none'}>
            {checks[id]} · {status === 'not-run' ? 'not run' : status}
        </Tag>)}
    </div>;
}

function Timeline({task}) {
    const first = task.attempts[0];
    const [expanded, setExpanded] = useState(false);
    return <details className={styles.task} onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary>
            <span>{date(task.createdAt)} · {first ? modes[first.mode] + ' · ' + first.model : 'Preflight'}</span>
            <span>{count(task.attempts.length, 'request')} · {duration(task.finishedAt - task.createdAt)}</span>
            <Outcome value={task.status}/>
        </summary>
        {task.reason && <div className={styles.final}>{task.reason}</div>}
        {expanded && <ol className={styles.timeline}>
            {task.attempts.map((item, index) => <li key={index}>
                <div className={styles.row}>
                    <strong>Step {item.step} · {modes[item.mode]}</strong>
                    <span>{item.provider} / {item.model}</span>
                    <Outcome value={item.outcome}/>
                    <span className={styles.end}>{duration(item.elapsedMs)}</span>
                </div>
                {item.fallback && <div>Fallback · {item.fallback}</div>}
                {item.retry && <div>{item.retry}</div>}
                {item.reason && item.reason !== task.reason && <div>{item.reason}</div>}
                <div>{item.format} · Normalization {item.normalization} · {count(item.corrections, 'correction')} · Validation {item.validation}</div>
                <div className="bp6-text-muted">{number(item.tokens)} tokens ({number(item.input)} in / {number(item.output)} out) · {dollars(item.usd)} estimated</div>
                <Checks items={item.checks?.filter(check => !task.checks?.some(final => final.id === check.id && final.status === check.status))}/>
            </li>)}
        </ol>}
        {expanded && !!task.checks?.length && <div className={styles.final}><strong>Workspace verification</strong><Checks items={task.checks}/></div>}
    </details>;
}

function Rate({value, total}) {
    const percent = total ? Math.round(value / total * 100) : null;
    return <div className={styles.rate}>
        <strong>{percent == null ? '—' : percent + '%'}</strong> <small>{value}/{total}</small>
        <div aria-hidden="true"><span style={{width: (percent || 0) + '%'}}/></div>
    </div>;
}

function Comparison({summary, selected, select}) {
    return <div className={styles.scroll}>
        <table className={styles.table} aria-label="Provider reliability">
            <thead><tr><th>Provider / model</th><th>First try</th><th>Eventual</th><th>p50 / p95</th><th>Tokens</th><th>Est. USD</th></tr></thead>
            <tbody>{[{...summary.all, key: ''}, ...summary.models].map(row => <tr key={row.key}>
                <th scope="row">
                    <button type="button" aria-pressed={selected === row.key} onClick={() => select(row.key)}>
                        {row.key ? <>{row.provider}<br/><strong>{row.model}</strong></> : 'All models'}
                    </button>
                    <small>{count(row.requests, 'request')} · {count(row.cancelled, 'cancelled step')}</small>
                </th>
                <td><Rate value={row.first} total={row.steps}/></td>
                <td><Rate value={row.eventual} total={row.steps}/></td>
                <td>{duration(row.p50)} / {duration(row.p95)}<small>{row.timed}/{row.requests} timed</small></td>
                <td>{number(row.tokens.total)}<small>{row.tokens.count}/{row.requests} reported</small></td>
                <td>{dollars(row.usd.total)}<small>{row.usd.count}/{row.requests} priced</small></td>
            </tr>)}</tbody>
        </table>
    </div>;
}

function History({data}) {
    const [selected, select] = useState('');
    const {tasks} = data;
    const summary = useMemo(() => gatewaySummary(tasks), [tasks]);
    const filtered = selected ? tasks.filter(task => task.attempts.some(item => modelKey(item) === selected)) : tasks;
    const completed = tasks.filter(task => task.status === 'completed').length;
    const cancelled = tasks.filter(task => task.status === 'cancelled').length;
    return <>
        <div className="bp6-text-muted">{date(data.since)} – {date(data.until)} · Local time{data.truncated && ' · Latest 200 tasks only'}</div>
        {!!data.unreadable && <Callout intent="warning">{data.unreadable} records could not be decrypted or read and are excluded.</Callout>}
        {!tasks.length ? <Callout title="No tasks in this window">Record a Coding Assistant request with local tracing enabled or choose a longer window.</Callout> : <>
            <div className={styles.row}>
                <strong>{count(tasks.length, 'task')}</strong>
                <Tag minimal intent="success">{completed} completed</Tag>
                <Tag minimal intent="danger">{tasks.length - completed - cancelled} failed or stopped</Tag>
                <Tag minimal>{cancelled} cancelled</Tag>
            </div>
            <Comparison summary={summary} selected={selected} select={select}/>
            <div className="bp6-text-muted">Success compares the first and last attempt per step, excluding questions and cancelled tasks. Each model counts its own attempts. Latency and usage cover all requests with data. A dash means unavailable.</div>
            <div className={styles.row}>
                <strong>Task timeline · {filtered.length}</strong>
                <span className="bp6-text-muted">Choose a model above to filter tasks.</span>
                {selected && <Button size="small" variant="minimal" text="Show all" onClick={() => select('')}/>}
            </div>
            <div>{filtered.map(task => <Timeline key={task.id} task={task}/>)}</div>
        </>}
    </>;
}

export default function GatewayDashboard({data, onClear}) {
    const [open, setOpen] = useState(false);
    const [days, setDays] = useState(7);
    const [revision, refresh] = useState(0);
    const [history, setHistory] = useState(null);
    const [error, setError] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);
    const api = window.electron.settings.observability;
    const refreshButton = useRef(null);
    useEffect(() => {
        if (!open) return;
        let active = true;
        setHistory(null);
        setError(false);
        api.gateway(days).then(result => { if (active) setHistory(result); }, () => { if (active) setError(true); });
        return () => { active = false; };
    }, [open, days, revision, api]);
    const clear = async () => {
        setBusy(true);
        try {
            onClear(await api.clearGateway());
            refreshButton.current?.focus();
            setConfirm(false);
            refresh(n => n + 1);
        } catch { setError(true); }
        finally { setBusy(false); }
    };
    return <>
        <div className={styles.launch}>
            <div><strong>AI Gateway</strong><div className="bp6-text-muted">Coding Assistant reliability, latency and estimated cost</div></div>
            <Button icon="timeline-line-chart" text="Open dashboard" onClick={() => setOpen(true)}/>
        </div>
        <Dialog title="AI Gateway dashboard" isOpen={open} className={styles.dialog}
            onClose={() => { setOpen(false); setConfirm(false); setHistory(null); }}>
            <DialogBody className={styles.body}>
                <div className={styles.row}>
                    <Tag minimal intent={data.localTracing ? 'success' : 'none'}>{data.localTracing ? 'Local tracing on' : 'Local tracing off'}</Tag>
                    <span>Retained for {count(data.retention.traceDays, 'day')}</span>
                    <HTMLSelect className={styles.end} aria-label="Dashboard time window" value={days} onChange={event => setDays(Number(event.target.value))}
                        options={[{value: 1, label: 'Last 24 hours'}, {value: 7, label: 'Last 7 days'}, {value: 30, label: 'Last 30 days'}]}/>
                    <Button ref={refreshButton} icon="refresh" aria-label="Refresh dashboard" onClick={() => refresh(n => n + 1)}/>
                </div>
                {!data.localTracing && <Callout>To record new tasks, enable “Record AI traces locally” and save your observability settings.</Callout>}
                {error ? <Callout intent="danger">Could not access local history. Check storage and refresh.</Callout> :
                    history ? <History data={history}/> : <Spinner size={24}/>}
                <div className={styles.footer}>
                    <span className="bp6-text-muted">Encrypted locally. Gateway metrics exclude prompts, source and answers and stay on this device.</span>
                    {confirm ? <div className={styles.row}>
                        <strong>Delete all Gateway metrics across all dates?</strong>
                        <Button text="Cancel" onClick={() => { setConfirm(false); refreshButton.current?.focus(); }}/>
                        <Button intent="danger" text="Delete metrics" loading={busy} onClick={clear}/>
                    </div> : <Button variant="minimal" intent="danger" text="Clear Gateway history" onClick={() => setConfirm(true)}/>}
                </div>
            </DialogBody>
        </Dialog>
    </>;
}
