// Issues workspace helpers for #120. Filtering, labels, drafts and UI session
// state live here. Issue records stay in the host store and travel only through
// the existing plugin-issues IPC. This module never stores evidence bytes and
// never dispatches a repair. Capture entry points live in pluginIssueCapture.

// Keep this module browser-safe so the design gallery can render the workspace
// without pulling the host contract's node:crypto identity helpers.
const PLUGIN_ISSUE_LIMITS = Object.freeze({
    title: 200,
    observation: 8000,
    path: 512,
    relativePaths: 32,
});
const PLUGIN_ISSUE_PRIORITIES = Object.freeze(['low', 'normal', 'high']);

export function isPluginIssueRelativePath(value) {
    if (typeof value !== 'string') return false;
    const path = value.trim();
    if (!path || path.length > PLUGIN_ISSUE_LIMITS.path) return false;
    if (path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(path)) return false;
    if (path.includes('\0') || path.split(/[\\/]/).some(part => part === '..' || part === '')) return false;
    return true;
}

export const PLUGIN_ISSUE_FILTERS = Object.freeze(['Active', 'Queue', 'Review', 'Closed']);
export const PLUGIN_ISSUE_UI_PREFIX = 'fdo.pluginIssues.ui.';

export const PLUGIN_ISSUE_STATUS_LABELS = Object.freeze({
    open: 'Open',
    queued: 'Queued',
    in_progress: 'In progress',
    paused: 'Paused',
    needs_review: 'Needs review',
    verified: 'Verified',
    closed: 'Closed',
});

export const PLUGIN_ISSUE_PRIORITY_LABELS = Object.freeze({
    low: 'Low',
    normal: 'Normal',
    high: 'High',
});

export const PLUGIN_ISSUE_SOURCE_LABELS = Object.freeze({
    manual: 'Manual',
    preview: 'Preview',
    build: 'Build',
    test: 'Test',
    conversation: 'Conversation',
    review: 'Review',
    screenshot: 'Screenshot',
});

const QUEUE_STATUSES = new Set(['queued', 'in_progress', 'paused']);

export function pluginIssueStatusLabel(status) {
    return PLUGIN_ISSUE_STATUS_LABELS[status] || status;
}

export function pluginIssuePriorityLabel(priority) {
    return PLUGIN_ISSUE_PRIORITY_LABELS[priority] || priority;
}

export function pluginIssueSourceLabel(source) {
    return PLUGIN_ISSUE_SOURCE_LABELS[source] || source;
}

export function pluginIssueStatusTone(status) {
    switch (status) {
        case 'in_progress': return 'active';
        case 'queued': return 'knowledge';
        case 'paused':
        case 'needs_review': return 'warning';
        case 'verified': return 'success';
        case 'closed': return 'neutral';
        default: return 'neutral';
    }
}

export function pluginIssueMatchesFilter(issue, filter) {
    if (!issue) return false;
    if (filter === 'Closed') return issue.status === 'closed';
    if (filter === 'Queue') return QUEUE_STATUSES.has(issue.status);
    if (filter === 'Review') return issue.status === 'needs_review';
    return issue.status !== 'closed';
}

export function pluginIssueSearchText(issue) {
    return [
        issue?.title,
        issue?.number != null ? String(issue.number) : '',
        issue?.number != null ? '#' + issue.number : '',
        pluginIssueSourceLabel(issue?.source),
        issue?.source,
        issue?.observed,
        issue?.expected,
        ...(issue?.relativePaths || []),
    ].filter(value => typeof value === 'string' && value).join('\n').toLowerCase();
}

export function pluginIssueMatchesQuery(issue, query) {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return true;
    return pluginIssueSearchText(issue).includes(needle);
}

export function filterPluginIssues(issues, filter, query) {
    return (issues || []).filter(issue =>
        pluginIssueMatchesFilter(issue, filter) && pluginIssueMatchesQuery(issue, query));
}

export function pluginIssueFilterCounts(issues) {
    const counts = {Active: 0, Queue: 0, Review: 0, Closed: 0};
    for (const issue of issues || []) {
        for (const filter of PLUGIN_ISSUE_FILTERS) {
            if (pluginIssueMatchesFilter(issue, filter)) counts[filter] += 1;
        }
    }
    return counts;
}

export function emptyPluginIssueDraft() {
    return {
        title: '',
        observed: '',
        expected: '',
        priority: 'normal',
        paths: '',
        dirty: false,
        commandId: null,
        expectedRevision: null,
    };
}

export function draftFromPluginIssue(issue) {
    return {
        title: issue?.title || '',
        observed: issue?.observed ?? '',
        expected: issue?.expected ?? '',
        priority: issue?.priority || 'normal',
        paths: (issue?.relativePaths || []).join('\n'),
        dirty: false,
        commandId: null,
        expectedRevision: issue?.revision ?? null,
        observedPresent: issue ? Object.hasOwn(issue, 'observed') : false,
        expectedPresent: issue ? Object.hasOwn(issue, 'expected') : false,
    };
}

export function parsePluginIssuePaths(text) {
    const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length > PLUGIN_ISSUE_LIMITS.relativePaths) {
        return {ok: false, error: 'Use at most ' + PLUGIN_ISSUE_LIMITS.relativePaths + ' file paths.'};
    }
    if (lines.some(path => !isPluginIssueRelativePath(path))) {
        return {ok: false, error: 'Use workspace-relative file paths without .. or a drive letter.'};
    }
    return {ok: true, paths: lines};
}

export function validatePluginIssueDraft(draft) {
    const title = String(draft?.title || '').trim();
    if (!title) return {ok: false, field: 'title', error: 'Enter an issue title.'};
    if (title.length > PLUGIN_ISSUE_LIMITS.title) {
        return {ok: false, field: 'title', error: 'Use a title of ' + PLUGIN_ISSUE_LIMITS.title + ' characters or fewer.'};
    }
    const observed = String(draft?.observed || '');
    const expected = String(draft?.expected || '');
    if (observed.length > PLUGIN_ISSUE_LIMITS.observation || expected.length > PLUGIN_ISSUE_LIMITS.observation) {
        return {ok: false, field: 'observed', error: 'Keep each description within ' + PLUGIN_ISSUE_LIMITS.observation + ' characters.'};
    }
    if (!PLUGIN_ISSUE_PRIORITIES.includes(draft?.priority || 'normal')) {
        return {ok: false, field: 'priority', error: 'Choose Low, Normal or High priority.'};
    }
    const paths = parsePluginIssuePaths(draft?.paths);
    if (!paths.ok) return {ok: false, field: 'paths', error: paths.error};
    return {ok: true, title, paths: paths.paths};
}

export function pluginIssueCreatePayload(draft, commandId) {
    const valid = validatePluginIssueDraft(draft);
    if (!valid.ok) return valid;
    const payload = {op: 'create', commandId, title: valid.title};
    const observed = String(draft.observed || '').trim();
    const expected = String(draft.expected || '').trim();
    if (observed) payload.observed = observed;
    if (expected) payload.expected = expected;
    if (draft.priority && draft.priority !== 'normal') payload.priority = draft.priority;
    if (valid.paths.length) payload.relativePaths = valid.paths;
    if (draft.source && draft.source !== 'manual') payload.source = draft.source;
    return {ok: true, payload};
}

export function pluginIssueEditPayload(issue, draft, commandId) {
    const valid = validatePluginIssueDraft(draft);
    if (!valid.ok) return valid;
    const payload = {
        op: 'edit',
        commandId,
        id: issue.id,
        expectedRevision: draft.expectedRevision ?? issue.revision,
        title: valid.title,
        priority: draft.priority || 'normal',
        relativePaths: valid.paths,
    };
    const observed = String(draft.observed || '');
    const expected = String(draft.expected || '');
    if (observed.trim() || draft.observedPresent) payload.observed = observed.trim();
    else payload.observed = null;
    if (expected.trim() || draft.expectedPresent) payload.expected = expected.trim();
    else payload.expected = null;
    return {ok: true, payload};
}

export function pluginIssueActivityLabel(entry) {
    if (!entry) return '';
    if (entry.kind === 'created') return 'Created';
    if (entry.kind === 'edited') return 'Edited';
    if (entry.kind === 'transitioned') {
        return 'Status changed from ' + pluginIssueStatusLabel(entry.fromStatus) +
            ' to ' + pluginIssueStatusLabel(entry.toStatus);
    }
    if (entry.kind === 'evidence_linked') return 'Evidence linked';
    if (entry.kind === 'evidence_unlinked') return 'Evidence unlinked';
    if (entry.kind === 'attempt_linked') return 'Attempt linked';
    if (entry.kind === 'attempt_updated') return 'Attempt updated';
    if (entry.kind === 'task_cleared') return 'Linked task cleared';
    return entry.kind;
}

export function pluginIssuesUiKey(workspace) {
    return PLUGIN_ISSUE_UI_PREFIX + String(workspace || 'workspace');
}

export function emptyPluginIssuesUi() {
    return {
        surface: 'tasks',
        filter: 'Active',
        query: '',
        selectedId: null,
        pane: 'list',
        composing: false,
        editing: false,
        drafts: {},
        createDraft: emptyPluginIssueDraft(),
        listScroll: 0,
        detailScroll: 0,
        focus: null,
    };
}

export function readPluginIssuesUi(workspace, storage = globalThis.localStorage) {
    const fallback = emptyPluginIssuesUi();
    try {
        const raw = storage?.getItem?.(pluginIssuesUiKey(workspace));
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        return {
            ...fallback,
            ...parsed,
            filter: PLUGIN_ISSUE_FILTERS.includes(parsed.filter) ? parsed.filter : 'Active',
            drafts: parsed.drafts && typeof parsed.drafts === 'object' ? parsed.drafts : {},
            createDraft: parsed.createDraft && typeof parsed.createDraft === 'object'
                ? {...emptyPluginIssueDraft(), ...parsed.createDraft} : emptyPluginIssueDraft(),
        };
    } catch {
        return fallback;
    }
}

export function writePluginIssuesUi(workspace, state, storage = globalThis.localStorage) {
    try {
        storage?.setItem?.(pluginIssuesUiKey(workspace), JSON.stringify({
            surface: state.surface === 'issues' ? 'issues' : 'tasks',
            filter: PLUGIN_ISSUE_FILTERS.includes(state.filter) ? state.filter : 'Active',
            query: String(state.query || ''),
            selectedId: state.selectedId || null,
            pane: state.pane === 'detail' ? 'detail' : 'list',
            composing: !!state.composing,
            editing: !!state.editing,
            drafts: state.drafts || {},
            createDraft: state.createDraft || emptyPluginIssueDraft(),
            listScroll: Number(state.listScroll) || 0,
            detailScroll: Number(state.detailScroll) || 0,
            focus: state.focus || null,
        }));
    } catch { /* UI session state is best-effort and never stores issue records. */ }
}

export function defaultPluginIssuesClient() {
    const agent = typeof window !== 'undefined' ? window.electron?.aiCodingAgent : null;
    return {
        command(payload) {
            if (typeof agent?.pluginIssues !== 'function') {
                return Promise.resolve({
                    ok: false,
                    code: 'denied',
                    error: 'Open this plugin in its desktop editor to manage issues.',
                });
            }
            return agent.pluginIssues(payload);
        },
        subscribe(callback) {
            if (typeof agent?.onPluginIssuesChanged !== 'function') return () => {};
            return agent.onPluginIssuesChanged(callback) || (() => {});
        },
    };
}

export function defaultPluginIssueEvidenceClient() {
    const agent = typeof window !== 'undefined' ? window.electron?.aiCodingAgent : null;
    return {
        command(payload) {
            if (typeof agent?.pluginIssueEvidence !== 'function') {
                return Promise.resolve({
                    ok: false,
                    code: 'denied',
                    error: 'Open this plugin in its desktop editor to inspect evidence.',
                });
            }
            return agent.pluginIssueEvidence(payload);
        },
        subscribe(callback) {
            if (typeof agent?.onPluginIssueEvidenceChanged !== 'function') return () => {};
            return agent.onPluginIssueEvidenceChanged(callback) || (() => {});
        },
    };
}

export function newPluginIssueCommandId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'cmd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
