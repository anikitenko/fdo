import React, {useState} from 'react';
import {weeklyOutcomes} from './utils/assistantKnowledge';
import * as s from './KnowledgeWorkspace.module.css';

const percent = (n, total) => total ? Math.round(100 * n / total) + '%' : '—';
const date = ms => new Date(ms).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
const range = row => date(row.start) + ' – ' + date(row.end);
function Gauge({value, total, violet}) {
    return <span className={s.gauge} aria-hidden="true"><i className={violet ? s.iris : s.mint}
        style={{width: total ? percent(value, total) : 0}}/></span>;
}

export function WeeklyChart({view, go}) {
    const [weeks, setWeeks] = useState(4);
    const [week, choose] = useState(null);
    const rows = weeklyOutcomes(view.entries, view.failures || [], view.refreshed, weeks);
    const row = rows.find(r => r.start === week) || rows.findLast(r => r.total || r.excluded) || rows.at(-1);
    const sum = field => rows.reduce((count, r) => count + r[field], 0);
    return <>
        <div className={s.row}><strong>Local source passes by week</strong>
            <select aria-label="Analytics period" value={weeks} onChange={e => {setWeeks(+e.target.value); choose(null);}}>
                {[2, 4, 8, 12].map(n => <option key={n} value={n}>Last {n} weeks</option>)}
            </select>
            <small>{sum('passes')} of {sum('total')} conclusive tasks passed</small></div>
        <div className={s.rows} role="group" aria-label="Weekly outcomes">{rows.map(r =>
            <button type="button" key={r.start} className={s.sampleRow} aria-pressed={row === r} onClick={() => choose(r.start)}>
                <span>{range(r)}</span><Gauge value={r.passes} total={r.total}/>
                <b>{percent(r.passes, r.total)}</b><span>{r.passes}/{r.total}</span><span>{r.recurring} recurring</span>
            </button>)}</div>
        <div className={s.fact} aria-live="polite">
            <strong>{range(row)} · {row.passes} passed, {row.total - row.passes} failed or rejected</strong>
            <p>{row.excluded} inconclusive or stale · {row.reversals} reversals · {row.recurring} tasks in recurring groups</p>
            <div className={s.row}>
                {!!row.recurring && <button onClick={() => go('failures')}>Inspect recurring failures</button>}
                {row.example && <button onClick={() => go('map', row.example)}>Trace a passing repair</button>}
            </div>
        </div>
        <small>Each task counts once, by its latest retained active attempt. Inconclusive results are excluded from the rate.
            A local source pass covers registry checks. Task mix and retention can change these counts.</small>
    </>;
}

export function StudyChart({checkpoints}) {
    const [retry, setRetry] = useState(0);
    const [memory, setMemory] = useState('both');
    const [selected, select] = useState('50');
    const row = checkpoints.find(r => r.step === selected);
    const p = row.policies[retry];
    const label = step => step === 'drift' ? 'SDK drift' : step + ' tasks';
    const show = ['on', 'off'].filter(key => memory === 'both' || memory === key);
    return <>
        <div className={s.row}><strong>Passing probes</strong>
            <select aria-label="Retry policy" value={retry} onChange={e => setRetry(+e.target.value)}>
                <option value="0">Fixed retry</option><option value="1">Adaptive retry</option>
            </select>
            <select aria-label="Memory comparison" value={memory} onChange={e => setMemory(e.target.value)}>
                <option value="both">Memory on vs. off</option><option value="on">Memory on</option><option value="off">Memory off</option>
            </select>
        </div>
        <div className={s.rows} role="group" aria-label="Training checkpoints">{checkpoints.map(r =>
            <button key={r.step} className={s.sampleRow + ' ' + s.pair} aria-pressed={r === row} onClick={() => select(r.step)}>
                <span>{label(r.step)}</span><span className={s.parallel}>{show.map(key =>
                    <Gauge key={key} value={r.policies[retry][key]} total={r.n} violet={key === 'off'}/>)}</span>
                {show.map(key => <b key={key}>{key} {r.policies[retry][key]}/{r.n}</b>)}
            </button>)}</div>
        <div className={s.fact} aria-live="polite">
            <strong>{label(selected)} · {row.n} complete quartets</strong>
            {!!row.n && <p>{p.wins} passed only with memory, {p.regressions} only without it. {p.both} passed both ways and {p.neither} failed both ways.</p>}
            <small>Family-weighted memory effect · {p.mean == null ? 'unavailable' : (p.mean * 100).toFixed(1) + ' pp'}
                {p.interval95 ? ' · 95% interval [' + p.interval95.map(v => (v * 100).toFixed(1)).join(', ') + '] pp' : ' · interval unavailable'}</small>
        </div>
        <small>In the full table, the first bit enables memory and the second enables adaptive retry. Effects are proportions.</small>
    </>;
}
