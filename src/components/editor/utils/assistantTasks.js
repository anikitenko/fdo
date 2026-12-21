import {historyStorageKey, readHistory} from './aiCodingAgentHistory';
import {taskHintFromHistory, taskTitleFromHistory} from './assistantTaskTitle';
export {taskName} from './assistantTaskTitle';

export const initialTask = 'workspace';
export const groups = ['Needs you', 'In progress', 'Drafts', 'Completed'];

export function taskHistoryKey(workspace, id = initialTask) {
    if (!workspace || id === initialTask) return historyStorageKey(workspace);
    return 'fdo:plugin-ai-task:v1:' + JSON.stringify([workspace, id]);
}

function listKey(workspace) {
    return 'fdo:plugin-ai-tasks:v1:' + workspace;
}

// Only index existing histories. Unsent text, attachments and permissions stay in memory.
export function rememberTask(storage, workspace, id, hasHistory) {
    if (!workspace || id === initialTask) return;
    const ids = readIds(storage, workspace).filter(value => value !== id);
    if (hasHistory) ids.push(id);
    storage.setItem(listKey(workspace), JSON.stringify(ids));
}

function readIds(storage, workspace) {
    try {
        const value = JSON.parse(storage.getItem(listKey(workspace)));
        if (Array.isArray(value)) return [...new Set(value.filter(id => typeof id === 'string' &&
            /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))];
    } catch { /* A damaged index must not prevent access to the original conversation. */ }
    return [];
}

// A snapshot event or an answer to a developer question does not finish
// the request. Only infer this state on restore, never during a live run.
export function hasUnansweredRequest(history) {
    const last = history.findLast(message => !message.taskOnly &&
        (message.role === 'user' || message.role === 'assistant') && message.content.trim());
    return last?.role === 'user';
}

export function restoreTasks(workspace) {
    const ids = workspace ? readIds(localStorage, workspace) : [];
    return [initialTask, ...ids].map(id => {
        const history = readHistory(localStorage, taskHistoryKey(workspace, id));
        return {id, section: 'Conversation', mounted: id === initialTask,
            label: taskTitleFromHistory(history) ||
                (id === initialTask ? 'Workspace conversation' : 'Saved task'),
            activity: {taskHint: taskHintFromHistory(history), hasHistory: history.length > 0, unfinished: hasUnansweredRequest(history)}};
    });
}

export {statusTone} from '../../common/FdoTaskStatus';

// Only a confirmed, unused, session-local draft may be reused or dismissed.
// A blank title does not mean an empty task (attachments, overrides, etc.).
export function isUnusedDraft(task) {
    const a = task.activity;
    return task.id !== initialTask && task.mounted && a.unusedDraft === true &&
        !task.requests && !a.hasHistory && !a.hasResponse && !a.entries?.length &&
        !a.requestStopped && taskStatus(a)[0] === 2;
}

export function taskDestination(task) {
    const {activity} = task;
    if (activity.guideReviewPending || activity.isLoading) return 'Agent execution';
    if (task.plugin) {
        // Creation errors belong next to the brief or the candidate being saved.
        if (activity.needsReview || activity.hasResponse) return 'Review';
        if (!activity.entries?.length) return 'Create plugin';
    }
    if (activity.hasValidationRecovery || activity.error || activity.requestStopped) return 'Agent execution';
    if (activity.needsReview) return 'Review';
    if (activity.unfinished) return 'Conversation';
    if (task.plugin) return 'Create plugin';
    if (task.section === 'New task' && !activity.hasHistory) return 'New task';
    return 'Conversation';
}

// A new draft can coexist with the previous run's completed activity log.
export function taskStatus(activity, {lastRun = false} = {}) {
    if (activity.guideReviewPending) return [0, 'Approval needed', 'help'];
    if (activity.isLoading) return [1, 'Running', 'refresh'];
    if (activity.hasValidationRecovery) return [0, 'Repair needed', 'wrench'];
    if (activity.error) return [0, 'Needs attention', 'warning-sign'];
    if (activity.requestStopped) return [3, 'Stopped', 'stop'];
    if (activity.needsReview) return [0, 'Ready for review', 'git-pull'];
    if (activity.unfinished && (lastRun || !activity.hasDraft)) return [0, 'Unfinished', 'history'];
    if (lastRun || (!activity.hasDraft && (activity.hasResponse || activity.hasHistory))) {
        return [3, 'Completed', 'tick-circle'];
    }
    return [2, 'Draft', 'edit'];
}

// The gateway owns execution. Serialize operations that may change the same
// VirtualFS, including the validation/apply interval after streaming ends.
export function createWriteGate() {
    let owner = null;
    return async (id, run, onBusy) => {
        if (owner !== null) {
            onBusy(owner);
            return;
        }
        owner = id;
        const started = performance.now();
        try { return await run(); }
        finally {
            owner = null;
            console.debug('Workspace writer released', {taskId: id, elapsedMs: Math.round(performance.now() - started)});
        }
    };
}
