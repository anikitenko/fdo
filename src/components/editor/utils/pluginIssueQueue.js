// Resolve a developer's explicit batch request locally. No AI dispatch,
// issue contents, assistant responses or copied logs participate in parsing.
export function parseIssueQueueRequest(prompt) {
    if (typeof prompt !== 'string') return null;
    const text = prompt.trim().replace(/[\s‐‑–—-]+/g, ' ');
    const match = /^(?:please )?(?:address|fix|repair|queue|resolve|work (?:on|through)|handle) (?:all |every )?(?:the )?(?:(high|normal|low|medium)(?: priority)? )?(?:plugin )?issues?\b(.*)$/i.exec(text);
    if (!match || (!match[1] && !/\b(?:all|every|queue|one by one)\b/i.test(text))) return null;
    // Do not reinterpret scope restrictions or explicit exclusions as “all”.
    const suffix = match[2].toLowerCase().replace(/\b(?:one (?:by one|at a time)|sequentially|in order|sav(?:e|ing) (?:the )?progress|stop (?:when|if) you need me|and|please)\b/g,'');
    if (suffix.replace(/[\s.,!?]+/g,'')) return null;
    const priority = match[1]?.toLowerCase() || 'all';
    return {priority:priority === 'medium' ? 'normal' : priority};
}

export function queueEligibility(issue) {
    if (!issue) return 'Issue unavailable';
    if (issue.status === 'closed') return 'Already closed';
    if (issue.status === 'verified' || issue.status === 'needs_review') return 'Awaiting review';
    if (!['open','queued'].includes(issue.status) || issue.attempts?.some(attempt =>
        attempt.taskLink === 'linked' && ['pending','running','paused'].includes(attempt.status))) {
        return 'Open the existing repair';
    }
    return '';
}

export function priorityPreview(issues, priority) {
    const selected = [], skipped = [];
    for (const issue of issues) {
        const reason = priority !== 'all' && issue.priority !== priority ? 'Different priority' : queueEligibility(issue);
        if (reason) skipped.push({issue,reason});
        else selected.push(issue);
    }
    return {selected,skipped};
}

export function queueProgress(queue, issues = []) {
    if (!queue || queue.status === 'draft') return null;
    const byId = new Map(issues.map(issue => [issue.id,issue]));
    const pending = queue.entries.filter(row => row.result === 'pending');
    const active = ['paused','running'].includes(queue.status);
    const row = active ? pending[0] : null;
    const current = byId.get(row?.id);
    const attempt = current?.attempts?.find(item => item.id === row?.attemptId);
    const total = queue.entries.length;
    const completed = queue.entries.filter(item => item.result === 'verified');
    const verified = completed.filter(item => {
        const issue = byId.get(item.id);
        return issue?.status === 'closed' && issue.revision === item.revision;
    }).length;
    const skipped = queue.entries.filter(item => item.result === 'skipped').length;
    const position = row ? queue.entries.indexOf(row) + 1 : total;
    const inFlight = ['pending','running'].includes(attempt?.status);
    const changed = !!row && !row.attemptId && current?.revision !== row.revision;
    // Show the decision in the rail even when a general pause reason
    // (for example, verification of the previous item) is also available.
    const decision = !active ? '' :
        !current ? 'Issue unavailable' :
        changed ? 'Review changes' :
        current.status === 'needs_review' ? 'Review repair' :
        inFlight ? (queue.status === 'paused' ? 'Queue paused' : 'Repair in progress') :
        attempt && attempt.status !== 'completed' ? 'Inspect repair' :
        !current.relativePaths?.length ? 'Add files' :
        !current.expected ? 'Clarify outcome' :
        queue.status === 'paused' ? 'Resume queue' : 'Review brief';
    const reason = !active ? queue.reason :
        !current ? 'This issue is unavailable. Remove it or stop the queue.' :
        changed ? 'This issue changed. Review the current revision before continuing.' :
        queue.reason || (current.status === 'needs_review' ? 'Review the proposal and verify the repair to continue.' :
            inFlight ? 'Repair in progress' :
            attempt && attempt.status !== 'completed' ? 'Open the interrupted repair to review the next step.' :
            !current.expected ? 'Confirm the expected behavior before repair.' :
            !current.relativePaths?.length ? 'Add the affected files before repair.' :
            'Review the brief before sending this repair.');
    const title = active ? position + ' of ' + total + ' · #' + row?.number : queue.status === 'stopped' ? 'Stopped' : 'Complete';
    return {active,decision,needsAttention:active && (!inFlight || queue.status === 'paused'),position,total,
        verified,historical:completed.length - verified,remaining:pending.length,skipped,current:current || null,next:byId.get(pending[1]?.id) || null,
        reason,label:'Queue · ' + title,row,changed};
}
