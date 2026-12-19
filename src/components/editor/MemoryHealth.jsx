import {AssistantInput} from './AssistantInput';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useEffect, useRef, useState} from 'react';
import {learningReport} from './utils/learningReports';
import {StudyChart} from './LearningCharts';
import * as styles from './CodingMemory.module.css';

const last = entry => entry.history.at(-1);
export function health(view) {
    if (!view?.enabled || view.error || !view.capacity) return;
    const {records} = view.capacity;
    const active = view.entries.filter(e => last(e).status === 'curated');
    const verified = records.filter(r => r.kind === 'verified' && !r.disabled).length;
    const tasks = new Set(), roots = new Set();
    for (const e of active) {
        if (last(e).outcome) tasks.add(last(e).outcome.task);
        for (const root of e.evidenceSummary?.roots || []) roots.add(root.id);
    }
    return {verified, tasks: tasks.size, roots: roots.size, sources: records.length,
        revisions: view.entries.reduce((n,e) => n + e.history.length, 0),
        pending: active.filter(e => e.strategy?.status === 'draft').length,
        stale: active.filter(e => last(e).outcome?.claim === 'stale').length,
        conflicts: active.filter(e => e.links?.some(l => l.relation === 'contradicts')).length,
        disabled: records.filter(r => r.disabled).length, expiring: records.filter(r => r.soon).length};
}

function Curve({points}) {
    const colors = ['#6f8599','#2d9c92','#d98722','#ac73d8'];
    return <figure className={styles.curve}>
        <figcaption>Technical success by prior task count · 0 to 100%. Exact values follow in the table.</figcaption>
        <svg aria-hidden="true" viewBox="0 0 300 158">
            {[10,70,130].map(y => <path key={y} d={'M15 ' + y + ' H285'} stroke="currentColor" opacity=".24"/>)}
            {points.map((row,i) => <g key={i}>
                <text x={25+i*62} y="151" fontSize="12" textAnchor="middle" fill="currentColor">{['0','10','25','50','SDK'][i]}</text>
                {row.map((v,j) => v === null ? null : <g key={j}>
                    {i > 0 && points[i-1][j] !== null && <line x1={25+(i-1)*62} x2={25+i*62}
                        y1={130-points[i-1][j]*120} y2={130-v*120} stroke={colors[j]} strokeWidth="2"
                        strokeDasharray={['none','6 3','2 2','9 3 2 3'][j]}/>}
                    <circle cx={25+i*62} cy={130-v*120} r={5-j} fill={colors[j]}/>
                </g>)}
            </g>)}
        </svg>
        <small>00 solid · 10 dashed · 01 dotted · 11 dash-dot. First bit enables memory, second enables adaptive retry. SDK marks changed conditions.</small>
    </figure>;
}

export function ReportView({report, interactive = false}) {
    const [index, select] = useState(0);
    const s = report.sections[index];
    const fields = ['Technical success','Preference agreement','ms / success','USD / success'];
    const columns = s.curve ? ['Prior tasks','Arm',...fields,'Regressions','Memory effect [95% interval]'] : ['Memory',...fields];
    return <>
        <strong>{report.title}</strong>
        {report.warning && <p role="alert">{report.warning}</p>}
        {report.sections.length > 1 && <label>Model and adapter
            <select value={index} onChange={e => select(Number(e.target.value))}>
                {report.sections.map((section,i) => <option key={i} value={i}>{section.title}</option>)}
            </select>
        </label>}
        <p role="status">{s.labels.join(' · ')}</p>
        {s.sample && <p>{s.sample} · {s.uncertainty}</p>}
        {s.curve && (interactive ? <StudyChart key={index} checkpoints={s.checkpoints}/> : <Curve points={s.curve}/>)}
        <div className={styles.metrics} role="region" aria-label="Comparison table" tabIndex={0}>
            <table><caption>{s.title}</caption>
                <thead><tr>{columns.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
                <tbody>{s.rows.map((row,i) => <tr key={i}>
                    <th scope="row">{row[0]}</th>{row.slice(1).map((value,j) => <td key={j}>{typeof value === 'number' ? Number(value.toFixed(4)) : value}</td>)}
                </tr>)}</tbody>
            </table>
        </div>
    </>;
}
export function Benchmarks({expanded}) {
    const [data, set] = useState(null);
    const seq = useRef(0);
    async function open(event) {
        const file = event.target.files[0];
        event.target.value = '';
        const id = ++seq.current;
        set(null);
        if (!file) return;
        try {
            if (file.size > 4 * 1024 * 1024) throw Error();
            const report = learningReport(JSON.parse(await file.text()));
            const date = report.started ? Date.parse(report.started) : file.lastModified;
            if (id === seq.current) set({id, report, stale: !date || date > Date.now() || Date.now() - date > 90 * 86400000});
        } catch {
            if (id === seq.current) set({error: true});
        }
    }
    return <FdoDisclosure defaultOpen={expanded} summary="Measured outcomes · local reports">
        <p>Choose a redacted benchmark JSON file up to 4 MiB. Results belong to that study. Opening a file runs no experiment.</p>
        <label>Benchmark report<AssistantInput type="file" accept=".json,application/json" onChange={open}/></label>
        {data?.error && <p role="alert">Unsupported, inconsistent or unreadable report.</p>}
        {data?.stale && <p role="alert">Stale report · file or study date is over 90 days old or unavailable.</p>}
        {data?.report && <ReportView key={data.id} report={data.report} interactive={expanded}/>}
    </FdoDisclosure>;
}

export default function MemoryHealth({view, context, section, refreshed, navigate}) {
    const h = health(view);
    function inspect(id) {
        if (navigate) return navigate(id === 'capacity' ? 'capacity' : 'memory', id);
        const target = section.current.querySelector('[data-memory="' + id + '"]');
        if (!target) return;
        const trigger = target.querySelector('[data-fdo-trigger]');
        if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click();
        trigger?.focus();
    }
    return <>
        <FdoDisclosure summary="Memory health · current workspace">
            {!h ? <p>History unavailable. Memory is off or protected records cannot be opened.</p> : <>
                <p role="status">Refreshed {new Date(refreshed).toLocaleString()} · {view.count}/{view.limits.entries} slots · {h.sources} {h.sources === 1 ? 'source' : 'sources'} · {h.revisions} retained revisions</p>
                <p>{h.verified} verified · {h.pending} strategies awaiting review · {h.stale} stale · {h.conflicts} conflicting · {h.disabled} disabled · {h.expiring} expire within seven days</p>
                <p>{h.tasks} distinct repair tasks · {h.roots} independent publishing discoveries. A local pass confirms only the checks recorded. Counts cannot establish improvement.</p>
                <small>Counts overlap across retained sources. Verification means a local publishing pass or passing type and behavioral checks. Stale includes reversed claims. Conflicts have contrary evidence. Disabled entries and expired history cannot supply advice.</small>
                <button type="button" onClick={() => inspect('capacity')}>Review capacity and cleanup</button>
                {!context && <p>No current request history. Previous dispatches are unavailable unless captured as evidence. This view uses no provider traces.</p>}
                {view.entries.map(e => {
                    const current = last(e);
                    const checks = context?.checks?.filter(c => c.id === e.id && c.revision === current.revision) || [];
                    const item = context?.items?.find(c => c.revision === e.id + '/' + current.revision);
                    const cited = context?.citations?.some(c => c.id === e.id && c.revision === current.revision);
                    return <p key={e.id}>
                        <button type="button" onClick={() => inspect(e.id)}>Inspect {e.id.slice(0,8)} v{current.revision}</button>
                        {' · '}{current.status === 'disabled' ? 'Disabled' : current.outcome?.claim === 'stale' ? 'Invalidated' :
                            checks.map(c => c.status + ' · ' + c.reason).join(' · ') || (cited ? 'Cited locally' : 'No current eligibility check')}
                        {item && ' · ' + (item.action === 'included' ? 'Approved inclusion' : item.action) + ' · ' + item.reason}
                        {e.evidenceSummary && ' · ' + e.evidenceSummary.uses + ' verified uses · ' + e.confirmations + ' independent discoveries'}
                    </p>;
                })}
            </>}
        </FdoDisclosure>
        {!navigate && <Benchmarks/>}
    </>;
}
