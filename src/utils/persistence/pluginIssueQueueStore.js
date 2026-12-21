// Queue changes participate in the same synchronous atomic transaction as
// issue commands. The renderer supplies only reviewed references and order.
import {randomUUID} from 'node:crypto';

const boot = randomUUID();
const conflict = error => ({ok:false, code:'conflict', error});
const active = queue => queue && ['running', 'paused'].includes(queue.status);
const head = queue => queue.entries.find(row => row.result === 'pending');
const live = issue => issue.attempts.some(item => item.taskLink === 'linked' &&
    ['pending','running','paused'].includes(item.status));

function pause(queue, reason) {
    queue.status = head(queue) ? 'paused' : 'complete';
    queue.reason = head(queue) ? reason : 'Queue finished. Review the results below.';
}

export function restoreQueue(queue, session = boot) {
    if (!active(queue) || queue.session === session) return false;
    pause(queue, 'Restored after restart. Review the current issue before continuing.');
    queue.session = session;
    queue.revision++;
    return true;
}

export function queueCommand(envelope, command, transition, session = boot) {
    let queue = envelope.queue;
    const {action, expectedRevision, selection, id, issueRevision} = command;
    if ((queue?.revision || 0) !== expectedRevision)
        return conflict('The queue changed in another window. Review the latest order.');
    const issues = new Map(envelope.issues.map(issue => [issue.id,issue]));
    if (action === 'save' || action === 'start') {
        if (active(queue)) return conflict('Finish or stop the current queue first.');
        if (!selection || new Set(selection.map(item => item.id)).size !== selection.length ||
            (action === 'start' && !selection.length)) return conflict('Select distinct issues from this plugin.');
        if (action === 'start' && envelope.issues.some(live))
            return conflict('Finish the active repair before starting a queue.');
        const entries = [];
        for (const ref of selection) {
            let issue = issues.get(ref.id);
            if (!issue || issue.revision !== ref.revision || live(issue) || !['open','queued'].includes(issue.status))
                return conflict('An issue changed or is unavailable. Review the selection again.');
            if (action === 'start' && issue.status === 'open') {
                const queued = transition(issue, 'queued');
                if (!queued.ok) return queued;
                issue = queued.issue;
            }
            entries.push({id:issue.id, number:issue.number, revision:issue.revision, result:'pending'});
        }
        // Explicitly removing a manually queued issue must also clear its
        // badge. A priority preview alone never changes excluded issues.
        if (action === 'save' && id) {
            const issue = issues.get(id);
            if (!issue || issue.status !== 'queued' || issue.revision !== issueRevision ||
                entries.some(row => row.id === id)) return conflict('Refresh the selection before removing this issue.');
            const removed = transition(issue, 'open');
            if (!removed.ok) return removed;
        }
        queue = {revision:expectedRevision, session, status:action === 'start' ? 'running' : 'draft',
            reason:'', entries};
        envelope.queue = queue;
    } else {
        if (!active(queue)) return conflict('This queue is no longer active.');
        const current = head(queue);
        if (action === 'pause') {
            pause(queue, 'Queue paused. The current repair keeps its checkpoint.');
        } else if (action === 'stop') {
            current.result = 'interrupted';
            queue.status = 'stopped';
            queue.reason = 'Queue stopped. Open the interrupted issue to continue its repair separately.';
        } else if (action === 'remove') {
            const row = queue.entries.find(item => item.id === id && item.result === 'pending');
            if (!row || (current === row && row.attemptId))
                return conflict('Resolve the current repair or stop the queue first.');
            const issue = issues.get(id);
            if (issue?.revision !== issueRevision) return conflict('Review the changed issue before removing it.');
            if (issue?.status === 'queued') {
                const removed = transition(issue, 'open');
                if (!removed.ok) return removed;
            }
            row.result = 'skipped';
            row.reason = 'Removed from this run';
            if (row === current) pause(queue, 'Review the next issue before continuing.');
        } else if (action === 'resume') {
            const issue = issues.get(current.id);
            if (queue.status !== 'paused' || current.id !== id || !issue || issue.revision !== issueRevision ||
                issue.status === 'closed' || (!current.attemptId && !['open','queued'].includes(issue.status)))
                return conflict('Review the current issue and its latest revision before resuming.');
            current.revision = issue.revision;
            queue.status = 'running';
            queue.reason = '';
        }
    }
    queue.revision++;
    return {ok:true, queue, revision:queue.revision};
}

export function queueConflict(queue, command) {
    if (!active(queue)) return command.queueRevision ? conflict('That queue stopped. Review a fresh brief.') : null;
    if (command.op === 'transition' && command.to === 'open' && command.id === head(queue)?.id &&
        head(queue).attemptId) return conflict('Resolve the current repair or stop the queue before removing it.');
    if (command.op !== 'linkAttempt' && !(command.op === 'updateAttempt' && command.status === 'running')) return null;
    const current = head(queue);
    if (command.id !== current.id) return conflict('Open the current queue item before starting another repair.');
    // Existing linked work keeps its own pause, resume and stop controls.
    if (command.op === 'updateAttempt') {
        return current.attemptId === command.attemptId ? null : conflict('That attempt is outside the current queue.');
    }
    if (queue.status !== 'running' || command.queueRevision !== queue.revision)
        return conflict('Review the current queue before confirming the repair.');
    return null;
}

export function recordQueueChange(queue, issue, command) {
    if (!queue) return;
    const row = queue.entries.find(item => item.id === issue.id);
    if (queue.status === 'draft') {
        if (command.op === 'transition' && issue.status === 'queued' && !row) {
            queue.entries.push({id:issue.id, number:issue.number, revision:issue.revision, result:'pending'});
            queue.revision++;
        } else if (row && command.op === 'transition' && issue.status !== 'queued') {
            queue.entries = queue.entries.filter(item => item !== row);
            queue.revision++;
        }
        return;
    }
    if (!active(queue) || !row || row.result !== 'pending') return;
    if (command.op === 'transition' && ['closed','open'].includes(issue.status)) {
        const current = head(queue) === row;
        const verified = current && issue.status === 'closed' && issue.verifiedRevision &&
            row.attemptId && command.attemptId === row.attemptId && command.workspaceRevision;
        row.result = verified ? 'verified' : 'skipped';
        row.revision = issue.revision;
        if (!verified) row.reason = issue.status === 'closed' ? 'Closed outside this repair' : 'Removed from queue';
        if (current) pause(queue, 'Review the next issue to continue the queue.');
        queue.revision++;
    } else if (head(queue) === row && command.op === 'linkAttempt') {
        row.attemptId = command.attempt.id;
        queue.revision++;
    }
}
