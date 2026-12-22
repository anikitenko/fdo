import {repairAction,needsRepair} from './utils/repairPresentation';
import {FdoSectionNav} from '../common/FdoSectionNav';
import {displayableVerificationChecks, verificationSummary} from '../common/FdoVerificationSummary';
import {withDistinctTitles} from './utils/assistantTaskTitle';
import {FdoButton} from '../common/FdoControls';
import {FdoTaskStatus} from '../common/FdoTaskStatus';
import {FdoDisclosure} from '../common/FdoDisclosure';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Icon} from '@blueprintjs/core';
import AiCodingAgentPanel from './AiCodingAgentPanel.jsx';
import AssistantPlugin from './AssistantPlugin';
import {useIssueQueue} from './useIssueQueue';
import PluginIssuesWorkspace from './PluginIssuesWorkspace';
import virtualFS from './utils/VirtualFS';
import {defaultPluginIssueEvidenceClient, defaultPluginIssuesClient, readPluginIssuesUi, writePluginIssuesUi} from './utils/pluginIssuesWorkspace';
import {PLUGIN_ISSUE_OPEN_EVENT} from './utils/pluginIssueCapture';
import {evidenceFingerprint, repairBriefTaskPrompt} from './utils/pluginIssueRepairBrief';
import {
    createLocalRepairStore,
    createPluginIssueRepairController,
    defaultPluginIssueRepairGateway,
} from './utils/pluginIssueRepairTask';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import {createWriteGate, groups, initialTask, isUnusedDraft, restoreTasks, taskDestination, taskStatus} from './utils/assistantTasks';
import {captureAssistantScroll} from './utils/assistantScroll';
import AssistantCommands, {assistantCommands} from './AssistantCommands';
import * as styles from './AiTaskWorkspace.module.css';

const utilities = ['Memory & Knowledge', 'Agent settings'];
const utilityLinks = [{label: utilities[0], icon: 'learning'}, {label: utilities[1], icon: 'cog'}];

// Keep a visited session alive, with its own request refs and editor controls.
// Only attach the selected DOM tree, so IDs, focus and labels stay unambiguous.
function TaskSession({task, active, visible, frame, report, navigate, testRecoveryHost, onShowTests, onBackToIssue, repairRun, repairController, onReviewRepairProposal, ...props}) {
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
        testRecoveryHost={active ? testRecoveryHost : null} onBackToIssue={onBackToIssue}
        repairRun={repairRun?.taskId === task.id ? repairRun : null} repairController={repairController}
        onReviewRepairProposal={onReviewRepairProposal}/>, host);
}

function TaskMonitor({grouped, current, openTask, newTask, queue, openQueue, needsCount}) {
    const [attention, running, , finished] = grouped;
    const quiet = !attention.length && !running.length;
    const last = finished.reduce((result, task) =>
        !result || (task.finishedAt || 0) >= (result.finishedAt || 0) ? task : result, null);
    const resumable = current.activity.hasDraft && !isUnusedDraft(current);
    const rows = quiet ? (queue ? [] : [resumable ? current : last || current]) :
        [...attention, ...running].filter(task => !queue?.current || task.issueLink?.id !== queue.current.id);
    return <section className={styles.monitor} aria-label="Task monitor">
        <header>
            <span aria-live="polite"><b>Needs you {needsCount}</b>In progress {running.length}</span>
            <button type="button" onClick={newTask}><Icon icon="plus" size={13}/>New task</button>
        </header>
        {queue && <button type="button" data-group={queue.needsAttention ? 0 : 1}
            title={[queue.label, queue.current?.title, queue.reason].filter(Boolean).join(' · ')}
            onClick={openQueue}>
            <Icon icon="list" size={14}/>
            <strong>{queue.label}</strong>
            <span>{queue.decision}</span>
            <small>View queue</small>
            <Icon icon="arrow-top-right" size={12}/>
        </button>}
        {rows.map(task => {
            const [group, label, icon] = taskStatus(task.activity);
            const detail = group === 1 ? task.activity.stage || label : group === 3 ? task.activity.latestStatus || label : label;
            const action = {
                'Approval needed': 'Respond', 'Repair needed': 'Inspect repair', Unfinished: 'Revisit', 'Needs attention': 'Inspect error',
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
    const [records, setTasks] = useState(() => restoreTasks(workspace));
    const tasks = useMemo(() => withDistinctTitles(records), [records]);
    const [activeId, setActiveId] = useState(initialTask);
    const [collapsed, setCollapsed] = useState(false);
    const [folded, setFolded] = useState({});
    const [palette, setPalette] = useState(false);
    const {progress:queue, reviewLabel, request:queueRequest, open:requestQueue, handled:queueHandled} = useIssueQueue(workspace);
    const [issuesOpen, setIssuesOpen] = useState(() => readPluginIssuesUi(workspace).surface === 'issues');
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
    const knowledgeOpener = useRef(null);
    const hideTasks = useRef(null);
    const showTasks = useRef(null);
    const previousCollapsed = useRef(collapsed);
    const root = useRef(null);
    const current = tasks.find(task => task.id === activeId);
    const [group, status, icon] = taskStatus(current.activity);
    const knowledgeOpen = current.section === utilities[0] && !issuesOpen;
    const pluginName = virtualFS.pluginName?.trim() || 'Untitled plugin';
    const repairBriefs = useRef(new Map());
    const readRepairFiles = () => {
        try {
            const latest = virtualFS.getLatestContent?.() || {};
            return Object.entries(latest)
                .filter(([path]) => typeof path === 'string' && path.startsWith('/') && !/^\/(node_modules|dist)\//.test(path))
                .map(([path, content]) => ({path, content: typeof content === 'string' ? content : String(content ?? '')}));
        } catch {
            return [];
        }
    };
    const workspaceFiles = readRepairFiles();
    const repairStore = useMemo(() => createLocalRepairStore(workspace), [workspace]);
    const repairController = useMemo(() => createPluginIssueRepairController({
        pluginKey: workspace,
        pluginName,
        workspace,
        client: defaultPluginIssuesClient(),
        store: repairStore,
        gateway: defaultPluginIssueRepairGateway(),
        files: workspaceFiles,
        getFiles: readRepairFiles,
        validateContext: async (run, issue) => {
            if (!run.reviewedEvidence && !issue.evidenceRefs?.length) return;
            const client = defaultPluginIssueEvidenceClient();
            const items = await Promise.all((issue.evidenceRefs || []).map(ref => client.command({op: 'inspect', id: ref.id})));
            if (items.some(item => !item?.ok) || evidenceFingerprint(items) !== run.reviewedEvidence)
                throw new Error('Evidence changed. Reopen the issue to review the current evidence.');
        },
        getSnapshot: () => String(virtualFS.fs?.version?.()?.version ?? ''),
    }), [pluginName, repairStore, workspace]);
    const [repairRun, setRepairRun] = useState(() => repairController.snapshot());
    // Tick only the monitor. A timer tick must never save a checkpoint,
    // refresh the verification session or reset the conversation scroll.
    useEffect(() => {
        if (repairRun?.status !== 'running' || !repairRun.dispatchStartedAt) return;
        const {taskId, elapsedMs, dispatchStartedAt} = repairRun;
        const timer = setInterval(() => {
            const stageElapsedMs = Math.max(0, Date.now() - dispatchStartedAt);
            setTasks(previous => previous.map(task => task.id !== taskId || !task.activity.isLoading ? task :
                {...task, activity: {...task.activity, elapsedMs: elapsedMs + stageElapsedMs, stageElapsedMs}}));
        }, 1000);
        return () => clearInterval(timer);
    }, [repairRun?.status, repairRun?.dispatchStartedAt, repairRun?.elapsedMs, repairRun?.taskId]);
    useEffect(() => {
        const sync = run => {
            setRepairRun(run);
            if (!run?.taskId) return;
            setTasks(previous => previous.map(task => task.id !== run.taskId ? task : {
                ...task,
                activity: {
                    ...task.activity,
                    isLoading: run.status === 'running',
                    guideReviewPending: run.status === 'running' && !!task.activity.guideReviewPending,
                    unfinished: !!run.interrupted || ['paused', 'failed', 'stopped', 'interrupted'].includes(run.status),
                    needsReview: run.status === 'needs_review',
                    hasValidationRecovery: needsRepair(run),
                    requestStopped: run.status === 'stopped',
                    error: run.error?.title || '',
                    elapsedMs: run.elapsedMs,
                    stageElapsedMs: run.dispatchStartedAt ? Math.max(0, Date.now() - run.dispatchStartedAt) : run.elapsedMs,
                    stage: repairAction(run.repairReport || run.liveReport,run) || run.progress,
                    latestStatus: repairAction(run.repairReport || run.liveReport,run) || run.progress,
                    hasDraft: false,
                    hasHistory: true,
                    hasResponse: run.status === 'needs_review',
                    approvalPending: false,
                },
            }));
        };
        sync(repairController.snapshot());
        return repairController.subscribe(sync);
    }, [repairController]);
    useEffect(() => {
        repairController.setFiles(workspaceFiles);
        if (!repairStore.list().length) return;
        let cancelled = false;
        void defaultPluginIssuesClient().command({op: 'list'}).then(result => {
            if (cancelled || !result?.ok || !Array.isArray(result.issues)) return;
            const interrupted = repairController.restoreInterrupted({boot: true, issues: result.issues});
            if (!interrupted.length) return;
            setTasks(previous => {
                let next = previous;
                for (const run of interrupted) {
                    const existing = next.find(task => task.id === run.taskId);
                    const activity = {
                        unfinished: run.status !== 'needs_review', hasHistory: true,
                        hasDraft: false,
                        isLoading: false,
                        needsReview: run.status === 'needs_review',
                        hasValidationRecovery: needsRepair(run),
                        requestStopped: run.status === 'stopped',
                        error: run.error?.title || '',
                        elapsedMs: run.elapsedMs,
                        stage: run.progress,
                        latestStatus: run.progress,
                    };
                    const requests = {repairBrief: {
                        issueId: run.issueId, issueNumber: run.issueNumber, attemptId: run.attemptId, title:run.title, prompt: '',
                        proposal: run.status === 'needs_review' ? run.proposal : null,
                        repairReport: run.repairReport,
                    }};
                    if (existing) {
                        next = next.map(task => task.id === run.taskId ? {...task, requests, mounted: true, activity: {...task.activity, ...activity},
                            issueLink: {id: run.issueId, number: run.issueNumber}} : task);
                    } else {
                        next = [...next, {id: run.taskId, mounted: true, section: 'Conversation', plugin: false,
                            label: 'Repair #' + run.issueNumber, activity,
                            requests,
                            issueLink: {id: run.issueId, number: run.issueNumber}}];
                    }
                }
                return next;
            });
        }).catch(() => {
            // An unavailable host cannot authorize restoring a local attempt.
            // Opening Issues will retry the host read and show any failure.
        });
        return () => { cancelled = true; };
    }, [repairController, workspace]);
    const openLinkedRepairTask = ({taskId, issue, brief, attemptId, proposal, review = false}) => {
        if (!taskId) return;
        const saved = brief?.brief ? brief : (repairBriefs.current.get(taskId) || brief || {title: 'Repair #' + issue.number, brief: ''});
        if (brief?.brief) repairBriefs.current.set(taskId, brief);
        const savedRun = repairController.lookup(attemptId || issue.attempts?.at(-1)?.id);
        attemptId ||= savedRun?.attemptId || issue.attempts?.at(-1)?.id;
        const staged = proposal || (savedRun?.taskId === taskId ? savedRun.proposal : null);
        closeIssues();
        focusDestination.current = true;
        setTasks(previous => {
            const existing = previous.find(task => task.id === taskId);
            const prior = existing?.requests?.repairBrief;
            const repairBrief = {
                ...(prior?.attemptId && prior.attemptId === attemptId ? prior : {
                    issueId: issue.id,
                    issueNumber: issue.number,
                    title: issue.title,
                    attemptId,
                    hostPrepared: true,
                    prompt: repairBriefTaskPrompt(saved, issue),
                }),
                proposal: staged || (prior?.attemptId === attemptId ? prior.proposal : null),
                repairReport: savedRun?.taskId === taskId ? savedRun.repairReport : undefined,
                review: review || !!staged,
            };
            const section = review || staged ? 'Review' : 'Conversation';
            if (existing) {
                return previous.map(task => task.id === taskId ? {...task, mounted: true, section,
                    requests: {...task.requests, repairBrief}, issueLink: {id: issue.id, number: issue.number}} : task);
            }
            return [...previous, {id: taskId, mounted: true, section, plugin: false,
                label: 'Repair #' + issue.number + ' · ' + String(issue.title || saved.title)
                    .replace(/\d+\.\d{8,}/g, 'decimal precision').slice(0, 50),
                activity: {unusedDraft: !staged, hasDraft: !staged, needsReview: !!staged,
                    hasValidationRecovery: needsRepair(savedRun)},
                requests: {repairBrief}, issueLink: {id: issue.id, number: issue.number}}];
        });
        setActiveId(taskId);
    };
    const reviewRepairProposal = run => {
        if (!run?.taskId) return;
        openLinkedRepairTask({
            taskId: run.taskId,
            issue: {id: run.issueId, number: run.issueNumber},
            brief: repairBriefs.current.get(run.taskId),
            attemptId: run.attemptId,
            proposal: run.proposal,
            review: true,
        });
    };
    const openIssues = () => {
        setIssuesOpen(true);
        writePluginIssuesUi(workspace, {...readPluginIssuesUi(workspace), surface: 'issues'});
        void showAssistant?.();
    };
    const openQueue = priority => {
        focusDestination.current = true;
        requestQueue(priority);
        openIssues();
    };
    const openPluginIssue = (id, closed) => {
        if (!id) return;
        const ui = readPluginIssuesUi(workspace);
        writePluginIssuesUi(workspace, {...ui, surface:'issues', pane:'detail', selectedId:id,
            composing:false, editing:false, focus:'detail', detailScroll:0,
            filter:closed === true ? 'Closed' : closed === false || ui.filter === 'Queue' ? 'Active' : ui.filter});
        setIssuesOpen(true);
        void showAssistant?.();
    };
    const closeIssues = () => {
        queueHandled();
        setIssuesOpen(false);
        writePluginIssuesUi(workspace, {...readPluginIssuesUi(workspace), surface: 'tasks'});
        focusDestination.current = true;
    };
    useEffect(() => {
        const onOpenIssue = event => {
            if (event.detail?.workspace && event.detail.workspace !== workspace) return;
            setIssuesOpen(true);
            writePluginIssuesUi(workspace, {...readPluginIssuesUi(workspace), surface: 'issues'});
            void showAssistant?.();
        };
        window.addEventListener(PLUGIN_ISSUE_OPEN_EVENT, onOpenIssue);
        return () => window.removeEventListener(PLUGIN_ISSUE_OPEN_EVENT, onOpenIssue);
    }, [showAssistant, workspace]);
    const previousKnowledge = useRef(knowledgeOpen);
    useLayoutEffect(() => {
        if (previousCollapsed.current !== collapsed) {
            previousCollapsed.current = collapsed;
            (collapsed ? showTasks : hideTasks).current?.focus({preventScroll: true});
        }
    }, [collapsed]);
    // Explicit task jumps and palette actions move focus into the selected
    // document. Streaming status updates must never steal focus from a form.
    useLayoutEffect(() => {
        // Knowledge replaces both navigation surfaces. Hand focus to the
        // workspace, then return to the opener when it is still available.
        const returning = previousKnowledge.current && !knowledgeOpen;
        const opener = returning && !focusDestination.current ? knowledgeOpener.current : null;
        if (returning) knowledgeOpener.current = null;
        if (previousKnowledge.current !== knowledgeOpen) {
            previousKnowledge.current = knowledgeOpen;
            if (visible) focusDestination.current = true;
        }
        if (!focusDestination.current || palette || !visible) return;
        focusDestination.current = false;
        if (eventDocument.activeElement?.closest?.('[role=dialog], [role=alertdialog], dialog')) return;
        if (opener?.isConnected) {
            opener.focus({preventScroll: true});
            if (eventDocument.activeElement === opener) return;
        }
        if (frame.current && !frame.current.contains(eventDocument.activeElement)) {
            frame.current.focus({preventScroll: true});
        }
    });
    const setup = current.plugin ? 'Create plugin' : 'New task';
    const {reviewCount, needsReview, verification, stale} = current.activity;
    const badges = {
        Review: needsReview && reviewCount ? {count:reviewCount,
            description:reviewCount + (reviewCount === 1 ? ' file to review' : ' files to review')} : null,
        Checks: stale ? null : verificationSummary(displayableVerificationChecks(verification)),
    };
    const sections = ['Conversation', ...((current.id !== initialTask && !current.activity.hasHistory) || current.plugin || current.section === setup ? [setup] : []),
        'Agent execution', 'Review', 'Checks', 'Context', 'Activity'];
    const navigate = useCallback((id, section, source) => {
        setTasks(previous => previous.map(task => task.id === id ? {...task, section,
            knowledge: section === utilities[0] ? {page: source?.page, revision: source?.revision,
                returnTo: {id, section: task.section}} : task.knowledge} : task));
    }, []);
    const grouped = groups.map((_, i) => tasks.filter(task => taskStatus(task.activity)[0] === i));
    const attention = grouped[0];
    // A queue awaiting an existing task's review is one decision, not two.
    const queueAttention = queue?.needsAttention &&
        !attention.some(task => queue.current && task.issueLink?.id === queue.current.id);
    const needsCount = attention.length + (queueAttention ? 1 : 0);
    // Prefer a live run over a paused approval. Only the count spans tasks.
    const running = current.activity.isLoading && !current.activity.guideReviewPending ? current :
        grouped[1][0] || (current.activity.isLoading ? current : attention.find(task => task.activity.isLoading));
    const busy = !!running;
    const progress = running?.activity;
    const report = useCallback((id, activity) => {
        setTasks(previous => {
            const target = previous.find(task => task.id === id);
            if (!target) return previous;
            if (target.issueLink) {
                // Plugin Factory owns the run. The panel owns its approval
                // dialogs, which must take precedence over Live activity.
                const pending=!!activity.guideReviewPending;
                if (pending===!!target.activity.guideReviewPending) return previous;
                return previous.map(task=>task===target ? {...task,activity:{
                    ...task.activity,guideReviewPending:pending,
                }} : task);
            }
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
        onActivityChange?.({...owner.activity, taskTitle: owner.label, taskId: owner.id, needsCount});
    }, [current, running, needsCount, onActivityChange]);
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
        if (!knowledgeOpen && section === utilities[0]) {
            const focused = eventDocument.activeElement;
            knowledgeOpener.current = root.current.contains(focused) && !focused.closest('dialog, [role=dialog]') ? focused : null;
        }
        if (issuesOpen) closeIssues();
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
        if (issuesOpen) closeIssues();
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
        if (!needsCount) return;
        const index = attention.indexOf(current);
        if (queueAttention && (!attention.length || (!issuesOpen && index === attention.length - 1))) {
            openQueue();
            return;
        }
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
        if (!activityOpenRequest) return;
        if (!running && !attention.length && queueAttention) openQueue();
        else openTask(running || attention[0] || current);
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
            } else if (e.altKey && !e.ctrlKey && !e.metaKey && needsCount &&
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
    const backToTask = () => {
        const previousTask = current.knowledge?.returnTo;
        const target = tasks.some(task => task.id === previousTask?.id) ? previousTask : undefined;
        if (target && target.id !== activeId) navigate(activeId, 'Conversation');
        select(target?.id || activeId, target?.section || 'Conversation');
    };
    return <div ref={root} className={styles.workspace} data-collapsed={collapsed} data-knowledge={knowledgeOpen} data-issues={issuesOpen}>
        {monitor && createPortal(<TaskMonitor grouped={grouped} current={current} needsCount={needsCount}
            queue={queue} openQueue={() => openQueue()}
            openTask={task => {
                closeIssues();
                openTask(task);
                void showAssistant();
            }}
            newTask={() => {closeIssues(); create(); void showAssistant();}}/>, monitor)}
        <aside className={styles.rail} aria-label="Assistant tasks">
            <div className={styles.railTitle}>
                <FdoButton primary className={styles.newTask} onClick={() => create()}><Icon icon="plus" size={14}/>New task</FdoButton>
                <button ref={hideTasks} type="button" aria-label="Hide tasks" title="Hide tasks" onClick={() => setCollapsed(true)}><Icon icon="drawer-left" size={15}/></button>
            </div>
            <button type="button" onClick={() => create(true)}><Icon icon="cube"/>Create plugin</button>
            <div className={styles.list}>
                {groups.map((name, i) => (i === 0 ? needsCount : grouped[i].length) > 0 && <FdoDisclosure key={name} data-group={i}
                    variant="compact" triggerClassName={styles.group} expanded={!folded[i]}
                    onExpandedChange={expanded => setFolded(previous => ({...previous, [i]: !expanded}))}
                    summary={<>{name}<b>{i === 0 ? needsCount : grouped[i].length}</b></>}>
                    {i === 0 && queueAttention && <button type="button" className={styles.item} title={queue.reason} onClick={() => openQueue()}>
                        <span><span className={styles.itemTitle}>{queue.label}</span>
                            <small className={styles.queueDecision}><Icon icon="list" size={12}/>{queue.decision}</small></span>
                    </button>}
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
            <button type="button" className={styles.issues} aria-current={issuesOpen ? 'page' : undefined}
                onClick={openIssues}><Icon icon="issue"/>Issues</button>
            <button type="button" className={styles.knowledge} aria-current={current.section === utilities[0] ? 'page' : undefined}
                onClick={() => select(activeId, utilities[0])}><Icon icon="learning"/>Memory &amp; Knowledge</button>
            <button type="button" className={styles.settings} aria-current={current.section === utilities[1] ? 'page' : undefined}
                onClick={() => select(activeId, utilities[1])}><Icon icon="cog" size={15}/>Agent settings<Icon icon="chevron-right" size={11}/></button>
        </aside>
        <div className={styles.main}>
            <div className={styles.top}>
                {collapsed && <button ref={showTasks} type="button" className={styles.toggle} aria-label="Show tasks"
                    onClick={() => setCollapsed(false)}><Icon icon="drawer-left" size={15}/></button>}
                <h1 className={styles.name} title={current.label}>{utility ? current.section : current.label}</h1>
                {!utility && <FdoTaskStatus className={styles.status} status={status} icon={icon}/>}
                <div className={styles.compact + ' ' + styles.picker}>
                    <span aria-hidden="true" className={styles.pickerValue}>
                        <span>{current.label}</span>
                        <FdoTaskStatus status={status} icon={icon}/>
                        <Icon icon="chevron-down" size={13}/>
                    </span>
                    <select aria-label="Switch task" title={current.label + ' · ' + status} value={activeId} onChange={e => select(e.target.value)}>
                        {groups.map((name,i) => grouped[i].length > 0 && <optgroup key={name} label={name}>
                            {grouped[i].map(task => <option key={task.id} value={task.id}>{task.label} · {taskStatus(task.activity)[1]}</option>)}
                        </optgroup>)}
                    </select>
                </div>
                <button type="button" className={styles.compact} aria-label="New task" title="New task" onClick={() => create()}><Icon icon="plus"/></button>
                <button type="button" className={styles.compact} aria-label="Create plugin" title="Create plugin" onClick={() => create(true)}><Icon icon="cube"/></button>
                <button type="button" className={styles.compact} aria-label="Issues" title="Issues" onClick={openIssues}><Icon icon="issue"/></button>
                {!utility && isUnusedDraft(current) && <button type="button" className={styles.dismiss}
                    aria-label="Dismiss empty draft" title="Dismiss empty draft" onClick={dismissDraft}><Icon icon="cross" size={15}/></button>}
                <button type="button" className={styles.next} title="Next task needing attention (Alt+J)"
                    aria-label={'Needs you (' + needsCount + ') · Next task'} onClick={next} disabled={!needsCount}>
                    <Icon icon="notifications" size={14}/><span>Needs you</span>{needsCount}
                </button>
                {!commandRef && <button type="button" title="Assistant commands (⌘/Ctrl+K)" aria-label="Assistant commands" onClick={() => setPalette(true)}><Icon icon="search" size={15}/></button>}
            </div>
            <FdoSectionNav className={styles.tabs} label="Task sections" value={current.section}
                items={sections.map(label => ({label, ariaLabel: label === setup ? label + ' setup' : label,
                    badge: badges[label], attention: label === 'Review' && needsReview && !reviewCount}))}
                utilities={utilityLinks} eventDocument={eventDocument} onChange={section => select(activeId, section)}/>
            {issuesOpen ? <div ref={frame} className={styles.frame} role="group" tabIndex={-1} aria-label={pluginName + ' · Issues'}>
                <PluginIssuesWorkspace key={workspace} workspace={workspace} pluginName={pluginName} eventDocument={eventDocument}
                    visible={visible} onBackToTasks={closeIssues} files={workspaceFiles}
                    queueRequest={queueRequest} onQueueRequestHandled={queueHandled}
                    repairController={repairController}
                    onLinkedRepair={result => openLinkedRepairTask({
                        taskId: result.taskId,
                        issue: result.issue,
                        brief: result.brief,
                        attemptId: result.attemptId,
                    })}
                    onOpenLinkedTask={attempt => openLinkedRepairTask({
                        taskId: attempt.taskId,
                        issue: attempt.issue || {id: attempt.issueId, number: attempt.issueNumber},
                        brief: repairBriefs.current.get(attempt.taskId),
                        attemptId: attempt.id,
                        proposal: attempt.proposal,
                        review: attempt.review === true,
                    })}/>
            </div> : <div ref={frame} className={styles.frame} role="group" tabIndex={-1}
                onKeyDown={event => {
                    if (knowledgeOpen && event.target === event.currentTarget && event.key === 'Escape' &&
                        !event.nativeEvent.isComposing && !event.defaultPrevented) {
                        event.preventDefault();
                        event.stopPropagation();
                        backToTask();
                    }
                }}
                aria-label={current.label + ' · ' + current.section}/>}
            {tasks.filter(task => task.mounted).map(task => <TaskSession key={task.id} {...props} task={task} active={task === current && !issuesOpen} visible={visible && !issuesOpen}
                memoryDraft={memoryDraft} frame={frame} report={report} navigate={navigate} backToTask={backToTask} eventDocument={eventDocument}
                knowledgeAttention={knowledgeOpen ? {count: needsCount, next} : undefined}
                onQueuePreview={openQueue} onOpenPluginIssue={openPluginIssue}
                queueLabel={reviewLabel(task.requests?.repairBrief?.attemptId)}
                writeGate={writeGate} workspaceBusy={busy}
                repairRun={repairRun} repairController={repairController} onReviewRepairProposal={reviewRepairProposal}
                onBackToIssue={task.issueLink ? () => openPluginIssue(task.issueLink.id) : undefined}/>)}
        </div>
        {palette && <AssistantCommands close={() => setPalette(false)}
            onExecute={() => { focusDestination.current = true; }}
            commands={assistantCommands({tasks, current, create, select, attention, needsCount, next, shellCommands, openIssues})}/>}
    </div>;
}
