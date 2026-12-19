import {FdoButton} from '../common/FdoControls';
import {FdoTaskStatus} from '../common/FdoTaskStatus';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Icon} from '@blueprintjs/core';
import AiCodingAgentPanel from './AiCodingAgentPanel.jsx';
import AssistantPlugin from './AssistantPlugin';
import virtualFS from './utils/VirtualFS';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import {createWriteGate, groups, initialTask, isUnusedDraft, restoreTasks, taskDestination, taskStatus} from './utils/assistantTasks';
import {captureAssistantScroll} from './utils/assistantScroll';
import AssistantCommands, {assistantCommands} from './AssistantCommands';
import * as styles from './AiTaskWorkspace.module.css';

const utilities = ['Memory & Knowledge', 'Agent settings'];
const sectionIcons = {Checks: 'tick-circle', Context: 'document-code', Activity: 'timeline-events'};

// Keep a visited session alive, with its own request refs and editor controls.
// Only attach the selected DOM tree, so IDs, focus and labels stay unambiguous.
function TaskSession({task, active, visible, frame, report, navigate, testRecoveryHost, onShowTests, ...props}) {
    const [host] = useState(() => document.createElement('div'));
    const [response, setResponse] = useState('');
    const selected = useRef(active);
    const restoreScroll = useRef(null);
    const taskVisible = visible && active;
    // An asynchronous completion may change its own view, never the selected task.
    const onNavigate = useCallback((section, source) => navigate(task.id, section, source), [navigate, task.id]);
    const onActivityChange = useCallback(value => report(task.id, value), [report, task.id]);
    useLayoutEffect(() => {
        selected.current = active;
        if (!active) return;
        frame.current.appendChild(host);
        restoreScroll.current?.();
        restoreScroll.current = null;
        return () => {
            restoreScroll.current = captureAssistantScroll(host);
            host.remove();
            if (host.ownerDocument !== document) document.adoptNode(host);
        };
    }, [active, frame, host]);
    return createPortal(task.plugin ? <AssistantPlugin workspace={virtualFS.sandboxName} taskActive={active} taskVisible={taskVisible}
        taskSection={task.section} settingsTarget={task.settingsTarget} onNavigate={onNavigate} onActivityChange={onActivityChange} eventDocument={props.eventDocument}/> :
        <AiCodingAgentPanel {...props} {...task.requests} taskId={task.id}
        taskActive={active} taskVisible={taskVisible} taskSection={task.section} onNavigate={onNavigate} knowledge={task.knowledge} settingsTarget={task.settingsTarget}
        response={response} setResponse={setResponse} onActivityChange={onActivityChange}
        onShowTests={() => {if (selected.current) onShowTests?.();}}
        testRecoveryHost={active ? testRecoveryHost : null}/>, host);
}

function TaskMonitor({grouped, current, openTask, newTask}) {
    const [attention, running, , finished] = grouped;
    const quiet = !attention.length && !running.length;
    const last = finished.reduce((result, task) =>
        !result || (task.finishedAt || 0) >= (result.finishedAt || 0) ? task : result, null);
    const resumable = current.activity.hasDraft && !isUnusedDraft(current);
    const rows = quiet ? [resumable ? current : last || current] : [...attention, ...running];
    return <section className={styles.monitor} aria-label="Task monitor">
        <header>
            <span aria-live="polite"><b>Needs you {attention.length}</b>In progress {running.length}</span>
            <button type="button" onClick={newTask}><Icon icon="plus" size={13}/>New task</button>
        </header>
        {rows.map(task => {
            const [group, label, icon] = taskStatus(task.activity);
            const detail = group === 1 ? task.activity.stage || label : group === 3 ? task.activity.latestStatus || label : label;
            const action = {
                'Approval needed': 'Respond', 'Repair needed': 'Inspect repair', 'Needs attention': 'Inspect error',
                'Ready for review': 'Review changes', Draft: 'Continue draft', Stopped: 'Revisit',
            }[label] || 'Open';
            return <button type="button" key={task.id} data-group={group} title={task.label + ' · ' + detail}
                aria-label={[task.label, label, detail !== label && detail, group === 1 ? 'View execution' : action].filter(Boolean).join(' · ')}
                onClick={() => openTask(task)}>
                <Icon icon={icon} size={14}/>
                <strong>{task.label}</strong>
                <span>{detail}</span>
                <small>{group === 1 ? formatElapsedDuration(task.activity.elapsedMs, {compact: true}) : action}</small>
                <Icon icon="arrow-top-right" size={12}/>
            </button>;
        })}
    </section>;
}

export default function AiTaskWorkspace({workspace, eventDocument = document, visible, onActivityChange, monitor, showAssistant,
    commandRef, activityOpenRequest, selectionFocusRequest, gitDraft, deploymentReviewRequest, shellCommands = [], ...props}) {
    const [tasks, setTasks] = useState(() => restoreTasks(workspace));
    const [activeId, setActiveId] = useState(initialTask);
    const [collapsed, setCollapsed] = useState(false);
    const [folded, setFolded] = useState({});
    const [palette, setPalette] = useState(false);
    useLayoutEffect(() => {setPalette(false);}, [eventDocument, visible]);
    useLayoutEffect(() => {
        if (!commandRef) return;
        commandRef.current = () => setPalette(true);
        return () => {commandRef.current = null;};
    }, [commandRef]);
    const [writeGate] = useState(createWriteGate);
    const frame = useRef(null);
    const memoryDraft = useRef(null);
    const focusDestination = useRef(false);
    const root = useRef(null);
    const current = tasks.find(task => task.id === activeId);
    const [group, status, icon] = taskStatus(current.activity);
    // Explicit task jumps and palette actions move focus into the selected
    // document. Streaming status updates must never steal focus from a form.
    useLayoutEffect(() => {
        if (!focusDestination.current || palette || !visible) return;
        focusDestination.current = false;
        if (!eventDocument.activeElement?.closest?.('[role=dialog], [role=alertdialog], dialog') &&
            !frame.current.contains(eventDocument.activeElement)) {
            frame.current.focus({preventScroll: true});
        }
    });
    const setup = current.plugin ? 'Create plugin' : 'New task';
    const sections = ['Conversation', ...((current.id !== initialTask && !current.activity.hasHistory) || current.plugin || current.section === setup ? [setup] : []),
        'Agent execution', 'Review', 'Checks', 'Context', 'Activity', ...utilities];
    const navigate = useCallback((id, section, source) => {
        setTasks(previous => previous.map(task => task.id === id ? {...task, section,
            knowledge: section === utilities[0] ? {page: source?.page, revision: source?.revision,
                returnTo: {id, section: task.section}} : task.knowledge} : task));
    }, []);
    const grouped = groups.map((_, i) => tasks.filter(task => taskStatus(task.activity)[0] === i));
    const attention = grouped[0];
    // Prefer a live run over a paused approval. Only the count spans tasks.
    const running = current.activity.isLoading && !current.activity.guideReviewPending ? current :
        grouped[1][0] || (current.activity.isLoading ? current : attention.find(task => task.activity.isLoading));
    const busy = !!running;
    const progress = running?.activity;
    const report = useCallback((id, activity) => {
        setTasks(previous => {
            const target = previous.find(task => task.id === id);
            if (!target) return previous;
            // Completion events sometimes omit their final clock. Inherit only
            // from this exact task's run, never from the foreground window.
            const sameRun = activity.runId != null && activity.runId === target.activity.runId;
            const nextActivity = !activity.isLoading && sameRun && activity.elapsedMs == null &&
                (target.activity.isLoading || activity.entries?.length)
                ? {...activity, elapsedMs: target.activity.elapsedMs, stageElapsedMs: activity.stageElapsedMs ?? target.activity.stageElapsedMs}
                : activity;
            if (Object.keys({...target.activity, ...nextActivity}).every(key =>
                Object.is(target.activity[key], nextActivity[key]))) return previous;
            return previous.map(task => task.id === id ? {...task, activity: nextActivity,
                finishedAt: task.activity.isLoading && !activity.isLoading ? Date.now() : task.finishedAt,
                label: activity.taskTitle || (task.plugin ? 'New plugin' :
                    id === initialTask ? 'Workspace conversation' : 'New task')} : task);
        });
    }, []);
    useEffect(() => {
        const owner = running || current;
        onActivityChange?.({...owner.activity, taskId: owner.id, needsCount: attention.length});
    }, [current, running, attention.length, onActivityChange]);
    useEffect(() => {
        virtualFS.aiCodingBusy = busy;
        window.electron?.aiCodingAgent?.setActivity?.(busy, busy ? {
            stage: progress.stage, progress: progress.estimateProgress, estimate: progress.estimate,
        } : undefined);
    }, [busy, progress?.stage, progress?.estimateProgress, progress?.estimate]);
    useEffect(() => () => {
        virtualFS.aiCodingBusy = false;
        window.electron?.aiCodingAgent?.setActivity?.(false);
    }, []);

    const select = (id, section, page) => {
        // Memory belongs to the editor. Its approvals and file references need
        // a live workspace, never the uncreated plugin's empty sandbox.
        const source = tasks.find(task => task.id === id);
        if (!source) return;
        if (section === utilities[0] && source.plugin) id = initialTask;
        if (id === activeId && folded[group]) setFolded(previous => ({...previous, [group]: false}));
        setActiveId(id);
        setTasks(previous => previous.map(task => task.id === id
            ? {...task, mounted: true, section: section || task.section,
                settingsTarget: section === 'Agent settings' && page ? {page} : task.settingsTarget,
                knowledge: section === utilities[0] ? {page, serial: (task.knowledge?.serial || 0) + 1,
                    returnTo: source.section === utilities[0] ? source.knowledge?.returnTo :
                        {id: source.id, section: source.section}} : task.knowledge} : task));
    };
    const create = (plugin = false) => {
        focusDestination.current = true;
        const blank = tasks.find(task => task.plugin === plugin && isUnusedDraft(task));
        if (blank) {
            select(blank.id, plugin ? 'Create plugin' : 'New task');
            return;
        }
        const id = crypto.randomUUID();
        setTasks(previous => [...previous, {id, mounted: true, section: plugin ? 'Create plugin' : 'New task',
            plugin, label: plugin ? 'New plugin' : 'New task', activity: {}}]);
        setActiveId(id);
    };
    const dismissDraft = () => {
        if (!isUnusedDraft(current)) return;
        focusDestination.current = true;
        select(initialTask);
        setTasks(previous => previous.filter(task => task.id !== activeId || !isUnusedDraft(task)));
    };
    const openTask = task => {
        focusDestination.current = true;
        select(task.id, taskDestination(task));
    };
    const next = () => {
        if (!attention.length) return;
        const index = attention.indexOf(current);
        const target = attention[(index + 1) % attention.length];
        openTask(target);
    };
    // Address each incoming editor action once. The parent retains the last
    // request even after switching tasks, so never fan it out to new panels.
    const previous = useRef({gitDraft: null, deploymentReviewRequest: null});
    useEffect(() => {
        if (!selectionFocusRequest) return;
        const requests = {selectionFocusRequest,
            gitDraft: previous.current.gitDraft === gitDraft ? null : gitDraft,
            deploymentReviewRequest: previous.current.deploymentReviewRequest === deploymentReviewRequest ? null : deploymentReviewRequest};
        previous.current = {gitDraft, deploymentReviewRequest};
        const recipient = current.plugin ? initialTask : activeId;
        if (current.plugin) setActiveId(recipient);
        setTasks(list => list.map(task => task.id === recipient ? {...task, requests, section: 'Conversation'} : task));
    }, [selectionFocusRequest]);
    useEffect(() => {
        if (activityOpenRequest) openTask(running || attention[0] || current);
    }, [activityOpenRequest]);
    useEffect(() => {
        if (!visible || palette) return;
        const keydown = e => {
            if (e.isComposing || e.keyCode === 229 || e.defaultPrevented || e.repeat || e.shiftKey) return;
            const fromMonitor = monitor?.contains(e.target);
            const toolbar = e.target.closest?.('[data-assistant-layout], [data-assistant-toolbar]');
            if (!fromMonitor && !toolbar && !root.current.contains(e.target) &&
                !(eventDocument !== document && e.target === eventDocument.body)) return;
            if (e.target.closest?.('[role=dialog], [role=alertdialog], dialog')) return;
            const focusWindow = () => {if (eventDocument !== document && e.currentTarget === document) void showAssistant?.();};
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                focusWindow();
                setPalette(true);
            } else if (e.altKey && !e.ctrlKey && !e.metaKey && attention.length &&
                (e.key.toLowerCase() === 'j' || (e.code === 'KeyJ' && !e.target.closest?.('input, textarea, [contenteditable]')))) {
                e.preventDefault();
                focusWindow();
                next();
            }
        };
        const documents = new Set([eventDocument, document]);
        for (const doc of documents) doc.addEventListener('keydown', keydown, true);
        return () => {for (const doc of documents) doc.removeEventListener('keydown', keydown, true);};
    });
    // A task moving into a folded group still needs a visible selection.
    useEffect(() => {
        setFolded(previous => previous[group] ? {...previous, [group]: false} : previous);
    }, [activeId, group]);
    const utility = utilities.includes(current.section);
    const knowledgeOpen = current.section === utilities[0];
    const backToTask = () => {
        const previousTask = current.knowledge?.returnTo;
        const target = tasks.some(task => task.id === previousTask?.id) ? previousTask : undefined;
        if (target && target.id !== activeId) navigate(activeId, 'Conversation');
        select(target?.id || activeId, target?.section || 'Conversation');
    };
    return <div ref={root} className={styles.workspace} data-collapsed={collapsed} data-knowledge={knowledgeOpen}>
        {monitor && createPortal(<TaskMonitor grouped={grouped} current={current}
            openTask={task => {
                openTask(task);
                void showAssistant();
            }}
            newTask={() => {create(); void showAssistant();}}/>, monitor)}
        <aside className={styles.rail} aria-label="Assistant tasks">
            <div className={styles.railTitle}>
                <FdoButton primary className={styles.newTask} onClick={() => create()}><Icon icon="plus" size={14}/>New task</FdoButton>
                <button type="button" aria-label="Hide tasks" title="Hide tasks" onClick={() => setCollapsed(true)}><Icon icon="drawer-left" size={15}/></button>
            </div>
            <button type="button" onClick={() => create(true)}><Icon icon="cube"/>Create plugin</button>
            <div className={styles.list}>
                {groups.map((name, i) => grouped[i].length > 0 && <FdoDisclosure key={name} data-group={i}
                    variant="compact" triggerClassName={styles.group} expanded={!folded[i]}
                    onExpandedChange={expanded => setFolded(previous => ({...previous, [i]: !expanded}))}
                    summary={<>{name}<b>{grouped[i].length}</b></>}>
                    {grouped[i].map(task => {
                        const [, status, icon] = taskStatus(task.activity);
                        return <button key={task.id} type="button" className={styles.item} title={task.label}
                            aria-current={task === current && !utility ? 'true' : undefined}
                            onClick={() => select(task.id, task === current && utility ? 'Conversation' : undefined)}>
                            <span><span className={styles.itemTitle}>{task.label}</span><small><Icon icon={icon} size={12}/>{status}</small></span>
                        </button>;
                    })}
                </FdoDisclosure>)}
            </div>
            <button type="button" className={styles.knowledge} aria-pressed={current.section === utilities[0]}
                onClick={() => select(activeId, utilities[0])}><Icon icon="learning"/>Memory &amp; Knowledge</button>
            <button type="button" className={styles.settings} aria-pressed={current.section === utilities[1]}
                onClick={() => select(activeId, utilities[1])}><Icon icon="cog" size={15}/>Agent settings<Icon icon="chevron-right" size={11}/></button>
        </aside>
        <div className={styles.main}>
            <div className={styles.top}>
                {collapsed && <button type="button" className={styles.toggle} aria-label="Show tasks"
                    onClick={() => setCollapsed(false)}><Icon icon="drawer-left" size={15}/></button>}
                <h1 className={styles.name} title={current.label}>{utility ? current.section : current.label}</h1>
                {!utility && <FdoTaskStatus className={styles.status} status={status} icon={icon}/>}
                <select className={styles.compact} aria-label="Switch task" value={activeId} onChange={e => select(e.target.value)}>
                    {groups.map((name,i) => grouped[i].length > 0 && <optgroup key={name} label={name}>
                        {grouped[i].map(task => <option key={task.id} value={task.id}>{task.label} · {taskStatus(task.activity)[1]}</option>)}
                    </optgroup>)}
                </select>
                <button type="button" className={styles.compact} aria-label="New task" title="New task" onClick={() => create()}><Icon icon="plus"/></button>
                <button type="button" className={styles.compact} aria-label="Create plugin" title="Create plugin" onClick={() => create(true)}><Icon icon="cube"/></button>
                {!utility && isUnusedDraft(current) && <button type="button" className={styles.dismiss}
                    aria-label="Dismiss empty draft" title="Dismiss empty draft" onClick={dismissDraft}><Icon icon="cross" size={15}/></button>}
                <button type="button" className={styles.next} title="Next task needing attention (Alt+J)"
                    aria-label={'Needs you (' + attention.length + ') · Next task'} onClick={next} disabled={!attention.length}>
                    <Icon icon="notifications" size={14}/><span>Needs you</span>{attention.length}
                </button>
                {!commandRef && <button type="button" title="Assistant commands (⌘/Ctrl+K)" aria-label="Assistant commands" onClick={() => setPalette(true)}><Icon icon="search" size={15}/></button>}
            </div>
            <nav aria-label="Task sections" className={styles.tabs}>
                {sections.map(name => <button type="button" key={name} className={utilities.includes(name) ? styles.compact : undefined}
                    aria-label={name === setup ? name + ' setup' : name} title={name} aria-pressed={current.section === name} onClick={() => select(activeId, name)}>
                    {sectionIcons[name] ? <span className={styles.secondary}><Icon icon={sectionIcons[name]} size={15}/><span>{name}</span></span> :
                        utilities.includes(name) ? <><Icon icon={name === utilities[0] ? 'learning' : 'cog'} size={14} title={name}/><span>{name}</span></> : name}
                    {name === 'Review' && current.activity.needsReview && ' •'}
                </button>)}
            </nav>
            <div ref={frame} className={styles.frame} role="group" tabIndex={-1}
                aria-label={current.label + ' · ' + current.section}/>
            {tasks.filter(task => task.mounted).map(task => <TaskSession key={task.id} {...props} task={task} active={task === current} visible={visible}
                memoryDraft={memoryDraft} frame={frame} report={report} navigate={navigate} backToTask={backToTask} eventDocument={eventDocument}
                knowledgeAttention={knowledgeOpen ? {count: attention.length, next} : undefined}
                writeGate={writeGate} workspaceBusy={busy}/>)}
        </div>
        {palette && <AssistantCommands close={() => setPalette(false)}
            onExecute={() => { focusDestination.current = true; }}
            commands={assistantCommands({tasks, current, create, select, attention, next, shellCommands})}/>}
    </div>;
}
