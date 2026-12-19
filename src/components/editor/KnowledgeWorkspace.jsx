import {FdoMetric} from '../common/FdoMetric';
import {FdoDisclosure} from '../common/FdoDisclosure';
import {FdoEmptyState, FdoSectionHeader} from '../common/FdoSections';
import {FdoButton, FdoSegmentedControl} from '../common/FdoControls';
import React, {useState} from 'react';
import {Icon} from '@blueprintjs/core';
import {Benchmarks, health} from './MemoryHealth';
import {WeeklyChart} from './LearningCharts';
import GuidanceReview from './GuidanceReview';
import {latest, ref, mapNodes, proposals, sections, sourceTitle} from './utils/assistantKnowledge';
import * as s from './KnowledgeWorkspace.module.css';

function Wires({inbound, selected}) {
    return <div className={s.wires} data-inbound={inbound} aria-hidden="true">
        <svg viewBox="0 0 100 200" preserveAspectRatio="none">
            {[0, 1].map(i => {
                const edge = i ? 155 : 45, mid = i ? 110 : 90;
                return <path key={i} className={selected === 2 || selected === (inbound ? i : i + 3) ? s.live : ''}
                    fill="none" vectorEffect="non-scaling-stroke" d={inbound ?
                        `M0 ${edge} C50 ${edge},45 ${mid},100 ${mid}` : `M0 ${mid} C55 ${mid},50 ${edge},100 ${edge}`}/>;
            })}
        </svg><i/><i/>
    </div>;
}

function KnowledgeMap({view, queue, target, go, context}) {
    const [selection, select] = useState(2);
    const [topic, pick] = useState('All');
    const [id, setId] = useState(() => target?.revision ?
        view.entries.find(e => e.id + '/' + latest(e).revision === target.revision)?.id : target);
    if (target?.revision && id === undefined) return <FdoEmptyState icon="history" title="Source revision unavailable"
        description="The exact source revision is no longer current or available. Check retained history for earlier versions."
        action={<FdoButton onClick={() => go('history')}>Learning history</FdoButton>}/>;
    const category = e => {
        const {outcome, decision} = latest(e);
        if (decision?.shortcut) return 'Shortcuts';
        if (outcome?.readRepair) return 'Read requests';
        if (outcome?.initial) return 'Publishing';
        return outcome ? 'Repairs' : decision ? 'Decisions' : 'Notes';
    };
    const items = view.entries.filter(e => topic === 'All' || category(e) === topic);
    const entry = items.find(e => e.id === id) || items[0];
    if (!entry) return <FdoEmptyState icon="diagram-tree" title="Start with a local source"
        description="Add a note, save a decision or record a checked repair to explore its evidence."
        action={<FdoButton primary onClick={() => go('memory')}>Open workspace memory</FdoButton>}/>;
    const proposal = queue.find(p => p.id === entry.id);
    const nodes = mapNodes(entry, proposal, view, context);
    const node = nodes[selection];
    const lineage = latest(entry).outcome?.lineage;
    const tile = i => {
        const v = nodes[i];
        return <button className={s.vertex + ' ' + s[v.tone]} aria-pressed={i === selection}
            onClick={() => select(i)} title={v.title}>
            <span><Icon icon={v.icon} size={14}/>{v.kind}</span><strong>{v.title}</strong>
        </button>;
    };
    return <>
        <div className={s.row}>
            <FdoSegmentedControl items={['All', ...new Set(view.entries.map(category))]} label="Map topic" value={topic}
                onChange={value => {pick(value); setId(null); select(2);}}/>
            <small>{items.length} {items.length === 1 ? 'source' : 'sources'}</small>
        </div>
        <select aria-label="Map source" value={entry.id} onChange={e => {setId(e.target.value); select(2);}}>
            {items.map(e => <option key={e.id} value={e.id}>{sourceTitle(e).slice(0, 85)} · {ref(e)}</option>)}
        </select>
        <div className={s.constellation} role="group" aria-label="Evidence and outcomes">
            <div className={s.nodes}>{tile(0)}{tile(1)}</div><Wires inbound selected={selection}/>
            <div className={s.pivot}>{tile(2)}</div><Wires inbound={false} selected={selection}/>
            <div className={s.nodes}>{tile(3)}{tile(4)}</div>
        </div>
        <div aria-live="polite" className={s.inspector}>
            <div className={s.row}><Icon icon={node.icon}/><strong>{node.title}</strong><small>{node.kind}</small></div>
            <p>{node.detail}</p>
            {!!lineage?.edges.length && <FdoDisclosure summary={<>Related evidence · {lineage.edges.length}</>}>
                <p>Recorded at dispatch. Inclusion alone does not establish influence.</p>
                {lineage.edges.map((edge, i) => {
                    const source = view.entries.find(e => e.id === edge.id && latest(e).revision === edge.revision);
                    return <button key={i} disabled={!source} onClick={() => {pick('All'); setId(edge.id); select(2);}}>
                        {edge.kind} · {edge.id.slice(0, 8)} v{edge.revision} · {edge.stages.join(', ')}
                        {!source && ' · unavailable'}
                    </button>;
                })}
            </FdoDisclosure>}
            <div className={s.row}>
                {proposal && <FdoButton primary onClick={() => go('inbox', entry.id)}>
                    {proposal.state === 'Pending' ? 'Review proposal' : 'View decision'} <Icon icon="arrow-right" size={12}/></FdoButton>}
                {node.page !== 'inbox' && <button onClick={() => go(node.page, entry.id)}>
                    {node.page === 'memory' ? 'Inspect source' : sections[node.page][0]}</button>}
                <button onClick={() => go('analytics')}>Explore results</button>
            </div>
        </div>
    </>;
}

function LearningHistory({view, go}) {
    const events = view.entries.flatMap(entry => [
        ...entry.history.map(r => ({...r, entry, label: r.status === 'disabled' ? 'Disabled' :
            r.restoredFrom ? 'Restored from v' + r.restoredFrom : r.outcome?.claim || r.kind})),
        ...(entry.reviews || []).map(r => ({...r, entry, label: 'Guidance · ' + r.action})),
    ]).sort((a, b) => b.updated - a.updated);
    return <>
        <small>Newest first · Retained revisions and guidance decisions on this device</small>
        {!events.length && <FdoEmptyState icon="history" title="No recorded changes yet."/>}
        <div className={s.history}>{events.map(({entry, updated, label, revision, text, evidence}, i) =>
            <button key={i} onClick={() => go('memory', entry.id)}>
                <Icon icon="history" size={14}/><span><strong>{label} · v{revision}</strong> {text || entry.id.slice(0, 8)}
                    {evidence && <small>{evidence}</small>}</span>
                <small>{new Date(updated).toLocaleString()}</small>
            </button>)}</div>
    </>;
}

function Analytics({view, go}) {
    const [mode, setMode] = useState('Workspace');
    const h = health(view);
    return <>
        <div className={s.row}>
            <FdoSegmentedControl items={['Workspace', 'Offline study']} value={mode} onChange={setMode} label="Analytics source"/>
            <small>{mode === 'Workspace' ? 'Retained history' : 'Local report'}</small>
        </div>
        {mode === 'Offline study' ? <Benchmarks expanded/> : !h ? <p>Enable workspace memory to inspect local outcomes.</p> : <>
            <div className={s.stats}>{[[h.tasks, 'Repair tasks'], [h.roots, 'Discoveries'], [h.stale, 'Stale'], [h.conflicts, 'Conflicts']]
                .map(([value, label]) => <FdoMetric key={label} label={label} value={value}
                    tone={label === 'Conflicts' && value ? 'danger' : label === 'Stale' && value ? 'warning' : 'knowledge'}/>)}</div>
            <WeeklyChart view={view} go={go}/>
            <small>Discoveries count independent publishing origins in retained workspace history. Provider and retry policy are available only in reports that measure them.</small>
        </>}
    </>;
}

function ReviewInbox({view, queue, target, go, guidance, invoke, submit, busy, done}) {
    const [selected, choose] = useState(target || queue[0]?.id);
    const [reverse, setReverse] = useState(null);
    const item = queue.find(p => p.id === selected) || queue[0];
    const pending = queue.filter(p => p.state === 'Pending');
    const files = guidance.getFiles().filter(f => ['/SKILL.md', '/AGENTS.md'].includes(f.path) &&
        f.content.includes('<!-- fdo-guidance-v1 '));
    const choice = action => submit({op: 'guidanceChoice', id: item.id, revision: item.revision, choice: action});
    return <>
        <div className={s.row}><strong>{pending.length ? pending.length + ' awaiting review' : 'Queue clear'}</strong>
            <button onClick={() => go('history')}>Decision history</button></div>
        {!item && !files.length && <FdoEmptyState icon="inbox" title="No guidance to review"
            description="Applied publishing repairs and reviewed shortcut decisions can suggest guidance. Each change needs separate approval."/>}
        <div className={s.queue} role="group" aria-label="Knowledge proposals">{queue.map(p =>
            <button key={p.id} aria-pressed={!reverse && item === p} onClick={() => {setReverse(null); choose(p.id);}}>
                <span className={s.row}><Icon icon="document" size={13}/>{p.path}<b data-state={p.state}>{p.state}</b></span>
                <strong>{p.title}</strong><small>{ref(p.entry)}</small>
            </button>)}</div>
        {files.map(({path}) => <button key={path} onClick={() => setReverse(path)}>Review reversal of {path}</button>)}
        {!reverse && item && <div className={s.row}>
            <strong>Source · {ref(item.entry)}</strong>
            <button onClick={() => go('map', item.id)}><Icon icon="diagram-tree" size={14}/>View on map</button>
        </div>}
        {reverse || item?.state === 'Pending' ? <fieldset disabled={busy}>
            <GuidanceReview key={reverse || item.id} editor={guidance} token={view.token} invoke={invoke} busy={busy}
                draft={reverse ? {reverse: true, destination: reverse === '/SKILL.md' ? 'plugin' : 'workspace'} :
                    {id: item.id, destination: item.destination, reverse: false}}
                keepPrivate={() => choice('private')} cancel={() => reverse ? setReverse(null) : go('memory')}
                done={message => { setReverse(null); done(message); }}/>
        </fieldset> : item && <div className={s.fact}>
            <p>{item.state === 'Private' ? 'Kept private. No project guidance was added.' :
                'Previously applied. Review the current file before removing guidance.'}</p>
            <div className={s.row}>
                <button disabled={busy} onClick={() => choice('reopened')}>Reopen proposal</button>
                {!!pending.length && <button onClick={() => choose(pending[0].id)}>Next pending</button>}
            </div>
        </div>}
    </>;
}

export default function KnowledgeWorkspace({page, target, go, back, workspace, attention, view, context, feedback, children, reload, ...props}) {
    const enabled = view?.enabled && !view.error;
    const queue = enabled ? proposals(view.entries) : [];
    const count = queue.filter(p => p.state === 'Pending').length;
    const title = page === 'inbox' ? 'Knowledge review inbox' : sections[page][0];
    return <section className={s.workspace} aria-label="Memory & Knowledge" onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && !e.defaultPrevented && !e.target.matches('input,textarea,select')) back();
        e.stopPropagation();
    }}>
        <header className={s.row}><Icon icon="learning" size={20}/><strong>Memory &amp; Knowledge</strong>
            {!!attention?.count && <button onClick={attention.next}><Icon icon="notifications" size={13}/>
                {attention.count} {attention.count === 1 ? 'task needs you' : 'tasks need you'}</button>}
            <button onClick={back}><Icon icon="arrow-left" size={13}/>Back to task</button></header>
        <div className={s.layout}>
            <nav aria-label="Knowledge sections">{Object.entries(sections).map(([key, [name, icon]]) =>
                <React.Fragment key={key}>
                    {key === 'map' && <small>Explore</small>}{key === 'memory' && <small>Library</small>}
                    <button aria-pressed={page === key} onClick={() => go(key)}><Icon icon={icon} size={15}/>{name}
                        {key === 'inbox' && !!count && <b>{count}</b>}</button>
                </React.Fragment>)}</nav>
            <main key={page}>
                <div className={s.body}>
                    <select className={s.mobile} aria-label="Knowledge section" value={page} onChange={e => go(e.target.value)}>
                        {Object.entries(sections).map(([key, [name]]) => <option value={key} key={key}>
                            {name}{key === 'inbox' && count ? ' (' + count + ')' : ''}</option>)}
                    </select>
                    <FdoSectionHeader title={title} meta={workspace + ' · Local'}
                        action={<button aria-label="Reload memory" title="Reload memory" onClick={reload}><Icon icon="refresh" size={13}/></button>}/>
                    {feedback}
                    {view && (page === 'memory' ? children : page === 'analytics' ? <Analytics view={view} go={go}/> :
                        !enabled ? <FdoEmptyState icon="lock" title={view.error ? 'Protected history unavailable' : 'Workspace memory is off'}
                            description="Manage private notes and opt in to recording checked repairs for this workspace."
                            action={<FdoButton primary onClick={() => go('memory')}>Open workspace memory</FdoButton>}/> :
                            page === 'map' ? <KnowledgeMap key={view.token} {...{view, queue, go, target, context}}/> :
                            page === 'history' ? <LearningHistory view={view} go={go}/> :
                            page === 'inbox' ? <ReviewInbox {...{view, queue, go, target}} {...props}/> : children)}
                </div>
            </main>
        </div>
    </section>;
}
