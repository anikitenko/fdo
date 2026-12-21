import {FdoTaskStatus} from '../common/FdoTaskStatus';
import {FdoActivityTimer} from '../common/FdoActivityTimer';
import * as design from './AssistantDesign.module.css';
import {AssistantMark} from './AssistantConversation';
import AiCodingProgress from '../ai/AiCodingProgress';
import {Callout, Classes, Divider, Intent, PopoverNext as Popover, ProgressBar, Tab, Tabs} from "@blueprintjs/core";
import React from "react";
import AiTimeEstimate from '../ai/AiTimeEstimate';
import {AnsiOutput} from "./AnsiOutput";
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import virtualFS from "./utils/VirtualFS";
import PropTypes from 'prop-types';
import * as styles from "./EditorPage.module.css";
import {AppToaster} from "../AppToaster.jsx";
import {v4 as uuidv4} from 'uuid';
import AiTaskWorkspace from "./AiTaskWorkspace.jsx";
import AiAssistantWindow from './AiAssistantWindow';
import {formatElapsedDuration} from '../../utils/presentation/formatElapsedDuration';
import FdoAiMark from '../ai/FdoAiMark';
import {FdoPetActivity} from '../common/FdoPet';
import {taskStatus} from './utils/assistantTasks';
import AiCodingActivity from './AiCodingActivity';
import {FdoButton} from '../common/FdoControls';
import PluginIssueCaptureHost from './PluginIssueCaptureHost';
import {openPluginIssueCapture} from './utils/pluginIssueCapture';

function formatHistoryTimestamp(ts) {
    if (!ts) return "";
    try {
        return new Date(ts).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        });
    } catch {
        return "";
    }
}

function withToaster(callback) {
    Promise.resolve(AppToaster)
        .then((toaster) => {
            if (toaster) {
                callback(toaster);
            }
        })
        .catch(() => {});
}

const ActivityDots = ({testId}) => (
    <span className={styles["ai-activity-dots"]} data-testid={testId} aria-hidden="true">
        <span/><span/><span/>
    </span>
);

const STATUS_POPOVER_MIDDLEWARE = {
    shift: {crossAxis: true, padding: 12, rootBoundary: "viewport"},
    size: {
        padding: 12,
        rootBoundary: "viewport",
        apply: ({availableHeight, availableWidth, elements}) => {
            elements.floating.style.setProperty("--ai-agent-popover-available-height", `${Math.max(0, Math.floor(availableHeight))}px`);
            const viewportWidth = elements.floating.ownerDocument.documentElement.clientWidth;
            const width = Number.isFinite(availableWidth) ? availableWidth : viewportWidth;
            elements.floating.style.setProperty("--ai-agent-popover-available-width", `${Math.max(0, Math.floor(width))}px`);
        },
    },
};

const ActivityStatusPopover = ({activity, label, testId, theme, onClose, closeButtonRef, onEscape}) => {
    // The log describes the last run even when a new unsent draft is open.
    const [, state] = taskStatus(activity, {lastRun: true});
    const failure = {rate: 'Provider rate limit reached', stream: 'The reply was interrupted',
        unavailable: 'Provider temporarily unavailable'}[activity.providerFailure];
    return <div className={styles["ai-agent-status-popover"] + (theme ? ' ' + design.theme + ' ' + styles.assistantActivity : '')}
         data-bp-color-scheme={theme} data-testid={testId} role="dialog" aria-label={`${label} status`}
         onKeyDown={event => {
             if (!onEscape || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
             event.preventDefault();
             event.stopPropagation();
             onEscape();
         }}>
        {theme && <header className={styles.activityHeader}>
            <AssistantMark size={18}/>
            <strong>{activity.isLoading ? "Live activity" : "Last request activity"}</strong>
            <FdoTaskStatus status={state}/>
        </header>}
        <button ref={closeButtonRef} type="button" className={styles["ai-agent-status-popover-close"]}
                aria-label={`Close ${label} status`} title="Close" onClick={onClose}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
                <path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
        </button>
        {!theme && <div className={styles["ai-agent-status-popover-heading"]}>
            <strong>{activity.error ? `${label} Error` : (activity.isLoading ? activity.stage || "Working on your request" : activity.stage || "Finished")}</strong>
            {!activity.error && <time>{formatElapsedDuration(activity.elapsedMs)} elapsed</time>}
        </div>}
        <div className={styles["ai-agent-status-content"]}>
            {theme
                ? <div className={styles["ai-agent-status-current"]} data-error={!!activity.error}>
                    {activity.taskTitle && <div className={styles.activityTask} title={activity.taskTitle}>{activity.taskTitle}</div>}
                    <AiCodingProgress stage={failure || (activity.error ? `${label} Error` : activity.stage || (activity.isLoading ? "Working on your request" : "Finished"))}
                        status={failure ? 'Open Conversation to review the draft and retry.' : activity.error || activity.latestStatus} elapsedMs={activity.stageElapsedMs}
                        generation={activity.generation} verification={activity.verification} active={activity.isLoading}
                        showUnverified={!activity.isLoading && activity.showUnverified}/>
                </div>
                : <>
                    <p role="status" aria-live="polite" aria-atomic="true">{activity.error || activity.latestStatus || (activity.isLoading ? "Processing your request…" : "No work is running.")}</p>
                    {activity.isLoading && <AiTimeEstimate text={activity.estimate} details={activity.estimateDetails} progress={activity.estimateProgress}/>}
                </>}
            {activity.entries?.length > 0 && <>
                {!theme && <><Divider/>
                    <strong>{activity.isLoading ? "Live activity" : "Last request activity"}</strong></>}
                <AiCodingActivity key={JSON.stringify([activity.taskId, activity.runId])}
                    entries={activity.entries} running={activity.isLoading}
                    highlightActive={!activity.guideReviewPending && !activity.error}
                    awaitingUser={activity.guideReviewPending} requestStopped={activity.requestStopped}/>
            </>}
        </div>
    </div>;
};

const ActivityStatus = ({activity, label, id, theme, openRequest = 0, onLayoutChange}) => {
    const [isOpen, setIsOpen] = useState(false);
    const trigger = useRef(null);
    const keyboardOpen = useRef(false);
    const closeButton = useRef(null);
    const returnToTimer = () => {
        setIsOpen(false);
        trigger.current?.focus({preventScroll: true});
    };
    const hasHistory = id === "ai-agent" && activity.entries?.length > 0;
    const statusVisible = activity.isLoading || isOpen || hasHistory;
    // Blueprint measures the indicator on parent updates, but closing this
    // popover changes the tab width through local state alone.
    useLayoutEffect(() => {onLayoutChange?.();}, [statusVisible, onLayoutChange]);
    useLayoutEffect(() => {
        // A stale tray activation must not reopen another task's completed log.
        keyboardOpen.current = false;
        setIsOpen(false);
    }, [activity.taskId]);
    useEffect(() => {
        if (id === "ai-agent" && activity.isLoading && !activity.detached && !activity.guideReviewPending) {
            setIsOpen(true);
        }
    }, [id, activity.taskId, activity.isLoading, activity.detached]);
    useEffect(() => {
        if (activity.guideReviewPending) setIsOpen(false);
    }, [activity.guideReviewPending]);
    useEffect(() => {
        if (openRequest && !activity.guideReviewPending) setIsOpen(true);
    }, [openRequest]);
    useEffect(() => {
        // The completed activity log must not obscure the docked review toolbar.
        if (activity.detached || (!activity.isLoading && (activity.hasValidationRecovery || activity.hasReviewRecovery || activity.needsReview || activity.providerFailure))) setIsOpen(false);
    }, [activity.isLoading, activity.detached, activity.hasValidationRecovery, activity.hasReviewRecovery, activity.needsReview, activity.providerFailure]);
    // AI elapsed time already belongs to a task and run. Build and Test
    // operations each have a single local timer that resets on completion.
    const operationClock = useRef(0);
    if (id !== 'ai-agent' && activity.isLoading) operationClock.current = activity.elapsedMs;
    const displayedActivity = id === 'ai-agent' || activity.isLoading ? activity : {...activity, elapsedMs: operationClock.current};
    // VoiceOver flattens descendants of role=tab. The assistant timer has
    // its own keyboard stop next to the tab strip, outside the tablist.
    if (id === 'ai-agent' && !statusVisible) return null;
    return (
    <span className={styles["ai-agent-tab-title"]}>
        {id !== 'ai-agent' && <span>{label}</span>}
        {statusVisible && (
            <span
                onClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                    // Keep button activation from selecting its parent tab.
                    if (event.key === "Enter" || event.key === " ") event.stopPropagation();
                    if (event.key === 'Escape' && isOpen && event.target === trigger.current) {
                        event.preventDefault();
                        event.stopPropagation();
                        setIsOpen(false);
                    }
                }}
                ref={(node) => {
                    if (!node || id === 'ai-agent') return;
                    // Blueprint Tabs still handles keypress. Keep native button
                    // activation without forwarding that event to the tab.
                    const stopTabActivation = (event) => {
                        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
                    };
                    node.addEventListener("keypress", stopTabActivation);
                    return () => node.removeEventListener("keypress", stopTabActivation);
                }}
            >
                <Popover
                    content={<ActivityStatusPopover activity={displayedActivity} label={label} testId={`${id}-status-popover`} theme={theme}
                        closeButtonRef={closeButton} onEscape={id === 'ai-agent' ? returnToTimer : undefined}
                        onClose={event => id === 'ai-agent' && event.detail === 0 ? returnToTimer() : setIsOpen(false)}/>}
                    isOpen={isOpen && !activity.guideReviewPending}
                    onInteraction={nextOpen => setIsOpen(nextOpen && !activity.guideReviewPending)}
                    interactionKind="click"
                    popupKind="dialog"
                    autoFocus={id === "ai-agent" ? false : undefined}
                    onOpening={() => {
                        // Keyboard activation should land on a named control, not the overlay container.
                        if (!keyboardOpen.current) return;
                        keyboardOpen.current = false;
                        closeButton.current?.focus({preventScroll: true});
                    }}
                    onClosed={() => { keyboardOpen.current = false; }}
                    enforceFocus={id === "ai-agent" ? false : undefined}
                    canEscapeKeyClose={true}
                    shouldReturnFocusOnClose={id !== 'ai-agent' && !activity.guideReviewPending}
                    transitionDuration={activity.guideReviewPending ? 0 : 300}
                    middleware={STATUS_POPOVER_MIDDLEWARE}
                    positioningStrategy="fixed"
                    // Native buttons already synthesize clicks for Enter/Space.
                    targetProps={{onKeyDown: undefined}}
                    popoverClassName={styles["ai-agent-status-popover-surface"] + (theme ? ' ' + styles.assistantSurface : '')}
                    usePortal={true}
                >
                    {id === 'ai-agent' ? <FdoActivityTimer ref={trigger}
                        onClickCapture={event => { keyboardOpen.current = event.detail === 0 && !isOpen; }}
                        label={hasHistory && !activity.isLoading ? 'Reopen Live activity' : `Show ${label} status`}
                        elapsedMs={activity.elapsedMs} disabled={!!activity.guideReviewPending}
                        title={hasHistory ? 'Live activity' : undefined} data-testid={`${id}-status-trigger`}
                        className={design.theme} data-bp-color-scheme={theme}/>
                        : <button type="button" aria-label={`Show ${label} status`}
                            className={styles['ai-agent-status-trigger']} data-testid={`${id}-status-trigger`}>
                            {activity.isLoading ? <ActivityDots testId={`${id}-working-dots`}/> : <span aria-hidden="true">•</span>}
                        </button>}
                </Popover>
            </span>
        )}
    </span>
    );
};

const BuildOutputTerminalComponent = ({selectedTabId, setSelectedTabId, codeEditor}) => {
    const [, setTabLayoutRevision] = useState(0);
    const refreshTabLayout = useCallback(() => setTabLayoutRevision(value => value + 1), []);
    const [markers, setMarkers] = useState(virtualFS.tabs.listMarkers());
    const [buildOutputStatus, setBuildOutputStatus] = useState(virtualFS.build.status());
    const [buildOutput, setBuildOutput] = useState(virtualFS.build.getHistory(80, "build"));
    const [testOutput, setTestOutput] = useState(virtualFS.build.getHistory(80, "test"));
    const [buildOutputIntent, setBuildOutputIntent] = useState("primary");
    const [activityOpenRequest, setActivityOpenRequest] = useState(0);
    const assistantWindow = useRef(null);
    const [assistantTheme, setAssistantTheme] = useState('light');
    const [testRecoveryHost, setTestRecoveryHost] = useState(null);
    const [selectionFocusRequest, setSelectionFocusRequest] = useState(0);
    const [deploymentReviewRequest,setDeploymentReviewRequest]=useState(null);
    useEffect(() => window.electron?.liveUi?.onIssueCapture?.(seed => {
        if (seed?.workspaceId && seed.workspaceId !== virtualFS.sandboxName) return;
        openPluginIssueCapture({...seed, source: 'preview', pluginName: seed.pluginName || virtualFS.pluginName});
    }), [virtualFS.sandboxName, virtualFS.pluginName]);
    useEffect(() => window.electron?.aiCodingAgent?.onOpenActivity?.(() => {
        setSelectedTabId('ai-agent');
        setActivityOpenRequest(value => value + 1);
    }), [setSelectedTabId]);
    useEffect(() => {
        const unsubscribe = virtualFS.notifications.subscribe('liveUiAiSelection', ({workspaceId,intent,prompt}) => {
        if (workspaceId !== virtualFS.sandboxName) return;
        if(intent==='deployment')setDeploymentReviewRequest({id:Date.now(),workspaceId,prompt});
        setSelectedTabId('ai-agent');
        setSelectionFocusRequest(value => value + 1);
        });
        return () => {unsubscribe();};
    }, [setSelectedTabId]);
    const [gitDraft,setGitDraft] = useState(null);
    useEffect(() => virtualFS.notifications.subscribe('workspaceGitPrompt', draft => {
        if (draft.workspaceId !== virtualFS.sandboxName) return;
        setGitDraft(draft);
        setSelectedTabId('ai-agent');
        setSelectionFocusRequest(value => value + 1);
    }), [setSelectedTabId]);
    const [aiActivity, setAiActivityState] = useState({
        isLoading: false,
        hasResponse: false,
        error: "",
        latestStatus: "",
        stage: "",
        elapsedMs: 0,
    });
    // Ignore identical reports so a panel effect can never re-render the Tabs in a loop.
    const setAiActivity = useCallback(next => setAiActivityState(previous => (
        previous === next || (previous && next && Object.keys({...previous, ...next}).every(key => Object.is(previous[key], next[key])))
            ? previous : next
    )), []);
    const totalMarkers = markers.reduce((acc, marker) => {
        return acc + marker.markers.length
    }, 0)
    const isTestRunning = buildOutputStatus?.inProgress && buildOutputStatus?.message?.kind === "test";
    const isBuildRunning = buildOutputStatus?.inProgress && !isTestRunning;

    const operationKind = isTestRunning ? "test" : isBuildRunning ? "build" : "";
    const [operationElapsedMs, setOperationElapsedMs] = useState(0);
    useEffect(() => {
        setOperationElapsedMs(0);
        if (!operationKind) return undefined;
        const startedAt = Date.now();
        const timer = setInterval(() => setOperationElapsedMs(Date.now() - startedAt), 1000);
        return () => clearInterval(timer);
    }, [operationKind]);
    const operationActivity = {
        isLoading: !!operationKind,
        stage: isTestRunning ? "Running plugin tests" : "Building plugin",
        latestStatus: buildOutputStatus?.message?.message || "",
        elapsedMs: operationElapsedMs,
    };

    useEffect( () => {
        if (buildOutputStatus) {
            const isErrorIntent = buildOutputStatus.message.error ? Intent.DANGER : Intent.PRIMARY;
            if (buildOutputStatus.message.message) {
                const nextBuildHistory = virtualFS.build.getHistory(80, "build");
                const nextTestHistory = virtualFS.build.getHistory(80, "test");
                setBuildOutput(nextBuildHistory);
                setTestOutput(nextTestHistory);
                if (buildOutputStatus.message.kind !== "test") {
                    setBuildOutputIntent(buildOutputStatus.message.error ? "danger" : "primary");
                }
            }
            if (buildOutputStatus.inProgress) {
                withToaster((toaster) => toaster.show?.({
                    icon: buildOutputStatus.message.kind === "test" ? "endorsed" : "build",
                    message: (
                        <div>
                            <div>{buildOutputStatus.message.kind === 'test' ? 'Running plugin tests' : 'Building plugin'} · {buildOutputStatus.progress}%</div>
                            <div className="bp6-text-small">{String(buildOutputStatus.message.message || '').split('\n')[0].slice(0, 160)}</div>
                            <ProgressBar intent={buildOutputStatus.progress < 100 ? isErrorIntent : Intent.SUCCESS} value={buildOutputStatus.progress / 100}/>
                        </div>
                    ),
                    timeout: 60000
                }, 'build-output'))
            } else {
                withToaster((toaster) => toaster.dismiss?.('build-output'))
            }
        }
    }, [buildOutputStatus]);

    useEffect(() => {
        const unsubscribe = virtualFS.notifications.subscribe("listMarkers", setMarkers)
        const unsubscribeBuildOutput = virtualFS.notifications.subscribe("buildOutputUpdate", setBuildOutputStatus)

        return () => {
            unsubscribe()
            unsubscribeBuildOutput()
        }
    }, []);
    return (
        <div className={styles["build-output-container"]}>
            {aiActivity.isLoading && <div className={styles["ai-activity-glow"]} aria-hidden="true"/>}
            <div className={styles["build-output-tabs-container"]}>
                <div className={styles.terminalTabRow}>
                    <Tabs
                        animate={true}
                        id="CodeEditorTabs"
                        renderActiveTabPanelOnly={false}
                        key={"horizontal"}
                        vertical={false}
                        fill={true}
                        onChange={(id, previous, event) => {
                            setSelectedTabId(id);
                            if (id === 'ai-agent') {
                                if (event?.shiftKey) assistantWindow.current?.dock();
                                else assistantWindow.current?.open();
                            }
                        }} selectedTabId={selectedTabId}
                    >
                        {/* Blueprint v6 arrow navigation queries [aria-disabled="false"] explicitly. */}
                        <Tab id="problems" disabled={false} title="Problems" tagContent={totalMarkers} tagProps={
                            {
                                intent: (totalMarkers > 0 ? "danger" : "success")
                            }
                        }/>
                        <Tab
                            id="output" disabled={false}
                            title={<ActivityStatus label="Build" id="build" onLayoutChange={refreshTabLayout} activity={{...operationActivity, isLoading: isBuildRunning, ...(!isBuildRunning ? {stage: "Build finished", latestStatus: ""} : {})}}/>}
                        />
                        <Tab
                            id="tests" disabled={false}
                            title={<ActivityStatus label="Test" id="test" onLayoutChange={refreshTabLayout} activity={{...operationActivity, isLoading: isTestRunning, ...(!isTestRunning ? {stage: "Tests finished", latestStatus: ""} : {})}}/>}
                        />
                        <Tab
                            id="ai-agent" disabled={false}
                            title={<span className={styles["ai-agent-tab-title"]}>
                                {aiActivity.isLoading ? <FdoPetActivity size={24} testId="ai-agent-working-dots"/> : <FdoAiMark size={20}/>}
                                <span>AI Coding Assistant</span>
                                {aiActivity.needsCount > 0 && <span title="Tasks needing attention"> · Needs you ({aiActivity.needsCount})</span>}
                            </span>}
                        />
                    </Tabs>
                    <ActivityStatus label="AI Coding Assistant" id="ai-agent" theme={assistantTheme}
                        activity={aiActivity} openRequest={activityOpenRequest}/>
                </div>
                <Divider/>
            </div>
            {selectedTabId === 'tests' && <div className={styles['test-validation-recovery'] + ' ' + design.theme} data-bp-color-scheme={assistantTheme} ref={setTestRecoveryHost}/>}
            {selectedTabId !== "ai-agent" && aiActivity.error && !(selectedTabId === 'tests' && aiActivity.hasValidationRecovery) && (
                <div
                    className={styles["ai-agent-activity-summary"] + ' ' + design.theme} data-bp-color-scheme={assistantTheme}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedTabId("ai-agent")}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedTabId("ai-agent");
                        }
                    }}
                    title="Open AI Coding Assistant"
                >
                    <Callout
                        style={{margin: "10px", borderRadius: "5px"}}
                        intent="danger"
                        icon="error"
                    >
                    <div className={Classes.HEADING}>
                        AI Coding Assistant Error
                    </div>
                    <div>{aiActivity.error}</div>
                    </Callout>
                </div>
            )}
            {selectedTabId === "problems" && (<ProblemsPanel markers={markers}/>)}
            {selectedTabId === "output" && (<>
                <FailedCheckCapture kind="build" entries={buildOutput} pluginName={virtualFS.pluginName}/>
                <OutputPanel intent={buildOutputIntent} entries={buildOutput} revealOnMount emptyMessage="Build output will be here..." />
            </>)}
            {selectedTabId === "tests" && (<>
                <FailedCheckCapture kind="test" entries={testOutput} pluginName={virtualFS.pluginName}/>
                <OutputPanel entries={testOutput} revealOnMount emptyMessage="Test output will be here..." />
            </>)}
            <AiAssistantWindow pluginName={virtualFS.pluginName?.trim() || virtualFS.sandboxName} onAppearanceChange={setAssistantTheme} windowActions={assistantWindow} visible={selectedTabId === 'ai-agent'} focusRequest={activityOpenRequest + selectionFocusRequest} onReturnToTab={() => setSelectedTabId('ai-agent')}>
                {({eventDocument, shellCommands, commandRef, monitor, showAssistant}) => <AiTaskWorkspace commandRef={commandRef} monitor={monitor} showAssistant={showAssistant} key={virtualFS.sandboxName} workspace={virtualFS.sandboxName}
                                    codeEditor={codeEditor} shellCommands={shellCommands} activityOpenRequest={activityOpenRequest}
                                    visible={selectedTabId === 'ai-agent' || eventDocument !== document}
                                    gitDraft={gitDraft} testRecoveryHost={testRecoveryHost} selectionFocusRequest={selectionFocusRequest} deploymentReviewRequest={deploymentReviewRequest}
                                    onActivityChange={setAiActivity}
                                    eventDocument={eventDocument}
                                    onShowTests={() => setSelectedTabId('tests')}/>}
            </AiAssistantWindow>
            <PluginIssueCaptureHost workspace={virtualFS.sandboxName} pluginName={virtualFS.pluginName?.trim() || 'Untitled plugin'}
                currentWorkspace={virtualFS.sandboxName} getPaths={capturePaths}
                onOpenIssue={() => setSelectedTabId('ai-agent')}/>
        </div>
    )
}

// Capture only path names. Reading editor models here would also snapshot unsaved content.
const capturePaths = () => Object.keys(virtualFS.files || {}).filter(path => path.startsWith('/'));

function FailedCheckCapture({kind, entries, pluginName}) {
    const failed = (entries || []).filter(entry => entry.error);
    if (!failed.length) return null;
    return <div className={design.theme} style={{padding: '8px 10px'}}>
        {failed.map((entry, index) => <div key={(entry.ts || index) + '-' + index} style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6}}>
            <span>{kind === 'test' ? 'Failed test' : 'Failed build'}</span>
            <FdoButton type="button" onClick={() => openPluginIssueCapture({
                source: kind,
                originId: kind + ':' + (entry.ts || index) + ':' + String(entry.message || '').slice(0, 80),
                title: (kind === 'test' ? 'Test failed: ' : 'Build failed: ') + String(entry.message || '').replace(/\s+/g, ' ').slice(0, 72),
                excerpt: entry.message,
                observed: entry.message,
                pluginName,
                message: entry.message,
            })}>Save as issue</FdoButton>
        </div>)}
    </div>;
}
BuildOutputTerminalComponent.propTypes = {
    selectedTabId: PropTypes.string.isRequired,
    setSelectedTabId: PropTypes.func.isRequired,
    codeEditor: PropTypes.object,
}

const ProblemsPanel = ({markers}) => {
    return (
        <div className={styles["build-output-panel"]}>
            {markers?.length === 0 && <div>
                <Callout style={{margin: "10px", borderRadius: "5px"}} intent="success">
                    <div>
                        <span className={Classes.HEADING}>No problems found</span>
                    </div>
                </Callout>
            </div>}
            {markers?.map((marker) => {
                return (
                    <div key={`${uuidv4()}`}>
                        {marker.markers.map((m) => {
                            return (
                                <Callout key={`${m.id}-${uuidv4()}`}
                                         style={{margin: "10px", borderRadius: "5px"}} intent="danger">
                                    <div>
                                        <span className={Classes.HEADING}>{marker.id}</span>
                                    </div>
                                    <div>
                                        <code className={Classes.TEXT_SMALL}>{m.message}</code>
                                    </div>
                                    <div>
                                        <span>Start line: {m.startLineNumber}, End line: {m.endLineNumber}</span>
                                    </div>
                                    <div>
                                        <span>Start column: {m.startColumn}, End column: {m.endColumn}</span>
                                    </div>
                                </Callout>
                            )
                        })}
                    </div>
                )
            })}
        </div>
    )
}
ProblemsPanel.propTypes = {
    markers: PropTypes.array
}

const OutputPanel = ({intent, entries, emptyMessage, revealOnMount = false}) => {
    const outputRef = useRef(null);
    useLayoutEffect(() => {
        if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }, [entries]);
    useLayoutEffect(() => {
        if (revealOnMount) outputRef.current?.scrollIntoView?.({block: "nearest", inline: "nearest"});
    }, [revealOnMount]);
    return (
        <div ref={outputRef} role="region" aria-label={revealOnMount ? "Plugin test output" : "Plugin build output"} className={styles["build-output-panel"]}>
            {revealOnMount ? <div className={styles.testLog}>
                {entries.length === 0 && <span className={Classes.TEXT_MUTED}>{emptyMessage}</span>}
                {entries.map((entry, index) => <div key={entry.ts + '-' + index} className={styles.testLogRow}>
                    <time>{formatHistoryTimestamp(entry.ts)}</time>
                    <span>
                        {entry.error && <span className={styles.testLogErrorLabel}>Error</span>}
                        <AnsiOutput text={entry.message}/>
                    </span>
                </div>)}
            </div> : <div>
                <Callout style={{margin: "10px", borderRadius: "5px", wordBreak: "break-word"}} intent={intent}>
                    {entries.length === 0 && <div>
                        <span>{emptyMessage}</span>
                    </div>}
                    {entries.length > 0 && entries.map((m, i) => {
                        return (
                            <div key={`${i + 1}-${m.ts || i}`} style={{marginBottom: "8px"}}>
                                <div className={Classes.TEXT_SMALL} style={{opacity: 0.8}}>
                                    <span>{formatHistoryTimestamp(m.ts)}</span>
                                    <span style={{marginLeft: "8px"}}>{m.kind === "test" ? "TEST" : "BUILD"}</span>
                                </div>
                                <span style={{color: m.error ? "red" : "white", whiteSpace: "pre-wrap"}}><AnsiOutput text={m.message}/></span>
                            </div>
                        )
                    })}
                </Callout>
            </div>}
        </div>
    )
}
OutputPanel.propTypes = {
    revealOnMount: PropTypes.bool,
    intent: PropTypes.string,
    entries: PropTypes.array,
    emptyMessage: PropTypes.string.isRequired,
}

export default BuildOutputTerminalComponent;
